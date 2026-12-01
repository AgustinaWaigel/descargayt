import express from "express";
import cors from "cors";
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const app = express();

// Orígenes permitidos: localhost (desarrollo) y los definidos en FRONTEND_URL
// (el dominio del frontend en Vercel; se pueden poner varios separados por coma).
const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const FRONTEND_ORIGINS = (process.env.FRONTEND_URL ?? "")
  .split(",")
  .map((value) => value.trim().replace(/\/+$/, ""))
  .filter(Boolean);
const isAllowedOrigin = (origin: string) => LOCAL_ORIGIN.test(origin) || FRONTEND_ORIGINS.includes(origin);

app.use(cors({ origin: (origin, callback) => callback(null, !origin || isAllowedOrigin(origin)) }));
app.use(express.json());
app.use((req, res, next) => {
  const origin = req.get("origin");
  // Pedidos que llegan desde internet (túnel de Tailscale Funnel o proxy): solo se aceptan
  // si vienen del frontend publicado. Los locales siguen funcionando como antes.
  const viaTunnel = Boolean(req.get("tailscale-funnel-request") || req.get("x-forwarded-for"));
  if (viaTunnel && (!origin || !FRONTEND_ORIGINS.includes(origin))) {
    res.status(403).json({ error: "Acceso no permitido." });
    return;
  }
  if (origin && !isAllowedOrigin(origin)) {
    res.status(403).json({ error: "Solo se permite acceso desde la aplicación local." });
    return;
  }
  next();
});

// Cookies de una cuenta (p. ej. YouTube) para evitar el bloqueo "not a bot" en servidores.
// En Render se cargan como Secret File "cookies.txt" (queda en /etc/secrets, solo lectura);
// yt-dlp necesita escribir el archivo, así que trabajamos sobre una copia temporal.
const COOKIES_SOURCE = process.env.YTDLP_COOKIES_FILE ?? "/etc/secrets/cookies.txt";
let COOKIES_FILE: string | null = null;
if (fs.existsSync(COOKIES_SOURCE)) {
  COOKIES_FILE = path.join(os.tmpdir(), "yt-dlp-cookies.txt");
  fs.copyFileSync(COOKIES_SOURCE, COOKIES_FILE);
  console.log("🍪 Usando cookies de", COOKIES_SOURCE);
}

function sessionArgs(url: string, browser: unknown): string[] {
  if (browser === undefined || browser === "none") return COOKIES_FILE ? ["--cookies", COOKIES_FILE] : [];
  if (browser !== "edge" && browser !== "firefox") throw new Error("INVALID_BROWSER");
  const hostname = new URL(url).hostname.toLowerCase();
  if (hostname !== "instagram.com" && !hostname.endsWith(".instagram.com")) {
    throw new Error("EDGE_SITE_NOT_ALLOWED");
  }
  return ["--cookies-from-browser", browser];
}

// En Windows usamos "python -m yt_dlp" porque pip no siempre
// expone el ejecutable en el PATH.
const IS_WIN = process.platform === "win32";
const YTDLP_CMD = IS_WIN ? "python" : "yt-dlp";
// YouTube necesita un motor de JavaScript; usamos Node, que ya está disponible.
const YTDLP_BASE_ARGS = [...(IS_WIN ? ["-m", "yt_dlp"] : []), "--js-runtimes", "node"];

const DOWNLOAD_DIR = path.join(os.tmpdir(), "yt-downloads");
if (!fs.existsSync(DOWNLOAD_DIR)) fs.mkdirSync(DOWNLOAD_DIR, { recursive: true });

// 1) Metadata del video
app.post("/api/info", async (req, res) => {
  const url = normalizeUrl(req.body?.url);
  if (!url) {
    return res.status(400).json({ error: "URL inválida" });
  }

  try {
    const info = await runYtDlp([...sessionArgs(url, req.body?.sessionBrowser ?? (req.body?.useEdgeSession === true ? "edge" : "none")), "--dump-single-json", "--no-playlist", "--", url]);
    const data = JSON.parse(info);
    const formats = (data.formats ?? []) as { ext?: string; height?: number; vcodec?: string; acodec?: string }[];
    const videoFormats = ["mp4", "webm"].map((ext) => ({
      format: ext,
      heights: [...new Set(formats.filter((f) => f.ext === ext && f.vcodec && f.vcodec !== "none" && f.height)
        .map((f) => f.height!))].sort((a, b) => b - a),
    })).filter((f) => f.heights.length > 0);
    res.json({
      title: data.title,
      thumbnail: data.thumbnail,
      duration: data.duration,
      author: data.uploader,
      videoFormats,
      hasAudio: formats.some((f) => f.acodec && f.acodec !== "none"),
      ffmpegAvailable: spawnSync("ffmpeg", ["-version"], { windowsHide: true }).status === 0,
    });
  } catch (err) {
    console.error("[info]", err);
    res.status(500).json({ error: describeError(err) });
  }
});

// 2) Descarga del video
app.get("/api/download", async (req, res) => {
  const { format = "mp4", quality = "best", audioQuality = "192" } = req.query;
  const url = normalizeUrl(req.query.url);
  if (!url) return res.status(400).send("URL inválida");
  if (typeof format !== "string" || !["mp4", "webm", "mp3", "m4a"].includes(format) ||
      typeof quality !== "string" || !/^(best|[1-9]\d{1,4})$/.test(quality) ||
      typeof audioQuality !== "string" || !["128", "192", "256", "320"].includes(audioQuality)) {
    return res.status(400).send("Formato o calidad inválidos");
  }
  if (spawnSync("ffmpeg", ["-version"], { windowsHide: true }).status !== 0) {
    return res.status(503).send("Instalá FFmpeg y agregalo al PATH para combinar video y audio o convertir formatos.");
  }

  const id = randomUUID();
  const outputTemplate = path.join(DOWNLOAD_DIR, `${id}.%(ext)s`);
  const cleanup = () => {
    for (const file of fs.readdirSync(DOWNLOAD_DIR).filter((name) => name.startsWith(`${id}.`))) {
      fs.unlink(path.join(DOWNLOAD_DIR, file), () => {});
    }
  };
  const audioOnly = format === "mp3" || format === "m4a";
  const height = quality === "best" ? "" : `[height=${quality}]`;
  const selection = audioOnly
    ? ["-f", "ba/b", "-x", "--audio-format", format, "--audio-quality", `${audioQuality}K`]
    : ["-f", `bv[ext=${format}]${height}+ba/b[ext=${format}]${height}`, "--merge-output-format", format];

  try {
    const result = await runYtDlp([
      ...sessionArgs(url, req.query.sessionBrowser ?? (req.query.useEdgeSession === "true" ? "edge" : "none")),
      ...selection,
      "--print", "after_move:filepath",
      "-o", outputTemplate,
      "--no-playlist",
      "--", url,
    ]);

    const filePath = path.resolve(result.trim().split(/\r?\n/).pop() ?? "");
    if (path.dirname(filePath) !== path.resolve(DOWNLOAD_DIR) || !path.basename(filePath).startsWith(`${id}.`) || !fs.existsSync(filePath)) {
      throw new Error("Archivo no encontrado tras la descarga");
    }

    res.download(filePath, `descarga.${format}`, (err) => {
      cleanup();
      if (err) console.error("[download]", err);
    });
  } catch (err) {
    console.error("[download]", err);
    cleanup();
    res.status(500).send(describeError(err));
  }
});

function describeError(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (/INVALID_BROWSER/.test(message)) return "Navegador de sesión inválido.";
  if (/EDGE_SITE_NOT_ALLOWED/.test(message)) return "La sesión de Edge solo está habilitada para enlaces de Instagram. Desactivá la opción para otros sitios.";
  if (/could not copy.*cookie|database is locked/i.test(message)) return "Edge está bloqueando sus cookies. Cerrá Edge por completo y abrí esta aplicación en otro navegador para volver a intentar.";
  if (/decrypt|DPAPI/i.test(message)) return "Windows no permitió descifrar las cookies de Edge. Esta instalación no puede usar esa sesión automáticamente.";
  if (/could not find.*cookie|could not find.*profile/i.test(message)) return "No se encontró la sesión de Edge. Iniciá sesión en Instagram en el perfil predeterminado de Edge.";
  if (/not a bot|confirm you.?re not/i.test(message)) {
    return COOKIES_FILE
      ? "YouTube bloqueó la consulta aunque el servidor usa cookies. Puede que hayan vencido: exportalas de nuevo y actualizá el Secret File en Render."
      : "YouTube bloqueó la consulta desde el servidor (detección de bots). Cargá un archivo de cookies en Render o usá la aplicación en tu computadora.";
  }
  if (/logged.in|login required|sign in|--cookies|private video/i.test(message)) {
    return "El proveedor solicita una sesión válida. Para Instagram, activá Usar mi sesión de Edge y verificá que esa cuenta pueda ver el video. Si ya está activada, no se pudo autenticar con esa sesión.";
  }
  if (/password/i.test(message)) return "Este video requiere una contraseña. La aplicación todavía no permite ingresarla.";
  if (/impersonat/i.test(message)) return "El sitio requiere soporte de navegador. Instalá curl-cffi en el Python del backend y volvé a intentar.";
  if (/403|forbidden/i.test(message)) return "El proveedor rechazó el acceso al video (403). Verificá si el enlace se puede reproducir en tu navegador.";
  if (/404|not found|removed|does not exist/i.test(message)) return "El video no está disponible o el enlace ya no existe.";
  if (/timed out|connection|network|resolve/i.test(message)) return "No se pudo conectar con el proveedor. Revisá la conexión y volvé a intentar.";
  if (/requested format.*not available/i.test(message)) return "La calidad elegida ya no está disponible. Volvé a buscar el video y elegí otra opción.";
  return "No se pudo procesar el video. El detalle técnico está en la terminal del backend.";
}

function normalizeUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const iframeSrc = value.match(/<iframe\b[^>]*\bsrc=["']([^"']+)["']/i)?.[1];
  const candidate = (iframeSrc ?? value).trim();
  return /^https?:\/\//i.test(candidate) ? candidate : null;
}

function runYtDlp(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const proc = spawn(YTDLP_CMD, [...YTDLP_BASE_ARGS, ...args], {
      windowsHide: true,
    });

    let stdout = "";
    let stderr = "";

    proc.stdout.on("data", (d) => (stdout += d.toString()));
    proc.stderr.on("data", (d) => (stderr += d.toString()));

    proc.on("error", (err) => reject(err));
    proc.on("close", (code) => {
      if (code === 0) resolve(stdout);
      else reject(new Error(stderr || `yt-dlp salió con código ${code}`));
    });
  });
}

// Render define PORT y necesita escuchar en 0.0.0.0; en local usamos 127.0.0.1:3001.
const PORT = Number(process.env.PORT) || 3001;
const HOST = process.env.PORT ? "0.0.0.0" : "127.0.0.1";
app.listen(PORT, HOST, () => console.log(`✅ API en http://${HOST}:${PORT}`));


import { useState } from "react";
import type { ReactNode } from "react";

interface VideoInfo {
  title: string;
  thumbnail: string;
  duration: number;
  author: string;
  videoFormats: { format: string; heights: number[] }[];
  hasAudio: boolean;
  ffmpegAvailable: boolean;
}

// En producción, VITE_API_URL apunta al backend en Render (p. ej. https://descargayt-backend.onrender.com).
// En desarrollo queda vacía y Vite reenvía /api al backend local (ver vite.config.ts).
const API = (import.meta.env.VITE_API_URL ?? "").replace(/\/+$/, "");

function extractUrl(value: string) {
  return value.match(/<iframe\b[^>]*\bsrc=["']([^"']+)["']/i)?.[1] ?? value.trim();
}

function Icon({ name, className = "" }: { name: "download" | "link" | "arrow" | "video" | "audio" | "check"; className?: string }) {
  const paths: Record<string, ReactNode> = {
    download: <><path d="M12 3v12m-5-5 5 5 5-5" /><path d="M5 16v4h14v-4" /></>,
    link: <><path d="m10 13 4-4" /><path d="M8 16 6 18a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0M14 8l2-2a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0" transform="translate(1 -1) scale(.92)" /></>,
    arrow: <path d="M4 12h16m-6-6 6 6-6 6" />,
    video: <><rect x="3" y="5" width="18" height="14" rx="3" /><path d="m10 9 5 3-5 3Z" /></>,
    audio: <><path d="M9 18V5l11-2v13M9 8l11-2" /><ellipse cx="6" cy="18" rx="3" ry="3" /><ellipse cx="17" cy="16" rx="3" ry="3" /></>,
    check: <path d="m5 12 4 4L19 6" />,
  };
  return <svg className={className} width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

function durationLabel(seconds: number) {
  if (!Number.isFinite(seconds) || seconds <= 0) return "";
  const value = Math.floor(seconds);
  const hours = Math.floor(value / 3600);
  const minutes = Math.floor((value % 3600) / 60);
  return `${hours ? `${hours}:` : ""}${hours ? String(minutes).padStart(2, "0") : minutes}:${String(value % 60).padStart(2, "0")}`;
}

export default function App() {
  const [url, setUrl] = useState("");
  const [info, setInfo] = useState<VideoInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [format, setFormat] = useState("mp4");
  const [quality, setQuality] = useState("best");
  const [audioQuality, setAudioQuality] = useState("192");
  const [sourceUrl, setSourceUrl] = useState("");
  const [sessionBrowser, setSessionBrowser] = useState("none");
  const [downloading, setDownloading] = useState(false);
  const [downloadReady, setDownloadReady] = useState(false);
  const audioOnly = format === "mp3" || format === "m4a";
  const busy = loading || downloading;
  const qualityLabel = audioOnly ? `${audioQuality} kbps` : quality === "best" ? "Mejor disponible" : `${quality}p`;

  const changeFormat = (next: string) => {
    setFormat(next);
    setQuality("best");
    setDownloadReady(false);
  };

  const fetchInfo = async () => {
    if (busy || !url.trim()) return;
    setLoading(true);
    setError(null);
    setInfo(null);
    setDownloadReady(false);
    try {
      const res = await fetch(`${API}/api/info`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: extractUrl(url), sessionBrowser }),
      });
      if (!res.ok) {
        const failure = await res.json().catch(() => null);
        throw new Error(typeof failure?.error === "string" ? failure.error : "No pudimos consultar el video. Intentá nuevamente.");
      }
      const data: VideoInfo = await res.json();
      setInfo(data);
      setSourceUrl(extractUrl(url));
      setFormat(data.videoFormats[0]?.format ?? (data.hasAudio ? "mp3" : ""));
      setQuality("best");
    } catch (e) {
      setError(e instanceof TypeError ? "No se pudo conectar con el servidor. Si estuvo inactivo puede tardar hasta un minuto en despertar: esperá y volvé a intentar." : e instanceof Error ? e.message : "Error desconocido");
    } finally {
      setLoading(false);
    }
  };

  const handleDownload = async () => {
    if (!sourceUrl || downloading || !info?.ffmpegAvailable || !format) return;
    setDownloading(true);
    setDownloadReady(false);
    setError(null);
    try {
      const params = new URLSearchParams({ url: sourceUrl, format, quality, audioQuality, sessionBrowser });
      const res = await fetch(`${API}/api/download?${params}`);
      if (!res.ok) throw new Error(await res.text());
      const blobUrl = URL.createObjectURL(await res.blob());
      const link = document.createElement("a");
      link.href = blobUrl;
      link.download = `${info.title.replace(/[<>:"/\\|?*\x00-\x1F]/g, "_").slice(0, 140) || "descarga"}.${format}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
      setDownloadReady(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error al descargar");
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="app-shell">
      <header className="site-header">
        <a className="brand" href="./" aria-label="Bajada, inicio"><span className="brand-mark"><Icon name="download" /></span>bajada<span className="brand-dot">.</span></a>
        <span className="header-caption">De un enlace a tu dispositivo</span>
        <span className="header-tag">VIDEO + AUDIO</span>
      </header>

      <main>
        <section className="hero" aria-labelledby="page-title">
          <div className="eyebrow"><span /> SIMPLE. A TU MANERA.</div>
          <h1 id="page-title">Ese video, <span>con vos.</span></h1>
          <p>Guardá el video o quedate con el audio.<br className="mobile-break" /> Vos elegís el formato y la calidad.</p>
        </section>

        <section className="workspace" aria-label="Descargador de videos">
          <div className="search-section">
            <label htmlFor="video-url" className="section-label"><span className="step-number">01</span> Pegá el enlace del video</label>
            <form className="search-form" onSubmit={(event) => { event.preventDefault(); void fetchInfo(); }}>
              <div className="input-wrap"><Icon name="link" /><input id="video-url" type="text" required placeholder="Enlace de YouTube, Vimeo o código iframe" value={url} disabled={busy} onChange={(event) => { setUrl(event.target.value); setInfo(null); setError(null); setDownloadReady(false); }} /></div>
              <button className="primary-button search-button" disabled={busy || !url.trim()} type="submit">{loading ? <><span className="spinner" /> Buscando</> : <>Buscar video <Icon name="arrow" /></>}</button>
            </form>
            <p className="field-hint">Un enlace. El formato que necesitás.</p>
            <label className="field-hint" style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 14 }}>
              Sesión de Instagram
              <select value={sessionBrowser} disabled={busy} onChange={(event) => { setSessionBrowser(event.target.value); setInfo(null); setError(null); setDownloadReady(false); }} style={{ background: "#101722", color: "#e3e9f2", padding: 8, border: "1px solid #354152", borderRadius: 8 }}>
                <option value="none">Sin sesión</option>
                <option value="firefox">Firefox (recomendado)</option>
                <option value="edge">Microsoft Edge</option>
              </select>
            </label>
            {sessionBrowser !== "none" && <p className="field-hint">Usa las cookies locales de {sessionBrowser === "firefox" ? "Firefox" : "Edge"} en esta computadora. Iniciá sesión en Instagram desde ese navegador y comprobá que podés ver el video.</p>}
          </div>

          {error && <div className="notice error-notice" role="alert"><strong>No pudimos completar la acción</strong><p>{error}</p></div>}

          {loading ? (
            <div className="loading-state" role="status"><span className="loading-orbit"><Icon name="video" /></span><h2>Buscando tu video…</h2><p>Estamos consultando las calidades y los formatos disponibles.</p><div className="indeterminate-track"><span /></div></div>

          ) : info ? (
            <div className="result-layout">
              <section className="video-preview" aria-label="Video seleccionado">
                <div className="preview-image"><img src={info.thumbnail} alt={`Miniatura de ${info.title}`} /><span className="preview-badge">VIDEO</span>{durationLabel(info.duration) && <span className="duration-badge">{durationLabel(info.duration)}</span>}</div>
                <span className="eyebrow preview-eyebrow">TU SELECCIÓN</span><h2>{info.title}</h2><p className="author">{info.author || "Autor no disponible"}</p>
                <div className="preview-note"><Icon name="check" /> Elegí cómo querés guardarlo</div>
              </section>
              <section className="download-options" aria-labelledby="options-title">
                <h2 id="options-title" className="section-label"><span className="step-number">02</span> Hacelo tuyo</h2>
                <fieldset disabled={downloading}>
                  <legend className="sr-only">Opciones de descarga</legend>
                  <div className="mode-switch" role="group" aria-label="Tipo de descarga">
                    <button type="button" aria-pressed={!audioOnly && !!format} disabled={!info.videoFormats.length} onClick={() => changeFormat(info.videoFormats[0]?.format ?? "")}><Icon name="video" /> Video</button>
                    <button type="button" aria-pressed={audioOnly} disabled={!info.hasAudio} onClick={() => changeFormat("mp3")}><Icon name="audio" /> Solo audio</button>
                  </div>
                  <div className="options-grid">
                    <label>Formato<select value={format} onChange={(event) => changeFormat(event.target.value)}>{audioOnly ? <><option value="mp3">MP3</option><option value="m4a">M4A</option></> : info.videoFormats.map((item) => <option key={item.format} value={item.format}>{item.format.toUpperCase()}</option>)}</select></label>
                    <label>{audioOnly ? "Calidad de audio" : "Resolución"}{audioOnly ? <select value={audioQuality} onChange={(event) => { setAudioQuality(event.target.value); setDownloadReady(false); }}>{[128, 192, 256, 320].map((rate) => <option key={rate} value={rate}>{rate} kbps</option>)}</select> : <select value={quality} onChange={(event) => { setQuality(event.target.value); setDownloadReady(false); }}><option value="best">Mejor disponible</option>{info.videoFormats.find((item) => item.format === format)?.heights.map((height) => <option key={height} value={height}>{height}p</option>)}</select>}</label>
                  </div>
                </fieldset>
                <p className="options-hint">{audioOnly ? "La calidad se aplica al convertir. Si el audio ya tiene ese formato, conserva su calidad original." : "Las resoluciones que ves están disponibles en este video."}</p>
                {!info.ffmpegAvailable && <div className="notice warning-notice" role="alert">Falta FFmpeg en el servidor. Instalalo y reiniciá el backend para habilitar las descargas.</div>}
                {!format && <div className="notice warning-notice">Este video no tiene formatos compatibles disponibles.</div>}
                {format && <div className="download-summary"><span>{audioOnly ? "Solo audio" : "Video + audio"}</span><strong>{format.toUpperCase()} <span>·</span> {qualityLabel}</strong></div>}
                <button type="button" className="primary-button download-button" onClick={() => void handleDownload()} disabled={downloading || !info.ffmpegAvailable || !format}>{downloading ? <><span className="spinner" /> Preparando archivo…</> : <><Icon name="download" /> Descargar {format.toUpperCase()}</>}</button>
                <div className="download-status" role="status">{downloading ? "Puede tardar unos minutos. Mantené esta página abierta." : downloadReady ? <span className="success-text"><Icon name="check" /> Archivo enviado al navegador. Revisá tus descargas.</span> : "El archivo se guardará desde tu navegador."}</div>
              </section>
            </div>
          ) : (
            <div className="empty-state">
              <div className="empty-art" aria-hidden="true"><span className="art-orbit" /><span className="art-file art-video"><Icon name="video" /><small>MP4</small></span><span className="art-file art-audio"><Icon name="audio" /><small>MP3</small></span><span className="art-spark">+</span></div>
              <h2>Todo empieza con un enlace.</h2><p>Buscá un video para ver su vista previa<br />y elegir cómo descargarlo.</p>
            </div>
          )}
        </section>

        <section className="how-it-works" aria-label="Cómo funciona">
          <article><span>01</span><div><h3>Copiá el enlace</h3><p>El video que querés guardar.</p></div></article>
          <article><span>02</span><div><h3>Elegí tu formato</h3><p>Video o audio, a tu medida.</p></div></article>
        </section>
      </main>
      <footer><span className="footer-brand">bajada.</span><p>Descargá solo contenido propio o con permiso.<br className="mobile-break" /> Respetá los términos del sitio.</p><span>HECHO PARA SIMPLIFICAR</span></footer>
    </div>
  );
}


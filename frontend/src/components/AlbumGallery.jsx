import { useCallback, useEffect, useMemo, useState } from "react";
import { API_BASE, api } from "../api";

export default function AlbumGallery({ albumId = "default" }) {
  const [photos, setPhotos] = useState([]);
  const [file, setFile] = useState(null);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const preview = useMemo(() => file ? URL.createObjectURL(file) : "", [file]);

  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);

  const load = useCallback(async () => {
    try {
      const response = await fetch(`${API_BASE}/api/album/${encodeURIComponent(albumId)}`, { credentials: "include" });
      if (!response.ok) throw new Error(`Could not load album (HTTP ${response.status})`);
      setPhotos(await response.json());
    } catch (reason) {
      setError(reason.message);
    }
  }, [albumId]);

  useEffect(() => {
    const timeout = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timeout);
  }, [load]);

  async function upload(event) {
    event.preventDefault();
    if (!file) return setError("Choose an image first.");
    setBusy(true);
    setError("");
    try {
      const form = new FormData();
      form.append("image", file);
      form.append("title", title);
      await api(`/api/album/${encodeURIComponent(albumId)}/upload`, { method: "POST", body: form });
      setFile(null);
      setTitle("");
      await load();
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy(false);
    }
  }

  async function copyShareLink() {
    const url = new URL(window.location.href);
    url.hash = `#public-album=${encodeURIComponent(albumId)}`;
    await navigator.clipboard.writeText(url.toString());
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  }

  async function download(photo) {
    setError("");
    try {
      const response = await fetch(photo.imageUrl);
      if (!response.ok) throw new Error("The image could not be downloaded.");
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = photo.originalFilename || "photo.jpg";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) {
      setError(`${reason.message} If browser download blocking occurs, open the image and use its native save option.`);
    }
  }

  return <section className="cloudinary-album">
    <header><div><span>SHARED ALBUM</span><h1>Album gallery</h1></div><button type="button" onClick={() => void copyShareLink()}>{copied ? "Link copied" : "Copy share link"}</button></header>
    {error && <div className="cloudinary-error" role="alert">{error}</div>}
    <form onSubmit={upload}>
      <label>Photo title<input value={title} onChange={event => setTitle(event.target.value)} placeholder="Untitled photo" /></label>
      <label>Image<input type="file" accept="image/jpeg,image/png,image/webp,image/gif" onChange={event => setFile(event.target.files?.[0] || null)} /></label>
      {preview && <img className="cloudinary-preview" src={preview} alt="Upload preview" />}
      <button type="submit" disabled={busy}>{busy ? "Uploading…" : "Upload photo"}</button>
    </form>
    <div className="cloudinary-grid">{photos.map(photo => <article key={photo._id}>
      <img src={photo.imageUrl} alt={photo.title} loading="lazy" />
      <div><strong>{photo.title}</strong><button type="button" onClick={() => void download(photo)}>Download</button></div>
    </article>)}</div>
  </section>;
}

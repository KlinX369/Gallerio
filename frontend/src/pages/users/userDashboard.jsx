import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { API_BASE, api, chatAttachmentUrl, chatImageUrl, mediaUrl, profilePhotoUrl, storyImageUrl, uploadWithProgress } from "../../api";
import CirclesView from "./CirclesView";
import CallManager from "./CallManager";

const navigation = [
  { id: "overview", icon: "home", label: "Overview" },
  { id: "library", icon: "photo_library", label: "My Library" },
  { id: "albums", icon: "collections_bookmark", label: "Albums" },
  { id: "shared", icon: "folder_shared", label: "Shared With Me" },
  { id: "circles", icon: "diversity_3", label: "Private Circles" },
  { id: "contacts", icon: "group", label: "Trusted Contacts" },
  { id: "conversations", icon: "chat", label: "Conversations" },
  { id: "notifications", icon: "notifications", label: "Notifications" },
  { id: "photo-wraps", icon: "auto_awesome", label: "Photo Wraps" },
  { id: "privacy", icon: "verified_user", label: "Privacy & Activity" },
  { id: "trash", icon: "delete", label: "Recently Deleted" }
];

const emptyAlbums = { owned: [], shared: [] };
const maxUploadBytes = 25 * 1024 * 1024;
const allowedTypes = new Set(["image/jpeg", "image/png", "image/webp"]);

function dashboardViewFromHash(hash) {
  const view = hash.slice(1).split(/[?=&]/)[0];
  if (view === "home") return "overview";
  if (view === "search") return "search";
  return navigation.some(item => item.id === view) ? view : "overview";
}

function formatBytes(bytes) {
  if (!Number.isFinite(Number(bytes)) || Number(bytes) <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / (1024 ** index)).toFixed(index ? 1 : 0)} ${units[index]}`;
}

function formatDate(value) {
  if (!value) return "Unknown date";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Unknown date" : date.toLocaleString();
}

function deviceGreeting(name) {
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : hour < 22 ? "Good evening" : "Good night";
  return `${greeting}, ${name}`;
}

function queuedChatKey(recipientId) {
  return `gallerio-queued-chat-${recipientId}`;
}

function Dialog({ title, onClose, children, wide = false }) {
  const dialogRef = useRef(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    const previous = document.activeElement;
    const dialog = dialogRef.current;
    const firstFocusable = dialog?.querySelector("button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])");
    firstFocusable?.focus();
    const handleKeyDown = event => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key !== "Tab" || !dialog) return;
      const focusable = [...dialog.querySelectorAll("button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])")].filter(element => !element.disabled);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, []);
  return <div className="dashboard-modal-backdrop" onMouseDown={event => {
    if (event.target === event.currentTarget) onClose();
  }}>
    <section ref={dialogRef} className={`dashboard-modal${wide ? " wide" : ""}`} role="dialog" aria-modal="true" aria-label={title}>
      <header className="dashboard-modal-heading">
        <h2>{title}</h2>
        <button className="icon-button" type="button" aria-label="Close dialog" onClick={onClose}>
          <span className="material-symbols-outlined">close</span>
        </button>
      </header>
      {children}
    </section>
  </div>;
}

function base64UrlToBytes(value) {
  const padding = "=".repeat((4 - value.length % 4) % 4);
  const decoded = atob(value.replace(/-/g, "+").replace(/_/g, "/") + padding);
  return Uint8Array.from(decoded, character => character.charCodeAt(0));
}

function PushNotificationControl() {
  const supported = typeof window !== "undefined" && "Notification" in window
    && "serviceWorker" in navigator && "PushManager" in window;
  const [status, setStatus] = useState({ configured: false, subscribed: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!supported) return undefined;
    let active = true;
    api("/api/notifications/push/status")
      .then(result => { if (active) setStatus(result); })
      .catch(reason => { if (active) setError(reason.message); });
    return () => { active = false; };
  }, [supported]);

  async function toggleSubscription() {
    setBusy(true);
    setError("");
    try {
      const registration = await navigator.serviceWorker.register("/sw.js");
      const current = await registration.pushManager.getSubscription();
      if (current && status.subscribed) {
        await api("/api/notifications/push/subscription", {
          method: "DELETE",
          body: JSON.stringify({ endpoint: current.endpoint })
        });
        await current.unsubscribe();
        setStatus(previous => ({ ...previous, subscribed: false }));
      } else {
        const permission = await Notification.requestPermission();
        if (permission !== "granted") throw new Error("Allow notifications in your browser to enable push alerts.");
        const { publicKey } = await api("/api/notifications/push/public-key");
        const subscription = current || await registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: base64UrlToBytes(publicKey)
          });
        try {
          await api("/api/notifications/push/subscription", {
            method: "POST",
            body: JSON.stringify(subscription.toJSON())
          });
        } catch (reason) {
          if (!current) await subscription.unsubscribe();
          throw reason;
        }
        setStatus(previous => ({ ...previous, subscribed: true }));
      }
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy(false);
    }
  }

  if (!supported) return <p className="muted-copy">This browser does not support push notifications.</p>;
  return <div className="push-notification-control">
    <div><strong>Browser push notifications</strong><small>Get alerts when Gallerio is not open.</small></div>
    {!status.configured
      ? <span className="muted-copy">Not configured on this server</span>
      : <button className="secondary-button" type="button" disabled={busy} onClick={() => void toggleSubscription()}>
        {busy ? "Updating…" : status.subscribed ? "Turn off" : "Turn on"}
      </button>}
    {error && <small className="form-error" role="alert">{error}</small>}
  </div>;
}

function VoiceCommentComposer({ albumId, assetId, onComment, onError }) {
  const [body, setBody] = useState("");
  const [recording, setRecording] = useState(false);
  const [audioBlob, setAudioBlob] = useState(null);
  const [audioUrl, setAudioUrl] = useState("");
  const [sending, setSending] = useState(false);
  const recorder = useRef(null);
  const stream = useRef(null);

  useEffect(() => () => {
    if (audioUrl) URL.revokeObjectURL(audioUrl);
  }, [audioUrl]);

  useEffect(() => () => {
    if (recorder.current?.state === "recording") recorder.current.stop();
    stream.current?.getTracks().forEach(track => track.stop());
  }, []);

  async function startRecording() {
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
        throw new Error("Voice recording is not supported by this browser.");
      }
      const capture = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.current = capture;
      const mimeType = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"]
        .find(type => MediaRecorder.isTypeSupported(type));
      const recordingSession = mimeType ? new MediaRecorder(capture, { mimeType }) : new MediaRecorder(capture);
      const chunks = [];
      recordingSession.addEventListener("dataavailable", event => {
        if (event.data.size) chunks.push(event.data);
      });
      recordingSession.addEventListener("stop", () => {
        const recordingBlob = new Blob(chunks, { type: recordingSession.mimeType || "audio/webm" });
        setAudioBlob(recordingBlob);
        setAudioUrl(URL.createObjectURL(recordingBlob));
        capture.getTracks().forEach(track => track.stop());
        stream.current = null;
        recorder.current = null;
        setRecording(false);
      }, { once: true });
      recordingSession.start();
      recorder.current = recordingSession;
      setAudioBlob(null);
      setAudioUrl("");
      setRecording(true);
    } catch (reason) {
      stream.current?.getTracks().forEach(track => track.stop());
      stream.current = null;
      onError(reason.message);
    }
  }

  async function submit(event) {
    event.preventDefault();
    if (!body.trim() && !audioBlob) return;
    if (audioBlob?.size > 10 * 1024 * 1024) {
      onError("Voice comments must be 10 MB or smaller. Record a shorter clip.");
      return;
    }
    const form = new FormData();
    form.append("assetId", assetId);
    if (body.trim()) form.append("body", body.trim());
    if (audioBlob) {
      const extension = audioBlob.type.startsWith("audio/ogg") ? "ogg"
        : audioBlob.type.startsWith("audio/mp4") ? "m4a"
          : audioBlob.type.startsWith("audio/mpeg") ? "mp3"
            : audioBlob.type.startsWith("audio/wav") ? "wav" : "webm";
      form.append("audio", audioBlob, `voice-comment.${extension}`);
    }
    setSending(true);
    try {
      const result = await api(`/api/albums/${albumId}/comments`, { method: "POST", body: form });
      onComment(result.comment);
      setBody("");
      setAudioBlob(null);
      setAudioUrl("");
    } catch (reason) {
      onError(reason.message);
    } finally {
      setSending(false);
    }
  }

  return <form className="voice-comment-form" onSubmit={submit}>
    <label className="sr-only" htmlFor="photo-comment">Add a comment</label>
    <input id="photo-comment" value={body} maxLength={1000} placeholder="Add a comment" onChange={event => setBody(event.target.value)} />
    <button className="secondary-button" type="button" disabled={sending} onClick={() => {
      if (recording && recorder.current?.state === "recording") recorder.current.stop();
      else void startRecording();
    }}>{recording ? "Stop recording" : audioBlob ? "Record again" : "Record voice"}</button>
    <button className="primary-button" type="submit" disabled={sending || (!body.trim() && !audioBlob) || recording}>
      {sending ? "Posting…" : "Post"}
    </button>
    {audioUrl && <audio className="voice-comment-preview" controls src={audioUrl} />}
  </form>;
}

function ImageEditorDialog({ asset, onClose }) {
  const [brightness, setBrightness] = useState(100);
  const [contrast, setContrast] = useState(100);
  const [sepia, setSepia] = useState(0);
  const [zoom, setZoom] = useState(100);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const filter = `brightness(${brightness}%) contrast(${contrast}%) sepia(${sepia}%)`;
  const canDownload = asset.canDownload !== false;

  async function downloadEditedImage() {
    setBusy(true);
    setError("");
    let bitmap;
    try {
      const response = await fetch(mediaUrl(asset.id, "content"), { credentials: "include" });
      if (!response.ok) throw new Error(`Could not load this photograph (HTTP ${response.status})`);
      bitmap = await createImageBitmap(await response.blob());
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Your browser could not prepare the edited image.");
      context.filter = filter;
      context.drawImage(bitmap, 0, 0);
      const result = await new Promise((resolve, reject) => {
        canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("Could not export the edited image.")), "image/webp", 0.92);
      });
      const url = URL.createObjectURL(result);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${asset.originalName.replace(/\.[^.]+$/, "").replace(/[\\/:*?"<>|]+/g, "_")}-edited.webp`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) {
      setError(reason.message);
    } finally {
      bitmap?.close();
      setBusy(false);
    }
  }

  return <Dialog title={`View and edit ${asset.originalName}`} onClose={onClose} wide>
    <p className="dialog-description">Compare the original and your adjustments. The original is never changed.</p>
    <div className="image-editor-controls">
      <label>Brightness <span>{brightness}%</span><input type="range" min="50" max="150" value={brightness} onChange={event => setBrightness(Number(event.target.value))} /></label>
      <label>Contrast <span>{contrast}%</span><input type="range" min="50" max="200" value={contrast} onChange={event => setContrast(Number(event.target.value))} /></label>
      <label>Sepia <span>{sepia}%</span><input type="range" min="0" max="100" value={sepia} onChange={event => setSepia(Number(event.target.value))} /></label>
      <label>Zoom <span>{zoom}%</span><input type="range" min="50" max="200" value={zoom} onChange={event => setZoom(Number(event.target.value))} /></label>
    </div>
    <div className="image-editor-compare">
      <figure><figcaption>Original</figcaption><div><img crossOrigin="use-credentials" src={mediaUrl(asset.id, "content")} alt={`Original ${asset.originalName}`} style={{ transform: `scale(${zoom / 100})` }} /></div></figure>
      <figure><figcaption>Edited preview</figcaption><div><img crossOrigin="use-credentials" src={mediaUrl(asset.id, "content")} alt={`Edited ${asset.originalName}`} style={{ filter, transform: `scale(${zoom / 100})` }} /></div></figure>
    </div>
    {error && <div className="form-error" role="alert">{error}</div>}
    <div className="album-dialog-actions">
      <button className="secondary-button" type="button" onClick={() => { setBrightness(100); setContrast(100); setSepia(0); setZoom(100); }}>Reset</button>
      <button className="primary-button" type="button" disabled={!canDownload || busy} onClick={() => void downloadEditedImage()}>
        {busy ? "Preparing download…" : "Download edited image"}
      </button>
    </div>
    {!canDownload && <small className="muted-copy">The album owner has not enabled downloads for this photograph.</small>}
  </Dialog>;
}

const onboardingSteps = [
  {
    title: "Your private overview",
    body: "The Overview is your starting point: see your recent photographs, albums, and activity in one place."
  },
  {
    title: "Your photo library",
    body: "Upload photographs to your private library. Open any image to zoom, compare edits, and download a copy."
  },
  {
    title: "Albums you control",
    body: "Group photographs into albums. Share with trusted contacts and choose whether they can comment or download."
  },
  {
    title: "People and circles",
    body: "Connect with people you trust, or make a private circle for the memories and conversations you share."
  },
  {
    title: "Your alerts and privacy",
    body: "Manage notifications, browser push, sharing permissions, and your account privacy whenever you need."
  }
];

function OnboardingTour({ step, busy, onBack, onNext, onSkip }) {
  const current = onboardingSteps[step];
  return <Dialog title="A quick tour of Gallerio" onClose={() => { if (!busy) onSkip(); }} wide>
    <div className="onboarding-tour" aria-live="polite">
      <div className="onboarding-tour-progress">
        <span>Step {step + 1} of {onboardingSteps.length}</span>
        <div role="progressbar" aria-valuemin="1" aria-valuemax={onboardingSteps.length} aria-valuenow={step + 1}>
          <span style={{ width: `${((step + 1) / onboardingSteps.length) * 100}%` }} />
        </div>
      </div>
      <span className="material-symbols-outlined onboarding-tour-icon" aria-hidden="true">
        {["home", "photo_library", "collections_bookmark", "diversity_3", "notifications"][step]}
      </span>
      <h3>{current.title}</h3>
      <p>{current.body}</p>
      <div className="album-dialog-actions onboarding-tour-actions">
        <button className="link-button" type="button" disabled={busy} onClick={onSkip}>Skip tour</button>
        <div>
          <button className="secondary-button" type="button" disabled={busy || step === 0} onClick={onBack}>Back</button>
          <button className="primary-button" type="button" disabled={busy} onClick={onNext}>
            {busy ? "Saving…" : step === onboardingSteps.length - 1 ? "Finish tour" : "Next"}
          </button>
        </div>
      </div>
    </div>
  </Dialog>;
}

function UserAvatar({ userId, profilePhotoId, name, className = "" }) {
  const [failedPhotoId, setFailedPhotoId] = useState(null);
  const initials = String(name || "?").trim().slice(0, 2).toUpperCase();
  return <span className={`user-avatar ${className}`} aria-label={`${name || "User"} profile picture`}>
    <span>{initials}</span>
    {userId && profilePhotoId && failedPhotoId !== profilePhotoId && <img crossOrigin="use-credentials" src={profilePhotoUrl(userId, profilePhotoId)} alt="" loading="lazy" decoding="async" onError={() => setFailedPhotoId(profilePhotoId)} />}
  </span>;
}

function PhotoGrid({ items, onSelect, emptyText = "No photographs yet." }) {
  if (!items.length) return <div className="empty-state compact"><p>{emptyText}</p></div>;
  return <div className="photo-grid">
    {items.map(asset => <button
      className="photo-card"
      type="button"
      key={asset.id}
      onClick={() => onSelect(asset)}
      aria-label={`View ${asset.originalName}`}
    >
    <img crossOrigin="use-credentials" src={mediaUrl(asset.id)} alt={asset.originalName} loading="lazy" decoding="async" />
      <span className="photo-badge"><span className="material-symbols-outlined">{asset.owned === false ? "folder_shared" : "lock"}</span>{asset.owned === false ? "Shared" : "Private"}</span>
      <span className="photo-card-name">{asset.originalName}</span>
    </button>)}
  </div>;
}

function EmptyState({ icon, title, children, action }) {
  return <div className="empty-state">
    <span className="material-symbols-outlined">{icon}</span>
    <h3>{title}</h3>
    <p>{children}</p>
    {action}
  </div>;
}

export default function UserDashboard({
  user,
  theme,
  onToggleTheme,
  authError,
  authNotice,
  onDismissAuthError,
  onDismissAuthNotice,
  onLogout,
  onUserUpdated,
  pendingInviteToken,
  onInvitationHandled,
  pendingCircleInviteToken,
  onCircleInvitationHandled
}) {
  const [activeView, setActiveView] = useState(() => dashboardViewFromHash(window.location.hash));
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [mfaEnabled, setMfaEnabled] = useState(user?.mfaEnabled === true);
  const [media, setMedia] = useState([]);
  const [searchResults, setSearchResults] = useState({ media: [], albums: [], people: [] });
  const [mediaTotal, setMediaTotal] = useState(0);
  const [mediaPage, setMediaPage] = useState(1);
  const [mediaPages, setMediaPages] = useState(1);
  const [albums, setAlbums] = useState(emptyAlbums);
  const [contacts, setContacts] = useState([]);
  const [conversationContacts, setConversationContacts] = useState([]);
  const [callHistory, setCallHistory] = useState([]);
  const callManagerRef = useRef(null);
  const [activeConversationContact, setActiveConversationContact] = useState(null);
  const [conversationId, setConversationId] = useState(null);
  const [chatMessages, setChatMessages] = useState([]);
  const [chatText, setChatText] = useState("");
  const [chatAttachment, setChatAttachment] = useState(null);
  const [chatLoading, setChatLoading] = useState(false);
  const [chatSending, setChatSending] = useState(false);
  const [showContactDetails, setShowContactDetails] = useState(false);
  const [contactDetails, setContactDetails] = useState(null);
  const [contactDetailsLoading, setContactDetailsLoading] = useState(false);
  const [pendingChatPhoto, setPendingChatPhoto] = useState(null);
  const [pendingInvitations, setPendingInvitations] = useState([]);
  const [sentInvitations, setSentInvitations] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [photoWraps, setPhotoWraps] = useState([]);
  const [activePhotoWrap, setActivePhotoWrap] = useState(null);
  const [emailPreferences, setEmailPreferences] = useState(user.emailPreferences || { activityDigest: false, inactivityReminder: false });
  const [notificationError, setNotificationError] = useState("");
  const [privacyOverview, setPrivacyOverview] = useState(null);
  const [activity, setActivity] = useState([]);
  const [permissions, setPermissions] = useState([]);
  const [trash, setTrash] = useState([]);
  const [selectedAsset, setSelectedAsset] = useState(null);
  const [imageEditorAsset, setImageEditorAsset] = useState(null);
  const [reaction, setReaction] = useState(null);
  const [comments, setComments] = useState([]);
  const [albumDetail, setAlbumDetail] = useState(null);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [loading, setLoading] = useState(false);
  const [tourStep, setTourStep] = useState(user.onboardingTourPending ? 0 : null);
  const [tourSaving, setTourSaving] = useState(false);
  const [searchText, setSearchText] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [profileOpen, setProfileOpen] = useState(false);
  const [modal, setModal] = useState("");
  const [albumForm, setAlbumForm] = useState({ name: "", description: "", type: "private", coverPhotoId: null });
  const [albumCoverOptions, setAlbumCoverOptions] = useState([]);
  const [contactEmail, setContactEmail] = useState("");
  const [shareForm, setShareForm] = useState({
    userId: "",
    role: "viewer",
    view: true,
    upload: false,
    download: false,
    comment: false,
    expiresAt: ""
  });
  const [displayName, setDisplayName] = useState(user.displayName || "");
  const [profilePhotoFile, setProfilePhotoFile] = useState(null);
  const [profilePhotoPreview, setProfilePhotoPreview] = useState("");
  const [removeProfilePhoto, setRemoveProfilePhoto] = useState(false);
  const [uploadState, setUploadState] = useState(null);
  const fileInput = useRef(null);
  const searchInput = useRef(null);
  const commentRequest = useRef(0);
  const albumLoadMoreSentinel = useRef(null);
  const pendingPhotoWrapId = useRef(null);
  const chatRequest = useRef(0);
  const chatEndRef = useRef(null);
  const chatMessagesRef = useRef([]);

  const loadViewData = useCallback(async (view, query, page) => {
    setError("");
    setLoading(true);
    try {
      if (view === "overview") {
        const [library, albumData, overview, recentActivity, connectionData] = await Promise.all([
          api("/api/media?page=1&limit=6"),
          api("/api/albums"),
          api("/api/privacy/overview"),
          api("/api/privacy/access-history"),
          api("/api/connections")
        ]);
        setMedia(library.media);
        setMediaTotal(library.total);
        setAlbums(albumData);
        setPrivacyOverview(overview.overview);
        setActivity(recentActivity.events.slice(0, 5));
        setContacts(connectionData.connections);
      } else if (view === "library") {
        const params = new URLSearchParams({ page: String(page), limit: "24" });
        if (query) params.set("search", query);
        const library = await api(`/api/media?${params}`);
        setMedia(library.media);
        setMediaTotal(library.total);
        setMediaPage(library.page);
        setMediaPages(Math.max(1, library.pages));
      } else if (view === "search") {
        const result = await api(`/api/search?q=${encodeURIComponent(query)}`);
        setSearchResults(result);
      } else if (view === "albums" || view === "shared") {
        setAlbums(await api("/api/albums"));
      } else if (view === "contacts") {
        const [connectionData, pendingData, sentData] = await Promise.all([
          api("/api/connections"),
          api("/api/connections/pending"),
          api("/api/connections/sent")
        ]);
        setContacts(connectionData.connections);
        setPendingInvitations(pendingData.invitations);
        setSentInvitations(sentData.invitations);
      } else if (view === "conversations") {
        const [result, history] = await Promise.all([
          api("/api/conversations"),
          api("/api/calls/history")
        ]);
        setConversationContacts(result.conversations);
        setCallHistory(history.calls);
      } else if (view === "notifications") {
        const result = await api("/api/notifications");
        setNotifications(result.notifications);
      } else if (view === "photo-wraps") {
        const result = await api("/api/photo-wraps");
        setPhotoWraps(result.wraps);
        const targetWrap = result.wraps.find(wrap => wrap.id === pendingPhotoWrapId.current)
          || result.wraps.find(wrap => !wrap.seenAt);
        pendingPhotoWrapId.current = null;
        if (targetWrap) {
          setActivePhotoWrap(targetWrap);
          if (!targetWrap.seenAt) {
            const seen = await api(`/api/photo-wraps/${targetWrap.id}/seen`, { method: "PATCH", body: "{}" });
            setPhotoWraps(current => current.map(wrap => wrap.id === targetWrap.id ? { ...wrap, seenAt: seen.wrap.seenAt } : wrap));
            setActivePhotoWrap(current => current?.id === targetWrap.id ? { ...current, seenAt: seen.wrap.seenAt } : current);
          }
        }
      } else if (view === "privacy") {
        const [overview, history, consent, profile] = await Promise.all([
          api("/api/privacy/overview"),
          api("/api/privacy/access-history"),
          api("/api/privacy/permissions"),
          api("/api/users/me")
        ]);
        setPrivacyOverview(overview.overview);
        setActivity(history.events);
        setPermissions(consent.permissions);
        setEmailPreferences(profile.emailPreferences || { activityDigest: false, inactivityReminder: false });
      } else if (view === "trash") {
        const result = await api("/api/media/trash");
        setTrash(result.media);
      }
    } catch (reason) {
      setError(reason.message);
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshNotifications = useCallback(async () => {
    try {
      const result = await api("/api/notifications");
      setNotifications(result.notifications);
      setNotificationError("");
    } catch (reason) {
      setNotificationError(reason.message);
    }
  }, []);

  const handleCallHistory = useCallback(calls => setCallHistory(calls), []);

  useEffect(() => {
    const handleHashChange = () => setActiveView(dashboardViewFromHash(window.location.hash));
    window.addEventListener("hashchange", handleHashChange);
    window.addEventListener("popstate", handleHashChange);
    return () => {
      window.removeEventListener("hashchange", handleHashChange);
      window.removeEventListener("popstate", handleHashChange);
    };
  }, []);

  useEffect(() => {
    if (!mobileNavOpen) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const closeOnEscape = event => {
      if (event.key === "Escape") setMobileNavOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [mobileNavOpen]);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearchTerm(searchText.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [searchText]);

  useEffect(() => {
    if (!profilePhotoPreview.startsWith("blob:")) return undefined;
    return () => URL.revokeObjectURL(profilePhotoPreview);
  }, [profilePhotoPreview]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) void loadViewData(activeView, searchTerm, mediaPage);
    });
    return () => { active = false; };
  }, [activeView, searchTerm, mediaPage, loadViewData]);

  useEffect(() => {
    queueMicrotask(() => void refreshNotifications());
    const timer = window.setInterval(() => void refreshNotifications(), 15_000);
    const handleVisibility = () => {
      if (document.visibilityState === "visible") void refreshNotifications();
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [refreshNotifications]);

  function updateChatDraft(value) {
    setChatText(value);
    const recipientId = activeConversationContact?.id;
    if (!recipientId) return;
    try {
      if (value) window.localStorage.setItem(`gallerio-chat-draft-${recipientId}`, value);
      else window.localStorage.removeItem(`gallerio-chat-draft-${recipientId}`);
    } catch {
      // Draft storage can be unavailable in private browsing or restricted storage contexts.
    }
  }

  useEffect(() => {
    let active = true;
    const flushQueuedChats = async () => {
      if (!navigator.onLine) return;
      for (let index = 0; index < window.localStorage.length; index += 1) {
        const key = window.localStorage.key(index);
        if (!key?.startsWith("gallerio-queued-chat-")) continue;
        const recipientId = key.slice("gallerio-queued-chat-".length);
        let queued;
        try { queued = JSON.parse(window.localStorage.getItem(key) || "[]"); } catch { queued = []; }
        if (!queued.length) continue;
        const remaining = [];
        for (const item of queued) {
          try {
            await api(`/api/conversations/${recipientId}/messages`, {
              method: "POST",
              body: JSON.stringify({
                text: item.text,
                ...(item.assetId ? { assetId: item.assetId, ...(item.albumId ? { albumId: item.albumId } : {}) } : {})
              })
            });
          } catch {
            remaining.push(item);
            break;
          }
        }
        if (!active) return;
        if (remaining.length) window.localStorage.setItem(key, JSON.stringify(remaining));
        else window.localStorage.removeItem(key);
        if (!remaining.length) setSuccess("Your saved conversations were sent.");
        await refreshNotifications();
      }
    };
    void flushQueuedChats();
    window.addEventListener("online", flushQueuedChats);
    return () => {
      active = false;
      window.removeEventListener("online", flushQueuedChats);
    };
  }, [refreshNotifications]);

  useEffect(() => {
    if (activeView !== "conversations" || !activeConversationContact) return undefined;
    let active = true;
    let initialLoad = true;
    const refresh = async () => {
      try {
        const latestMessageId = chatMessagesRef.current[chatMessagesRef.current.length - 1]?.id;
        const cursor = latestMessageId ? `?afterId=${encodeURIComponent(latestMessageId)}` : "";
        const result = await api(`/api/conversations/${activeConversationContact.userId}/messages${cursor}`);
        if (!active) return;
        setConversationId(result.conversation?.id || null);
        if (initialLoad) {
          setChatMessages(result.messages);
          initialLoad = false;
          setChatLoading(false);
        } else if (result.messages.length) {
          setChatMessages(current => {
            const existing = new Set(current.map(item => item.id));
            return [...current, ...result.messages.filter(item => !existing.has(item.id))];
          });
        }
      } catch (reason) {
        if (active) setError(reason.message);
      } finally {
        if (active && initialLoad) setChatLoading(false);
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 5000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [activeView, activeConversationContact]);

  useEffect(() => {
    chatMessagesRef.current = chatMessages;
  }, [chatMessages]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [chatMessages]);

  useEffect(() => {
    if (!pendingInviteToken) return;
    let active = true;
    api("/api/connections/accept-token", {
      method: "POST",
      body: JSON.stringify({ token: pendingInviteToken })
    }).then(() => {
      if (!active) return;
      setSuccess("Invitation accepted. You are now a trusted contact.");
      onInvitationHandled?.();
      void loadViewData("contacts", "", 1);
    }).catch(reason => {
      if (active) setError(reason.message);
    });
    return () => { active = false; };
  }, [pendingInviteToken, onInvitationHandled, loadViewData]);

  const ownAlbumIds = useMemo(() => new Set(albums.owned.map(album => album.id)), [albums.owned]);
  const filteredAlbums = useMemo(() => {
    const all = activeView === "shared" ? albums.shared : albums.owned;
    const query = searchText.trim().toLowerCase();
    return query ? all.filter(album => `${album.name} ${album.description || ""}`.toLowerCase().includes(query)) : all;
  }, [activeView, albums, searchText]);
  const unreadCount = notifications.filter(item => !item.readAt).length;
  const storageUsed = Math.max(0, Number(user.storageUsed) || 0);
  const storageQuota = Math.max(0, Number(user.storageQuota) || 0);
  const storagePercent = storageQuota ? Math.min(100, Math.round((storageUsed / storageQuota) * 100)) : 0;
  const name = user.displayName || "there";
  const activeTitle = activeView === "search" ? "Search results" : navigation.find(item => item.id === activeView)?.label || "Overview";

  function navigate(view) {
    setError("");
    setSuccess("");
    setMobileNavOpen(false);
    setProfileOpen(false);
    setModal("");
    setSelectedAsset(null);
    setImageEditorAsset(null);
    setAlbumDetail(null);
    setPageToFirst();
    setActiveView(view);
    window.history.pushState({}, "", `#${view}`);
  }

  function setPageToFirst() {
    setMediaPage(1);
  }

  async function reloadCurrent({ refreshUser = false } = {}) {
    await loadViewData(activeView, searchTerm, mediaPage);
    if (refreshUser) await onUserUpdated?.();
    await refreshNotifications();
  }

  async function selectPhoto(asset, owned = activeView === "library" || activeView === "overview") {
    const assetId = asset.id || asset.assetId;
    const requestId = ++commentRequest.current;
    setSelectedAsset({ ...asset, id: assetId, owned });
    setReaction(null);
    setComments([]);
    setError("");
    try {
      const [details, likes] = await Promise.all([
        api(`/api/media/${assetId}/details`),
        api(`/api/media/${assetId}/likes`)
      ]);
      if (requestId === commentRequest.current) setReaction(likes);
      setSelectedAsset(current => current?.id === details.id ? { ...current, ...details } : current);
      if (asset.albumId) {
        const result = await api(`/api/albums/${asset.albumId}/comments?assetId=${encodeURIComponent(assetId)}`);
        if (requestId === commentRequest.current) setComments(result.comments);
      }
    } catch (reason) {
      setError(reason.message);
    }
  }

  async function toggleLike() {
    if (!selectedAsset || !reaction) return;
    try {
      const result = await api(`/api/media/${selectedAsset.id}/like`, {
        method: reaction.liked ? "DELETE" : "PUT"
      });
      setReaction(result);
    } catch (reason) {
      setError(reason.message);
    }
  }

  async function openConversation(contact, contextPhoto = null) {
    chatRequest.current += 1;
    setActiveConversationContact(contact);
    setPendingChatPhoto(contextPhoto);
    setConversationId(null);
    chatMessagesRef.current = [];
    setChatMessages([]);
    try {
      setChatText(window.localStorage.getItem(`gallerio-chat-draft-${contact.id}`) || "");
    } catch {
      setChatText("");
    }
    setChatAttachment(null);
    setShowContactDetails(false);
    setContactDetails(null);
    setContactDetailsLoading(false);
    setChatLoading(true);
    navigate("conversations");
  }

  async function toggleContactDetails() {
    if (showContactDetails) {
      setShowContactDetails(false);
      return;
    }
    if (!activeConversationContact) return;
    setShowContactDetails(true);
    if (contactDetails?.contact?.userId === activeConversationContact.userId) return;

    const requestId = chatRequest.current;
    setContactDetailsLoading(true);
    try {
      const result = await api(`/api/conversations/${activeConversationContact.userId}/context`);
      if (requestId === chatRequest.current) setContactDetails(result);
    } catch (reason) {
      if (requestId === chatRequest.current) setError(reason.message);
    } finally {
      if (requestId === chatRequest.current) setContactDetailsLoading(false);
    }
  }

  async function openChatFromPhoto() {
    if (!selectedAsset) return;
    const photo = { ...selectedAsset };
    setSelectedAsset(null);
    setPendingChatPhoto(photo);
    if (photo.ownerId && String(photo.ownerId) !== String(user.id)) {
      let contact = [...contacts, ...conversationContacts].find(item => String(item.userId) === String(photo.ownerId));
      if (!contact) {
        try {
          const result = await api("/api/conversations");
          setConversationContacts(result.conversations);
          contact = result.conversations.find(item => String(item.userId) === String(photo.ownerId));
        } catch (reason) {
          setError(reason.message);
          navigate("conversations");
          return;
        }
      }
      if (contact) {
        await openConversation(contact, photo);
        return;
      }
    }
    setActiveConversationContact(null);
    setConversationId(null);
    chatMessagesRef.current = [];
    setChatMessages([]);
    setChatText("");
    setShowContactDetails(false);
    setContactDetails(null);
    setContactDetailsLoading(false);
    navigate("conversations");
  }

  async function sendChatMessage(event) {
    event.preventDefault();
    if (!activeConversationContact || (!chatText.trim() && !chatAttachment) || chatSending) return;
    const recipientId = activeConversationContact.userId;
    const requestId = chatRequest.current;
    setChatSending(true);
    try {
      const body = chatAttachment ? new FormData() : null;
      if (body) {
        body.append("text", chatText.trim());
        body.append("attachment", chatAttachment);
        if (pendingChatPhoto) body.append("assetId", pendingChatPhoto.id);
        if (pendingChatPhoto?.albumId) body.append("albumId", pendingChatPhoto.albumId);
      }
      const result = await api(`/api/conversations/${recipientId}/messages`, {
        method: "POST",
        body: body || JSON.stringify({
          text: chatText.trim(),
          ...(pendingChatPhoto ? {
            assetId: pendingChatPhoto.id,
            ...(pendingChatPhoto.albumId ? { albumId: pendingChatPhoto.albumId } : {})
          } : {})
        })
      });
      if (requestId === chatRequest.current) {
        setConversationId(result.conversation.id);
        const nextMessages = [...chatMessagesRef.current, result.message];
        chatMessagesRef.current = nextMessages;
        setChatMessages(nextMessages);
        setChatText("");
        try {
          window.localStorage.removeItem(`gallerio-chat-draft-${activeConversationContact.id}`);
        } catch {
          // Draft storage can be unavailable in restricted browsing contexts.
        }
        setChatAttachment(null);
        setPendingChatPhoto(null);
        setConversationContacts(current => current.map(contact => (
          contact.userId === recipientId
            ? {
              ...contact,
              conversationId: result.conversation.id,
              lastMessage: result.message.text,
              lastContextTitle: result.message.context?.title || "",
              lastMessageAt: result.conversation.lastMessageAt
            }
            : contact
        )).sort((first, second) => {
          if (!first.lastMessageAt && !second.lastMessageAt) return first.displayName.localeCompare(second.displayName);
          if (!first.lastMessageAt) return 1;
          if (!second.lastMessageAt) return -1;
          return new Date(second.lastMessageAt).getTime() - new Date(first.lastMessageAt).getTime();
        }));
      }
    } catch (reason) {
      if (!chatAttachment) {
        const queued = JSON.parse(window.localStorage.getItem(queuedChatKey(recipientId)) || "[]");
        queued.push({
          text: chatText.trim(),
          assetId: pendingChatPhoto?.id || null,
          albumId: pendingChatPhoto?.albumId || null,
          queuedAt: new Date().toISOString()
        });
        window.localStorage.setItem(queuedChatKey(recipientId), JSON.stringify(queued));
        setError("You are offline. Your message was saved and will send automatically when the connection returns.");
      } else {
        setError(reason.message);
      }
    } finally {
      setChatSending(false);
    }
  }

  async function deleteComment(comment) {
    if (!selectedAsset?.albumId || !window.confirm("Delete this comment?")) return;
    try {
      await api(`/api/albums/${selectedAsset.albumId}/comments/${comment.id}`, { method: "DELETE" });
      setComments(current => current.filter(item => item.id !== comment.id));
    } catch (reason) {
      setError(reason.message);
    }
  }

  async function uploadFiles(files, albumId) {
    const selectedFiles = Array.from(files || []);
    if (!selectedFiles.length) return;
    if (selectedFiles.length > 20) {
      setError("Choose no more than 20 photographs at a time.");
      return;
    }
    const invalid = selectedFiles.find(file => !allowedTypes.has(file.type) || file.size > maxUploadBytes);
    if (invalid) {
      setError(!allowedTypes.has(invalid.type)
        ? `${invalid.name} is not a supported image. Choose JPEG, PNG, or WebP.`
        : `${invalid.name} is larger than the 25 MB per-photo limit.`);
      return;
    }

    const form = new FormData();
    selectedFiles.forEach(file => form.append("files", file));
    if (albumId) form.append("albumId", albumId);
    setError("");
    setSuccess("");
    setUploadState({ count: selectedFiles.length, progress: 0 });
    try {
      const result = await uploadWithProgress("/api/media/upload", form, progress => {
        setUploadState(current => current ? { ...current, progress } : current);
      });
      setUploadState(current => current ? { ...current, progress: 100 } : current);
      const failedCount = result.failures?.length || 0;
      setSuccess(failedCount
        ? `${result.media.length} photograph(s) uploaded; ${failedCount} could not be uploaded.`
        : `${result.media.length} photograph(s) uploaded successfully.`);
      await reloadCurrent({ refreshUser: true });
      if (albumId) await openAlbum(albumDetail.album);
      window.setTimeout(() => setUploadState(null), 900);
    } catch (reason) {
      setUploadState(null);
      setError(reason.message);
    } finally {
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  async function createAlbum(event) {
    event.preventDefault();
    try {
      await api("/api/albums", {
        method: "POST",
        body: JSON.stringify(albumForm)
      });
      setModal("");
      setAlbumForm({ name: "", description: "", type: "private" });
      navigate("albums");
      if (activeView === "albums") await loadViewData("albums", "", 1);
      setSuccess("Album created.");
    } catch (reason) {
      setError(reason.message);
    }
  }

  async function loadAlbumCoverOptions() {
    try {
      const result = await api("/api/media?page=1&limit=48");
      setAlbumCoverOptions(result.media || []);
    } catch (reason) {
      setAlbumCoverOptions([]);
      setError(reason.message);
    }
  }

  function chooseRandomAlbumCover() {
    if (!albumCoverOptions.length) return;
    const randomIndex = Math.floor(Math.random() * albumCoverOptions.length);
    setAlbumForm(current => ({ ...current, coverPhotoId: albumCoverOptions[randomIndex].id }));
  }

  function openCreateAlbum() {
    setAlbumForm({ name: "", description: "", type: "private", coverPhotoId: null });
    setModal("create-album");
    void loadAlbumCoverOptions();
  }

  async function openAlbum(album, isOwned = ownAlbumIds.has(album.id)) {
    setAlbumDetail({ album, items: [], members: [], owned: isOwned, loading: true, loadingMore: false, page: 1, pages: 1, total: 0 });
    setError("");
    try {
      const detail = await api(`/api/albums/${album.id}?page=1&limit=24`);
      const members = isOwned ? await api(`/api/albums/${album.id}/members`) : { members: [] };
      if (isOwned) {
        try {
          const connectionData = await api("/api/connections");
          setContacts(connectionData.connections);
        } catch {
          // Album details remain usable even if trusted contacts are temporarily unavailable.
        }
      }
      setAlbumDetail({
        album: detail.album,
        items: detail.items,
        members: members.members,
        owned: isOwned,
        permissions: album.permissions || {},
        page: detail.page,
        pages: detail.pages,
        total: detail.total,
        loadingMore: false
      });
    } catch (reason) {
      setAlbumDetail(null);
      setError(reason.message);
    }
  }

  const loadMoreAlbumItems = useCallback(async () => {
    if (!albumDetail || albumDetail.loadingMore || albumDetail.page >= albumDetail.pages) return;
    const albumId = albumDetail.album.id;
    const nextPage = albumDetail.page + 1;
    setAlbumDetail(current => current ? { ...current, loadingMore: true } : current);
    try {
      const result = await api(`/api/albums/${albumId}?page=${nextPage}&limit=24`);
      setAlbumDetail(current => {
        if (!current || current.album.id !== albumId) return current;
        const existingIds = new Set(current.items.map(item => item.id));
        return {
          ...current,
          items: [...current.items, ...result.items.filter(item => !existingIds.has(item.id))],
          page: result.page,
          pages: result.pages,
          total: result.total,
          loadingMore: false
        };
      });
    } catch (reason) {
      setError(reason.message);
      setAlbumDetail(current => current ? { ...current, loadingMore: false } : current);
    }
  }, [albumDetail]);

  useEffect(() => {
    if (!albumDetail || albumDetail.loading || albumDetail.loadingMore || albumDetail.page >= albumDetail.pages) return undefined;
    const sentinel = albumLoadMoreSentinel.current;
    if (!sentinel || typeof IntersectionObserver === "undefined") return undefined;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) void loadMoreAlbumItems();
    }, { rootMargin: "240px 0px" });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [albumDetail, loadMoreAlbumItems]);

  async function removePhotoFromAlbum(asset) {
    if (!asset.albumId || !asset.albumItemId || !asset.albumOwner) return;
    if (!window.confirm(`Remove “${asset.originalName}” from this album? The original will stay in its owner’s library.`)) return;
    try {
      await api(`/api/albums/${asset.albumId}/items/${asset.albumItemId}`, { method: "DELETE" });
      setSelectedAsset(null);
      setAlbumDetail(current => {
        if (current?.album.id !== asset.albumId) return current;
        const total = Math.max(0, current.total - 1);
        return {
          ...current,
          items: current.items.filter(item => item.id !== asset.albumItemId),
          total,
          pages: Math.max(1, Math.ceil(total / 24))
        };
      });
      setSuccess("Photograph removed from the album. The owner’s library copy was not deleted.");
    } catch (reason) {
      setError(reason.message);
    }
  }

  async function saveAlbum(event) {
    event.preventDefault();
    if (!albumDetail?.album) return;
    try {
      const result = await api(`/api/albums/${albumDetail.album.id}`, {
        method: "PATCH",
        body: JSON.stringify(albumForm)
      });
      setAlbumDetail(current => ({ ...current, album: result.album }));
      setModal("");
      setSuccess("Album details saved.");
      await loadViewData(activeView, searchTerm, mediaPage);
    } catch (reason) {
      setError(reason.message);
    }
  }

  async function deleteAlbum() {
    if (!albumDetail?.album || !window.confirm(`Permanently delete the album “${albumDetail.album.name}”? Its photographs will remain in your library.`)) return;
    try {
      await api(`/api/albums/${albumDetail.album.id}`, { method: "DELETE" });
      setAlbumDetail(null);
      setSuccess("Album deleted.");
      await reloadCurrent();
    } catch (reason) {
      setError(reason.message);
    }
  }

  async function shareAlbum(event) {
    event.preventDefault();
    if (!albumDetail?.album) return;
    const body = {
      userId: shareForm.userId,
      role: shareForm.role,
      permissions: {
        view: shareForm.view,
        upload: shareForm.upload,
        download: shareForm.download,
        comment: shareForm.comment
      },
      ...(shareForm.expiresAt ? { expiresAt: new Date(shareForm.expiresAt).toISOString() } : {})
    };
    try {
      await api(`/api/albums/${albumDetail.album.id}/share`, { method: "POST", body: JSON.stringify(body) });
      const result = await api(`/api/albums/${albumDetail.album.id}/members`);
      setAlbumDetail(current => ({ ...current, members: result.members }));
      setModal("");
      setSuccess("Album access granted.");
      await refreshNotifications();
    } catch (reason) {
      setError(reason.message);
    }
  }

  async function updateMember(member, permissions, role = member.role) {
    try {
      await api(`/api/albums/${albumDetail.album.id}/members/${member.id}`, {
        method: "PATCH",
        body: JSON.stringify({ permissions, role })
      });
      await openAlbum(albumDetail.album, true);
      setSuccess("Member permissions updated.");
    } catch (reason) {
      setError(reason.message);
    }
  }

  async function revokeMember(member) {
    if (!window.confirm(`Revoke ${member.displayName}'s access to this album?`)) return;
    try {
      await api(`/api/albums/${albumDetail.album.id}/members/${member.id}`, { method: "DELETE" });
      await openAlbum(albumDetail.album, true);
      setSuccess("Album access revoked.");
    } catch (reason) {
      setError(reason.message);
    }
  }

  async function leaveAlbum(album) {
    if (!window.confirm(`Leave “${album.name}”? You will lose access to its photographs.`)) return;
    try {
      await api(`/api/albums/${album.id}/leave`, { method: "DELETE" });
      setAlbumDetail(null);
      setSuccess("You left the shared album.");
      await loadViewData("shared", searchTerm, mediaPage);
    } catch (reason) {
      setError(reason.message);
    }
  }

  async function sendContactInvitation(event) {
    event.preventDefault();
    try {
      await api("/api/connections/invite", {
        method: "POST",
        body: JSON.stringify({ email: contactEmail.trim() })
      });
      setContactEmail("");
      setSuccess("Invitation email sent. It expires in 7 days.");
      await loadViewData("contacts", searchTerm, mediaPage);
    } catch (reason) {
      setError(reason.message);
    }
  }

  async function sendSearchInvitation(email) {
    try {
      await api("/api/connections/invite", { method: "POST", body: JSON.stringify({ email }) });
      setSuccess("Invitation email sent.");
      await loadViewData("contacts", "", 1);
    } catch (reason) {
      setError(reason.message);
    }
  }

  async function acceptContactInvitation(invitation) {
    try {
      await api(`/api/connections/${invitation.id}/accept`, { method: "POST", body: "{}" });
      setSuccess("Trusted-contact invitation accepted.");
      await loadViewData("contacts", searchTerm, mediaPage);
    } catch (reason) {
      setError(reason.message);
    }
  }

  async function declineContactInvitation(invitation) {
    try {
      await api(`/api/connections/${invitation.id}/decline`, { method: "POST", body: "{}" });
      await loadViewData("contacts", searchTerm, mediaPage);
    } catch (reason) {
      setError(reason.message);
    }
  }

  async function cancelContactInvitation(invitation) {
    if (!window.confirm(`Cancel the invitation to ${invitation.recipientEmail}?`)) return;
    try {
      await api(`/api/connections/invitations/${invitation.id}`, { method: "DELETE" });
      await loadViewData("contacts", searchTerm, mediaPage);
    } catch (reason) {
      setError(reason.message);
    }
  }

  async function removeContact(contact, blocked = false) {
    const action = blocked ? "Block" : "Remove";
    if (!window.confirm(`${action} ${contact.displayName} as a trusted contact?`)) return;
    try {
      await api(`/api/connections/${contact.id}${blocked ? "/block" : ""}`, {
        method: blocked ? "POST" : "DELETE",
        ...(blocked ? { body: "{}" } : {})
      });
      setSuccess(blocked ? "Contact blocked." : "Contact removed.");
      await loadViewData("contacts", searchTerm, mediaPage);
    } catch (reason) {
      setError(reason.message);
    }
  }

  async function markNotificationRead(notification) {
    if (notification.readAt) return;
    try {
      const result = await api(`/api/notifications/${notification.id}/read`, { method: "PATCH", body: "{}" });
      setNotifications(current => current.map(item => item.id === notification.id ? { ...item, readAt: result.notification.readAt } : item));
    } catch (reason) {
      setError(reason.message);
    }
  }

  async function markAllNotificationsRead() {
    const unread = notifications.filter(item => !item.readAt);
    try {
      await Promise.all(unread.map(item => api(`/api/notifications/${item.id}/read`, { method: "PATCH", body: "{}" })));
      await refreshNotifications();
      setSuccess("All notifications marked as read.");
    } catch (reason) {
      setError(reason.message);
    }
  }

  async function handleNotification(notification) {
    await markNotificationRead(notification);
    if (notification.resourceType === "Album") navigate("shared");
    else if (notification.resourceType === "Connection") navigate("contacts");
    else if (notification.resourceType === "Circle" || notification.resourceType === "CircleMoment" || notification.resourceType === "CircleMomentReply") navigate("circles");
    else if (notification.resourceType === "PhotoWrap" && notification.resourceId) {
      pendingPhotoWrapId.current = notification.resourceId;
      navigate("photo-wraps");
    }
  }

  async function restorePhoto(asset) {
    try {
      await api(`/api/media/${asset.id}/restore`, { method: "POST", body: "{}" });
      setSuccess(`${asset.originalName} restored.`);
      await loadViewData("trash", searchTerm, mediaPage);
      await onUserUpdated?.();
    } catch (reason) {
      setError(reason.message);
    }
  }

  async function permanentlyDeletePhoto(asset) {
    if (!window.confirm(`Permanently delete “${asset.originalName}”? This cannot be undone.`)) return;
    try {
      await api(`/api/media/${asset.id}/permanent`, { method: "DELETE" });
      setSuccess(`${asset.originalName} permanently deleted.`);
      await loadViewData("trash", searchTerm, mediaPage);
      await onUserUpdated?.();
    } catch (reason) {
      setError(reason.message);
    }
  }

  async function movePhotoToTrash(asset) {
    if (!window.confirm(`Move “${asset.originalName}” to Recently Deleted? It will be permanently removed after 30 days.`)) return;
    try {
      await api(`/api/media/${asset.id}`, { method: "DELETE" });
      setSelectedAsset(null);
      if (asset.albumId) {
        setAlbumDetail(current => {
          if (current?.album.id !== asset.albumId) return current;
          const total = Math.max(0, current.total - 1);
          return {
            ...current,
            items: current.items.filter(item => item.assetId !== asset.id),
            total,
            pages: Math.max(1, Math.ceil(total / 24))
          };
        });
      }
      setSuccess("Photograph moved to Recently Deleted.");
      await reloadCurrent({ refreshUser: true });
    } catch (reason) {
      setError(reason.message);
    }
  }

  async function saveProfile(event) {
    event.preventDefault();
    try {
      await api("/api/users/me", {
        method: "PATCH",
        body: JSON.stringify({ displayName: displayName.trim() })
      });
      if (profilePhotoFile) {
        const formData = new FormData();
        formData.append("file", profilePhotoFile);
        setUploadState({ count: 1, progress: 0 });
        const uploaded = await uploadWithProgress("/api/media/profile-photo", formData, progress => {
          setUploadState(current => current ? { ...current, progress } : current);
        });
        if (!uploaded.profilePhotoId) throw new Error("The profile photograph could not be saved.");
        setUploadState(null);
      } else if (removeProfilePhoto) {
        await api("/api/users/me", {
          method: "PATCH",
          body: JSON.stringify({ profilePhotoId: null })
        });
      }
      setModal("");
      setSuccess("Profile updated.");
      setProfilePhotoFile(null);
      setProfilePhotoPreview("");
      setRemoveProfilePhoto(false);
      await onUserUpdated?.();
    } catch (reason) {
      setError(reason.message);
    } finally {
      setUploadState(null);
    }
  }

  function openProfileDialog() {
    setDisplayName(user.displayName || "");
    setProfilePhotoFile(null);
    setProfilePhotoPreview("");
    setRemoveProfilePhoto(false);
    setModal("profile");
    setProfileOpen(false);
  }

  function chooseProfilePhoto(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!allowedTypes.has(file.type)) {
      setError("Choose a JPEG, PNG, or WebP profile photograph.");
      return;
    }
    if (file.size > maxUploadBytes) {
      setError("The profile photograph must be 25 MB or smaller.");
      return;
    }
    setError("");
    setProfilePhotoFile(file);
    setProfilePhotoPreview(URL.createObjectURL(file));
    setRemoveProfilePhoto(false);
  }

  async function updateEmailPreference(key, enabled) {
    try {
      const result = await api("/api/users/me", {
        method: "PATCH",
        body: JSON.stringify({ emailPreferences: { [key]: enabled } })
      });
      setEmailPreferences(result.emailPreferences);
      setSuccess("Email reminder preferences updated.");
    } catch (reason) {
      setError(reason.message);
    }
  }

  async function updateMfa(enabled) {
    try {
      const result = await api("/api/auth/mfa", { method: "PUT", body: JSON.stringify({ enabled }) });
      setMfaEnabled(result.enabled);
      onUserUpdated?.({ ...user, mfaEnabled: result.enabled });
      setSuccess(result.enabled ? "Email MFA enabled." : "Email MFA disabled.");
    } catch (reason) {
      setError(reason.message);
    }
  }

  async function openPhotoWrap(wrap) {
    setActivePhotoWrap(wrap);
    if (wrap.seenAt) return;
    try {
      const result = await api(`/api/photo-wraps/${wrap.id}/seen`, { method: "PATCH", body: "{}" });
      setPhotoWraps(current => current.map(item => item.id === wrap.id ? { ...item, seenAt: result.wrap.seenAt } : item));
      setActivePhotoWrap(current => current?.id === wrap.id ? { ...current, seenAt: result.wrap.seenAt } : current);
    } catch (reason) {
      setError(reason.message);
    }
  }

  async function revokeConsent(permission) {
    if (!window.confirm("Revoke this album sharing permission?")) return;
    try {
      if (!permission.memberId) throw new Error("The access grant is no longer active.");
      await api("/api/privacy/revoke-access", {
        method: "POST",
        body: JSON.stringify({ memberId: permission.memberId })
      });
      setSuccess("Album access revoked.");
      await loadViewData("privacy", searchTerm, mediaPage);
    } catch (reason) {
      setError(reason.message);
    }
  }

  async function logout() {
    try {
      await api("/api/auth/logout", { method: "POST", body: "{}" });
      await onLogout();
    } catch (reason) {
      setError(reason.message);
    }
  }

  async function completeOnboardingTour() {
    if (tourStep === null || tourSaving) return;
    setTourSaving(true);
    try {
      await api("/api/users/me/onboarding-tour/complete", { method: "POST", body: "{}" });
      setTourStep(null);
      await onUserUpdated?.();
    } catch (reason) {
      setError(reason.message);
    } finally {
      setTourSaving(false);
    }
  }

  function advanceOnboardingTour() {
    if (tourStep === onboardingSteps.length - 1) {
      void completeOnboardingTour();
    } else {
      setTourStep(current => current === null ? 0 : current + 1);
    }
  }

  const filteredOwnedAlbums = activeView === "albums" ? filteredAlbums : albums.owned;
  const currentHeading = activeView === "overview" ? deviceGreeting(name) : activeTitle;
  const photoGrid = <PhotoGrid items={media} onSelect={asset => void selectPhoto(asset, asset.owned ?? (activeView === "library" || activeView === "overview"))} emptyText={searchTerm ? "No photographs match your search." : "Your library is ready. Upload your first photograph to begin."} />;

  return <div className={`dashboard-shell user-shell${mobileNavOpen ? " mobile-menu-open" : ""}`}>
    {mobileNavOpen && <button className="mobile-menu-backdrop" type="button" aria-label="Dismiss navigation overlay" onClick={() => setMobileNavOpen(false)} />}
    <aside className={`sidebar${mobileNavOpen ? " is-open" : ""}`} id="user-sidebar">
      <div>
        <div className="brand"><div className="brand-icon"><img src="/favicon-96x96.png" alt="" /></div><div><strong>Gallerio</strong><small>Private memory vault</small></div></div>
        <nav aria-label="Main navigation">
          {navigation.map(item => <button
            type="button"
            className={activeView === item.id ? "active" : ""}
            key={item.id}
            onClick={() => navigate(item.id)}
          >
            <span className="material-symbols-outlined">{item.icon}</span>{item.label}
            {item.id === "notifications" && unreadCount > 0 && <span className="nav-count">{unreadCount}</span>}
          </button>)}
        </nav>
      </div>
      <div className="storage-summary">
        <div><span>Vault storage</span><strong>{storagePercent}%</strong></div>
        <div className="progress"><span style={{ width: `${storagePercent}%` }} /></div>
        <small>{formatBytes(storageUsed)} of {formatBytes(storageQuota)}</small>
      </div>
    </aside>

    <div className="workspace">
      <header className="topbar">
        <button className="mobile-menu-toggle" type="button" aria-label={mobileNavOpen ? "Close navigation menu" : "Open navigation menu"} aria-expanded={mobileNavOpen} aria-controls="user-sidebar" onClick={() => setMobileNavOpen(value => !value)}>
          <span className="material-symbols-outlined">{mobileNavOpen ? "close" : "menu"}</span>
        </button>
        <div className="mobile-brand"><img src="/favicon-96x96.png" alt="" /><span>Gallerio</span></div>
        <form className="search" role="search" onSubmit={event => {
          event.preventDefault();
          setMediaPage(1);
          navigate("search");
          setSearchTerm(searchText.trim());
        }}>
          <span className="material-symbols-outlined">search</span>
          <input ref={searchInput} aria-label="Search photographs and albums" value={searchText} onChange={event => setSearchText(event.target.value)} placeholder="Search memories" />
          {searchText && <button type="button" aria-label="Clear search" onClick={() => { setSearchText(""); setSearchTerm(""); }}><span className="material-symbols-outlined">close</span></button>}
        </form>
        <div className="top-actions">
          <span className="privacy-pill"><span className="material-symbols-outlined">verified_user</span>Private vault</span>
          <button className="theme-toggle" type="button" aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`} title="Toggle theme" onClick={onToggleTheme}><span className="material-symbols-outlined">{theme === "dark" ? "light_mode" : "dark_mode"}</span></button>
          <button className="icon-button notification-trigger" type="button" aria-label={`${unreadCount} unread notifications`} onClick={() => navigate("notifications")}>
            <span className="material-symbols-outlined">notifications</span>{unreadCount > 0 && <span className="notification-dot" />}
          </button>
          <div className="profile-menu-wrap">
            <button className="profile-button" type="button" aria-label="Open profile menu" aria-expanded={profileOpen} onClick={() => setProfileOpen(value => !value)}><UserAvatar userId={user.id} profilePhotoId={user.profilePhotoId} name={name} /></button>
            {profileOpen && <div className="profile-popover">
              <div className="profile-identity"><UserAvatar userId={user.id} profilePhotoId={user.profilePhotoId} name={name} /><span><strong>{name}</strong><small>{user.email}</small></span></div>
              <button type="button" onClick={openProfileDialog}>Edit profile</button>
              <button type="button" onClick={() => { navigate("privacy"); setProfileOpen(false); }}>Privacy & activity</button>
              <button type="button" onClick={() => void logout()}>Sign out</button>
            </div>}
          </div>
        </div>
      </header>

      <main className="main-column">
        <section className="page-heading">
          <div><h1>{currentHeading}</h1><p>{activeView === "overview"
            ? <>Your memories belong to you. <strong>{mediaTotal}</strong> private photographs across <strong>{albums.owned.length}</strong> albums.</>
            : activeView === "search" ? `Results for “${searchTerm}”.`
              : activeView === "library" ? `${mediaTotal} private photographs in your library.`
              : activeView === "shared" ? "Albums and photographs trusted contacts have shared with you."
                : activeView === "conversations" ? "Continue private conversations with trusted contacts."
                : activeView === "trash" ? "Photographs stay recoverable for 30 days, then are permanently deleted. They continue to count toward storage until removed."
                  : activeView === "contacts" ? "Only trusted contacts can receive access to your albums."
                    : activeView === "privacy" ? "Review your sharing, privacy settings, and recent account activity."
                      : activeView === "notifications" ? `${unreadCount} unread notification${unreadCount === 1 ? "" : "s"}.`
                        : "Organize and manage your private photo collections."}</p></div>
          <div className="heading-actions">
            {activeView !== "trash" && <button className="primary-button" type="button" onClick={() => fileInput.current?.click()}><span className="material-symbols-outlined">add_photo_alternate</span>Upload photos</button>}
            {(activeView === "overview" || activeView === "albums") && <button className="secondary-button" type="button" onClick={openCreateAlbum}><span className="material-symbols-outlined">create_new_folder</span>Create album</button>}
            <input ref={fileInput} hidden type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={event => {
              const albumId = albumDetail?.album?.id;
              void uploadFiles(event.target.files, albumId);
            }} />
          </div>
        </section>

        {(authError || error) && <div className="form-error dashboard-alert" role="alert">{authError || error}<button type="button" aria-label="Dismiss error" onClick={() => authError ? onDismissAuthError?.() : setError("")}><span className="material-symbols-outlined">close</span></button></div>}
        {(authNotice || success) && <div className="form-success dashboard-alert" role="status">{authNotice || success}<button type="button" aria-label="Dismiss message" onClick={() => authNotice ? onDismissAuthNotice?.() : setSuccess("")}><span className="material-symbols-outlined">close</span></button></div>}
        {uploadState && <div className={`upload-progress${uploadState.progress >= 100 ? " upload-progress-complete" : ""}`} role="status">
          <span>{uploadState.progress >= 100 ? "Upload complete" : `Uploading ${uploadState.count} photograph(s)`}</span>
          <div className="upload-progress-actions"><strong>{uploadState.progress}%</strong>{uploadState.progress >= 100 && <button type="button" aria-label="Close upload status" onClick={() => setUploadState(null)}>×</button>}</div>
          <div className="progress"><span style={{ width: `${uploadState.progress}%` }} /></div>
        </div>}
        {notificationError && activeView === "notifications" && <div className="form-error dashboard-alert" role="alert">{notificationError}</div>}
        {loading && <div className="dashboard-loading" role="status">Loading {activeTitle.toLowerCase()}…</div>}

        {!loading && activeView === "overview" && <>
          <section className="overview-metrics">
            <article><span>Private photographs</span><strong>{mediaTotal}</strong><small>Only visible to you unless shared</small></article>
            <article><span>Your albums</span><strong>{albums.owned.length}</strong><small>{albums.shared.length} shared with you</small></article>
            <article><span>Active album shares</span><strong>{privacyOverview?.activeShares ?? 0}</strong><small>{privacyOverview?.sharedWithMe ?? 0} shared with you</small></article>
            <article><span>Vault used</span><strong>{storagePercent}%</strong><small>{formatBytes(storageUsed)} used</small></article>
          </section>
          <section className="gallery-section">
            <div className="section-heading"><div><h2>Recently uploaded</h2><span>Private until you share</span></div><button className="link-button" type="button" onClick={() => navigate("library")}>View full library</button></div>
            {media.length ? photoGrid : <EmptyState icon="photo_library" title="Your library is ready">Upload your first photograph to begin your private vault.</EmptyState>}
          </section>
          <section className="gallery-section">
            <div className="section-heading"><div><h2>My albums</h2><span>Organize your memories</span></div><button className="link-button" type="button" onClick={() => navigate("albums")}>Manage all albums</button></div>
            {albums.owned.length ? <AlbumGrid albums={albums.owned} onOpen={album => void openAlbum(album, true)} /> : <EmptyState icon="collections_bookmark" title="Create your first album">Group photographs into private collections and decide later if you want to share.</EmptyState>}
          </section>
          <section className="gallery-section">
            <div className="section-heading"><h2>Recent activity</h2><button className="link-button" type="button" onClick={() => navigate("privacy")}>View activity</button></div>
            <ActivityList events={activity.slice(0, 4)} />
          </section>
        </>}

        {!loading && activeView === "library" && <>
          <section className="gallery-section">
            <div className="section-heading"><div><h2>{searchTerm ? "Search results" : "All photographs"}</h2><span>{mediaTotal} item{mediaTotal === 1 ? "" : "s"}</span></div></div>
            {media.length ? photoGrid : <EmptyState icon="photo_library" title={searchTerm ? "No matching photographs" : "Your library is empty"}>{searchTerm ? "Try a different file name." : "Upload JPEG, PNG, or WebP images up to 25 MB each."}</EmptyState>}
            {mediaPages > 1 && <div className="pagination"><button type="button" className="secondary-button" disabled={mediaPage <= 1} onClick={() => setMediaPage(value => value - 1)}>Previous</button><span>Page {mediaPage} of {mediaPages}</span><button type="button" className="secondary-button" disabled={mediaPage >= mediaPages} onClick={() => setMediaPage(value => value + 1)}>Next</button></div>}
          </section>
        </>}

        {!loading && activeView === "search" && <>
          <section className="gallery-section">
            <div className="section-heading"><div><h2>People</h2><span>{searchResults.people?.length || 0} Gallerio result{searchResults.people?.length === 1 ? "" : "s"}</span></div></div>
            {searchResults.people?.length
              ? <div className="people-search-results">{searchResults.people.map(person => <article className="people-search-result" key={person.id}>
                <div><strong>{person.displayName}</strong><small>{person.email}</small></div>
                <button className="secondary-button" type="button" onClick={() => void sendSearchInvitation(person.email)}>Send invite</button>
              </article>)}</div>
              : <div className="empty-state compact"><p>No matching Gallerio people.</p></div>}
          </section>
          <section className="gallery-section">
            <div className="section-heading"><div><h2>Photographs</h2><span>{searchResults.media.length} authorized result{searchResults.media.length === 1 ? "" : "s"}</span></div></div>
            {searchResults.media.length
              ? <PhotoGrid items={searchResults.media} onSelect={asset => void selectPhoto(asset, asset.owned)} emptyText="No matching photographs." />
              : <EmptyState icon="search" title="No matching photographs">Try another file name or search term.</EmptyState>}
          </section>
          <section className="gallery-section">
            <div className="section-heading"><div><h2>Albums</h2><span>{searchResults.albums.length} result{searchResults.albums.length === 1 ? "" : "s"}</span></div></div>
            {searchResults.albums.length
              ? <AlbumGrid albums={searchResults.albums} onOpen={album => void openAlbum(album, album.owned)} />
              : <div className="empty-state compact"><p>No matching album names.</p></div>}
          </section>
        </>}

        {!loading && activeView === "albums" && <>
          <section className="gallery-section">
            <div className="section-heading"><div><h2>My albums</h2><span>{filteredOwnedAlbums.length} collection{filteredOwnedAlbums.length === 1 ? "" : "s"}</span></div></div>
            {filteredOwnedAlbums.length
              ? <AlbumGrid albums={filteredOwnedAlbums} onOpen={album => void openAlbum(album, true)} />
              : <EmptyState icon="collections_bookmark" title={searchText ? "No matching albums" : "No albums yet"}>Create an album to organize photographs and control how they are shared.</EmptyState>}
          </section>
        </>}

        {!loading && activeView === "shared" && <>
          <section className="gallery-section">
            <div className="section-heading"><div><h2>Shared with me</h2><span>{albums.shared.length} shared album{albums.shared.length === 1 ? "" : "s"}</span></div></div>
            {filteredAlbums.length
              ? <AlbumGrid albums={filteredAlbums} shared onOpen={album => void openAlbum(album, false)} />
              : <EmptyState icon="folder_shared" title="Nothing shared yet">When a trusted contact shares an album with you, it will appear here.</EmptyState>}
          </section>
        </>}

        {!loading && activeView === "circles" && <CirclesView
          user={user}
          invitationToken={pendingCircleInviteToken}
          onInvitationHandled={onCircleInvitationHandled}
        />}

        {!loading && activeView === "contacts" && <ContactsView
          email={contactEmail}
          setEmail={setContactEmail}
          onInvite={sendContactInvitation}
          contacts={contacts}
          pending={pendingInvitations}
          sent={sentInvitations}
          onAccept={acceptContactInvitation}
          onDecline={declineContactInvitation}
          onCancel={cancelContactInvitation}
          onRemove={removeContact}
        />}

        {!loading && activeView === "conversations" && <ConversationsView
          contacts={conversationContacts}
          callHistory={callHistory}
          currentUser={user}
          activeContact={activeConversationContact}
          conversationId={conversationId}
          contactDetails={contactDetails}
          contactDetailsLoading={contactDetailsLoading}
          messages={chatMessages}
          message={chatText}
          setMessage={updateChatDraft}
          attachment={chatAttachment}
          setAttachment={setChatAttachment}
          pendingPhoto={pendingChatPhoto}
          loading={chatLoading}
          sending={chatSending}
          currentUserId={user.id}
          endRef={chatEndRef}
          onOpen={contact => void openConversation(contact, pendingChatPhoto)}
          onBack={() => {
            chatRequest.current += 1;
            setActiveConversationContact(null);
            setConversationId(null);
            chatMessagesRef.current = [];
            setChatMessages([]);
            setChatText("");
            setShowContactDetails(false);
            setContactDetails(null);
          }}
          showContactDetails={showContactDetails}
          onToggleContactDetails={() => void toggleContactDetails()}
          onError={setError}
          onRemovePhoto={() => setPendingChatPhoto(null)}
          onSend={sendChatMessage}
          onStartCall={(contact, kind) => callManagerRef.current?.startCall(contact, kind)}
        />}

        {!loading && activeView === "notifications" && <NotificationsView
          notifications={notifications}
          onRead={handleNotification}
          onMarkAllRead={markAllNotificationsRead}
        />}

        {!loading && activeView === "photo-wraps" && <PhotoWrapsView wraps={photoWraps} onOpen={wrap => void openPhotoWrap(wrap)} />}

        {!loading && activeView === "privacy" && <PrivacyView
          overview={privacyOverview}
          activity={activity}
          permissions={permissions}
          emailPreferences={emailPreferences}
          onEmailPreferenceChange={updateEmailPreference}
          mfaEnabled={mfaEnabled}
          onMfaChange={updateMfa}
          onRevoke={revokeConsent}
        />}

        {!loading && activeView === "trash" && <section className="gallery-section">
          {trash.length ? <div className="trash-list">{trash.map(asset => <article className="trash-item" key={asset.id}>
            <span className="material-symbols-outlined">image</span>
            <div><strong>{asset.originalName}</strong><small>Deleted {formatDate(asset.deletedAt)} · Purges {formatDate(asset.purgeAt)} · {formatBytes(asset.size)}</small></div>
            <button className="secondary-button" type="button" onClick={() => void restorePhoto(asset)}>Restore</button>
            <button className="danger-button" type="button" onClick={() => void permanentlyDeletePhoto(asset)}>Delete forever</button>
          </article>)}</div> : <EmptyState icon="delete" title="Recently Deleted is empty">Deleted photographs will be kept here for 30 days.</EmptyState>}
        </section>}
      </main>

      {!["conversations", "circles"].includes(activeView) && <aside className={`context-panel${selectedAsset ? " is-open" : ""}`}>
        <section>
          <div className="section-heading"><h2>Selected photograph</h2>{selectedAsset && <button className="icon-button" type="button" aria-label="Close photograph details" onClick={() => setSelectedAsset(null)}><span className="material-symbols-outlined">close</span></button>}</div>
          {selectedAsset ? <>
            <img className="inspector-image" crossOrigin="use-credentials" src={mediaUrl(selectedAsset.id, "content")} alt={selectedAsset.originalName} />
            <strong className="inspector-name">{selectedAsset.originalName}</strong>
            <p>{selectedAsset.width || "—"} × {selectedAsset.height || "—"}</p>
            <p>{formatBytes(selectedAsset.size)} · {formatDate(selectedAsset.createdAt)}</p>
            <div className="inspector-actions">
              <button className="secondary-button" type="button" disabled={!reaction} onClick={() => void toggleLike()}>
                <span className="material-symbols-outlined">{reaction?.liked ? "favorite" : "favorite_border"}</span>
                {reaction?.liked ? "Liked" : "Like"}{reaction ? ` · ${reaction.count}` : ""}
              </button>
              {selectedAsset.canDownload !== false && <a className="secondary-button" href={mediaUrl(selectedAsset.id, "download")}>Download</a>}
              <button className="secondary-button" type="button" onClick={() => setImageEditorAsset(selectedAsset)}>View &amp; edit</button>
              <button className="secondary-button" type="button" onClick={() => void openChatFromPhoto()}><span className="material-symbols-outlined">chat</span>Chat</button>
              {selectedAsset.owned && activeView !== "trash" && <button className="danger-button" type="button" onClick={() => void movePhotoToTrash(selectedAsset)}>Move to trash</button>}
              {!selectedAsset.owned && selectedAsset.albumOwner && selectedAsset.albumItemId && <button className="danger-button" type="button" onClick={() => void removePhotoFromAlbum(selectedAsset)}>Remove from album</button>}
            </div>
            {selectedAsset.albumId && <section className="inspector-comments">
              <h3>Comments</h3>
              {comments.map(comment => <article className="comment-row" key={comment.id}>
                <UserAvatar userId={comment.authorId} profilePhotoId={comment.authorPhotoId} name={comment.authorName} className="user-avatar-small" />
                <div><strong>{comment.authorName}</strong>{comment.body && <small>{comment.body}</small>}
                  {comment.audioUrl && <audio className="voice-comment-audio" controls preload="none" crossOrigin="use-credentials" src={`${API_BASE}${comment.audioUrl}`} />}
                </div>
                {(comment.authorId === user.id || selectedAsset.albumOwner) && <button type="button" className="text-button" onClick={() => void deleteComment(comment)}>Delete</button>}
              </article>)}
              {selectedAsset.canComment && <VoiceCommentComposer
                albumId={selectedAsset.albumId}
                assetId={selectedAsset.id}
                onComment={comment => setComments(current => [...current, comment])}
                onError={setError}
              />}
              {!comments.length && !selectedAsset.canComment && <small className="muted-copy">No comments yet.</small>}
            </section>}
          </> : <div className="inspector-empty">Select a photograph to view its private details.</div>}
        </section>
        <section><h2>Trusted contacts</h2><button className="link-button" type="button" onClick={() => navigate("contacts")}>{contacts.length ? `${contacts.length} contact(s)` : "Manage your trusted contacts"}</button></section>
        <section><h2>Recent activity</h2><ActivityList events={activity.slice(0, 3)} compact /></section>
      </aside>}
    </div>

    {albumDetail && <Dialog title={albumDetail.album.name} onClose={() => setAlbumDetail(null)} wide>
      {albumDetail.loading ? <div className="dashboard-loading">Loading album…</div> : <>
        <p className="dialog-description">{albumDetail.album.description || (albumDetail.owned ? "Private collection" : "Shared collection")}</p>
        <div className="album-dialog-actions">
          {albumDetail.owned && <>
          <button className="secondary-button" type="button" onClick={() => { setAlbumForm({ name: albumDetail.album.name, description: albumDetail.album.description || "", type: albumDetail.album.type, coverPhotoId: albumDetail.album.coverPhotoId || null }); setModal("edit-album"); void loadAlbumCoverOptions(); }}>Edit album</button>
            <button className="secondary-button" type="button" onClick={() => {             setShareForm({ userId: "", role: "viewer", view: true, upload: false, download: false, comment: false, expiresAt: "" }); setModal("share-album"); }}>Share album</button>
            <button className="danger-button" type="button" onClick={() => void deleteAlbum()}>Delete album</button>
          </>}
          {!albumDetail.owned && <button className="danger-button" type="button" onClick={() => void leaveAlbum(albumDetail.album)}>Leave album</button>}
          {(albumDetail.owned || albumDetail.permissions?.download) && <a className="secondary-button" href={`${API_BASE}/api/albums/${albumDetail.album.id}/download`}>
            <span className="material-symbols-outlined">download</span>Download whole album
          </a>}
          {(albumDetail.owned || albumDetail.permissions?.upload) && <button className="primary-button" type="button" onClick={() => fileInput.current?.click()}><span className="material-symbols-outlined">add_photo_alternate</span>Upload photos</button>}
        </div>
        <PhotoGrid
          items={albumDetail.items.map(item => ({
            ...item,
            id: item.assetId,
            albumItemId: item.id,
            albumId: albumDetail.album.id,
            owned: String(item.ownerId) === String(user.id),
            canDownload: albumDetail.owned || albumDetail.permissions?.download === true,
            canComment: albumDetail.owned || albumDetail.permissions?.comment === true,
            albumOwner: albumDetail.owned
          }))}
          onSelect={asset => {
            void selectPhoto(asset, asset.owned);
            setImageEditorAsset(asset);
          }}
          emptyText="This album has no active photographs yet."
        />
        {albumDetail.total > 0 && <p className="album-pagination-status">Showing {albumDetail.items.length} of {albumDetail.total} photographs</p>}
        {albumDetail.page < albumDetail.pages && <div ref={albumLoadMoreSentinel} className="album-load-more-sentinel" aria-hidden="true" />}
        {albumDetail.page < albumDetail.pages && <button className="secondary-button album-load-more" type="button" disabled={albumDetail.loadingMore} onClick={() => void loadMoreAlbumItems()}>
          {albumDetail.loadingMore ? "Loading photographs…" : "Load more photographs"}
        </button>}
        {albumDetail.owned && <section className="member-management">
          <div className="section-heading"><h3>People with access</h3></div>
          {!albumDetail.members.length && <p className="muted-copy">This album has not been shared.</p>}
          {albumDetail.members.map(member => <article className="member-row" key={member.id}>
            <UserAvatar userId={member.userId} profilePhotoId={member.profilePhotoId} name={member.displayName} />
            <div><strong>{member.displayName}</strong><small>{member.role} · {member.status}{member.expiresAt ? ` · expires ${formatDate(member.expiresAt)}` : ""}</small></div>
            {member.status === "active" && <>
              {[
                ["upload", "Upload"],
                ["download", "Download"],
                ["comment", "Comment"]
              ].map(([key, label]) => <label className="permission-toggle" key={key}><input
                type="checkbox"
                checked={member.permissions[key]}
                onChange={event => void updateMember(
                  member,
                  { [key]: event.target.checked },
                  key === "upload" ? (event.target.checked ? "contributor" : "viewer") : member.role
                )}
              />{label}</label>)}
              <button className="danger-button" type="button" onClick={() => void revokeMember(member)}>Revoke</button>
            </>}
          </article>)}
        </section>}
      </>}
    </Dialog>}

    {activePhotoWrap && <Dialog
      title={`Your ${activePhotoWrap.period} Photo Wrap`}
      onClose={() => setActivePhotoWrap(null)}
      wide
    >
      <p className="dialog-description">{activePhotoWrap.photoCount} photograph{activePhotoWrap.photoCount === 1 ? "" : "s"} added from {formatDate(activePhotoWrap.startsAt)} through {formatDate(new Date(new Date(activePhotoWrap.endsAt).getTime() - 1))}.</p>
      <PhotoWrapGallery wrap={activePhotoWrap} />
    </Dialog>}

    {imageEditorAsset && <ImageEditorDialog asset={imageEditorAsset} onClose={() => setImageEditorAsset(null)} />}

    {tourStep !== null && <OnboardingTour
      step={tourStep}
      busy={tourSaving}
      onBack={() => setTourStep(current => current === null ? 0 : Math.max(0, current - 1))}
      onNext={advanceOnboardingTour}
      onSkip={() => void completeOnboardingTour()}
    />}

    {modal === "create-album" && <Dialog title="Create an album" onClose={() => setModal("")}>
      <form className="dashboard-form" onSubmit={createAlbum}>
        <label>Album name<input value={albumForm.name} maxLength={120} required onChange={event => setAlbumForm(current => ({ ...current, name: event.target.value }))} /></label>
        <label>Description<textarea value={albumForm.description} maxLength={1000} rows={3} onChange={event => setAlbumForm(current => ({ ...current, description: event.target.value }))} /></label>
        <label>Collection type<select value={albumForm.type} onChange={event => setAlbumForm(current => ({ ...current, type: event.target.value }))}><option value="private">Private</option><option value="collaborative">Collaborative</option></select></label>
        <label>Album cover<select value={albumForm.coverPhotoId || ""} onChange={event => setAlbumForm(current => ({ ...current, coverPhotoId: event.target.value || null }))}>
          <option value="">Choose from your library</option>
          {albumCoverOptions.map(item => <option value={item.id} key={item.id}>{item.originalName}</option>)}
        </select></label>
        <button className="secondary-button" type="button" disabled={!albumCoverOptions.length} onClick={chooseRandomAlbumCover}><span className="material-symbols-outlined">shuffle</span>Use random library photograph</button>
        <div className="dialog-actions"><button className="secondary-button" type="button" onClick={() => setModal("")}>Cancel</button><button className="primary-button" type="submit">Create album</button></div>
      </form>
    </Dialog>}

    {modal === "edit-album" && <Dialog title="Edit album details" onClose={() => setModal("")}>
      <form className="dashboard-form" onSubmit={saveAlbum}>
        <label>Album name<input value={albumForm.name} maxLength={120} required onChange={event => setAlbumForm(current => ({ ...current, name: event.target.value }))} /></label>
        <label>Description<textarea value={albumForm.description} maxLength={1000} rows={3} onChange={event => setAlbumForm(current => ({ ...current, description: event.target.value }))} /></label>
        <label>Album cover<select value={albumForm.coverPhotoId || ""} onChange={event => setAlbumForm(current => ({ ...current, coverPhotoId: event.target.value || null }))}>
          <option value="">Automatic / first photograph</option>
          {albumCoverOptions.map(item => <option value={item.id} key={item.id}>{item.originalName}</option>)}
        </select></label>
        <button className="secondary-button" type="button" disabled={!albumCoverOptions.length} onClick={chooseRandomAlbumCover}><span className="material-symbols-outlined">shuffle</span>Use random library photograph</button>
        <div className="dialog-actions"><button className="secondary-button" type="button" onClick={() => setModal("")}>Cancel</button><button className="primary-button" type="submit">Save changes</button></div>
      </form>
    </Dialog>}

    {modal === "share-album" && <Dialog title="Share album with a trusted contact" onClose={() => setModal("")}>
      <form className="dashboard-form" onSubmit={shareAlbum}>
        <label>Trusted contact<select value={shareForm.userId} required onChange={event => setShareForm(current => ({ ...current, userId: event.target.value }))}>
          <option value="">Choose a contact</option>{contacts.map(contact => <option value={contact.userId} key={contact.userId}>{contact.displayName} — {contact.email}</option>)}
        </select></label>
        <label>Role<select value={shareForm.role} onChange={event => setShareForm(current => ({ ...current, role: event.target.value, upload: event.target.value === "contributor" }))}><option value="viewer">Viewer</option><option value="contributor">Contributor</option></select></label>
        <div className="permission-list">
          {[
            ["view", "View photographs"],
            ["upload", "Upload photographs"],
            ["download", "Download photographs"],
            ["comment", "Comment"]
          ].map(([key, label]) => <label key={key}><input type="checkbox" checked={shareForm[key]} disabled={key === "view"} onChange={event => setShareForm(current => ({
            ...current,
            [key]: event.target.checked,
            ...(key === "upload" ? { role: event.target.checked ? "contributor" : "viewer" } : {})
          }))} />{label}</label>)}
        </div>
        <label>Access expires (optional)<input type="datetime-local" value={shareForm.expiresAt} onChange={event => setShareForm(current => ({ ...current, expiresAt: event.target.value }))} /></label>
        <p className="muted-copy">Viewing is enabled by default. Download, upload, and comments are opt-in.</p>
        <div className="dialog-actions"><button className="secondary-button" type="button" onClick={() => setModal("")}>Cancel</button><button className="primary-button" type="submit">Share album</button></div>
      </form>
    </Dialog>}

    {modal === "profile" && <Dialog title="Edit profile" onClose={() => setModal("")}>
      <form className="dashboard-form" onSubmit={saveProfile}>
        <div className="profile-photo-editor">
          {profilePhotoPreview
            ? <img className="user-avatar profile-photo-large" src={profilePhotoPreview} alt="New profile photograph preview" />
            : <UserAvatar userId={user.id} profilePhotoId={removeProfilePhoto ? null : user.profilePhotoId} name={name} className="profile-photo-large" />}
          <div>
            <strong>Profile photograph</strong>
            <small>JPEG, PNG, or WebP · up to 25 MB</small>
            <label className="secondary-button profile-photo-picker" htmlFor="profile-photo-file">Choose photograph</label>
            <input id="profile-photo-file" className="sr-only" type="file" accept="image/jpeg,image/png,image/webp" onChange={chooseProfilePhoto} />
            {user.profilePhotoId && <button className="text-button" type="button" onClick={() => {
              setProfilePhotoFile(null);
              setProfilePhotoPreview("");
              setRemoveProfilePhoto(value => !value);
            }}>{removeProfilePhoto ? "Keep current photograph" : "Remove current photograph"}</button>}
          </div>
        </div>
        <label>Display name<input value={displayName} maxLength={80} required onChange={event => setDisplayName(event.target.value)} /></label>
        <label>Email<input value={user.email} disabled /></label>
        <div className="dialog-actions"><button className="secondary-button" type="button" onClick={() => setModal("")}>Cancel</button><button className="primary-button" type="submit">Save profile</button></div>
      </form>
    </Dialog>}

    <CallManager ref={callManagerRef} user={user} onHistory={handleCallHistory} />
  </div>;
}

function AlbumGrid({ albums, onOpen, shared = false }) {
  return <div className="album-grid">
    {albums.map(album => {
      const isShared = shared || album.owned === false;
      return <article className="album-card" key={album.id}>
      <div className="album-cover">
        {album.coverPhotoId
          ? <img src={mediaUrl(album.coverPhotoId, "thumbnail")} crossOrigin="use-credentials" alt="" />
          : <span className="material-symbols-outlined">collections_bookmark</span>}
      </div>
      <div className="album-card-copy"><div><h3>{album.name}</h3><p>{album.description || (isShared ? "Shared collection" : "Private collection")}</p></div>
        <span className="status-badge"><span className="material-symbols-outlined">{isShared ? "folder_shared" : "lock"}</span>{isShared ? album.role || "Shared" : "Private"}</span>
      </div>
      {isShared && album.expiresAt && <small className="muted-copy">Access expires {formatDate(album.expiresAt)}</small>}
      <button className="secondary-button album-open-button" type="button" onClick={() => onOpen(album)}>Open album</button>
    </article>;
    })}
  </div>;
}

function ContactsView({ email, setEmail, onInvite, contacts, pending, sent, onAccept, onDecline, onCancel, onRemove }) {
  return <div className="dashboard-stacks">
    <section className="dashboard-card">
      <div className="section-heading"><div><h2>Invite a trusted contact</h2><span>They must verify the invited email before acceptance.</span></div></div>
      <form className="inline-form" onSubmit={onInvite}>
        <label className="sr-only" htmlFor="contact-email">Email address</label>
        <input id="contact-email" type="email" required value={email} placeholder="person@example.com" onChange={event => setEmail(event.target.value)} />
        <button className="primary-button" type="submit">Send invitation</button>
      </form>
    </section>
    {pending.length > 0 && <section className="dashboard-card">
      <div className="section-heading"><h2>Invitations for you</h2></div>
      <div className="dashboard-list">{pending.map(invitation => <article className="contact-row" key={invitation.id}>
        <div><strong>{invitation.inviterName}</strong><small>{invitation.inviterEmail} · expires {formatDate(invitation.expiresAt)}</small></div>
        <button className="primary-button" type="button" onClick={() => onAccept(invitation)}>Accept</button>
        <button className="secondary-button" type="button" onClick={() => onDecline(invitation)}>Decline</button>
      </article>)}</div>
    </section>}
    {sent.length > 0 && <section className="dashboard-card">
      <div className="section-heading"><h2>Pending invitations you sent</h2></div>
      <div className="dashboard-list">{sent.map(invitation => <article className="contact-row" key={invitation.id}>
        <div><strong>{invitation.recipientEmail}</strong><small>Expires {formatDate(invitation.expiresAt)}</small></div>
        <button className="secondary-button" type="button" onClick={() => onCancel(invitation)}>Cancel invitation</button>
      </article>)}</div>
    </section>}
    <section className="dashboard-card">
      <div className="section-heading"><div><h2>Your trusted contacts</h2><span>{contacts.length} accepted contact{contacts.length === 1 ? "" : "s"}</span></div></div>
      {contacts.length ? <div className="dashboard-list">{contacts.map(contact => <article className="contact-row" key={contact.id}>
        <UserAvatar userId={contact.userId} profilePhotoId={contact.profilePhotoId} name={contact.displayName} className="contact-avatar" />
        <div className="contact-identity"><strong>{contact.displayName}</strong><small>{contact.email} · connected {formatDate(contact.acceptedAt)}</small></div>
        <button className="secondary-button" type="button" onClick={() => onRemove(contact, false)}>Remove</button>
        <button className="danger-button" type="button" onClick={() => onRemove(contact, true)}>Block</button>
      </article>)}</div> : <EmptyState icon="group" title="No trusted contacts yet">Invite someone you trust before sharing an album.</EmptyState>}
    </section>
  </div>;
}

function ConversationsView({
  contacts,
  callHistory,
  currentUser,
  activeContact,
  conversationId,
  contactDetails,
  contactDetailsLoading,
  messages,
  message,
  setMessage,
  attachment,
  setAttachment,
  pendingPhoto,
  loading,
  sending,
  currentUserId,
  endRef,
  showContactDetails,
  onError,
  onOpen,
  onBack,
  onToggleContactDetails,
  onRemovePhoto,
  onSend,
  onStartCall
}) {
  return <div className="conversation-page">
    <StoryStrip contacts={contacts} currentUser={currentUser} onError={onError} />
    <section className="call-history-card dashboard-card">
      <div className="section-heading"><div><h2>Call history</h2><span>Private one-to-one audio and video calls</span></div></div>
      {callHistory.length ? <div className="call-history-list">{callHistory.map(item => {
        const duration = item.startedAt && item.endedAt
          ? Math.max(0, Math.round((new Date(item.endedAt) - new Date(item.startedAt)) / 1000))
          : 0;
        return <article className="call-history-row" key={item.id}>
          <span className="material-symbols-outlined">{item.kind === "video" ? "videocam" : "call"}</span>
          <div><strong>{item.peer?.displayName || "Trusted contact"}</strong>
            <small>{item.direction === "outgoing" ? "Outgoing" : "Incoming"} {item.kind} · {item.status}{duration ? ` · ${Math.floor(duration / 60)}m ${duration % 60}s` : ""}</small>
          </div>
          <time>{formatDate(item.createdAt)}</time>
        </article>;
      })}</div> : <p className="muted-copy">Your calls will appear here. Calls are not recorded.</p>}
    </section>
    <section className={`conversation-layout${showContactDetails ? " has-context" : ""}`}>
    <aside className={`conversation-contact-list${activeContact ? " is-hidden-mobile" : ""}`}>
      <div className="section-heading"><div><h2>Trusted conversations</h2><span>Private chats with your contacts</span></div></div>
      {contacts.length ? contacts.map(contact => <button
        className={`conversation-contact${activeContact?.userId === contact.userId ? " active" : ""}`}
        type="button"
        key={contact.userId}
        onClick={() => onOpen(contact)}
      >
        <UserAvatar userId={contact.userId} profilePhotoId={contact.profilePhotoId} name={contact.displayName} />
        <span className="conversation-contact-copy"><strong>{contact.displayName}</strong><small>{contact.lastMessage || (contact.lastContextTitle ? `Photo: ${contact.lastContextTitle}` : "Start a conversation")}</small></span>
        {contact.lastMessageAt && <time>{new Date(contact.lastMessageAt).toLocaleDateString()}</time>}
      </button>) : <EmptyState icon="chat" title="No conversations yet">Add a trusted contact before starting a private conversation.</EmptyState>}
    </aside>
    {activeContact ? <section className="chat-panel">
      <header className="chat-header">
        <button className="icon-button chat-back-button" type="button" aria-label="Back to conversations" onClick={onBack}><span className="material-symbols-outlined">arrow_back</span></button>
        <button
          className="chat-contact-profile"
          type="button"
          aria-expanded={showContactDetails}
          aria-label={`View ${activeContact.displayName}'s profile`}
          onClick={onToggleContactDetails}
        >
          <UserAvatar userId={activeContact.userId} profilePhotoId={activeContact.profilePhotoId} name={activeContact.displayName} />
          <span><strong>{activeContact.displayName}</strong><small>Trusted contact</small></span>
        </button>
        <button
          className={`icon-button chat-profile-toggle${showContactDetails ? " active" : ""}`}
          type="button"
          aria-label={showContactDetails ? "Hide contact profile" : "Show contact profile"}
          aria-expanded={showContactDetails}
          title={showContactDetails ? "Hide profile" : "View profile"}
          onClick={onToggleContactDetails}
        >
          <span className="material-symbols-outlined">info</span>
        </button>
        <div className="chat-call-actions">
          <button className="icon-button" type="button" aria-label="Start voice call" title="Voice call" onClick={() => onStartCall(activeContact, "audio")}><span className="material-symbols-outlined">call</span></button>
          <button className="icon-button" type="button" aria-label="Start video call" title="Video call" onClick={() => onStartCall(activeContact, "video")}><span className="material-symbols-outlined">videocam</span></button>
        </div>
      </header>
      <div className="chat-messages">
        <div className="chat-privacy-note"><span className="material-symbols-outlined">lock</span>Private conversation · trusted contacts only</div>
        {loading ? <div className="dashboard-loading">Loading conversation…</div>
          : messages.length
            ? messages.map(item => <ChatMessageBubble key={item.id} message={item} conversationId={conversationId} own={item.senderId === currentUserId} />)
            : <div className="chat-empty">This is the beginning of your conversation with {activeContact.displayName}.</div>}
        <div ref={endRef} />
      </div>
      <form className="chat-composer" onSubmit={onSend}>
        {pendingPhoto && <div className="chat-pending-context">
          <img crossOrigin="use-credentials" src={mediaUrl(pendingPhoto.id, "content")} alt={pendingPhoto.originalName} />
          <div><strong>{pendingPhoto.originalName}</strong></div>
          <button className="icon-button" type="button" aria-label="Remove photo from message" onClick={onRemovePhoto}><span className="material-symbols-outlined">close</span></button>
        </div>}
        {attachment && <div className="chat-pending-context">
          <span className="material-symbols-outlined">attach_file</span>
          <div><strong>{attachment.name}</strong><small>{formatBytes(attachment.size)}</small></div>
          <button className="icon-button" type="button" aria-label="Remove attachment" onClick={() => setAttachment(null)}><span className="material-symbols-outlined">close</span></button>
        </div>}
        <label className="sr-only" htmlFor="chat-message">Write a message</label>
        <textarea id="chat-message" value={message} maxLength={2000} rows={2} placeholder="Write a message…" onChange={event => setMessage(event.target.value)} />
        <label className="icon-button chat-attachment-button" htmlFor="chat-attachment" aria-label="Attach a file"><span className="material-symbols-outlined">attach_file</span></label>
        <input id="chat-attachment" className="sr-only" type="file" accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime,audio/mpeg,audio/mp4,audio/ogg,audio/webm,application/pdf" onChange={event => setAttachment(event.target.files?.[0] || null)} />
        <button className="primary-button" type="submit" disabled={(!message.trim() && !attachment) || sending || loading}><span className="material-symbols-outlined">send</span>Send</button>
      </form>
    </section> : <div className="conversation-placeholder">
      <span className="material-symbols-outlined">forum</span>
      <h2>{pendingPhoto ? "Choose a trusted contact" : "Your private conversations"}</h2>
      <p>{pendingPhoto ? `Send ${pendingPhoto.originalName} with a message.` : "Select a contact to continue a previous conversation or start a new one."}</p>
    </div>}
    {activeContact && showContactDetails && <aside className="conversation-context-panel" aria-label="Contact profile and shared media">
      <header className="context-panel-heading">
        <h2>Contact details</h2>
        <button className="icon-button" type="button" aria-label="Close contact details" onClick={onToggleContactDetails}>
          <span className="material-symbols-outlined">close</span>
        </button>
      </header>
      {contactDetailsLoading ? <div className="dashboard-loading">Loading contact details…</div>
        : contactDetails?.contact ? <>
          <div className="conversation-contact-profile">
            <UserAvatar
              userId={contactDetails.contact.userId}
              profilePhotoId={contactDetails.contact.profilePhotoId}
              name={contactDetails.contact.displayName}
              className="contact-profile-avatar"
            />
            <strong>{contactDetails.contact.displayName}</strong>
            <span>{contactDetails.contact.email}</span>
            <small>{contactDetails.contact.trustedSince ? `Trusted contact since ${formatDate(contactDetails.contact.trustedSince)}` : "Trusted contact"}</small>
          </div>
          <section className="context-panel-section">
            <h3>Shared albums</h3>
            {contactDetails.sharedAlbums?.length
              ? contactDetails.sharedAlbums.map(album => <div className="conversation-shared-album" key={album.id}>
                <span className="material-symbols-outlined">collections_bookmark</span>
                <div><strong>{album.name}</strong><small>{album.permissions?.download ? "Can view and download" : "Can view"}</small></div>
              </div>)
              : <p className="context-panel-empty">No shared albums yet.</p>}
          </section>
          <section className="context-panel-section">
            <h3>Photos in chat</h3>
            {contactDetails.photos?.length
              ? <div className="conversation-chat-photos">{contactDetails.photos.map(photo => <img
                key={photo.messageId}
                crossOrigin="use-credentials"
                src={chatImageUrl(contactDetails.conversationId, photo.messageId, "thumbnail")}
                alt={photo.title}
                title={photo.title}
                loading="lazy"
                decoding="async"
              />)}</div>
              : <p className="context-panel-empty">Photos shared in this chat will appear here.</p>}
          </section>
        </> : <div className="dashboard-loading">Contact details are unavailable.</div>}
    </aside>}
    </section>
  </div>;
}

function ChatMessageBubble({ message, conversationId, own }) {
  const attachmentUrl = message.attachment ? chatAttachmentUrl(conversationId, message.id) : null;
  return <article className={`chat-message${own ? " own" : ""}`}>
    <UserAvatar userId={message.senderId} profilePhotoId={message.senderPhotoId} name={message.senderName} className="user-avatar-small" />
    <div className="chat-message-body">
      <div className="chat-message-bubble">
        {message.context && <div className="chat-context-preview">
          <img crossOrigin="use-credentials" src={chatImageUrl(conversationId, message.id)} alt={message.context.title} loading="lazy" decoding="async" />
          <div><strong>{message.context.title}</strong></div>
        </div>}
        {message.attachment && <div className="chat-file-preview">
          {message.attachment.mimeType?.startsWith("image/") && <img src={attachmentUrl} alt={message.attachment.name} loading="lazy" />}
          {message.attachment.mimeType?.startsWith("video/") && <video src={attachmentUrl} controls preload="metadata" />}
          {message.attachment.mimeType?.startsWith("audio/") && <audio src={attachmentUrl} controls preload="metadata" />}
          <a href={attachmentUrl} target="_blank" rel="noreferrer"><span className="material-symbols-outlined">attach_file</span>{message.attachment.name}</a>
        </div>}
        {message.text && <p>{message.text}</p>}
      </div>
      <time>{formatDate(message.createdAt)}</time>
    </div>
  </article>;
}

function storyAge(value) {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60_000));
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

function storyExpiry(value) {
  const minutes = Math.max(0, Math.ceil((new Date(value).getTime() - Date.now()) / 60_000));
  if (minutes < 60) return `expires in ${minutes}m`;
  const hours = Math.ceil(minutes / 60);
  return `expires in ${hours}h`;
}

function StoryStrip({ contacts, currentUser, onError }) {
  const [stories, setStories] = useState([]);
  const [composerOpen, setComposerOpen] = useState(false);
  const [storyFile, setStoryFile] = useState(null);
  const [storyPreview, setStoryPreview] = useState("");
  const [caption, setCaption] = useState("");
  const [audienceIds, setAudienceIds] = useState([]);
  const [uploadedMediaId, setUploadedMediaId] = useState("");
  const [uploadProgress, setUploadProgress] = useState(0);
  const [posting, setPosting] = useState(false);
  const [formError, setFormError] = useState("");
  const [viewer, setViewer] = useState(null);
  const viewerRequest = useRef(0);
  const fileInput = useRef(null);
  const previewUrl = useRef("");

  const groups = useMemo(() => {
    const byOwner = new Map();
    for (const story of stories) {
      if (!byOwner.has(story.ownerId)) {
        byOwner.set(story.ownerId, {
          ownerId: story.ownerId,
          ownerName: story.ownerName,
          ownerPhotoId: story.ownerPhotoId,
          stories: [],
          latest: story,
          hasUnseen: false
        });
      }
      const group = byOwner.get(story.ownerId);
      group.stories.push(story);
      group.latest = story;
      if (!story.isOwner && !story.hasViewed) group.hasUnseen = true;
    }
    return [...byOwner.values()].sort((first, second) => {
      if (first.ownerId === currentUser.id) return -1;
      if (second.ownerId === currentUser.id) return 1;
      return new Date(second.latest.createdAt).getTime() - new Date(first.latest.createdAt).getTime();
    });
  }, [stories, currentUser.id]);

  const loadStories = useCallback(async () => {
    try {
      const result = await api("/api/stories");
      setStories(result.stories);
    } catch (reason) {
      onError(reason.message);
    }
  }, [onError]);

  useEffect(() => {
    const initialLoad = window.setTimeout(() => void loadStories(), 0);
    const timer = window.setInterval(() => void loadStories(), 60_000);
    return () => {
      window.clearTimeout(initialLoad);
      window.clearInterval(timer);
    };
  }, [loadStories]);

  useEffect(() => {
    return () => {
      if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    };
  }, []);

  function chooseStoryFile(file) {
    setFormError("");
    setUploadedMediaId("");
    setStoryFile(null);
    setStoryPreview("");
    setUploadProgress(0);
    if (previewUrl.current) {
      URL.revokeObjectURL(previewUrl.current);
      previewUrl.current = "";
    }
    if (!file) {
      return;
    }
    if (!allowedTypes.has(file.type)) {
      setFormError("Choose a JPEG, PNG, or WebP photograph.");
      return;
    }
    if (file.size > maxUploadBytes) {
      setFormError("The photograph must be 25 MB or smaller.");
      return;
    }
    previewUrl.current = URL.createObjectURL(file);
    setStoryPreview(previewUrl.current);
    setStoryFile(file);
  }

  function toggleAudience(contactId) {
    setAudienceIds(current => current.includes(contactId)
      ? current.filter(id => id !== contactId)
      : [...current, contactId]);
  }

  async function submitStory(event) {
    event.preventDefault();
    if (!storyFile || !audienceIds.length || posting) return;
    setPosting(true);
    setFormError("");
    let mediaId = uploadedMediaId;
    try {
      if (!mediaId) {
        const formData = new FormData();
        formData.append("files", storyFile);
        const uploaded = await uploadWithProgress("/api/media/upload", formData, setUploadProgress);
        if (uploaded.failures?.length || !uploaded.media?.[0]?.id) {
          throw new Error(uploaded.failures?.[0]?.error || "The photograph could not be uploaded.");
        }
        mediaId = uploaded.media[0].id;
        setUploadedMediaId(mediaId);
      }
      await api("/api/stories", {
        method: "POST",
        body: JSON.stringify({ mediaId, caption, audienceIds })
      });
      setComposerOpen(false);
      chooseStoryFile(null);
      setCaption("");
      setAudienceIds([]);
      setUploadedMediaId("");
      setUploadProgress(0);
      await loadStories();
    } catch (reason) {
      setFormError(mediaId
        ? `${reason.message} The uploaded photograph remains private in your library and was not shared.`
        : reason.message);
    } finally {
      setPosting(false);
    }
  }

  async function openStory(group, index) {
    const requestId = ++viewerRequest.current;
    const story = group.stories[index];
    setViewer({ group, index, story });
    try {
      const result = await api(`/api/stories/${story.id}`);
      if (requestId !== viewerRequest.current) return;
      setViewer(current => current ? { ...current, story: result.story } : current);
      setStories(current => current.map(item => item.id === story.id ? { ...item, hasViewed: true } : item));
    } catch (reason) {
      if (requestId === viewerRequest.current) {
        setViewer(null);
        onError(reason.message);
        await loadStories();
      }
    }
  }

  function closeViewer() {
    viewerRequest.current += 1;
    setViewer(null);
  }

  function moveViewer(offset) {
    if (!viewer) return;
    const nextIndex = viewer.index + offset;
    if (nextIndex < 0 || nextIndex >= viewer.group.stories.length) return;
    void openStory(viewer.group, nextIndex);
  }

  async function deleteCurrentStory() {
    if (!viewer?.story?.isOwner || !window.confirm("Delete this story? Its photo will remain private in your library.")) return;
    try {
      await api(`/api/stories/${viewer.story.id}`, { method: "DELETE" });
      closeViewer();
      await loadStories();
    } catch (reason) {
      onError(reason.message);
    }
  }

  function closeComposer() {
    if (posting) return;
    setComposerOpen(false);
    setFormError("");
  }

  const ownGroup = groups.find(group => group.ownerId === currentUser.id);

  return <>
    <section className="story-strip" aria-label="Trusted moments">
      <div className="story-strip-heading">
        <div><h2>Trusted moments</h2><span>Private stories · expire after 24 hours</span></div>
        <button className="primary-button story-add-button" type="button" onClick={() => setComposerOpen(true)}>
          <span className="material-symbols-outlined">add_circle</span>Add to story
        </button>
      </div>
      <div className="story-tiles">
        <div className="story-tile">
          <button type="button" className="story-tile-open" onClick={() => ownGroup && void openStory(ownGroup, 0)}>
            <span className={`story-ring${ownGroup ? " has-story" : " empty"}${ownGroup?.hasUnseen ? " unseen" : ""}`}>
              <UserAvatar
                userId={currentUser.id}
                profilePhotoId={currentUser.profilePhotoId}
                name={currentUser.displayName}
              />
            </span>
            <span>Your story</span>
          </button>
          <button className="story-add-badge" type="button" aria-label="Add a story" onClick={() => setComposerOpen(true)}>
            <span className="material-symbols-outlined">add</span>
          </button>
        </div>
        {groups.filter(group => group.ownerId !== currentUser.id).map(group => {
          const firstUnseen = group.stories.findIndex(story => !story.hasViewed);
          return <button className="story-tile story-tile-open" type="button" key={group.ownerId} onClick={() => void openStory(group, firstUnseen < 0 ? 0 : firstUnseen)}>
            <span className={`story-ring${group.hasUnseen ? " unseen" : " seen"}`}>
              <UserAvatar userId={group.ownerId} profilePhotoId={group.ownerPhotoId} name={group.ownerName} />
            </span>
            <span>{group.ownerName.split(/\s+/)[0]}</span>
          </button>;
        })}
        {!contacts.length && <span className="story-strip-note">Invite trusted contacts to see private stories.</span>}
      </div>
    </section>

    {composerOpen && <Dialog title="Share a private moment" onClose={closeComposer}>
      <form className="story-composer" onSubmit={submitStory}>
        <p className="dialog-description">Choose a photograph and exactly which trusted contacts can see it. The story expires in 24 hours; the original photo stays private in your library.</p>
        <input
          ref={fileInput}
          className="sr-only"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={event => {
            chooseStoryFile(event.target.files?.[0] || null);
            event.currentTarget.value = "";
          }}
        />
        <button className="story-file-picker" type="button" onClick={() => fileInput.current?.click()} disabled={posting}>
          <span className="material-symbols-outlined">add_photo_alternate</span>
          {storyFile ? "Choose a different photograph" : "Choose a photograph"}
        </button>
        {storyPreview && <div className="story-upload-preview"><img src={storyPreview} alt="Story preview" /><span>{storyFile.name}</span></div>}
        {posting && uploadProgress > 0 && uploadProgress < 100 && <div className="story-upload-progress" role="status">Uploading photograph: {uploadProgress}%</div>}
        <label className="story-caption-field">Caption <textarea value={caption} maxLength={1000} rows={3} onChange={event => setCaption(event.target.value)} placeholder="Add a caption (optional)" /></label>
        <div className="story-audience">
          <div className="story-audience-heading"><strong>Audience</strong>
            <button type="button" className="link-button" disabled={!contacts.length || posting} onClick={() => setAudienceIds(current => current.length === contacts.length ? [] : contacts.map(contact => contact.userId))}>
              {audienceIds.length === contacts.length && contacts.length ? "Clear selection" : "Select all contacts"}
            </button>
          </div>
          {contacts.length ? <div className="story-audience-list">{contacts.map(contact => <label className="story-audience-contact" key={contact.userId}>
            <input type="checkbox" checked={audienceIds.includes(contact.userId)} disabled={posting} onChange={() => toggleAudience(contact.userId)} />
            <UserAvatar userId={contact.userId} profilePhotoId={contact.profilePhotoId} name={contact.displayName} className="user-avatar-small" />
            <span><strong>{contact.displayName}</strong><small>{contact.email}</small></span>
          </label>)}</div> : <p className="context-panel-empty">You need an accepted trusted contact before sharing a story.</p>}
        </div>
        <p className="story-audience-hint">{audienceIds.length ? `${audienceIds.length} trusted contact${audienceIds.length === 1 ? "" : "s"} selected` : "Select at least one trusted contact to continue."}</p>
        {formError && <p className="form-error" role="alert">{formError}</p>}
        <div className="dialog-actions">
          <button className="secondary-button" type="button" onClick={closeComposer} disabled={posting}>Cancel</button>
          <button className="primary-button" type="submit" disabled={!storyFile || !audienceIds.length || posting}>
            {posting ? "Sharing…" : "Share story"}
          </button>
        </div>
      </form>
    </Dialog>}

    {viewer && <div className="story-viewer-backdrop" role="dialog" aria-modal="true" aria-label="Story viewer" onMouseDown={event => {
      if (event.target === event.currentTarget) closeViewer();
    }}>
      <article className="story-viewer">
        <header className="story-viewer-header">
          <UserAvatar userId={viewer.story.ownerId} profilePhotoId={viewer.story.ownerPhotoId} name={viewer.story.ownerName} className="user-avatar-small" />
          <div><strong>{viewer.story.ownerName}</strong><small>{storyAge(viewer.story.createdAt)} · {storyExpiry(viewer.story.expiresAt)}</small></div>
          {viewer.story.isOwner && <button className="icon-button" type="button" aria-label="Delete story" title="Delete story" onClick={() => void deleteCurrentStory()}>
            <span className="material-symbols-outlined">delete</span>
          </button>}
          <button className="icon-button" type="button" aria-label="Close story" onClick={closeViewer}>
            <span className="material-symbols-outlined">close</span>
          </button>
        </header>
        <div className="story-viewer-image">
          <img crossOrigin="use-credentials" src={storyImageUrl(viewer.story.id)} alt={viewer.story.title} decoding="async" />
          {viewer.index > 0 && <button className="story-step previous" type="button" aria-label="Previous story" onClick={() => moveViewer(-1)}><span className="material-symbols-outlined">chevron_left</span></button>}
          {viewer.index < viewer.group.stories.length - 1 && <button className="story-step next" type="button" aria-label="Next story" onClick={() => moveViewer(1)}><span className="material-symbols-outlined">chevron_right</span></button>}
        </div>
        {viewer.story.caption && <p className="story-viewer-caption">{viewer.story.caption}</p>}
      </article>
    </div>}
  </>;
}

function NotificationsView({ notifications, onRead, onMarkAllRead }) {
  return <section className="dashboard-card">
    <div className="section-heading"><div><h2>Notifications</h2><span>{notifications.filter(item => !item.readAt).length} unread</span></div>
      <button className="link-button" type="button" onClick={onMarkAllRead} disabled={!notifications.some(item => !item.readAt)}>Mark all as read</button></div>
    <PushNotificationControl />
    {notifications.length ? <div className="dashboard-list">{notifications.map(item => <button className={`notification-row${item.readAt ? "" : " unread"}`} type="button" key={item.id} onClick={() => onRead(item)}>
      <span className="material-symbols-outlined">{item.type === "album_shared" ? "folder_shared" : item.type === "connection" ? "group" : item.type === "photo_wrap" ? "auto_awesome" : "notifications"}</span>
      <span><strong>{item.title}</strong><small>{item.message}</small><small>{formatDate(item.createdAt)}</small></span>
      {!item.readAt && <span className="notification-unread-label">New</span>}
    </button>)}</div> : <EmptyState icon="notifications" title="You're all caught up">New sharing and account activity will appear here.</EmptyState>}
  </section>;
}

function PhotoWrapsView({ wraps, onOpen }) {
  return <section className="dashboard-card">
    <div className="section-heading"><div><h2>Your Photo Wraps</h2><span>Private highlights from completed days, weeks, and months.</span></div></div>
    {wraps.length ? <div className="photo-wrap-grid">{wraps.map(wrap => <button className="photo-wrap-card" key={wrap.id} type="button" onClick={() => onOpen(wrap)}>
      <div className="photo-wrap-preview">{wrap.mediaIds.slice(0, 4).map(id => <img key={id} crossOrigin="use-credentials" src={mediaUrl(id, "content")} alt="" loading="lazy" decoding="async" />)}</div>
      <span className="photo-wrap-label">{wrap.period.charAt(0).toUpperCase() + wrap.period.slice(1)} wrap{!wrap.seenAt && <span className="photo-wrap-new">New</span>}</span>
      <strong>{wrap.photoCount} photograph{wrap.photoCount === 1 ? "" : "s"}</strong>
      <small>{formatDate(wrap.startsAt)} – {formatDate(new Date(new Date(wrap.endsAt).getTime() - 1))}</small>
    </button>)}</div> : <EmptyState icon="auto_awesome" title="Your first Photo Wrap is on its way">Once you add photographs, Gallerio will collect your daily, weekly, and monthly highlights here.</EmptyState>}
  </section>;
}

function PhotoWrapGallery({ wrap }) {
  return <div className="photo-wrap-gallery">{wrap.mediaIds.map(id => <img key={id} crossOrigin="use-credentials" src={mediaUrl(id, "content")} alt="A photograph from this Photo Wrap" loading="lazy" decoding="async" />)}</div>;
}

function ActivityList({ events, compact = false }) {
  if (!events.length) return <div className={`empty-line${compact ? " compact" : ""}`}>New activity will appear here.</div>;
  return <div className={`activity-list${compact ? " compact" : ""}`}>{events.map(event => <article className="activity-row" key={event.id}>
    <span className="material-symbols-outlined">{event.action?.includes("album") ? "collections_bookmark" : event.action?.includes("connection") ? "group" : "photo_library"}</span>
    <div><strong>{event.action?.replaceAll(".", " ") || "Account activity"}</strong><small>{event.resourceType || "Account"} · {formatDate(event.createdAt)}</small></div>
  </article>)}</div>;
}

function PrivacyView({ overview, activity, permissions, emailPreferences, onEmailPreferenceChange, mfaEnabled, onMfaChange, onRevoke }) {
  return <div className="dashboard-stacks">
    <section className="overview-metrics">
      <article><span>Active album shares</span><strong>{overview?.activeShares ?? 0}</strong><small>Current access grants</small></article>
      <article><span>Recorded consents</span><strong>{overview?.recordedConsents ?? 0}</strong><small>Sharing decisions recorded</small></article>
      <article><span>Location metadata</span><strong>Removed</strong><small>Photo metadata policy</small></article>
    </section>
    <section className="dashboard-card">
      <div className="section-heading"><div><h2>Sharing permissions</h2><span>Review access grants and revoke active shares.</span></div></div>
      {permissions.length ? <div className="dashboard-list">{permissions.map(item => <article className="permission-row" key={item.id}>
        <div><strong>{item.resourceType} · {item.purpose.replaceAll("_", " ")}</strong><small>Granted {formatDate(item.grantedAt)}{item.revokedAt ? ` · revoked ${formatDate(item.revokedAt)}` : ""}</small><small>{Object.entries(item.permissions || {}).filter(([, enabled]) => enabled).map(([key]) => key).join(", ") || "No optional permissions"}</small></div>
        {!item.revokedAt && <><span className="status-badge">Active</span>{item.memberId && <button className="danger-button" type="button" onClick={() => onRevoke(item)}>Revoke access</button>}</>}
      </article>)}</div> : <EmptyState icon="verified_user" title="No sharing permissions recorded">When you share an album, the permission details will be recorded here.</EmptyState>}
    </section>
    <section className="dashboard-card">
      <div className="section-heading"><div><h2>Email reminders</h2><span>Optional updates for account activity and visits.</span></div></div>
      <label className="email-preference-row">
        <input type="checkbox" checked={emailPreferences.activityDigest === true} onChange={event => void onEmailPreferenceChange("activityDigest", event.target.checked)} />
        <span><strong>Trusted activity digest</strong><small>Receive a daily summary when contacts add photographs or comments to shared albums, or members share Moments and replies in your private circles. Messages never include photo attachments or private comment text.</small></span>
      </label>
      <label className="email-preference-row">
        <input type="checkbox" checked={emailPreferences.inactivityReminder === true} onChange={event => void onEmailPreferenceChange("inactivityReminder", event.target.checked)} />
        <span><strong>Occasional visit reminder</strong><small>After 14 days without a visit, receive a reminder at most once every 30 days. This is off until you enable it.</small></span>
      </label>
    </section>
    <section className="dashboard-card">
      <div className="section-heading"><div><h2>Sign-in protection</h2><span>Email MFA requires a six-digit code when signing in.</span></div></div>
      <label className="email-preference-row">
        <input type="checkbox" checked={mfaEnabled} onChange={event => void onMfaChange(event.target.checked)} />
        <span><strong>Email MFA</strong><small>Google sign-in and password sign-in will require a one-time email code.</small></span>
      </label>
    </section>
    <section className="dashboard-card">
      <div className="section-heading"><h2>Recent account activity</h2></div>
      <ActivityList events={activity} />
    </section>
  </div>;
}

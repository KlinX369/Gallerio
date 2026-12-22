import { useCallback, useEffect, useMemo, useState } from "react";
import { api, mediaUrl, uploadWithProgress } from "../../api";

function localTimeZone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

function formatCircleDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Unknown date" : date.toLocaleDateString();
}

function MomentReplies({ circleId, moment, userId, isOwner }) {
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [replies, setReplies] = useState([]);
  const [text, setText] = useState("");
  const [files, setFiles] = useState([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [uploadProgress, setUploadProgress] = useState(0);
  const previews = useMemo(() => files.map(file => ({ file, url: URL.createObjectURL(file) })), [files]);

  useEffect(() => () => previews.forEach(preview => URL.revokeObjectURL(preview.url)), [previews]);

  async function toggleReplies() {
    const shouldOpen = !open;
    setOpen(shouldOpen);
    if (!shouldOpen || loaded || loading) return;
    setLoading(true);
    setError("");
    try {
      const result = await api(`/api/circles/${circleId}/moments/${moment.id}/replies`);
      setReplies(result.replies);
      setLoaded(true);
    } catch (reason) {
      setError(reason.message);
    } finally {
      setLoading(false);
    }
  }

  async function submitReply(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    setUploadProgress(0);
    try {
      let mediaIds = [];
      let failedUploads = 0;
      if (files.length) {
        const formData = new FormData();
        files.forEach(file => formData.append("files", file));
        const uploaded = await uploadWithProgress("/api/media/upload", formData, setUploadProgress);
        mediaIds = uploaded.media.map(item => item.id);
        failedUploads = uploaded.failures?.length || 0;
        if (!mediaIds.length) throw new Error(uploaded.failures?.[0]?.error || "No photographs were uploaded");
      }
      const result = await api(`/api/circles/${circleId}/moments/${moment.id}/replies`, {
        method: "POST",
        body: JSON.stringify({ text, mediaIds })
      });
      setReplies(current => [...current, result.reply]);
      setText("");
      setFiles([]);
      setLoaded(true);
      setNotice(failedUploads
        ? `Reply shared. ${failedUploads} photograph${failedUploads === 1 ? "" : "s"} could not be uploaded.`
        : "Reply shared.");
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy(false);
      setUploadProgress(0);
    }
  }

  async function deleteReply(reply) {
    if (busy || !window.confirm("Delete this reply?")) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/circles/${circleId}/moments/${moment.id}/replies/${reply.id}`, { method: "DELETE" });
      setReplies(current => current.filter(item => item.id !== reply.id));
      setNotice("Reply deleted.");
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy(false);
    }
  }

  return <section className="circle-moment-replies">
    <button className="circle-replies-toggle" type="button" aria-expanded={open} onClick={() => void toggleReplies()}>
      <span className="material-symbols-outlined">chat_bubble</span>
      {open ? "Hide replies" : loaded && replies.length ? `Replies · ${replies.length}` : "Reply"}
    </button>
    {open && <div className="circle-replies-panel">
      {error && <p className="circle-reply-error" role="alert">{error}</p>}
      {notice && <p className="circle-reply-notice" role="status">{notice}</p>}
      {loading ? <p className="muted-copy">Loading replies…</p>
        : replies.length ? <div className="circle-reply-list">{replies.map(reply => <article className="circle-reply" key={reply.id}>
          <header><span className="user-avatar contact-avatar" aria-hidden="true">{reply.author.displayName.trim().slice(0, 2).toUpperCase()}</span><div><strong>{reply.author.displayName}{reply.author.userId === userId ? " (you)" : ""}</strong><small>{formatCircleDate(reply.createdAt)}</small></div>
            {(reply.author.userId === userId || isOwner) && <button className="circle-moment-delete" type="button" aria-label="Delete reply" disabled={busy} onClick={() => void deleteReply(reply)}><span className="material-symbols-outlined">delete</span></button>}
          </header>
          {reply.text && <p>{reply.text}</p>}
          {reply.media.length > 0 && <div className={`circle-reply-images ${reply.media.length === 1 ? "single" : ""}`}>{reply.media.map(photo => <img key={photo.id} crossOrigin="use-credentials" src={mediaUrl(photo.id, "content")} alt={photo.originalName || "Reply photograph"} loading="lazy" decoding="async" />)}</div>}
        </article>)}</div>
          : <p className="muted-copy">No replies yet. Add one below.</p>}
      <form className="circle-reply-form" onSubmit={submitReply}>
        {previews.length > 0 && <div className="circle-moment-upload-grid">{previews.map((preview, index) => <div className="circle-moment-upload-preview" key={`${preview.file.name}-${preview.file.lastModified}-${index}`}>
          <img src={preview.url} alt={`Selected reply photo: ${preview.file.name}`} />
          <button type="button" aria-label={`Remove ${preview.file.name}`} onClick={() => setFiles(current => current.filter((_, fileIndex) => fileIndex !== index))}><span className="material-symbols-outlined">close</span></button>
        </div>)}</div>}
        <label className="sr-only" htmlFor={`reply-text-${moment.id}`}>Write a reply</label>
        <textarea id={`reply-text-${moment.id}`} rows={2} maxLength={2000} value={text} placeholder="Write a reply…" onChange={event => setText(event.target.value)} />
        <div className="circle-reply-form-footer">
          <label className="circle-moment-file-picker"><span className="material-symbols-outlined">add_photo_alternate</span><span>Add photos</span><input type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={busy} onChange={event => {
            const selected = Array.from(event.target.files || []);
            if (selected.length > 10) setError("Choose up to 10 photographs for a single reply.");
            else {
              setError("");
              setFiles(selected);
            }
            event.target.value = "";
          }} /></label>
          <div className="circle-moment-submit">{busy && uploadProgress > 0 && <span role="status">Uploading {uploadProgress}%</span>}<button className="primary-button" type="submit" disabled={busy || (!text.trim() && !files.length)}>{busy ? "Sending…" : "Send reply"}</button></div>
        </div>
      </form>
    </div>}
  </section>;
}

export default function CirclesView({ user, invitationToken, onInvitationHandled }) {
  const [circles, setCircles] = useState([]);
  const [selectedCircle, setSelectedCircle] = useState(null);
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadingMoments, setLoadingMoments] = useState(false);
  const [busy, setBusy] = useState(false);
  const [moments, setMoments] = useState([]);
  const [dailyPrompt, setDailyPrompt] = useState(null);
  const [answeringPrompt, setAnsweringPrompt] = useState(false);
  const [momentsPage, setMomentsPage] = useState(1);
  const [momentsPages, setMomentsPages] = useState(1);
  const [momentText, setMomentText] = useState("");
  const [momentFiles, setMomentFiles] = useState([]);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [showCreate, setShowCreate] = useState(false);
  const [circleForm, setCircleForm] = useState({ name: "", description: "", timeZone: localTimeZone() });
  const [inviteEmail, setInviteEmail] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const momentPreviews = useMemo(() => momentFiles.map(file => ({
    file,
    url: URL.createObjectURL(file)
  })), [momentFiles]);

  useEffect(() => () => momentPreviews.forEach(preview => URL.revokeObjectURL(preview.url)), [momentPreviews]);

  const loadCircles = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api("/api/circles");
      setCircles(result.circles);
    } catch (reason) {
      setError(reason.message);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadCircleDetail = useCallback(async circleId => {
    try {
      setDetail(await api(`/api/circles/${circleId}`));
    } catch (reason) {
      setDetail(null);
      setError(reason.message);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadCircles(), 0);
    return () => window.clearTimeout(timer);
  }, [loadCircles]);

  useEffect(() => {
    if (!selectedCircle?.id) return undefined;
    let active = true;
    Promise.all([
      api(`/api/circles/${selectedCircle.id}`),
      api(`/api/circles/${selectedCircle.id}/moments?page=1&limit=20`),
      api(`/api/circles/${selectedCircle.id}/daily-prompt`)
    ]).then(([circleDetail, momentResult, promptResult]) => {
      if (!active) return;
      setDetail(circleDetail);
      setMoments(momentResult.moments);
      setMomentsPage(momentResult.page);
      setMomentsPages(momentResult.pages);
      setDailyPrompt(promptResult.dailyPrompt);
    }).catch(reason => {
      if (active) setError(reason.message);
    }).finally(() => {
      if (active) setLoadingMoments(false);
    });
    return () => { active = false; };
  }, [selectedCircle?.id]);

  function openCircle(circle) {
    setDetail(null);
    setMoments([]);
    setDailyPrompt(null);
    setAnsweringPrompt(false);
    setMomentsPage(1);
    setMomentsPages(1);
    setLoadingMoments(true);
    setSelectedCircle(circle);
  }

  useEffect(() => {
    if (!invitationToken) return undefined;
    let active = true;
    const timer = window.setTimeout(() => {
      setBusy(true);
      api("/api/circles/accept-invite", {
        method: "POST",
        body: JSON.stringify({ token: invitationToken })
      }).then(async result => {
        if (!active) return;
        setNotice(`You joined ${result.circle.name}.`);
        openCircle(result.circle);
        await loadCircles();
      }).catch(reason => {
        if (active) setError(reason.message);
      }).finally(() => {
        if (active) {
          setBusy(false);
          onInvitationHandled?.();
        }
      });
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [invitationToken, loadCircles, onInvitationHandled]);

  async function createCircle(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await api("/api/circles", {
        method: "POST",
        body: JSON.stringify(circleForm)
      });
      openCircle(result.circle);
      setCircleForm({ name: "", description: "", timeZone: localTimeZone() });
      setShowCreate(false);
      setNotice(`${result.circle.name} was created.`);
      await loadCircles();
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy(false);
    }
  }

  async function inviteMember(event) {
    event.preventDefault();
    if (!selectedCircle || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api(`/api/circles/${selectedCircle.id}/invitations`, {
        method: "POST",
        body: JSON.stringify({ email: inviteEmail.trim() })
      });
      setInviteEmail("");
      setNotice("Invitation email sent. It can only be used by that address and expires in seven days.");
      await loadCircleDetail(selectedCircle.id);
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy(false);
    }
  }

  async function cancelInvitation(invitation) {
    if (!selectedCircle || busy) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/circles/${selectedCircle.id}/invitations/${invitation.id}`, { method: "DELETE" });
      setNotice("Invitation cancelled.");
      await loadCircleDetail(selectedCircle.id);
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy(false);
    }
  }

  async function removeMember(member) {
    if (!selectedCircle || busy || !window.confirm(`Remove ${member.displayName} from this circle?`)) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/circles/${selectedCircle.id}/members/${member.userId}`, { method: "DELETE" });
      setNotice(`${member.displayName} was removed from the circle.`);
      await loadCircleDetail(selectedCircle.id);
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy(false);
    }
  }

  async function leaveCircle() {
    if (!selectedCircle || busy || !window.confirm(`Leave ${selectedCircle.name}?`)) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/circles/${selectedCircle.id}/membership`, { method: "DELETE" });
      setSelectedCircle(null);
      setNotice(`You left ${selectedCircle.name}.`);
      await loadCircles();
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy(false);
    }
  }

  async function deleteCircle() {
    if (!selectedCircle || busy || !window.confirm(`Delete ${selectedCircle.name} and its membership? This cannot be undone.`)) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/circles/${selectedCircle.id}`, { method: "DELETE" });
      setSelectedCircle(null);
      setNotice(`${selectedCircle.name} was deleted.`);
      await loadCircles();
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy(false);
    }
  }

  async function shareMoment(event) {
    event.preventDefault();
    if (!selectedCircle || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    setUploadProgress(0);
    try {
      let mediaIds = [];
      let uploadFailures = [];
      if (momentFiles.length) {
        const formData = new FormData();
        momentFiles.forEach(file => formData.append("files", file));
        const uploaded = await uploadWithProgress("/api/media/upload", formData, setUploadProgress);
        mediaIds = uploaded.media.map(item => item.id);
        uploadFailures = uploaded.failures || [];
        if (!mediaIds.length) throw new Error(uploadFailures[0]?.error || "No photographs were uploaded");
      }
      const result = await api(`/api/circles/${selectedCircle.id}/moments`, {
        method: "POST",
        body: JSON.stringify({
          text: momentText,
          mediaIds,
          dailyPromptId: answeringPrompt ? dailyPrompt?.id : null
        })
      });
      setMoments(current => [result.moment, ...current]);
      if (answeringPrompt) {
        setDailyPrompt(current => current ? { ...current, responseCount: current.responseCount + 1 } : current);
      }
      setMomentText("");
      setMomentFiles([]);
      setAnsweringPrompt(false);
      setNotice(uploadFailures.length
        ? `Your Moment was shared. ${uploadFailures.length} photograph${uploadFailures.length === 1 ? "" : "s"} could not be uploaded.`
        : answeringPrompt ? "Your response was shared with the daily prompt." : "Your Moment was shared with the circle.");
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy(false);
      setUploadProgress(0);
    }
  }

  async function loadOlderMoments() {
    if (!selectedCircle || loadingMoments || momentsPage >= momentsPages) return;
    setLoadingMoments(true);
    setError("");
    try {
      const nextPage = momentsPage + 1;
      const result = await api(`/api/circles/${selectedCircle.id}/moments?page=${nextPage}&limit=20`);
      setMoments(current => [...current, ...result.moments]);
      setMomentsPage(result.page);
      setMomentsPages(result.pages);
    } catch (reason) {
      setError(reason.message);
    } finally {
      setLoadingMoments(false);
    }
  }

  return <div className="circles-view">
    {error && <div className="form-error dashboard-alert" role="alert">{error}<button type="button" aria-label="Dismiss error" onClick={() => setError("")}><span className="material-symbols-outlined">close</span></button></div>}
    {notice && <div className="form-success dashboard-alert" role="status">{notice}<button type="button" aria-label="Dismiss message" onClick={() => setNotice("")}><span className="material-symbols-outlined">close</span></button></div>}

    {selectedCircle ? <section className="dashboard-card circle-detail">
      <header className="circle-detail-heading">
        <button className="secondary-button" type="button" onClick={() => { setSelectedCircle(null); setDetail(null); }}>All circles</button>
        <div><h2>{selectedCircle.name}</h2><p>{selectedCircle.description || "A private circle for sharing moments with people you choose."}</p></div>
        <span className="status-badge">{selectedCircle.role === "owner" ? "Owner" : "Member"}</span>
      </header>
      <p className="muted-copy">Circle day follows {selectedCircle.timeZone}.</p>
      {selectedCircle.role === "owner" && <form className="inline-form circle-invite-form" onSubmit={inviteMember}>
        <label className="sr-only" htmlFor="circle-invite-email">Invite by email</label>
        <input id="circle-invite-email" type="email" required value={inviteEmail} placeholder="person@example.com" onChange={event => setInviteEmail(event.target.value)} />
        <button className="primary-button" type="submit" disabled={busy}>Send private invite</button>
      </form>}

      <section className="circle-subsection">
        <div className="section-heading"><h3>Members</h3><span>{detail?.members?.length || 0}</span></div>
        {detail?.members?.length
          ? <div className="dashboard-list">{detail.members.map(member => <article className="contact-row circle-member-row" key={member.userId}>
            <span className="user-avatar contact-avatar" aria-hidden="true">{member.displayName.trim().slice(0, 2).toUpperCase()}</span>
            <div className="contact-identity"><strong>{member.displayName}{member.userId === user.id ? " (you)" : ""}</strong><small>{member.role === "owner" ? "Circle owner" : `Joined ${formatCircleDate(member.joinedAt)}`}</small></div>
            {selectedCircle.role === "owner" && member.role !== "owner" && <button className="danger-button" type="button" disabled={busy} onClick={() => void removeMember(member)}>Remove</button>}
          </article>)}</div>
          : <p className="muted-copy">Loading circle members…</p>}
      </section>

      {selectedCircle.role === "owner" && detail?.invitations?.length > 0 && <section className="circle-subsection">
        <div className="section-heading"><h3>Pending invitations</h3></div>
        <div className="dashboard-list">{detail.invitations.map(invitation => <article className="contact-row" key={invitation.id}>
          <div className="contact-identity"><strong>{invitation.recipientEmail}</strong><small>Expires {formatCircleDate(invitation.expiresAt)}</small></div>
          <button className="secondary-button" type="button" disabled={busy} onClick={() => void cancelInvitation(invitation)}>Cancel</button>
        </article>)}</div>
      </section>}

      <section className="circle-subsection circle-moments-section">
        <div className="section-heading"><div><h3>Circle Moments</h3><span>Private to accepted members</span></div></div>
        {dailyPrompt && <article className="circle-daily-prompt">
          <div className="circle-daily-prompt-label"><span className="material-symbols-outlined">lightbulb</span><span>Today’s prompt · {selectedCircle.timeZone}</span></div>
          <p>{dailyPrompt.text}</p>
          <footer><span>{dailyPrompt.responseCount} response{dailyPrompt.responseCount === 1 ? "" : "s"}</span><button className="secondary-button" type="button" disabled={busy} onClick={() => setAnsweringPrompt(true)}>Respond to prompt</button></footer>
        </article>}
        <form className="circle-moment-composer" onSubmit={shareMoment}>
          <label className="sr-only" htmlFor="circle-moment-text">Write a moment</label>
          {answeringPrompt && <div className="circle-prompt-response-heading"><span>Responding to today’s prompt</span><button type="button" onClick={() => setAnsweringPrompt(false)}>Cancel</button></div>}
          <textarea id="circle-moment-text" rows={3} maxLength={2000} value={momentText} placeholder={answeringPrompt ? "Write your response…" : "Share a moment with your circle…"} onChange={event => setMomentText(event.target.value)} />
          {momentPreviews.length > 0 && <div className="circle-moment-upload-grid">{momentPreviews.map((preview, index) => <div className="circle-moment-upload-preview" key={`${preview.file.name}-${preview.file.lastModified}-${index}`}>
            <img src={preview.url} alt={`Selected photo: ${preview.file.name}`} />
            <button type="button" aria-label={`Remove ${preview.file.name}`} onClick={() => setMomentFiles(files => files.filter((_, fileIndex) => fileIndex !== index))}><span className="material-symbols-outlined">close</span></button>
          </div>)}</div>}
          <div className="circle-moment-composer-footer">
            <label className="circle-moment-file-picker"><span className="material-symbols-outlined">add_photo_alternate</span><span>Add photos</span><input type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={busy} onChange={event => {
              const selected = Array.from(event.target.files || []);
              if (selected.length > 10) setError("Choose up to 10 photographs for a single Moment.");
              else {
                setError("");
                setMomentFiles(selected);
              }
              event.target.value = "";
            }} /></label>
            <div className="circle-moment-submit">
              {busy && uploadProgress > 0 && <span role="status">Uploading {uploadProgress}%</span>}
              <button className="primary-button" type="submit" disabled={busy || (!momentText.trim() && !momentFiles.length)}>{busy ? "Sharing…" : answeringPrompt ? "Share response" : "Share Moment"}</button>
            </div>
          </div>
        </form>

        {loadingMoments && !moments.length ? <p className="muted-copy">Loading circle moments…</p>
          : moments.length ? <div className="circle-moment-feed">{moments.map(moment => <article className="circle-moment-card" key={moment.id}>
            <header><span className="user-avatar contact-avatar" aria-hidden="true">{moment.author.displayName.trim().slice(0, 2).toUpperCase()}</span><div><strong>{moment.author.displayName}{moment.author.userId === user.id ? " (you)" : ""}</strong><small>{formatCircleDate(moment.createdAt)}</small></div>
              {(moment.author.userId === user.id || selectedCircle.role === "owner") && <button className="circle-moment-delete" type="button" aria-label="Delete Moment" disabled={busy} onClick={async () => {
                if (!window.confirm("Delete this Moment from the circle?")) return;
                setBusy(true);
                setError("");
                try {
                  await api(`/api/circles/${selectedCircle.id}/moments/${moment.id}`, { method: "DELETE" });
                  setMoments(current => current.filter(item => item.id !== moment.id));
                  setNotice("Moment deleted.");
                } catch (reason) {
                  setError(reason.message);
                } finally {
                  setBusy(false);
                }
              }}><span className="material-symbols-outlined">delete</span></button>}
            </header>
            {moment.text && <p className="circle-moment-text">{moment.text}</p>}
            {moment.dailyPrompt && <div className="circle-moment-prompt-reference"><span>Prompt: </span>{moment.dailyPrompt.text}</div>}
            {moment.media.length > 0 && <div className={`circle-moment-media ${moment.media.length === 1 ? "single" : ""}`}>{moment.media.map(photo => <img key={photo.id} crossOrigin="use-credentials" src={mediaUrl(photo.id, "content")} alt={photo.originalName || "Circle Moment photograph"} loading="lazy" decoding="async" />)}</div>}
            <MomentReplies circleId={selectedCircle.id} moment={moment} userId={user.id} isOwner={selectedCircle.role === "owner"} />
          </article>)}</div>
          : <div className="circle-empty-moments"><span className="material-symbols-outlined">photo_library</span><h3>Start your circle’s story</h3><p>Share a thought or a photograph. Only accepted members can see Moments in this circle.</p></div>}
        {momentsPage < momentsPages && <button className="secondary-button circle-load-older" type="button" disabled={loadingMoments} onClick={() => void loadOlderMoments()}>{loadingMoments ? "Loading…" : "Load older Moments"}</button>}
      </section>
      <footer className="circle-actions">
        {selectedCircle.role === "owner"
          ? <button className="danger-button" type="button" disabled={busy} onClick={() => void deleteCircle()}>Delete circle</button>
          : <button className="secondary-button" type="button" disabled={busy} onClick={() => void leaveCircle()}>Leave circle</button>}
      </footer>
    </section> : <>
      <section className="dashboard-card circles-intro">
        <div><h2>Your private circles</h2><p>Invite-only spaces, separate from your trusted contacts and albums.</p></div>
        <button className="primary-button" type="button" onClick={() => setShowCreate(value => !value)}><span className="material-symbols-outlined">add</span>Create circle</button>
      </section>

      {showCreate && <section className="dashboard-card circle-create-card">
        <div className="section-heading"><h2>Create a circle</h2></div>
        <form className="dashboard-form" onSubmit={createCircle}>
          <label>Circle name<input autoFocus required minLength={2} maxLength={80} value={circleForm.name} onChange={event => setCircleForm(current => ({ ...current, name: event.target.value }))} /></label>
          <label>Description (optional)<textarea rows={3} maxLength={500} value={circleForm.description} onChange={event => setCircleForm(current => ({ ...current, description: event.target.value }))} /></label>
          <label>Circle time zone<input required maxLength={100} value={circleForm.timeZone} onChange={event => setCircleForm(current => ({ ...current, timeZone: event.target.value }))} /><small>Used for daily prompts and shared circle days.</small></label>
          <div className="dialog-actions"><button className="secondary-button" type="button" onClick={() => setShowCreate(false)}>Cancel</button><button className="primary-button" type="submit" disabled={busy}>{busy ? "Creating…" : "Create circle"}</button></div>
        </form>
      </section>}

      <section className="gallery-section">
        <div className="section-heading"><div><h2>Circles you belong to</h2><span>{circles.length} private circle{circles.length === 1 ? "" : "s"}</span></div></div>
        {loading ? <p className="muted-copy">Loading circles…</p>
          : circles.length
            ? <div className="circle-grid">{circles.map(circle => <article className="dashboard-card circle-card" key={circle.id}>
              <span className="material-symbols-outlined">diversity_3</span>
              <div><h3>{circle.name}</h3><p>{circle.description || "A private circle for your moments."}</p><small>{circle.timeZone} · {circle.role === "owner" ? "Owner" : "Member"}</small></div>
              <button className="secondary-button" type="button" onClick={() => openCircle(circle)}>Open circle</button>
            </article>)}</div>
            : <div className="empty-state"><span className="material-symbols-outlined">diversity_3</span><h3>No circles yet</h3><p>Create a private circle or accept an invitation from someone you trust.</p></div>}
      </section>
    </>}
    {busy && invitationToken && <div className="dashboard-loading" role="status">Accepting your circle invitation…</div>}
  </div>;
}

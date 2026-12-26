import { useEffect, useState } from "react";
import { api, googleSignInUrl } from "../api";

function GoogleMark() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19">
    <path fill="#4285F4" d="M21.35 12.24c0-.71-.06-1.39-.18-2.05H12v3.88h5.24a4.48 4.48 0 0 1-1.94 2.94v2.64h3.14c1.84-1.69 2.91-4.19 2.91-7.41z"/>
    <path fill="#34A853" d="M12 21.5c2.62 0 4.82-.87 6.43-2.35l-3.14-2.44c-.87.58-1.98.93-3.29.93-2.53 0-4.68-1.71-5.45-4.01H3.31v2.52A9.5 9.5 0 0 0 12 21.5z"/>
    <path fill="#FBBC05" d="M6.55 13.63A5.71 5.71 0 0 1 6.25 12c0-.57.1-1.12.3-1.63V7.85H3.31A9.5 9.5 0 0 0 2.5 12c0 1.5.36 2.92.81 4.15l3.24-2.52z"/>
    <path fill="#EA4335" d="M12 6.36c1.43 0 2.71.49 3.72 1.45l2.79-2.79A9.14 9.14 0 0 0 12 2.5a9.5 9.5 0 0 0-8.69 5.35l3.24 2.52c.77-2.3 2.92-4.01 5.45-4.01z"/>
  </svg>;
}

function googleFailureMessage() {
  const params = new URLSearchParams(window.location.hash.slice(1));
  if (params.get("google") !== "failed") return "";
  const messages = {
    oauth_cancelled: "Google sign-in was cancelled.",
    oauth_state_invalid: "This Google sign-in attempt expired or was already used. Please try again.",
    oauth_callback_invalid: "Google returned an incomplete sign-in response. Please try again.",
    oauth_config: "Google sign-in is not configured correctly on the server.",
    oauth_state_store_unavailable: "Google sign-in is temporarily unavailable. Please try again in a moment.",
    oauth_exchange_failed: "Google could not complete sign-in. The callback URL may not match the Google Cloud configuration; please try again or use email sign-in.",
    oauth_identity_failed: "Google could not verify this account. Please try another Google account.",
    account_unavailable: "This Gallerio account is unavailable. Contact support if you think this is an error.",
    oauth_callback_replayed: "This Google sign-in callback was already completed. If you are not signed in, please start sign-in again.",
    oauth_provider_rejected: "Google could not approve this sign-in. Please try again.",
    oauth_internal: "Gallerio could not complete Google sign-in. Please try again or use email sign-in."
  };
  return messages[params.get("reason")] || messages.oauth_internal;
}

export default function Login({
  onLoggedIn,
  onRegister,
  onForgot,
  hasPendingInvite = false,
  hasPendingCircleInvite = false,
  authNotice,
  authError,
  onDismissAuthError,
  onDismissAuthNotice
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(googleFailureMessage);
  const [notice, setNotice] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get("google") === "success" ? "Google sign-in completed." : "");
  const [googleEnabled, setGoogleEnabled] = useState(true);
  const [challengeId, setChallengeId] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get("mfa") || "");
  const [mfaCode, setMfaCode] = useState("");
  const [trustDevice, setTrustDevice] = useState(false);
  const [appealOpen, setAppealOpen] = useState(false);
  const [appealReason, setAppealReason] = useState("");
  const [appealSent, setAppealSent] = useState(false);

  useEffect(() => {
    api("/api/auth/google/status")
      .then(result => setGoogleEnabled(result.enabled))
      .catch(error => {
        setGoogleEnabled(false);
        console.warn("Could not check Google sign-in availability.", error);
      });
  }, []);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await api("/api/auth/login", { method: "POST", body: JSON.stringify({ email: email.trim(), password }) });
      if (result?.mfaRequired) {
        setChallengeId(result.challengeId);
        setNotice("A sign-in code was sent to your email.");
        return;
      }
      if (!await onLoggedIn()) setError("Sign-in completed, but the session could not be confirmed. Refresh and try again.");
    } catch (reason) {
      setError(reason.message);
      if (/suspended/i.test(reason.message)) setAppealOpen(true);
    } finally {
      setBusy(false);
    }
  }

  async function submitAppeal(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("/api/auth/appeal", { method: "POST", body: JSON.stringify({ email: email.trim(), reason: appealReason }) });
      setAppealSent(true);
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy(false);
    }
  }

  async function verifyMfa(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("/api/auth/login/mfa", { method: "POST", body: JSON.stringify({ challengeId, code: mfaCode, trustDevice }) });
      if (!await onLoggedIn()) setError("Sign-in completed, but the session could not be confirmed. Refresh and try again.");
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy(false);
    }
  }

  if (challengeId) return <main className="auth-page glass-auth-page"><section className="auth-frame glass-auth-frame"><form className="auth-form glass-auth-form" onSubmit={verifyMfa}>
    <div className="glass-auth-logo"><img src="/gallerio-logo.png" alt="Gallerio" /></div>
    <header><h1>Enter sign-in code</h1><p>The six-digit code was sent to your email and expires in 10 minutes.</p></header>
    {(authNotice || notice) && <div className="form-success" role="status">{authNotice || notice}</div>}
    {error && <div className="form-error" role="alert">{error}</div>}
    <label>Six-digit code<input inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={mfaCode} onChange={event => setMfaCode(event.target.value.replace(/\D/g, "").slice(0, 6))} required autoComplete="one-time-code"/></label>
    <label className="mfa-option"><input type="checkbox" checked={trustDevice} onChange={event => setTrustDevice(event.target.checked)} /> Trust this device for 30 days</label>
    <button className="primary-button auth-submit" type="submit" disabled={busy}>{busy ? "Verifying…" : "Verify and sign in"}</button>
  </form></section></main>;

  return <main className="auth-page glass-auth-page">
    <section className="auth-frame glass-auth-frame">
      <form className="auth-form glass-auth-form" onSubmit={submit}>
        <div className="glass-auth-logo"><img src="/gallerio-logo.png" alt="Gallerio" /></div>
        <header><h1>Welcome back</h1></header>
        {(authNotice || notice) && <div className="form-success dashboard-alert" role="status">{authNotice || notice}{authNotice && <button type="button" aria-label="Dismiss message" onClick={onDismissAuthNotice}><span className="material-symbols-outlined">close</span></button>}</div>}
        {(authError || error) && <div className="form-error dashboard-alert" role="alert">{authError || error}{authError && <button type="button" aria-label="Dismiss error" onClick={onDismissAuthError}><span className="material-symbols-outlined">close</span></button>}</div>}
        {hasPendingInvite && <div className="form-success" role="status">You have a trusted-contact invitation. Sign in or create an account using the invited email; email verification is required before acceptance.</div>}
        {hasPendingCircleInvite && <div className="form-success" role="status">You have a private circle invitation. Sign in or create an account using the invited email; email verification is required before joining.</div>}
        {!googleEnabled && <p className="muted-copy" role="status">Google sign-in is temporarily unavailable. You can still sign in with email.</p>}
        <label className="glass-field"><span className="material-symbols-outlined">mail</span><span className="glass-field-separator"/><input type="email" value={email} onChange={event => setEmail(event.target.value)} placeholder="Email" required autoComplete="email"/></label>
        <label className="glass-field"><span className="material-symbols-outlined">lock</span><span className="glass-field-separator"/><input type={visible ? "text" : "password"} value={password} onChange={event => setPassword(event.target.value)} placeholder="Password" required autoComplete="current-password"/><button type="button" onClick={() => setVisible(value => !value)} aria-label={visible ? "Hide password" : "Show password"}><span className="material-symbols-outlined">{visible ? "visibility_off" : "visibility"}</span></button></label>
        <button type="button" className="forgot-link" onClick={onForgot}>Forgot password?</button>
        {appealOpen && <section className="suspension-appeal">
          <strong>Account suspended</strong>
          {appealSent ? <p role="status">Your appeal was submitted for review.</p> : <form onSubmit={submitAppeal}>
            <textarea value={appealReason} onChange={event => setAppealReason(event.target.value)} minLength={20} maxLength={2000} required placeholder="Explain why this suspension should be reviewed." />
            <button type="submit" disabled={busy || !email}>Submit appeal</button>
          </form>}
        </section>}
        <button className="glass-primary auth-submit" type="submit" disabled={busy}><span>{busy ? "Signing in…" : "Sign in"}</span><b>→</b></button>
        {googleEnabled && <div className="glass-auth-divider"><span/><em>OR</em><span/></div>}
        {googleEnabled && <a className="glass-google-button" href={googleSignInUrl()}><GoogleMark/><i/><strong>Continue with Google</strong></a>}
        <p className="glass-auth-switch"><button type="button" onClick={onRegister}>Create account</button></p>
      </form>
    </section>
  </main>;
}

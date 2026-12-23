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
      await api("/api/auth/login", { method: "POST", body: JSON.stringify({ email: email.trim(), password }) });
      await onLoggedIn();
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy(false);
    }
  }

  return <main className="auth-page">
    <section className="auth-frame">
      <aside className="auth-art">
        <div className="auth-logo"><img src="/favicon-96x96.png" alt="" /><span>Gallerio</span></div>
        <div className="auth-art-copy"><span>PRIVATE MEMORY VAULT</span><h1>Keep moments.<br/>Choose who sees.</h1><p>Your photographs remain private until you decide to share them.</p></div>
        <div className="auth-art-foot"><span className="status-dot"/>Encrypted session protection</div>
      </aside>
      <form className="auth-form" onSubmit={submit}>
        <div className="auth-mobile-logo"><img src="/favicon-96x96.png" alt="" /><span>Gallerio</span></div>
        <header><span>Welcome back</span><h2>Sign in</h2><p>Access your private photo vault.</p></header>
        {(authNotice || notice) && <div className="form-success dashboard-alert" role="status">{authNotice || notice}{authNotice && <button type="button" aria-label="Dismiss message" onClick={onDismissAuthNotice}><span className="material-symbols-outlined">close</span></button>}</div>}
        {(authError || error) && <div className="form-error dashboard-alert" role="alert">{authError || error}{authError && <button type="button" aria-label="Dismiss error" onClick={onDismissAuthError}><span className="material-symbols-outlined">close</span></button>}</div>}
        {hasPendingInvite && <div className="form-success" role="status">You have a trusted-contact invitation. Sign in or create an account using the invited email; email verification is required before acceptance.</div>}
        {hasPendingCircleInvite && <div className="form-success" role="status">You have a private circle invitation. Sign in or create an account using the invited email; email verification is required before joining.</div>}
        {!googleEnabled && <p className="muted-copy" role="status">Google sign-in is temporarily unavailable. You can still sign in with email.</p>}
        {googleEnabled && <a className="google-button" href={googleSignInUrl()}><GoogleMark/>Continue with Google</a>}
        {googleEnabled && <div className="auth-divider"><span>or use email</span></div>}
        <label>Email<input type="email" value={email} onChange={event => setEmail(event.target.value)} placeholder="you@example.com" required autoComplete="email"/></label>
        <label>Password<div className="password-field"><input type={visible ? "text" : "password"} value={password} onChange={event => setPassword(event.target.value)} placeholder="Enter your password" required autoComplete="current-password"/><button type="button" onClick={() => setVisible(value => !value)} aria-label={visible ? "Hide password" : "Show password"}><span className="material-symbols-outlined">{visible ? "visibility_off" : "visibility"}</span></button></div></label>
        <button type="button" className="forgot-link" onClick={onForgot}>Forgot password?</button>
        <button className="primary-button auth-submit" type="submit" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
        <p className="auth-switch">New to Gallerio? <button type="button" onClick={onRegister}>Create an account</button></p>
      </form>
    </section>
  </main>;
}

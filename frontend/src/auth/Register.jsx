import { useEffect, useState } from "react";
import { api, googleSignInUrl } from "../api";
import PasswordStrength from "./PasswordStrength";
import { getPasswordStrength } from "./passwordRules";

function GoogleMark() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19">
    <path fill="#4285F4" d="M21.35 12.24c0-.71-.06-1.39-.18-2.05H12v3.88h5.24a4.48 4.48 0 0 1-1.94 2.94v2.64h3.14c1.84-1.69 2.91-4.19 2.91-7.41z"/>
    <path fill="#34A853" d="M12 21.5c2.62 0 4.82-.87 6.43-2.35l-3.14-2.44c-.87.58-1.98.93-3.29.93-2.53 0-4.68-1.71-5.45-4.01H3.31v2.52A9.5 9.5 0 0 0 12 21.5z"/>
    <path fill="#FBBC05" d="M6.55 13.63A5.71 5.71 0 0 1 6.25 12c0-.57.1-1.12.3-1.63V7.85H3.31A9.5 9.5 0 0 0 2.5 12c0 1.5.36 2.92.81 4.15l3.24-2.52z"/>
    <path fill="#EA4335" d="M12 6.36c1.43 0 2.71.49 3.72 1.45l2.79-2.79A9.14 9.14 0 0 0 12 2.5a9.5 9.5 0 0 0-8.69 5.35l3.24 2.52c.77-2.3 2.92-4.01 5.45-4.01z"/>
  </svg>;
}

export default function Register({ onRegistered, onLogin, invitationToken, circleInvitationToken }) {
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [googleEnabled, setGoogleEnabled] = useState(true);

  useEffect(() => {
    api("/api/auth/google/status")
      .then(result => setGoogleEnabled(result.enabled))
      .catch(error => console.warn("Could not check Google sign-in availability.", error));
  }, []);

  async function submit(event) {
    event.preventDefault();
    setError("");
    setSuccess("");
    if (displayName.trim().length < 2) return setError("Enter the name you want to use in Gallerio.");
    if (password !== confirmPassword) return setError("Passwords do not match.");
    if (getPasswordStrength(password).score !== 5) return setError("Meet every password requirement before creating your account.");
    setBusy(true);
    try {
      await api("/api/auth/register", {
        method: "POST",
        body: JSON.stringify({
          displayName: displayName.trim(),
          email: email.trim(),
          password,
          ...(invitationToken ? { invitationToken } : {}),
          ...(circleInvitationToken ? { circleInvitationToken } : {})
        })
      });
      setSuccess(invitationToken
        ? "Account created. Verify your email using the link we sent; the invitation will then be accepted."
        : circleInvitationToken
          ? "Account created. Verify your email using the link we sent; the circle invitation will then be accepted."
        : "Account created. Check your email to verify it.");
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy(false);
    }
  }

  return <main className="auth-page"><section className="auth-frame">
    <aside className="auth-art"><div className="auth-logo"><img src="/web-app-manifest-192x192.png" alt="" /><span>Gallerio</span></div><div className="auth-art-copy"><span>YOUR PRIVATE COLLECTION</span><h1>Preserve what<br/>matters most.</h1><p>Create albums, invite trusted people and share only what you choose.</p></div><div className="auth-art-foot"><span className="status-dot"/>Private by default</div></aside>
    <form className="auth-form register-form" onSubmit={submit}>
      <div className="auth-mobile-logo"><img src="/web-app-manifest-192x192.png" alt="" /><span>Gallerio</span></div><header><span>Start your vault</span><h2>Create account</h2><p>Set up a private Gallerio profile.</p></header>
      {invitationToken && <div className="form-success" role="status">You have a trusted-contact invitation. Register using the invited email address; verification is required before acceptance.</div>}
      {circleInvitationToken && <div className="form-success" role="status">You have a private circle invitation. Register using the invited email address; verification is required before joining.</div>}
      {success && <div className="form-success" role="status">{success}</div>}
      {error && <div className="form-error" role="alert">{error}</div>}
      {googleEnabled && <a className="google-button" href={googleSignInUrl()}><GoogleMark/>Continue with Google</a>}
      {googleEnabled && <div className="auth-divider"><span>or register with email</span></div>}
      <label>Display name<input value={displayName} onChange={event => setDisplayName(event.target.value)} placeholder="Your name" maxLength={80} required autoComplete="name"/></label>
      <label>Email<input type="email" value={email} onChange={event => setEmail(event.target.value)} placeholder="you@example.com" required autoComplete="email" spellCheck="false"/></label>
      <label>Password<div className="password-field"><input type={visible ? "text" : "password"} value={password} onChange={event => setPassword(event.target.value)} placeholder="At least 12 characters" required minLength={12} autoComplete="new-password"/><button type="button" onClick={() => setVisible(value => !value)} aria-label={visible ? "Hide passwords" : "Show passwords"}><span className="material-symbols-outlined">{visible ? "visibility_off" : "visibility"}</span></button></div></label>
      <PasswordStrength password={password} />
      <label>Confirm password<input type={visible ? "text" : "password"} value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} placeholder="Repeat your password" required minLength={12} autoComplete="new-password"/></label>
      {success
        ? <button className="primary-button auth-submit" type="button" onClick={onRegistered}>Continue to sign in</button>
        : <button className="primary-button auth-submit" type="submit" disabled={busy}>{busy ? "Creating account…" : "Create account"}</button>}
      <p className="auth-switch">Already have an account? <button type="button" onClick={onLogin}>Sign in</button></p>
    </form>
  </section></main>;
}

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
  const [mfaEnabled, setMfaEnabled] = useState(false);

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
          mfaEnabled,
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

  return <main className="auth-page glass-auth-page"><section className="auth-frame glass-auth-frame">
    <form className="auth-form glass-auth-form register-glass-form" onSubmit={submit}>
      <div className="glass-auth-logo"><img src="/gallerio-logo.png" alt="Gallerio" /></div><header><h1>Create your account</h1></header>
      {invitationToken && <div className="form-success" role="status">You have a trusted-contact invitation. Register using the invited email address; verification is required before acceptance.</div>}
      {circleInvitationToken && <div className="form-success" role="status">You have a private circle invitation. Register using the invited email address; verification is required before joining.</div>}
      {success && <div className="form-success" role="status">{success}</div>}
      {error && <div className="form-error" role="alert">{error}</div>}
      <label className="glass-field"><span className="material-symbols-outlined">person</span><span className="glass-field-separator"/><input value={displayName} onChange={event => setDisplayName(event.target.value)} placeholder="Full name" maxLength={80} required autoComplete="name"/></label>
      <label className="glass-field"><span className="material-symbols-outlined">mail</span><span className="glass-field-separator"/><input type="email" value={email} onChange={event => setEmail(event.target.value)} placeholder="Email" required autoComplete="email" spellCheck="false"/></label>
      <label className="glass-field"><span className="material-symbols-outlined">lock</span><span className="glass-field-separator"/><input type={visible ? "text" : "password"} value={password} onChange={event => setPassword(event.target.value)} placeholder="Password" required minLength={12} autoComplete="new-password"/><button type="button" onClick={() => setVisible(value => !value)} aria-label={visible ? "Hide passwords" : "Show passwords"}><span className="material-symbols-outlined">{visible ? "visibility_off" : "visibility"}</span></button></label>
      <PasswordStrength password={password} />
      <label className="glass-field"><span className="material-symbols-outlined">lock</span><span className="glass-field-separator"/><input type={visible ? "text" : "password"} value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} placeholder="Confirm password" required minLength={12} autoComplete="new-password"/></label>
      <label className="mfa-option"><input type="checkbox" checked={mfaEnabled} onChange={event => setMfaEnabled(event.target.checked)} /> Enable email MFA for sign-in</label>
      {success
        ? <button className="glass-primary auth-submit" type="button" onClick={onRegistered}><span>Continue to sign in</span><b>→</b></button>
        : <button className="glass-primary auth-submit" type="submit" disabled={busy}><span>{busy ? "Creating account…" : "Create account"}</span><b>→</b></button>}
      <p className="glass-auth-switch">Already have an account? <button type="button" onClick={onLogin}>Sign in</button></p>
      {googleEnabled && <div className="glass-auth-divider"><span/><em>OR</em><span/></div>}
      {googleEnabled && <a className="glass-google-button" href={googleSignInUrl()}><GoogleMark/><i/><strong>Continue with Google</strong></a>}
    </form>
  </section></main>;
}

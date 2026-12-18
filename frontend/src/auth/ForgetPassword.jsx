import { useMemo, useState } from "react";
import { api } from "../api";
import PasswordStrength from "./PasswordStrength";
import { getPasswordStrength } from "./passwordRules";

export default function ForgetPassword({ onLogin }) {
  const resetToken = useMemo(() => window.location.hash.startsWith("#reset=") ? window.location.hash.slice(7) : "", []);
  const [step, setStep] = useState(resetToken ? "reset-link" : "choose");
  const [delivery, setDelivery] = useState("link");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  async function sendReset(event) {
    event.preventDefault();
    setBusy(true); setError(""); setSuccess("");
    try {
      await api("/api/auth/forgot-password", { method: "POST", body: JSON.stringify({ email: email.trim(), delivery }) });
      if (delivery === "code") {
        setStep("reset-code");
        setSuccess("A six-digit reset code was sent if that account exists.");
      } else {
        setSuccess("A secure reset link was sent if that account exists.");
      }
    } catch (reason) { setError(reason.message); }
    finally { setBusy(false); }
  }

  async function submitPassword(event) {
    event.preventDefault();
    setBusy(true); setError(""); setSuccess("");
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      setBusy(false);
      return;
    }
    if (getPasswordStrength(password).score !== 5) {
      setError("Meet every password requirement before resetting.");
      setBusy(false);
      return;
    }
    try {
      if (step === "reset-code") {
        await api("/api/auth/reset-password", { method: "POST", body: JSON.stringify({ email: email.trim(), code, newPassword: password }) });
      } else {
        await api("/api/auth/reset-password", { method: "POST", body: JSON.stringify({ token: resetToken, newPassword: password }) });
      }
      setSuccess("Password reset successfully. You can now sign in.");
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    } catch (reason) { setError(reason.message); }
    finally { setBusy(false); }
  }

  return <main className="auth-page"><section className="auth-frame recovery-frame">
    <aside className="auth-art"><div className="auth-logo"><span className="brand-mark"><span className="material-symbols-outlined">photo_camera</span></span><span>Gallerio</span></div><div className="auth-art-copy"><span>ACCOUNT RECOVERY</span><h1>Return safely<br/>to your vault.</h1><p>Reset links and codes expire quickly and can be used only once.</p></div><div className="auth-art-foot"><span className="status-dot"/>Protected account recovery</div></aside>
    <form className="auth-form recovery-form" onSubmit={step === "choose" ? sendReset : submitPassword}>
      <div className="auth-mobile-logo">Gallerio</div>
      <header><span>Account recovery</span><h2>{step === "choose" ? "Reset password" : step === "reset-code" ? "Enter reset code" : "Choose new password"}</h2><p>{step === "choose" ? "Choose how you want to receive your reset instructions." : step === "reset-code" ? "Enter the six-digit code and a new password." : "Create a strong replacement password."}</p></header>
      {error && <div className="form-error" role="alert">{error}</div>}
      {success && <div className="form-success" role="status">{success}</div>}
      {step === "choose" && <>
        <label>Email<input type="email" value={email} onChange={event => setEmail(event.target.value)} placeholder="you@example.com" required autoComplete="email"/></label>
        <div className="recovery-options" role="radiogroup" aria-label="Password reset method">
          <button type="button" role="radio" aria-checked={delivery === "link"} className={delivery === "link" ? "selected" : ""} onClick={() => setDelivery("link")}><span className="material-symbols-outlined">link</span><span><strong>Send reset link</strong><small>Open a secure link from your email</small></span><span className="radio-dot"/></button>
          <button type="button" role="radio" aria-checked={delivery === "code"} className={delivery === "code" ? "selected" : ""} onClick={() => setDelivery("code")}><span className="material-symbols-outlined">pin</span><span><strong>Send reset code</strong><small>Enter a six-digit code here</small></span><span className="radio-dot"/></button>
        </div>
        <button className="primary-button auth-submit" type="submit" disabled={busy}>{busy ? "Sending…" : "Continue"}</button>
      </>}
      {step === "reset-code" && <>
        <label>Six-digit code<input className="code-input" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={code} onChange={event => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="000000" required/></label>
        <PasswordFields password={password} setPassword={setPassword} confirmPassword={confirmPassword} setConfirmPassword={setConfirmPassword} visible={visible} setVisible={setVisible}/>
        <button className="primary-button auth-submit" type="submit" disabled={busy}>{busy ? "Resetting…" : "Reset password"}</button>
      </>}
      {step === "reset-link" && <><PasswordFields password={password} setPassword={setPassword} confirmPassword={confirmPassword} setConfirmPassword={setConfirmPassword} visible={visible} setVisible={setVisible}/><button className="primary-button auth-submit" type="submit" disabled={busy}>{busy ? "Resetting…" : "Reset password"}</button></>}
      <p className="auth-switch"><button type="button" onClick={onLogin}>Back to sign in</button></p>
    </form>
  </section></main>;
}

function PasswordFields({ password, setPassword, confirmPassword, setConfirmPassword, visible, setVisible }) {
  return <>
    <label>New password<div className="password-field"><input type={visible ? "text" : "password"} value={password} onChange={event => setPassword(event.target.value)} minLength={12} required autoComplete="new-password"/><button type="button" onClick={() => setVisible(value => !value)} aria-label={visible ? "Hide passwords" : "Show passwords"}><span className="material-symbols-outlined">{visible ? "visibility_off" : "visibility"}</span></button></div></label>
    <PasswordStrength password={password} />
    <label>Confirm password<input type={visible ? "text" : "password"} value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} minLength={12} required autoComplete="new-password"/></label>
  </>;
}

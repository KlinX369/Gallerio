import { useMemo, useState } from "react";
import { api } from "../api";
import PasswordStrength from "./PasswordStrength";
import { getPasswordStrength } from "./passwordRules";

export default function ForgetPassword({ onLogin, onLoggedIn }) {
  const resetToken = useMemo(() => window.location.hash.startsWith("#reset=") ? window.location.hash.slice("#reset=".length) : "", []);
  const [step, setStep] = useState(resetToken ? "set-password" : "method");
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
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      await api("/api/auth/forgot-password", { method: "POST", body: JSON.stringify({ email: email.trim(), delivery }) });
      setSuccess(delivery === "code"
        ? "A six-digit code was sent if that account exists."
        : "A secure reset link was sent if that account exists.");
      if (delivery === "code") setStep("code");
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy(false);
    }
  }

  async function verifyCode(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("/api/auth/verify-reset-code", { method: "POST", body: JSON.stringify({ email: email.trim(), code }) });
      setStep("set-password");
      setSuccess("Code verified. Create your new password.");
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy(false);
    }
  }

  async function completeReset(event) {
    event.preventDefault();
    setError("");
    setSuccess("");
    if (password !== confirmPassword) return setError("Passwords do not match.");
    if (getPasswordStrength(password).score !== 5) return setError("Meet every password requirement before resetting.");
    setBusy(true);
    try {
      await api("/api/auth/reset-password", {
        method: "POST",
        body: JSON.stringify(resetToken
          ? { token: resetToken, newPassword: password }
          : { email: email.trim(), code, newPassword: password })
      });
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
      if (resetToken) {
        await onLogin();
      } else {
        const login = await api("/api/auth/login", { method: "POST", body: JSON.stringify({ email: email.trim(), password }) });
        if (login?.mfaRequired) {
          setError("Password reset succeeded. Complete email sign-in verification to continue.");
          await onLogin();
          return;
        }
        if (!await onLoggedIn()) setError("Password reset succeeded, but the session could not be confirmed.");
      }
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy(false);
    }
  }

  const content = {
    method: {
      eyebrow: "Account recovery",
      title: "Reset your password",
      copy: "Choose how you would like to receive your secure reset."
    },
    code: {
      eyebrow: "Check your email",
      title: "Enter reset code",
      copy: "Enter the six-digit code we sent to your inbox."
    },
    "set-password": {
      eyebrow: "Almost finished",
      title: "Create a new password",
      copy: "Choose a strong password to secure your Gallerio account."
    }
  }[step];

  return <main className="auth-page recovery-auth-page">
    <section className="recovery-shell" aria-label="Password recovery">
      <div className="recovery-brand">
        <img src="/gallerio-logo.png" alt="Gallerio" />
        <span>Gallerio</span>
      </div>
      <div className="recovery-card">
        <div className="recovery-progress" aria-hidden="true">
          <span className={step === "method" ? "active" : "done"} />
          <span className={step === "code" ? "active" : step === "set-password" ? "done" : ""} />
          <span className={step === "set-password" ? "active" : ""} />
        </div>
        <header className="recovery-heading">
          <span>{content.eyebrow}</span>
          <h1>{content.title}</h1>
          <p>{content.copy}</p>
        </header>
        {error && <div className="auth-notice error" role="alert">{error}</div>}
        {success && <div className="auth-notice success" role="status">{success}</div>}

        {step === "method" && <form onSubmit={sendReset} className="recovery-form">
          <label className="recovery-field">
            <span>Email address</span>
            <div><span className="material-symbols-outlined">mail</span><input type="email" value={email} onChange={event => setEmail(event.target.value)} placeholder="you@example.com" required autoComplete="email" /></div>
          </label>
          <div className="recovery-methods" role="radiogroup" aria-label="Password reset method">
            <button type="button" role="radio" aria-checked={delivery === "link"} className={delivery === "link" ? "selected" : ""} onClick={() => setDelivery("link")}>
              <span className="method-icon material-symbols-outlined">link</span>
              <span><strong>Reset link</strong><small>Open a secure link from email</small></span>
              <span className="method-check material-symbols-outlined">{delivery === "link" ? "check_circle" : "circle"}</span>
            </button>
            <button type="button" role="radio" aria-checked={delivery === "code"} className={delivery === "code" ? "selected" : ""} onClick={() => setDelivery("code")}>
              <span className="method-icon material-symbols-outlined">pin</span>
              <span><strong>Reset code</strong><small>Enter a six-digit code here</small></span>
              <span className="method-check material-symbols-outlined">{delivery === "code" ? "check_circle" : "circle"}</span>
            </button>
          </div>
          <button className="recovery-primary" type="submit" disabled={busy}>{busy ? "Sending…" : "Send reset"}</button>
        </form>}

        {step === "code" && <form onSubmit={verifyCode} className="recovery-form">
          <label className="recovery-field">
            <span>Six-digit code</span>
            <div><span className="material-symbols-outlined">password</span><input className="recovery-code-input" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={code} onChange={event => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="000000" required autoComplete="one-time-code" /></div>
          </label>
          <button className="recovery-primary" type="submit" disabled={busy || code.length !== 6}>{busy ? "Verifying…" : "Verify code"}</button>
        </form>}

        {step === "set-password" && <form onSubmit={completeReset} className="recovery-form">
          <label className="recovery-field">
            <span>New password</span>
            <div><span className="material-symbols-outlined">lock</span><input type={visible ? "text" : "password"} value={password} onChange={event => setPassword(event.target.value)} minLength={12} required autoComplete="new-password" /><button type="button" onClick={() => setVisible(value => !value)} aria-label={visible ? "Hide password" : "Show password"}><span className="material-symbols-outlined">{visible ? "visibility_off" : "visibility"}</span></button></div>
          </label>
          <PasswordStrength password={password} />
          <label className="recovery-field">
            <span>Confirm password</span>
            <div><span className="material-symbols-outlined">lock_reset</span><input type={visible ? "text" : "password"} value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} minLength={12} required autoComplete="new-password" /></div>
          </label>
          <button className="recovery-primary" type="submit" disabled={busy}>{busy ? "Securing account…" : "Set password & sign in"}</button>
        </form>}
        <button className="recovery-back" type="button" onClick={onLogin}><span className="material-symbols-outlined">arrow_back</span>Back to sign in</button>
      </div>
    </section>
  </main>;
}

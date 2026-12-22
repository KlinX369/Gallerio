import { useEffect, useState } from "react";
import { api, profilePhotoUrl } from "../../api";

export default function AdminDashboard({ user, onLogout, theme, onToggleTheme }) {
  const [summary, setSummary] = useState(null);
  const [users, setUsers] = useState([]);
  const [selected, setSelected] = useState(null);
  const [error, setError] = useState("");
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  async function load() {
    try {
      const [data, accountData] = await Promise.all([api("/api/admin/summary"), api("/api/admin/users")]);
      setSummary(data.summary);
      setUsers(accountData.users);
      setSelected(accountData.users[0] || null);
    } catch (reason) { setError(reason.message); }
  }
  useEffect(() => {
    queueMicrotask(() => { void load(); });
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

  async function updateStatus(account, status) {
    try { await api(`/api/admin/users/${account.id}/status`, { method: "PATCH", body: JSON.stringify({ status }) }); await load(); }
    catch (reason) { setError(reason.message); }
  }
  async function logout() {
    await api("/api/auth/logout", { method: "POST", body: "{}" }).catch(() => {});
    await onLogout();
  }

  const metrics = summary ? [
    ["Active vaults", summary.activeUsers, "group"],
    ["Encrypted storage", `${Math.round(summary.storageUsed / 1073741824)} GB`, "cloud_done"],
    ["Photo assets", summary.photoCount, "photo_library"],
    ["Suspended accounts", summary.suspendedUsers, "gavel"]
  ] : [];

  return <div className={`dashboard-shell admin-shell${mobileNavOpen ? " mobile-menu-open" : ""}`}>
    {mobileNavOpen && <button className="mobile-menu-backdrop" type="button" aria-label="Dismiss navigation overlay" onClick={() => setMobileNavOpen(false)} />}
    <aside className={`sidebar${mobileNavOpen ? " is-open" : ""}`} id="admin-sidebar">
      <div className="brand"><div className="brand-icon"><img src="/favicon-96x96.png" alt="" /></div><div><strong>Gallerio</strong><small>Admin operations</small></div></div>
      <nav aria-label="Admin navigation">
        {[["monitoring","System Overview"],["manage_accounts","User Accounts"],["hard_drive","Storage & Quotas"],["gavel","Trust & Safety"],["link","Share Link Audits"]].map(([icon,label],i) => <a className={i === 0 ? "active" : ""} href={`#${label.toLowerCase().replaceAll(" ","-")}`} key={label} onClick={() => setMobileNavOpen(false)}><span className="material-symbols-outlined">{icon}</span>{label}</a>)}
      </nav>
    </aside>
    <div className="workspace">
      <header className="topbar">
        <button className="mobile-menu-toggle" type="button" aria-label={mobileNavOpen ? "Close navigation menu" : "Open navigation menu"} aria-expanded={mobileNavOpen} aria-controls="admin-sidebar" onClick={() => setMobileNavOpen(value => !value)}><span className="material-symbols-outlined">{mobileNavOpen ? "close" : "menu"}</span></button>
        <div className="mobile-brand"><img src="/favicon-96x96.png" alt="" /><span>Gallerio Admin</span></div><div className="search"><span className="material-symbols-outlined">search</span><input placeholder="Search operations" /></div><div className="top-actions"><button className="privacy-pill"><span className="material-symbols-outlined">shield</span>Privacy boundary</button><button className="theme-toggle" type="button" aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`} title="Toggle theme" onClick={onToggleTheme}><span className="material-symbols-outlined">{theme === "dark" ? "light_mode" : "dark_mode"}</span></button><button className="profile-button" aria-label="Sign out" onClick={logout}>{user.profilePhotoId ? <img crossOrigin="use-credentials" src={profilePhotoUrl(user.id, user.profilePhotoId)} alt="" /> : (user.displayName || "A").slice(0,2).toUpperCase()}</button></div></header>
      <main className="main-column">
        <section className="page-heading"><div><h1>Platform operations</h1><p>Monitor storage health and manage accounts without accessing private user media.</p></div><div className="heading-actions"><button className="primary-button" onClick={() => window.print()}><span className="material-symbols-outlined">download</span>Export audit log</button></div></section>
        {error && <div className="form-error" role="alert">{error}</div>}
        <section className="metric-grid">{metrics.map(([label,value,icon]) => <article className="metric-card" key={label}><div><span>{label}</span><span className="material-symbols-outlined">{icon}</span></div><strong>{value}</strong></article>)}</section>
        <section className="admin-grid"><div className="account-table"><div className="section-heading"><div><h2>User accounts & vault quotas</h2><span>Metadata-only view</span></div></div><div className="table-wrap"><table><thead><tr><th>Account</th><th>Storage used</th><th>Status</th><th>Action</th></tr></thead><tbody>{users.map(account => <tr key={account.id} onClick={() => setSelected(account)}><td><strong>{account.displayName}</strong><small>{account.email}</small></td><td><strong>{Math.round(account.storageUsed / 1048576)} MB</strong><div className="progress"><span style={{width:`${Math.min(100, Math.round(account.storageUsed/account.storageQuota*100))}%`}} /></div></td><td><span className="status-badge">{account.accountStatus}</span></td><td><button className="secondary-button" onClick={event => { event.stopPropagation(); updateStatus(account, account.accountStatus === "active" ? "suspended" : "active"); }}>{account.accountStatus === "active" ? "Suspend" : "Reactivate"}</button></td></tr>)}</tbody></table></div></div>
        <aside className="context-panel"><section><h2>Account metadata inspector</h2>{selected ? <><div className="inspector-avatar">{selected.displayName.slice(0,2).toUpperCase()}</div><strong>{selected.displayName}</strong><p>{selected.email}</p><p>Status: {selected.accountStatus}</p></> : <p>Select an account.</p>}</section></aside></section>
      </main>
    </div>
  </div>;
}

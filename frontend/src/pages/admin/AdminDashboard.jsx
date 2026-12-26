import { useEffect, useMemo, useState } from "react";
import { api, profilePhotoUrl } from "../../api";

const sections = [
  { id: "overview", icon: "monitoring", label: "System overview" },
  { id: "accounts", icon: "manage_accounts", label: "User accounts" },
  { id: "storage", icon: "hard_drive", label: "Storage & quotas" },
  { id: "trust", icon: "gavel", label: "Trust & safety" },
  { id: "audits", icon: "link", label: "Share link audits" },
  { id: "activity", icon: "history", label: "Activity log" }
];

export default function AdminDashboard({ user, onLogout, theme, onToggleTheme }) {
  const [section, setSection] = useState("overview");
  const [summary, setSummary] = useState(null);
  const [recentActivity, setRecentActivity] = useState([]);
  const [users, setUsers] = useState([]);
  const [activity, setActivity] = useState([]);
  const [security, setSecurity] = useState(null);
  const [audits, setAudits] = useState([]);
  const [appeals, setAppeals] = useState([]);
  const [, setSelected] = useState(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [appealResponses, setAppealResponses] = useState({});

  async function load() {
    try {
      const [overview, accountData] = await Promise.all([api("/api/admin/summary"), api("/api/admin/users")]);
      setSummary(overview.summary);
      setRecentActivity(overview.recentActivity || []);
      setUsers(accountData.users);
      setSelected(accountData.users[0] || null);
    } catch (reason) {
      setError(reason.message);
    }
  }

  async function loadSection(next) {
    setSection(next);
    setMobileNavOpen(false);
    try {
      if (next === "activity") setActivity((await api("/api/admin/activity")).events);
      if (next === "trust") {
        setSecurity((await api("/api/admin/security")).security);
        setAppeals((await api("/api/admin/appeals")).appeals);
      }
      if (next === "audits") setAudits((await api("/api/admin/sharing-audits")).audits);
    } catch (reason) {
      setError(reason.message);
    }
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

  const filteredUsers = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return users;
    return users.filter(account => account.displayName.toLowerLowerCase().includes(needle) || account.email.toLowerCase().includes(needle));
  }, [query, users]);

  async function updateStatus(account, status) {
    try {
      await api(`/api/admin/users/${account.id}/status`, { method: "PATCH", body: JSON.stringify({ status }) });
      await load();
      setError("");
    } catch (reason) {
      setError(reason.message);
    }
  }

  async function updateQuota(account, storageQuota) {
    try {
      await api(`/api/admin/users/${account.id}/quota`, { method: "PATCH", body: JSON.stringify({ storageQuota }) });
      await load();
      setError("");
    } catch (reason) {
      setError(reason.message);
    }
  }

  async function reviewAppeal(id, status) {
    try {
      await api(`/api/admin/appeals/${id}`, { method: "PATCH", body: JSON.stringify({ status, adminResponse: appealResponses[id] || "" }) });
      setAppeals(current => current.map(appeal => appeal.id === id ? { ...appeal, status } : appeal));
      await load();
      setError("");
    } catch (reason) {
      setError(reason.message);
    }
  }

  async function exportAudit() {
    try {
      const response = await api("/api/admin/export", { method: "POST" });
      const blob = new Blob([JSON.stringify(response, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "gallerio-audit.json";
      link.click();
      URL.revokeObjectURL(url);
    } catch (reason) {
      setError(reason.message);
    }
  }

  async function logout() {
    await api("/api/auth/logout", { method: "POST", body: "{}" }).catch(() => {});
    await onLogout();
  }

  const metrics = summary ? [
    ["Active vaults", summary.activeUsers, "group"],
    ["Storage allocated", `${(summary.storageQuota / 1073741824).toFixed(1)} GB`, "cloud_done"],
    ["Photo assets", summary.photoCount, "photo_library"],
    ["Suspended accounts", summary.suspendedUsers, "gavel"]
  ] : [];

  return <div className={`admin-shell-modern${mobileNavOpen ? " mobile-menu-open" : ""}`}>
    {mobileNavOpen && <button className="admin-mobile-backdrop" type="button" aria-label="Close navigation" onClick={() => setMobileNavOpen(false)} />}
    <button className="admin-mobile-toggle" type="button" aria-label={mobileNavOpen ? "Close admin navigation" : "Open admin navigation"} aria-expanded={mobileNavOpen} onClick={() => setMobileNavOpen(value => !value)}><span className="material-symbols-outlined">{mobileNavOpen ? "close" : "menu"}</span></button>
    <header className="admin-topbar">
      <div className="admin-brand"><img src="/gallerio-logo.png" alt="" /><div><strong>Gallerio</strong><small>Administration</small></div></div>
      <nav className={mobileNavOpen ? "is-open" : ""} aria-label="Admin navigation">
        {sections.map(item => <button type="button" className={section === item.id ? "active" : ""} key={item.id} onClick={() => void loadSection(item.id)}><span className="material-symbols-outlined">{item.icon}</span><span>{item.label}</span></button>)}
      </nav>
      <div className="admin-top-actions">
        <button className="theme-toggle" type="button" aria-label="Toggle theme" onClick={onToggleTheme}><span className="material-symbols-outlined">{theme === "dark" ? "light_mode" : "dark_mode"}</span></button>
        <button className="admin-profile" type="button" title="Sign out" onClick={logout}>{user.profilePhotoId ? <img crossOrigin="use-credentials" src={profilePhotoUrl(user.id, user.profilePhotoId)} alt="" /> : (user.displayName || "A").slice(0, 2).toUpperCase()}</button>
      </div>
    </header>

    <main className="admin-modern-main">
      <div className="admin-heading">
        <div><span>ADMIN CONSOLE</span><h1>{sections.find(item => item.id === section)?.label}</h1><p>Operate Gallerio safely without accessing private user media.</p></div>
        <button className="admin-export" type="button" onClick={() => void exportAudit()}><span className="material-symbols-outlined">download</span>Export audit</button>
      </div>
      {error && <div className="admin-alert error" role="alert">{error}</div>}

      {section === "overview" && <>
        <section className="admin-metrics">{metrics.map(([label, value, icon]) => <article key={label}><span className="material-symbols-outlined">{icon}</span><div><small>{label}</small><strong>{value}</strong></div></article>)}</section>
        <section className="admin-panels">
          <AccountTable accounts={filteredUsers.slice(0, 8)} query={query} setQuery={setQuery} onStatus={updateStatus} onSelect={setSelected} />
          <section className="admin-panel"><h2>Recent activity</h2>{recentActivity.length ? <div className="admin-activity">{recentActivity.map(item => <div key={item.id}><span className="material-symbols-outlined">history</span><p><strong>{item.action.replaceAll(".", " ")}</strong><small>{item.actor} · {new Date(item.createdAt).toLocaleString()}</small></p></div>)}</div> : <p className="admin-empty">No recent activity.</p>}</section>
        </section>
      </>}

      {section === "accounts" && <AccountTable accounts={filteredUsers} query={query} setQuery={setQuery} onStatus={updateStatus} onSelect={setSelected} full />}
      {section === "storage" && <section className="admin-panel quota-grid">{users.map(account => <article key={account.id}><div><strong>{account.displayName}</strong><small>{account.email}</small></div><label>Quota in GB<input type="number" min="0" max="5" step=".1" defaultValue={(account.storageQuota / 1073741824).toFixed(1)} onBlur={event => updateQuota(account, Math.round(Number(event.target.value) * 1073741824))} /></label><div className="admin-progress"><span style={{ width: `${Math.min(100, account.storageUsed / account.storageQuota * 100)}%` }} /></div></article>)}</section>}
      {section === "trust" && <section className="admin-panel"><h2>Trust & safety status</h2>{security ? <div className="admin-security-grid"><article><strong>{security.activeSessions}</strong><small>Active sessions</small></article><article><strong>{security.suspendedAccounts}</strong><small>Suspended accounts</small></article><article><strong>{security.unverifiedAccounts}</strong><small>Unverified accounts</small></article></div> : <p>Loading security status…</p>}
        <h2 className="admin-subheading">Account appeals</h2>
        {appeals.length ? <div className="admin-appeals">{appeals.map(appeal => <article key={appeal.id}><div><strong>{appeal.displayName}</strong><small>{appeal.email}</small><p>{appeal.reason}</p></div><span className={`appeal-status ${appeal.status}`}>{appeal.status}</span>{appeal.status === "pending" && <div className="appeal-actions">
          <textarea aria-label={`Response to ${appeal.displayName}`} value={appealResponses[appeal.id] || ""} onChange={event => setAppealResponses(current => ({ ...current, [appeal.id]: event.target.value }))} placeholder="Response to account holder" />
          <button type="button" onClick={() => void reviewAppeal(appeal.id, "accepted")}>Accept & reactivate</button>
          <button type="button" onClick={() => void reviewAppeal(appeal.id, "rejected")}>Reject</button>
        </div>}</article>)}</div> : <p className="admin-empty">No account appeals.</p>}
      </section>}
      {section === "audits" && <section className="admin-panel"><h2>Share and resource audits</h2><AuditTable rows={audits} /></section>}
      {section === "activity" && <section className="admin-panel"><h2>Platform activity</h2><AuditTable rows={activity} /></section>}
    </main>
  </div>;
}

function AccountTable({ accounts, query, setQuery, onStatus, onSelect, full = false }) {
  return <section className={`admin-panel account-panel${full ? " full" : ""}`}>
    <div className="admin-panel-title"><div><h2>User accounts</h2><small>Metadata-only account controls</small></div><label className="admin-search"><span className="material-symbols-outlined">search</span><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search accounts" /></label></div>
    <div className="admin-table"><div className="admin-table-head"><span>Account</span><span>Storage</span><span>Status</span><span>Action</span></div>{accounts.map(account => <div className="admin-table-row" key={account.id} role="button" tabIndex={0} onClick={() => onSelect(account)} onKeyDown={event => { if (event.key === "Enter" || event.key === " ") onSelect(account); }}>
    <span><strong>{account.displayName}</strong><small>{account.email}</small></span><span><strong>{(account.storageUsed / 1048576).toFixed(1)} MB</strong><i><b style={{ width: `${Math.min(100, account.storageUsed / account.storageQuota * 100)}%` }} /></i></span><span><em className={account.accountStatus}>{account.accountStatus}</em></span><span><button type="button" onClick={event => { event.stopPropagation(); onStatus(account, account.accountStatus === "active" ? "suspended" : "active"); }} className="admin-status-action">{account.accountStatus === "active" ? "Suspend" : "Reactivate"}</button></span>
    </div>)}</div>
  </section>;
}

function AuditTable({ rows }) {
  return <div className="admin-table audit-table"><div className="admin-table-head"><span>Event</span><span>Resource</span><span>Time</span></div>{rows.map(row => <div className="admin-table-row" key={row.id}><span><strong>{row.action?.replaceAll(".", " ")}</strong></span><span>{row.resourceType || "—"}{row.resourceId ? ` · ${row.resourceId}` : ""}</span><span>{row.createdAt ? new Date(row.createdAt).toLocaleString() : "—"}</span></div>)}</div>;
}

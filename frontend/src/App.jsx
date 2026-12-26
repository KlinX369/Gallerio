import { useCallback, useEffect, useState } from "react";
import "./App.css";
import { api } from "./api";
import Login from "./auth/Login";
import Register from "./auth/Register";
import ForgetPassword from "./auth/ForgetPassword";
import UserDashboard from "./pages/users/userDashboard";
import AdminDashboard from "./pages/admin/AdminDashboard";
import LandingPage from "./pages/LandingPage";
import AlbumGallery from "./components/AlbumGallery";

function getInvitationToken(hash) {
  if (hash.startsWith("#invite=")) return decodeURIComponent(hash.slice("#invite=".length));
  const query = hash.includes("?") ? hash.slice(hash.indexOf("?") + 1) : hash.slice(1);
  return new URLSearchParams(query).get("invite");
}

function getCircleInvitationToken(hash) {
  const query = hash.includes("?") ? hash.slice(hash.indexOf("?") + 1) : hash.slice(1);
  return new URLSearchParams(query).get("circleInvite");
}

function hashWithoutParameter(parameter) {
  const hash = window.location.hash || "#login";
  const queryIndex = hash.indexOf("?");
  const base = queryIndex < 0 ? hash : hash.slice(0, queryIndex);
  const query = new URLSearchParams(queryIndex < 0 ? "" : hash.slice(queryIndex + 1));
  query.delete(parameter);
  const suffix = query.toString();
  return `${window.location.pathname}${window.location.search}${base}${suffix ? `?${suffix}` : ""}`;
}

export default function App() {
  const [user, setUser] = useState(null);
  const [themePreference, setThemePreference] = useState(() => {
    try {
      const stored = window.localStorage.getItem("gallerio-theme");
      return ["light", "dark", "system"].includes(stored) ? stored : "system";
    } catch (error) {
      console.warn("Theme preference could not be loaded", error);
      return "system";
    }
  });
  const [systemDark, setSystemDark] = useState(() => window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false);
  const theme = themePreference === "system" ? (systemDark ? "dark" : "light") : themePreference;
  const [pendingInvite, setPendingInvite] = useState(() => getInvitationToken(window.location.hash));
  const [pendingCircleInvite, setPendingCircleInvite] = useState(() => getCircleInvitationToken(window.location.hash));
  const [authNotice, setAuthNotice] = useState("");
  const [authError, setAuthError] = useState("");
  const [authMode, setAuthMode] = useState(
    window.location.hash.startsWith("#register") ? "register"
      : window.location.hash.startsWith("#forgot") || window.location.hash.startsWith("#reset=") ? "forgot"
      : !window.location.hash || ["#how", "#privacy", "#get-started"].includes(window.location.hash) ? "landing"
      : "login"
  );

  async function loadUser() {
    try {
      const currentUser = await api("/api/auth/me");
      setUser(currentUser || null);
      return Boolean(currentUser);
    } catch {
      setUser(null);
      return false;
    }
  }

  useEffect(() => {
    const params = new URLSearchParams(window.location.hash.slice(1));
    if (!["success", "failed"].includes(params.get("google"))) return;
    if (params.get("google") === "failed") {
      setAuthMode("login");
    }
  }, []);

  function navigateAuth(mode) {
    setAuthMode(mode);
    const query = new URLSearchParams();
    if (pendingInvite) query.set("invite", pendingInvite);
    if (pendingCircleInvite) query.set("circleInvite", pendingCircleInvite);
    const queryString = query.toString();
    const suffix = queryString ? `?${queryString}` : "";
    window.location.hash = `#${mode}${suffix}`;
  }

  const clearPendingCircleInvite = useCallback(() => {
    setPendingCircleInvite(null);
    window.history.replaceState(null, "", hashWithoutParameter("circleInvite"));
  }, []);
  const clearPendingInvite = useCallback(() => {
    setPendingInvite(null);
    window.history.replaceState(null, "", hashWithoutParameter("invite"));
  }, []);
  const dismissAuthNotice = useCallback(() => setAuthNotice(""), []);
  const dismissAuthError = useCallback(() => setAuthError(""), []);

  useEffect(() => {
    const media = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!media) return undefined;
    const update = event => setSystemDark(event.matches);
    media.addEventListener?.("change", update);
    return () => media.removeEventListener?.("change", update);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      window.localStorage.setItem("gallerio-theme", themePreference);
    } catch (error) {
      console.warn("Theme preference could not be saved", error);
    }
  }, [theme, themePreference]);

  const toggleTheme = useCallback(() => {
    setThemePreference(current => current === "light" ? "dark" : current === "dark" ? "system" : "light");
  }, []);

  useEffect(() => {
    queueMicrotask(() => { void loadUser(); });
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.hash.slice(1));
    if (params.get("google") !== "success") return;
    let active = true;
    const completeGoogleSignIn = async () => {
      for (let attempt = 0; attempt < 12 && active; attempt += 1) {
        if (await loadUser()) {
          window.history.replaceState(null, "", window.location.pathname + window.location.search);
          return;
        }
        await new Promise(resolve => window.setTimeout(resolve, 250 * (attempt + 1)));
      }
      setAuthMode("login");
      setAuthError("Google sign-in completed, but the session could not be confirmed. Please sign in again.");
    };
    void completeGoogleSignIn();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.hash.slice(1));
    const token = params.get("verify");
    const invitationToken = params.get("invite");
    const circleInvitationToken = params.get("circleInvite");
    if (!token) return undefined;
    let active = true;
    api("/api/auth/verify-email", {
      method: "POST",
      body: JSON.stringify({
        token,
        ...(invitationToken ? { invitationToken } : {}),
        ...(circleInvitationToken ? { circleInvitationToken } : {})
      })
    }).then(result => {
      if (!active) return;
      setAuthNotice(result.invitationAccepted
        ? "Email verified and trusted-contact invitation accepted."
        : result.circleInvitationAccepted
          ? "Email verified and circle invitation accepted."
        : "Email verified successfully.");
      if (result.invitationAccepted) setPendingInvite(null);
      if (result.circleInvitationAccepted) setPendingCircleInvite(null);
    }).catch(reason => {
      if (active) setAuthError(reason.message);
    });
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    return () => { active = false; };
  }, []);

  const publicAlbumId = (() => {
    const params = new URLSearchParams(window.location.hash.startsWith("#") ? window.location.hash.slice(1) : "");
    return params.get("public-album");
  })();
  if (publicAlbumId) return <AlbumGallery albumId={publicAlbumId} />;
  if (!user) {
    if (authMode === "landing") {
      return <LandingPage onLogin={() => navigateAuth("login")} onRegister={() => navigateAuth("register")} />;
    }
    const authPage = authMode === "register"
      ? <Register
        invitationToken={pendingInvite}
        circleInvitationToken={pendingCircleInvite}
        onRegistered={() => navigateAuth("login")}
        onLogin={() => navigateAuth("login")}
      />
      : authMode === "forgot"
        ? <ForgetPassword onLogin={() => navigateAuth("login")} onLoggedIn={loadUser} />
        : <Login
          authError={authError}
          authNotice={authNotice}
          onDismissAuthError={dismissAuthError}
          onDismissAuthNotice={dismissAuthNotice}
          hasPendingInvite={Boolean(pendingInvite)}
          hasPendingCircleInvite={Boolean(pendingCircleInvite)}
          onLoggedIn={loadUser}
          onRegister={() => navigateAuth("register")}
          onForgot={() => navigateAuth("forgot")}
        />;
    return authPage;
  }
  return user.isAdmin
    ? <AdminDashboard user={user} onLogout={loadUser} theme={theme} onToggleTheme={toggleTheme} />
    : <UserDashboard
      user={user}
      theme={theme}
      onToggleTheme={toggleTheme}
      authError={authError}
      authNotice={authNotice}
      onDismissAuthError={dismissAuthError}
      onDismissAuthNotice={dismissAuthNotice}
      pendingInviteToken={pendingInvite}
      pendingCircleInviteToken={pendingCircleInvite}
      onInvitationHandled={clearPendingInvite}
      onCircleInvitationHandled={clearPendingCircleInvite}
      onUserUpdated={loadUser}
      onLogout={loadUser}
    />;
}

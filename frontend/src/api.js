export const API_BASE = import.meta.env.VITE_API_URL || "";

let csrfToken = null;

async function ensureCsrfToken() {
  if (csrfToken) return csrfToken;
  const response = await fetch(`${API_BASE}/api/auth/csrf`, { credentials: "include" });
  if (!response.ok) throw new Error(`Could not prepare a secure request (HTTP ${response.status})`);
  const body = await response.json();
  csrfToken = body.csrfToken;
  return csrfToken;
}

function responseError(body, status) {
  return body?.error || body?.message || `Request failed (HTTP ${status})`;
}

export async function api(path, options = {}) {
  const method = options.method || "GET";
  const headers = { ...(options.headers || {}) };
  if (!(options.body instanceof FormData)) headers["Content-Type"] = "application/json";

  if (!["GET", "HEAD", "OPTIONS"].includes(method)) {
    headers["X-CSRF-Token"] = await ensureCsrfToken();
  }

  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, { ...options, method, headers, credentials: "include" });
  } catch {
    throw new Error("Gallerio could not reach its server. Check that the backend is running and try again.");
  }
  if (response.ok && ["/api/auth/login", "/api/auth/logout"].includes(path)) csrfToken = null;
  if (!response.ok) {
    let message = `Request failed (HTTP ${response.status})`;
    try {
      const body = await response.json();
      message = responseError(body, response.status);
    } catch { /* Preserve the status code when the server does not return JSON. */ }
    throw new Error(message);
  }
  if (response.status === 204) return null;
  return response.json();
}

export async function uploadWithProgress(path, formData, onProgress) {
  const token = await ensureCsrfToken();
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${API_BASE}${path}`);
    xhr.withCredentials = true;
    xhr.setRequestHeader("X-CSRF-Token", token);
    xhr.upload.addEventListener("progress", event => {
      if (event.lengthComputable) onProgress?.(Math.round((event.loaded / event.total) * 100));
    });
    xhr.addEventListener("load", () => {
      let body = null;
      try { body = JSON.parse(xhr.responseText); } catch { /* The status still identifies an invalid response. */ }
      if (xhr.status < 200 || xhr.status >= 300) return reject(new Error(responseError(body, xhr.status)));
      resolve(body);
    });
    xhr.addEventListener("error", () => reject(new Error("Gallerio could not reach its server. Check that the backend is running and try again.")));
    xhr.send(formData);
  });
}

export function mediaUrl(assetId, variant = "thumbnail") {
  return `${API_BASE}/api/media/${assetId}/${variant}`;
}

export function profilePhotoUrl(userId, profilePhotoId) {
  const version = profilePhotoId ? `?v=${encodeURIComponent(profilePhotoId)}` : "";
  return `${API_BASE}/api/users/${userId}/profile-photo${version}`;
}

export function chatImageUrl(conversationId, messageId, variant = "content") {
  const suffix = variant === "thumbnail" ? "?variant=thumbnail" : "";
  return `${API_BASE}/api/conversations/${conversationId}/messages/${messageId}/image${suffix}`;
}

export function storyImageUrl(storyId, variant = "content") {
  const suffix = variant === "thumbnail" ? "?variant=thumbnail" : "";
  return `${API_BASE}/api/stories/${storyId}/image${suffix}`;
}

export function googleSignInUrl() {
  const returnOrigin = typeof window === "undefined" ? "" : window.location.origin;
  const params = new URLSearchParams({ returnOrigin });
  return `${API_BASE}/api/auth/google?${params}`;
}

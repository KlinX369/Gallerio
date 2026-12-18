function getFrontendOrigins() {
  return String(process.env.FRONTEND_ORIGINS || process.env.FRONTEND_URL || "http://localhost:5173")
    .split(",")
    .map(value => value.trim())
    .filter(Boolean)
    .map(value => {
      try { return new URL(value).origin; } catch { return null; }
    })
    .filter(Boolean);
}

function getFrontendUrl(requestedUrl) {
  const allowedOrigins = getFrontendOrigins();
  if (requestedUrl) {
    try {
      const requestedOrigin = new URL(requestedUrl).origin;
      if (allowedOrigins.includes(requestedOrigin)) return requestedOrigin;
    } catch {
      return allowedOrigins[0] || "http://localhost:5173";
    }
  }
  return allowedOrigins[0] || "http://localhost:5173";
}

module.exports = { getFrontendUrl, getFrontendOrigins };

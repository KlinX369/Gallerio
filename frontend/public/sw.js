self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open("gallerio-app-v1");
    await cache.addAll(["/", "/index.html", "/site.webmanifest"]);
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith("gallerio-app-") && key !== "gallerio-app-v1").map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        const cache = await caches.open("gallerio-app-v1");
        await cache.put("/index.html", response.clone());
        return response;
      } catch {
        return (await caches.match("/index.html")) || Response.error();
      }
    })());
    return;
  }
  if (new URL(request.url).pathname.startsWith("/assets/")) {
    event.respondWith((async () => {
      const cache = await caches.open("gallerio-app-v1");
      const cached = await cache.match(request);
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok) await cache.put(request, response.clone());
      return response;
    })());
  }
});

self.addEventListener("push", event => {
  let payload;
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { body: event.data?.text() || "" };
  }
  event.waitUntil(self.registration.showNotification(payload.title || "Gallerio", {
    body: payload.body || "You have a new notification.",
    icon: "/web-app-manifest-192x192.png",
    badge: "/favicon-96x96.png",
    data: { url: payload.url || "/#notifications" }
  }));
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const destination = new URL(event.notification.data?.url || "/#notifications", self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const existing = windows.find(client => client.url.startsWith(self.location.origin));
    if (existing) {
      await existing.navigate(destination);
      return existing.focus();
    }
    return self.clients.openWindow(destination);
  })());
});

// Push-only service worker for "you're up soon" alerts. No fetch handler: it never touches page loads or caching.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) {}
  e.waitUntil(self.registration.showNotification(d.title || "Heat alert", {
    body: d.body || "", tag: d.tag || "heat", icon: "/icon-192.png", data: { url: d.url || "/competitor" },
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || "/competitor";
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    for (const c of list) { try { if (new URL(c.url).pathname === new URL(url, self.location.origin).pathname && "focus" in c) return c.focus(); } catch (err) {} }
    return self.clients.openWindow(url);
  }));
});

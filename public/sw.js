// Service worker: shows call and message alerts when the dialer tab is not in front
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let d = {};
  try { d = event.data.json(); } catch { /* ignore */ }
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    // the open page already shows incoming calls and messages
    if (wins.some((w) => w.focused && w.visibilityState === "visible")) return;
    await self.registration.showNotification(d.title || "Dialer", {
      body: d.body || "",
      tag: d.tag || "dialer",
      renotify: true,
      requireInteraction: !!d.requireInteraction,
      vibrate: [300, 150, 300],
      data: { url: d.url || "/agent" },
    });
  })());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/agent";
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const w of wins) {
      if (new URL(w.url).origin === self.location.origin) { await w.focus(); return; }
    }
    await self.clients.openWindow(url);
  })());
});

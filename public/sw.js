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
    const incoming = d.kind === "incoming";
    // the page may have shown this incoming-call notification already
    if (incoming) {
      const open = await self.registration.getNotifications({ tag: d.tag || "call" });
      if (open.some((n) => n.data && n.data.kind === "incoming")) return;
    }
    await self.registration.showNotification(d.title || "Dialer", {
      ...(incoming ? { actions: [{ action: "accept", title: "Accept" }, { action: "reject", title: "Reject" }] } : {}),
      body: d.body || "",
      tag: d.tag || "dialer",
      renotify: true,
      requireInteraction: !!d.requireInteraction,
      vibrate: [300, 150, 300],
      data: { url: d.url || "/agent", kind: d.kind || "" },
    });
  })());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/agent";
  const action = event.action; // "accept", "reject", or "" when the notification itself was clicked
  event.waitUntil((async () => {
    const wins = (await self.clients.matchAll({ type: "window", includeUncontrolled: true }))
      .filter((w) => new URL(w.url).origin === self.location.origin);
    // the call lives in the open dialer page, so the page answers or rejects it
    if (action) for (const w of wins) w.postMessage({ type: "call-action", action });
    if (action === "reject") return;
    if (wins.length) { await wins[0].focus(); return; }
    await self.clients.openWindow(url);
  })());
});

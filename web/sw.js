// Shows train alerts. It caches nothing on purpose: old delays would be worse than none.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("push", (e) => {
  let m = {};
  try { m = e.data.json(); } catch { /* shown with the defaults */ }
  e.waitUntil(self.registration.showNotification(m.title || "Zugpuls", {
    body: m.body || "", tag: m.tag, renotify: !!m.tag, lang: m.lang, icon: "icons/icon-192.png", badge: "icons/badge.png", data: { url: m.url || "" },
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL(`./${e.notification.data?.url || ""}`, self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (open) => {
    const page = open[0];
    if (!page) return self.clients.openWindow(url);
    await page.focus();
    page.postMessage({ open: new URL(url).hash });
  }));
});

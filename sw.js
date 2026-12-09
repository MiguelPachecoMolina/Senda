// Service worker de Senda: guarda los archivos de la app para que abra sin internet.
// Los datos no pasan por aquí: Firestore los guarda en su propia caché (IndexedDB).
const VERSION = "senda-v24";
const ARCHIVOS = ["./", "index.html", "js/plataforma.js", "js/recordatorios.js", "manifest.webmanifest", "privacidad.html",
  "icons/icon.svg", "icons/icon-192.png", "icons/icon-512.png", "icons/maskable-512.png", "icons/badge-96.png", "icons/apple-touch-icon.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(ARCHIVOS)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k.startsWith("senda-v") && k !== VERSION) /* no toca la caché de /anterior/ */.map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// Primero la red (para recibir versiones nuevas); si no hay conexión, lo guardado.
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  if (url.pathname.includes("/anterior/")) return; // la copia de respaldo tiene su propio service worker
  e.respondWith(
    // cache:"no-cache" pide al servidor confirmar si hay versión nueva (GitHub Pages guarda 10 min).
    fetch(e.request.mode === "navigate" ? url.href : e.request, { cache: "no-cache" })
      .then((r) => { const copia = r.clone(); caches.open(VERSION).then((c) => c.put(e.request, copia)); return r; })
      .catch(() => caches.match(e.request).then((r) => r || caches.match("index.html")))
  );
});

// Avisos: llegan desde la función programada (Firebase Cloud Messaging) como datos.
// Los recordatorios traen botones: «Ya lo hice» y «En 1 hora» (o «Mañana» si es diario).
// Android los muestra; en iPhone Safari no permite botones en los avisos web.
const ACCION = "https://us-central1-senda-d46c5.cloudfunctions.net/accion";
self.addEventListener("push", (e) => {
  let d = {};
  try { const j = e.data ? e.data.json() : {}; d = j.data || j.notification || j; } catch (x) {}
  const conAcciones = !!(d.ref && d.u && d.firma);
  const tareas = [self.registration.showNotification(d.title || "Senda", {
    body: d.body || "", icon: "icons/icon-192.png", badge: "icons/badge-96.png",
    tag: d.tag || "senda", data: { url: d.url || "./", ref: d.ref || "", u: d.u || "", firma: d.firma || "" },
    actions: conAcciones ? [{ action: "hecha", title: "Ya lo hice" }, d.diario ? { action: "manana", title: "Mañana" } : { action: "pos", title: "En 1 hora" }] : []
  })];
  if (d.badge && self.navigator.setAppBadge) tareas.push(self.navigator.setAppBadge(+d.badge).catch(() => {}));
  e.waitUntil(Promise.all(tareas));
});
// Abre Senda (o la trae al frente) en la sección indicada.
function abrir(url) {
  return self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((cs) => {
    const c = cs.find((x) => x.url.startsWith(self.registration.scope));
    if (c) return c.navigate(url).then((v) => (v || c).focus()).catch(() => c.focus());
    return self.clients.openWindow(url);
  });
}
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const dt = e.notification.data || {};
  const url = new URL(dt.url || "./", self.registration.scope).href;
  // «Mañana» en un aviso diario: no hay nada que hacer, mañana vuelve a llegar.
  if (e.action === "manana") return;
  if ((e.action === "hecha" || e.action === "pos") && dt.ref) {
    e.waitUntil(fetch(ACCION, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ data: { u: dt.u, ref: dt.ref, a: e.action, firma: dt.firma } })
    }).then((r) => { if (!r.ok) throw new Error("accion " + r.status); })
      // Si no se pudo (sin internet, por ejemplo), se abre la app para hacerlo a mano.
      .catch(() => abrir(url)));
    return;
  }
  e.waitUntil(abrir(url));
});

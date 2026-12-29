/* FACTYOS — service worker
   Principe : on va TOUJOURS chercher la version la plus récente sur le site.
   La copie gardée en mémoire ne sert que lorsque le téléphone est hors connexion. */
/* Changer ce numéro à chaque mise à jour pour afficher « Nouvelle version disponible » */
var CACHE = "factyos-v4";
var BASE = ["./", "index.html", "confidentialite.html", "manifest.json"];

self.addEventListener("install", function (e) {
  self.skipWaiting(); // la nouvelle version prend la place de l'ancienne tout de suite
  e.waitUntil(
    caches.open(CACHE).then(function (c) {
      return Promise.all(BASE.map(function (u) { return c.add(u).catch(function () {}); }));
    })
  );
});

self.addEventListener("activate", function (e) {
  e.waitUntil(
    caches.keys()
      .then(function (keys) {
        return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
      })
      .then(function () { return self.clients.claim(); })
  );
});

self.addEventListener("fetch", function (e) {
  var req = e.request;
  if (req.method !== "GET") return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Supabase, polices, CDN : on ne touche à rien

  e.respondWith(
    fetch(req.url, { cache: "no-store", credentials: "same-origin" })
      .then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(CACHE).then(function (c) { c.put(req, copy); }).catch(function () {});
        }
        return res;
      })
      .catch(function () {
        return caches.match(req).then(function (r) {
          return r || (req.mode === "navigate" ? caches.match("index.html") : undefined);
        });
      })
  );
});

/* ---- Notifications push ---- */
self.addEventListener("push", function (e) {
  var d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) {}
  e.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
      // si l'app est ouverte et visible à l'écran, pas besoin de notification
      var visible = list.some(function (c) { return c.visibilityState === "visible"; });
      if (visible) return;
      return self.registration.showNotification(d.title || "Nouveau message", {
        body: d.body || "",
        icon: "icon-v4-192.png",
        tag: d.conversationId || "message",
        renotify: true,
        data: { conversationId: d.conversationId || null }
      });
    })
  );
});

self.addEventListener("notificationclick", function (e) {
  e.notification.close();
  var cid = e.notification.data && e.notification.data.conversationId;
  var url = new URL("./", self.registration.scope);
  if (cid) url.searchParams.set("c", cid);
  e.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
      for (var i = 0; i < list.length; i++) {
        var c = list[i];
        if ("focus" in c) {
          if (cid) c.postMessage({ type: "open-conv", conversationId: cid });
          return c.focus();
        }
      }
      return clients.openWindow(url.href);
    })
  );
});

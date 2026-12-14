/* FACTTOS — notifications push (Web Push)
   Bloc autonome, chargé après le reste de l'app. Il ajoute :
   - une case « Notifications de nouveaux messages » dans « Mon compte »
   - l'enregistrement du téléphone auprès de Supabase
   - l'ouverture de la bonne conversation quand on touche une notification */
(function () {
  "use strict";

  var VAPID = "BH7lCtnHNxiiLUntHHo2_iT5crqFAt3rFpKUhf6s5voB6tiCxBsEiWNLkR4pmUUzwsxPQS6iuiIFI0SbZy6j0eQ";
  var supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  var isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);
  var FLAG = "facttos_push_off";

  /* accès au client Supabase de l'app (exposé par index.html) */
  function A() { return window.FACTTOS || null; }
  function db() {
    var a = A();
    if (!a || !a.sb) throw new Error("L'app n'est pas à jour : ferme-la complètement puis rouvre-la.");
    return a.sb;
  }

  function flagGet() { try { return localStorage.getItem(FLAG) === "1"; } catch (e) { return false; } }
  function flagSet(on) { try { if (on) localStorage.setItem(FLAG, "1"); else localStorage.removeItem(FLAG); } catch (e) {} }

  function toKey(b64) {
    var pad = "=".repeat((4 - (b64.length % 4)) % 4);
    var raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
    var out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }

  function ready() { return navigator.serviceWorker.ready; }

  async function current() {
    if (!supported) return null;
    try { return await (await ready()).pushManager.getSubscription(); } catch (e) { return null; }
  }

  async function save(sub) {
    var j = sub.toJSON();
    if (!j.endpoint || !j.keys) throw new Error("Abonnement incomplet");
    var r = await db().rpc("save_push_subscription", { e: j.endpoint, k: j.keys.p256dh, a: j.keys.auth });
    if (r.error) throw r.error;
  }

  async function subscribe() {
    var reg = await ready();
    var sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toKey(VAPID) });
    return sub;
  }

  async function enable() {
    if (!supported) {
      throw new Error(isIOS
        ? "Sur iPhone, installe d'abord l'app sur l'écran d'accueil, puis ouvre-la depuis son icône."
        : "Les notifications ne sont pas disponibles sur ce navigateur.");
    }
    var perm = await Notification.requestPermission();
    if (perm !== "granted") {
      throw new Error("Autorisation refusée. Autorise les notifications pour FACTTOS dans les réglages du téléphone ou du navigateur.");
    }
    await save(await subscribe());
    flagSet(false);
  }

  async function disable() {
    var sub = await current();
    if (sub) {
      var r = await db().rpc("delete_push_subscription", { e: sub.endpoint });
      if (r.error) throw r.error;
      await sub.unsubscribe();
    }
    flagSet(true);
  }

  /* à la déconnexion : ce téléphone ne reçoit plus les notifications de ce compte */
  async function forget() {
    var sub = await current();
    if (sub) await db().rpc("delete_push_subscription", { e: sub.endpoint });
  }

  /* à la connexion : si les notifications sont déjà autorisées, on réassocie ce téléphone au compte */
  var synced = null;
  async function sync(uid) {
    if (!supported || Notification.permission !== "granted" || flagGet() || synced === uid) return;
    synced = uid;
    try { await save(await subscribe()); } catch (e) { synced = null; }
  }

  /* ---- Bandeau de proposition, affiché automatiquement après la connexion ----
     Le navigateur exige un geste de l'utilisateur pour autoriser les notifications :
     le bouton « Activer » du bandeau est ce geste. */
  var SNOOZE = "facttos_push_snooze";
  var prompted = false;
  function snoozed() { try { return Number(localStorage.getItem(SNOOZE) || 0) > Date.now(); } catch (e) { return false; } }
  function snooze(days) { try { localStorage.setItem(SNOOZE, String(Date.now() + days * 864e5)); } catch (e) {} }

  function maybePrompt() {
    if (prompted || !supported || document.getElementById("pushbar")) return;
    if (Notification.permission !== "default" || flagGet() || snoozed()) return;
    if (!A() || !A().me()) return;
    prompted = true;
    var bar = document.createElement("div");
    bar.id = "pushbar";
    bar.style.cssText = "position:fixed;left:10px;right:10px;top:calc(env(safe-area-inset-top,0px) + 10px);z-index:99999;background:#2B1250;color:#fff;padding:12px 14px;border-radius:14px;display:flex;gap:10px;align-items:center;justify-content:space-between;font-size:14px;box-shadow:0 4px 18px rgba(0,0,0,.35)";
    bar.innerHTML = '<span id="pushtxt">Recevoir une notification à chaque nouveau message ?</span>' +
      '<span style="display:flex;gap:8px;flex-shrink:0">' +
      '<button type="button" id="pushlater" style="color:#fff;padding:6px 8px;opacity:.8">Plus tard</button>' +
      '<button type="button" id="pushyes" style="background:#fff;color:#7B2FF7;border-radius:14px;padding:6px 14px;font-weight:700">Activer</button></span>';
    document.body.appendChild(bar);
    document.getElementById("pushlater").onclick = function () { snooze(7); bar.remove(); };
    document.getElementById("pushyes").onclick = async function () {
      var b = this; b.disabled = true;
      try { await enable(); bar.remove(); }
      catch (e) {
        if (Notification.permission === "denied") { bar.remove(); return; }
        document.getElementById("pushtxt").textContent = e && e.message ? e.message : String(e);
        b.disabled = false;
      }
    };
  }

  /* ---- Case à cocher dans « Mon compte » ---- */
  var note = null;
  function showNote(t, ok) { if (!note) return; note.hidden = !t; note.textContent = t || ""; note.style.color = ok ? "#2E9E5B" : "#D6336C"; }

  async function refresh() {
    var cb = document.getElementById("acn");
    if (!cb) return;
    if (!supported) {
      cb.checked = false; cb.disabled = true;
      showNote(isIOS
        ? "Sur iPhone : installe d'abord l'app sur l'écran d'accueil pour recevoir les notifications."
        : "Notifications non disponibles sur ce navigateur.");
      return;
    }
    cb.disabled = false;
    var s = await current();
    cb.checked = Notification.permission === "granted" && !!s;
    if (Notification.permission === "denied") {
      showNote("Notifications bloquées : autorise-les dans les réglages du navigateur.");
      return;
    }
    if (cb.checked) {
      showNote("Vérification de l'enregistrement…", true);
      try { await save(s); showNote("✓ Ce téléphone est enregistré pour les notifications.", true); }
      catch (e) {
        showNote("Enregistrement impossible : " + (e && e.message ? e.message : String(e)) + (e && e.code ? " [" + e.code + "]" : ""));
      }
    } else showNote("");
  }

  function buildUI() {
    var alo = document.getElementById("alo");
    if (!alo || document.getElementById("acn")) return;
    var lab = document.createElement("label");
    lab.style.cssText = "display:flex;gap:8px;align-items:center;margin-bottom:12px;font-size:14px";
    lab.innerHTML = '<input type="checkbox" id="acn"> Notifications de nouveaux messages';
    note = document.createElement("p");
    note.id = "acnm"; note.hidden = true;
    note.style.cssText = "margin:-6px 0 12px;font-size:13px;color:#D6336C";
    alo.parentNode.insertBefore(lab, alo);
    alo.parentNode.insertBefore(note, alo);

    document.getElementById("acn").onchange = async function () {
      var want = this.checked, cb = this;
      cb.disabled = true; showNote("");
      try { if (want) await enable(); else await disable(); }
      catch (e) { cb.checked = !want; showNote(e && e.message ? e.message : String(e)); }
      cb.disabled = false;
    };

    var dlg = document.getElementById("ac");
    if (dlg) {
      new MutationObserver(function () { if (dlg.open) refresh(); })
        .observe(dlg, { attributes: true, attributeFilter: ["open"] });
    }
  }

  /* ---- Ouvrir la bonne conversation ---- */
  function openConv(id) {
    if (!id) return;
    var n = 0, reloaded = false;
    function go() {
      n++;
      var a = A();
      if (a && a.me() && Array.isArray(a.convs())) {
        if (a.convs().some(function (c) { return c.id === id; })) { a.open(id); return; }
        if (!reloaded && n > 6) {
          reloaded = true;
          Promise.resolve(a.reload()).catch(function () {}).then(function () { setTimeout(go, 300); });
          return;
        }
      }
      if (n < 40) setTimeout(go, 500);
    }
    go();
  }

  buildUI();

  if (A() && A().sb && A().sb.auth) {
    var auth = A().sb.auth;
    auth.onAuthStateChange(function (ev, s) {
      if (s && s.user && (ev === "SIGNED_IN" || ev === "INITIAL_SESSION")) {
        setTimeout(function () { sync(s.user.id); }, 2000);
        setTimeout(maybePrompt, 5000);
      }
    });
    var so = auth.signOut;
    auth.signOut = function () {
      var a = arguments;
      return Promise.race([
        forget().catch(function () {}),
        new Promise(function (r) { setTimeout(r, 2500); })
      ]).then(function () { return so.apply(auth, a); });
    };
  }

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.addEventListener("message", function (e) {
      var d = e.data || {};
      if (d.type === "open-conv") openConv(d.conversationId);
    });
  }

  try {
    var c = new URLSearchParams(location.search).get("c");
    if (c) {
      openConv(c);
      history.replaceState(history.state, "", location.pathname + location.hash);
    }
  } catch (e) {}
})();

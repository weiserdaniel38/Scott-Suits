// Home Screen app helper (Daniel, 2026-11-01), and quick refreshes
// (Daniel, 2026-12-27: "Refreshing the landing page still takes too long").
//
// 1. When a PAGE fails to load (no signal) it shows offline.html instead of
//    Safari's error screen. Pages themselves always come from the network,
//    so an update to the site shows on the very next load.
// 2. Files whose address carries a ?v= tag (scripts, styles, fonts, photos)
//    are kept on the phone and used straight away. Without this a refresh
//    asked the server about some 40 files one by one, and every site update
//    made the phone download all of them again, changed or not. A new ?v=
//    tag is a new address, so it is always fetched fresh, and the old copy
//    is dropped. A copy older than an hour is also checked in the background,
//    in case a file ever changes without its tag.
// Everything else (Supabase, Stripe, photos without a tag, videos) goes
// straight to the network untouched. Bump VERSION if offline.html changes.
var VERSION = "offline-v7";
var FILES = "files-v1";
var OFFLINE_URL = "/offline.html";
var RECHECK_AFTER = 60 * 60 * 1000;
var KEEP = /\.(js|css|png|jpe?g|webp|ico|woff2?)$/;
// The one outside file the page needs to start (a pinned major version).
var SUPABASE_JS = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.js";

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(VERSION).then(function (cache) {
      return cache.addAll([OFFLINE_URL]);
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== VERSION && k !== FILES; })
        .map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

function kept(href) {
  if (href === SUPABASE_JS) return true;
  var url = new URL(href);
  return url.origin === self.location.origin && url.searchParams.has("v") && KEEP.test(url.pathname);
}

// Fetch a file and keep it, dropping copies of it under an older tag.
function fetchAndKeep(href, how) {
  return fetch(href, { mode: "cors", credentials: "omit", cache: how || "default" }).then(function (res) {
    if (res.status !== 200) return res;
    var copy = res.clone(), path = href.split("?")[0];
    var saved = caches.open(FILES).then(function (cache) {
      return cache.keys().then(function (reqs) {
        return Promise.all(reqs.filter(function (r) {
          return r.url !== href && r.url.split("?")[0] === path;
        }).map(function (r) { return cache.delete(r); }));
      }).then(function () { return cache.put(href, copy); });
    }).catch(function () { /* storage full: just don't keep it */ });
    return { res: res, saved: saved };
  }).then(function (r) { return r.res ? r : { res: r, saved: Promise.resolve() }; });
}

self.addEventListener("fetch", function (event) {
  var req = event.request;
  if (req.method !== "GET") return;
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req).catch(function () {
        return caches.match(OFFLINE_URL);
      })
    );
    return;
  }
  if (req.headers.has("range") || !kept(req.url)) return;
  var href = req.url;
  var found = caches.open(FILES).then(function (cache) { return cache.match(href); })
    .catch(function () { return undefined; });
  var fresh = null;
  event.respondWith(found.then(function (hit) {
    if (hit) return hit;
    fresh = fetchAndKeep(href);
    return fresh.then(function (r) { return r.res; });
  }));
  event.waitUntil(found.then(function (hit) {
    if (!hit) return fresh && fresh.then(function (r) { return r.saved; });
    var age = Date.now() - Date.parse(hit.headers.get("date") || 0);
    if (age < RECHECK_AFTER) return;
    // After the page has settled, so it never competes with the page itself.
    return new Promise(function (done) { setTimeout(done, 4000); })
      .then(function () { return fetchAndKeep(href, "no-cache"); })
      .then(function (r) { return r.saved; });
  }).catch(function () { /* no signal: the kept copy is fine */ }));
});

// The page names the files it already loaded before this helper took over
// (brand.js), so the very next refresh is quick too.
self.addEventListener("message", function (event) {
  var list = event.data && event.data.keep;
  if (!Array.isArray(list)) return;
  event.waitUntil(caches.open(FILES).then(function (cache) {
    return Promise.all(list.filter(function (u) { return typeof u === "string" && kept(u); }).map(function (href) {
      return cache.match(href).then(function (hit) {
        return hit ? null : fetchAndKeep(href).then(function (r) { return r.saved; });
      });
    }));
  }).catch(function () {}));
});

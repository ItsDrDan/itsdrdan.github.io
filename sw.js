/* Dr. Dan's Study Hub app: offline support for the whole site (every repo under itsdrdan.github.io/).
   It sits at the site root, so one install of the Study Hub app covers /games/, /moles/, /demos/ and the rest.
   Repos with their own sw.js (finalexam, MCAT, teas, virtualpractical) keep using theirs: a browser always uses
   the closest one, so this file never sees their pages once they are registered.

   - Pages (.html, folder addresses): network first, so updates show up right away; the saved copy is used offline
     or when the network takes longer than 4 seconds. Saved under the address without ?query or #hash.
   - Files with a version stamp (?v=…): saved copy first (a new stamp is a new file).
   - Pictures: saved copy first, refreshed in the background so new art shows up on the next visit.
   - Everything else on this site (scripts, styles, data): network first, saved copy offline.
   - Google Fonts are saved so the app looks right offline. All other outside addresses (YouTube, stats, Firebase,
     Apps Script, Canvas) always go to the network: videos need internet.
   - Files over 8 MB (textbook PDFs, audio) and partial (range) requests are never saved.
   - "Save for offline" in the hub sends {type: "save", urls: [...], files: [...]} with a MessageChannel port: each
     page is saved with the files it loads (and the files its own scripts name), plus every file in `files` (the
     game's file list from games/data/offline.json), and progress is posted back.
   Bump CACHE only when saved copies must all be thrown away. */
const CACHE = "ddapp-1";
const SLOW_MS = 4000;
const MAX_BYTES = 8 * 1024 * 1024;
const FONT_HOSTS = ["fonts.googleapis.com", "fonts.gstatic.com"];
const ASSET_EXT = /\.(js|mjs|css|json|png|svg|webp|jpe?g|gif|ico|woff2?|ttf|mp3|wav|ogg|csv|txt|webmanifest)$/i;

self.addEventListener("install", e => { e.waitUntil(self.skipWaiting()); });
self.addEventListener("activate", e => {
  e.waitUntil((async () => {
    const ks = await caches.keys();
    await Promise.all(ks.filter(k => k.startsWith("ddapp-") && k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

const okToKeep = res => {
  if (!res || !(res.ok || res.type === "opaque") || res.status === 206) return false;
  const n = +res.headers.get("content-length");
  return !(n > MAX_BYTES);
};
const isPage = url => url.pathname.endsWith("/") || /\.html?$/i.test(url.pathname);
/* the address a page is saved under: no ?query or #hash, and x/index.html is the same page as x/ */
function pageKey(u) { const x = new URL(u); x.search = ""; x.hash = ""; x.pathname = x.pathname.replace(/\/index\.html$/i, "/"); return x.href; }

function offlinePage() {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f6faf7;color:#1f3a40;font:17px/1.5 system-ui,-apple-system,sans-serif;text-align:center;padding:24px;box-sizing:border-box}
main{max-width:420px}h1{font-size:1.4rem;margin:.2em 0}a{display:inline-block;margin-top:14px;background:#23776c;color:#fff;font-weight:800;text-decoration:none;padding:12px 20px;border-radius:14px}</style></head>
<body><main><div style="font-size:3rem" aria-hidden="true">📶</div><h1>You're offline</h1>
<p>This page isn't saved on this phone yet. Games you've opened before, and courses you saved for offline, still work.</p>
<a href="/games/">Back to the Study Hub</a></main></body></html>`;
  return new Response(html, {status: 503, statusText: "Offline", headers: {"Content-Type": "text/html; charset=utf-8"}});
}
const offlineFile = () => new Response("", {status: 503, statusText: "Offline"});

/* keep a response; a ?v= file replaces the older versions of the same file */
async function keep(cache, key, res, versioned) {
  if (!okToKeep(res) || res.redirected) return;
  try {
    if (versioned) {
      const k = new URL(typeof key === "string" ? key : key.url);
      for (const old of await cache.keys(k.origin + k.pathname, {ignoreSearch: true})) if (old.url !== k.href) await cache.delete(old);
    }
    await cache.put(key, res);
  } catch (err) {}
}
/* a folder asked for without its slash (/games) was saved as /games/ */
const slashKey = key => { const u = new URL(key); return !u.pathname.endsWith("/") && !/\.[a-z0-9]+$/i.test(u.pathname) ? u.href + "/" : null; };

async function networkFirst(req, key, page) {
  const cache = await caches.open(CACHE);
  const saved = async () => (await cache.match(key)) || (await cache.match(key, {ignoreSearch: true})) ||
    (slashKey(key) ? await cache.match(slashKey(key)) : undefined);
  const net = fetch(page ? new Request(req.url, {cache: "no-cache", credentials: "same-origin"}) : req).then(res => {
    /* a page that moved (/games -> /games/): send the browser to the new address instead of handing back a
       followed redirect, which browsers refuse for page loads */
    if (res.redirected && page) return Response.redirect(res.url, 302);
    keep(cache, key, res.clone(), false);
    return res;
  });
  try {
    if (!page) return await net;
    /* a page on a slow connection: show the saved copy after a few seconds */
    const slow = new Promise(r => setTimeout(r, SLOW_MS)).then(saved);
    const first = await Promise.race([net, slow]);
    return first || await net;
  } catch (err) { return (await saved()) || (page ? offlinePage() : offlineFile()); }
}
async function savedFirst(req, refresh, versioned) {
  const cache = await caches.open(CACHE), hit = await cache.match(req);
  const fresh = fetch(req).then(res => { keep(cache, req, res.clone(), versioned); return res; });
  if (hit) { if (refresh) fresh.catch(() => {}); return hit; }
  try { return await fresh; } catch (err) { return (await cache.match(req, {ignoreSearch: true})) || offlineFile(); }
}

/* these sites have their own offline script, which looks after their pages (other games may still borrow
   a file from them, such as finalexam/assets/present.js, and those are saved here as usual) */
const OWN_WORKER = /^\/(finalexam|MCAT|teas|virtualpractical)\//;

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET" || req.headers.has("range")) return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) {
    if (FONT_HOSTS.includes(url.hostname)) e.respondWith(savedFirst(req, true));
    return;
  }
  if (url.pathname === "/sw.js" || url.pathname === "/sw-off.js") return;
  if (req.mode === "navigate" || isPage(url)) {
    if (!OWN_WORKER.test(url.pathname)) e.respondWith(networkFirst(req, pageKey(url), req.mode === "navigate"));
    return;
  }
  if (/[?&]v=/.test(url.search)) { e.respondWith(savedFirst(req, false, true)); return; }
  if (/\.(png|svg|webp|jpe?g|gif|ico)$/i.test(url.pathname)) { e.respondWith(savedFirst(req, true)); return; }
  e.respondWith(networkFirst(req, req.url, false));
});

/* ---------- "Save for offline" ---------- */
function refsIn(text, base, kind, page) {
  const out = new Set(), add = (s, b) => {
    if (!s || /^(data:|blob:|mailto:|javascript:|#)/i.test(s) || s.includes("${")) return;
    try {
      const u = new URL(s, b); u.hash = "";
      if (u.origin === location.origin ? ASSET_EXT.test(u.pathname) : FONT_HOSTS.includes(u.hostname)) out.add(u.href);
    } catch (err) {}
  };
  if (kind === "html") for (const m of text.matchAll(/<(?:script|img|source|audio|link)\b[^>]*?\s(?:src|href)\s*=\s*["']([^"']+)["']/gi)) add(m[1], base);
  if (kind === "css") { for (const m of text.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/gi)) add(m[1], base); return out; }
  /* quoted file names inside scripts (fetch('data/bank.json'), images drawn by a game): a script's fetch() is
     read against the page that loaded it, so resolve against that page */
  for (const m of text.matchAll(/["'`]((?:\.{0,2}\/|https:\/\/itsdrdan\.github\.io\/)?[\w\-./]+\.(?:js|json|css|png|svg|webp|jpe?g|gif|mp3|wav|csv|txt)(?:\?v=[\w.-]+)?)["'`]/gi)) add(m[1], page);
  return out;
}
async function saveOne(cache, href) {
  const u = new URL(href), page = u.origin === location.origin && isPage(u);
  const key = page ? pageKey(href) : href;
  if (page && OWN_WORKER.test(u.pathname)) return null;
  const same = u.origin === location.origin;
  /* Google Fonts allow cross-site reads, so fetch them the cross-site way (an opaque copy can't be checked) */
  const res = await fetch(href, {cache: "no-cache", credentials: same ? "same-origin" : "omit", mode: same ? "same-origin" : "cors"});
  if (!okToKeep(res) || res.redirected) return null;
  const type = res.headers.get("content-type") || "";
  const text = /html|javascript|css/.test(type) && res.type !== "opaque" ? await res.clone().text() : null;
  await keep(cache, key, res, /[?&]v=/.test(u.search));
  return text == null ? null : {text, kind: /html/.test(type) ? "html" : /css/.test(type) ? "css" : "js"};
}
async function savePages(urls, files, port) {
  const cache = await caches.open(CACHE), seen = new Set(), queue = [];
  let done = 0, failed = 0;
  const tell = extra => { try { port && port.postMessage(Object.assign({done, total: seen.size, failed}, extra)); } catch (err) {} };
  const push = (href, depth, page) => { if (!seen.has(href) && seen.size < 600 * urls.length + files.length) { seen.add(href); queue.push([href, depth, page || href]); } };
  for (const u of urls) push(new URL(u, location.origin).href, 0);
  /* the game's own file list (games/data/offline.json): pictures whose names a game builds in code */
  for (const f of files) { try { const u = new URL(f, location.origin); if (u.origin === location.origin) push(u.href, 1, u.href); } catch (err) {} }
  const worker = async () => {
    while (queue.length) {
      const [href, depth, page] = queue.shift();
      try {
        const got = await saveOne(cache, href);
        /* a page's files, and the files its same-site scripts name; one step deep is enough */
        /* Google Fonts style sheets are followed too, at any depth, so the font files they name are saved */
        const from = new URL(href);
        if (got && ((depth < 2 && from.origin === location.origin) || (got.kind === "css" && FONT_HOSTS.includes(from.hostname)))) for (const r of refsIn(got.text, href, got.kind, page)) push(r, depth + 1, page);
        /* only a page that could not be saved counts as a failure: guessed file names may not exist */
        if (!got && depth === 0 && !(await cache.match(pageKey(href)))) failed++;
      } catch (err) { if (depth === 0) failed++; }
      done++; if (done % 5 === 0) tell();
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  tell({finished: true});
}
async function savedStatus(urls) {
  const cache = await caches.open(CACHE), out = {};
  for (const u of urls) out[u] = !!(await cache.match(pageKey(new URL(u, location.origin).href)));
  return out;
}
self.addEventListener("message", e => {
  const d = e.data || {}, port = e.ports && e.ports[0];
  if (d.type === "save" && Array.isArray(d.urls)) e.waitUntil(savePages(d.urls.slice(0, 80), Array.isArray(d.files) ? d.files.slice(0, 4000) : [], port));
  else if (d.type === "status" && Array.isArray(d.urls) && port) e.waitUntil(savedStatus(d.urls.slice(0, 200)).then(s => port.postMessage(s)));
});

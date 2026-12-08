/* Kill switch for the site-wide offline script (sw.js).
   If sw.js ever breaks the site, copy this file over it:  cp sw-off.js sw.js  then commit and push.
   Each phone that has the app picks up the new sw.js on its next visit (browsers check it at least once a day);
   this version throws away the saved copies, removes itself and reloads open pages from the live site.
   It touches only the Study Hub app's saved copies (ddapp-*), never another site's offline files. */
self.addEventListener("install", e => { e.waitUntil(self.skipWaiting()); });
self.addEventListener("activate", e => {
  e.waitUntil((async () => {
    const ks = await caches.keys();
    await Promise.all(ks.filter(k => k.startsWith("ddapp-")).map(k => caches.delete(k)));
    await self.registration.unregister();
    for (const c of await self.clients.matchAll({type: "window"})) { try { c.navigate(c.url); } catch (err) {} }
  })());
});

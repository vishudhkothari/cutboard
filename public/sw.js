/* Cutboard service worker — deliberately minimal.
   Strategy:
   - Navigations: NETWORK FIRST (so a new deploy is never stuck behind a
     stale cached index.html), falling back to cache when offline.
   - Hashed build assets (/assets/*): cache-first — their names change
     every build, so they are immutable by construction.
   Data (Supabase) is never intercepted. */
const CACHE = 'cutboard-v6'

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(['/'])))
  self.skipWaiting()
})

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('cutboard-') && key !== CACHE).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  )
})

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin) return

  if (e.request.mode === 'navigate') {
    e.respondWith(
      fetch(e.request)
        .then(async response => {
          if (response.ok && url.pathname === '/') {
            try {
              const cache = await caches.open(CACHE)
              await cache.put('/', response.clone())
            } catch {
              // A failed cache update should not replace a successful navigation.
            }
          }
          return response
        })
        .catch(async () => (await caches.match('/')) ?? Response.error())
    )
    return
  }

  if (url.pathname.startsWith('/assets/') || url.pathname.match(/\.(png|svg|webmanifest)$/)) {
    e.respondWith(
      caches.open(CACHE).then(async c => {
        const hit = await c.match(e.request)
        if (hit) return hit
        const r = await fetch(e.request)
        if (r.ok) c.put(e.request, r.clone())
        return r
      })
    )
  }
})

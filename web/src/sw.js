const CACHE = 'klar-__VERSION__', PHOTOS = 'klar-photos'
const FILES = __FILES__

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()))
})
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== PHOTOS).map(k => caches.delete(k))))
    .then(() => self.clients.claim()))
})
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return
  if (e.request.mode === 'navigate') return e.respondWith(page(e.request))
  if (url.pathname.startsWith('/assets/')) return e.respondWith(cached(e.request, CACHE))
  if (url.pathname.startsWith('/images/')) return e.respondWith(cached(e.request, PHOTOS))
  e.respondWith(fetch(e.request).catch(() => caches.match(e.request).then(r => r ?? Response.error())))
})

/** Свежая страница, если сеть отвечает быстро; иначе сохранённая. */
async function page(req) {
  const saved = await caches.match('/')
  const fresh = fetch(req)
  if (!saved) return fresh
  const slow = new Promise(r => setTimeout(r, 2500, saved))
  return Promise.race([fresh.then(r => (r.ok ? r : saved)).catch(() => saved), slow])
}
async function cached(req, name) {
  const hit = await caches.match(req)
  if (hit) return hit
  const res = await fetch(req)
  if (res.ok) (await caches.open(name)).put(req, res.clone())
  return res
}

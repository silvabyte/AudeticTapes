// Audetic Tapes service worker: keeps the app shell available offline, so
// the shelf (which lives on the device) opens without a connection.
//
// It only ever touches this origin's app files. It never intercepts:
//   - the Locker relay (/l/*): sync must always reach the network, and its
//     responses are never cached;
//   - anything on another origin: artists' manifests, catalogs and audio
//     stream straight from their own sites, under their own caching.
const CACHE = 'audetic-tapes-shell-v1'
const SHELL = [
  '/',
  '/manifest.webmanifest',
  '/icons/icon.svg',
  '/icons/icon-192.png',
]

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)))
  self.skipWaiting()
})

self.addEventListener('activate', event => {
  event.waitUntil(
    caches
      .keys()
      .then(keys =>
        Promise.all(
          keys.filter(key => key !== CACHE).map(key => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  )
})

const isRelay = pathname => pathname === '/l' || pathname.startsWith('/l/')

self.addEventListener('fetch', event => {
  const request = event.request
  const url = new URL(request.url)
  if (
    request.method !== 'GET' ||
    url.origin !== self.location.origin ||
    isRelay(url.pathname) ||
    url.pathname.startsWith('/.well-known/')
  ) {
    return
  }

  // Every page is the same app shell (the routes are client-side), so a
  // navigation that can't reach the network gets the cached one.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then(response => {
          if (response.ok) {
            const copy = response.clone()
            caches.open(CACHE).then(cache => cache.put('/', copy))
          }
          return response
        })
        .catch(() => caches.match('/')),
    )
    return
  }

  event.respondWith(
    caches.match(request).then(
      cached =>
        cached ??
        fetch(request).then(response => {
          if (response.ok && url.pathname.startsWith('/assets/')) {
            const copy = response.clone()
            caches.open(CACHE).then(cache => cache.put(request, copy))
          }
          return response
        }),
    ),
  )
})

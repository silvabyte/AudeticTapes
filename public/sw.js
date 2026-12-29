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
  '/manifest.webmanifest',
  '/icons/icon.svg',
  '/icons/icon-192.png',
]

// The page and the scripts and styles it names. On a fan's first visit those
// load before this worker is in charge, so it fetches them itself: one visit
// is enough to open Tapes offline.
const cacheApp = async () => {
  const cache = await caches.open(CACHE)
  const page = await fetch('/', { cache: 'no-cache' })
  if (!page.ok) {
    throw new Error(`The app answered ${page.status}`)
  }
  const html = await page.clone().text()
  const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(
    ([, path]) => path,
  )
  await cache.addAll([...SHELL, ...assets])
  await cache.put('/', page)
}

self.addEventListener('install', event => {
  event.waitUntil(cacheApp())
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
        .catch(() => caches.match('/', { ignoreVary: true })),
    )
    return
  }

  // Whatever headers a file's answer varies by, its name says which version it
  // is, so a cached copy always fits. (The page asks for its scripts with other
  // headers than this worker did, which would otherwise count as a miss.)
  event.respondWith(
    caches.match(request, { ignoreVary: true }).then(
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

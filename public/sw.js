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

const isPage = response =>
  response.ok &&
  (response.headers.get('content-type') ?? '').includes('text/html')

// An unknown path gets the page (the routes are client-side), so a script
// that has since been replaced answers 200 with HTML. That is not the script.
const fetchAsset = async path => {
  const response = await fetch(path)
  if (!response.ok || isPage(response)) {
    throw new Error(`${path} answered ${response.status}`)
  }
  return response
}

// Keeps `page` (the app's HTML) as the one to open offline, with the scripts
// and styles it names. The page is swapped in last, once everything it needs
// is here: a release that only half arrives on a bad connection leaves the
// complete one before it in place. Files of older releases are then let go,
// so they don't eat into the room for saved songs.
const keepApp = async page => {
  if (!isPage(page)) {
    return
  }
  const cache = await caches.open(CACHE)
  const html = await page.clone().text()
  const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(
    ([, path]) => path,
  )
  if (assets.length === 0) {
    return
  }
  const fetched = await Promise.all(
    assets.map(async path => {
      if (await cache.match(path, { ignoreVary: true })) {
        return false
      }
      await cache.put(path, await fetchAsset(path))
      return true
    }),
  )
  await cache.put('/', page)
  // NOTE: Only a new release clears out the files before it. Files the page
  // doesn't name (parts the app loads later) belong to the release that
  // fetched them, and stay until the next one.
  if (!fetched.includes(true)) {
    return
  }
  const kept = await cache.keys()
  await Promise.all(
    kept
      .map(request => new URL(request.url).pathname)
      .filter(path => path.startsWith('/assets/') && !assets.includes(path))
      .map(path => cache.delete(path, { ignoreVary: true })),
  )
}

// On a fan's first visit the page and its files load before this worker is
// in charge, so it fetches them itself: one visit is enough to open Tapes
// offline.
const cacheApp = async () => {
  const cache = await caches.open(CACHE)
  const page = await fetch('/', { cache: 'no-cache' })
  if (!isPage(page)) {
    throw new Error(`The app answered ${page.status}`)
  }
  await cache.addAll(SHELL)
  await keepApp(page)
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
          // NOTE: A release that can't be kept whole isn't kept at all; the
          // next visit tries again.
          const kept = keepApp(response.clone()).catch(() => undefined)
          try {
            event.waitUntil(kept)
          } catch {
            // NOTE: Too late to hold the worker open for it. It still runs
            // for as long as the worker lives.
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
          if (
            response.ok &&
            !isPage(response) &&
            url.pathname.startsWith('/assets/')
          ) {
            const copy = response.clone()
            caches.open(CACHE).then(cache => cache.put(request, copy))
          }
          return response
        }),
    ),
  )
})

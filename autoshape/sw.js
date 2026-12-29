// Service worker: keeps a copy of the app on the device, so it opens without a connection.
// The newest files from the server always win. The saved copy is only used when the server
// can't be reached or is slow, so there is no version number to change when you publish.

const CACHE = 'autoshape'
const SLOW_MS = 3000

/** Everything the app needs offline. Add new files here (npm test checks this list). */
const FILES = [
  './',
  'style.css',
  'icons.svg',
  'favicon.svg',
  'manifest.webmanifest',
  'app-icons/apple-touch-icon.png',
  'app-icons/icon-192.png',
  'app-icons/icon-512.png',
  'app-icons/maskable-512.png',
  'fonts/doto-700.woff2',
  'fonts/google-sans-flex.woff2',
  'fonts/jetbrains-mono-500.woff2',
  'js/app.js',
  'js/classifier.js',
  'js/data.js',
  'js/install.js',
  'js/photo.js',
  'js/scans.js',
  'js/views.js',
  'samples/hatchback.jpg',
  'samples/low-confidence.jpg',
  'samples/pickup.jpg',
  'samples/sedan.jpg',
  'samples/suv.jpg',
]

self.addEventListener('install', (event) => {
  self.skipWaiting()
  const requests = FILES.map((file) => new Request(file, { cache: 'reload' }))
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(requests)))
})

self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('fetch', (event) => {
  const { request } = event
  // Photos sent to the model, range requests, and pictures from other sites go straight to the network.
  if (
    request.method !== 'GET' ||
    new URL(request.url).origin !== location.origin ||
    request.headers.has('range')
  ) return

  const fresh = fetchAndSave(request)
  event.waitUntil(fresh.catch(() => {}))
  event.respondWith(freshOrSaved(request, fresh))
})

async function fetchAndSave(request) {
  const response = await fetch(request, { cache: 'no-cache' }) // always ask the server for changes
  if (response.status === 200 && response.type === 'basic') {
    const copy = response.clone()
    const cache = await caches.open(CACHE)
    await cache.put(request, copy).catch(() => {}) // a full disk shouldn't break the page
  }
  return response
}

async function freshOrSaved(request, fresh) {
  // The app is a single page, so opening any address in it shows the same saved page.
  const saved = await caches.match(request.mode === 'navigate' ? './' : request, { ignoreSearch: true })
  if (!saved) return fresh
  const slow = new Promise((resolve) => setTimeout(resolve, SLOW_MS, saved))
  return Promise.race([fresh, slow]).catch(() => saved)
}

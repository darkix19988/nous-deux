// Service worker : l'app s'ouvre même sans réseau (réseau d'abord, cache en secours).
// Les appels à l'API GitHub ne passent pas par ici.
const CACHE = 'nous-deux-v7';
const SHELL = [
  './',
  'index.html',
  'app.css',
  'app.js',
  'core.js',
  'crypto.js',
  'store.js',
  'cache.js',
  'etat.js',
  'donnees.js',
  'vues.js',
  'questions.js',
  'jeux.js',
  'manifest.webmanifest',
  'assets/icon.svg',
  'assets/icon-192.png',
  'assets/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE)
    .then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    fetch(req, { cache: 'no-cache' })
      .then((rep) => {
        if (rep.ok) {
          const copie = rep.clone();
          caches.open(CACHE).then((c) => c.put(req, copie));
        }
        return rep;
      })
      .catch(() => caches.match(req, { ignoreSearch: true })),
  );
});

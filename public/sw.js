/* ============================================================
   Offline copy of the site itself. The network always comes first, so a
   deploy shows up at once; the saved copy is used only when a request
   fails. Files in Drive, sign-in and Firestore are left alone.
   SHELL must list every file of the site (a unit test checks).
   ============================================================ */
const CACHE = 'acce-shell-v1';
const SHELL = [
  './',
  'apple-touch-icon.png',
  'assets/acce-crest-192.png',
  'assets/acce-logo.png',
  'assets/gstu-logo.png',
  'css/style.css',
  'favicon-32.png',
  'favicon-48.png',
  'favicon.ico',
  'icon-192.png',
  'icon-512.png',
  'icon-maskable-512.png',
  'js/app.js',
  'js/config.js',
  'js/lib/dom.js',
  'js/lib/infer.js',
  'js/lib/route.js',
  'js/lib/search.js',
  'js/lib/titles.js',
  'js/services/backend.js',
  'js/services/catalog.js',
  'js/services/drive.js',
  'js/services/firebase.js',
  'js/services/shelf.js',
  'js/services/storage.js',
  'js/services/student.js',
  'js/taxonomy.js',
  'js/views/about.js',
  'js/views/admin.js',
  'js/views/browse.js',
  'js/views/course.js',
  'js/views/file.js',
  'js/views/gate.js',
  'js/views/home.js',
  'js/views/library.js',
  'js/views/metaform.js',
  'js/views/my.js',
  'js/views/preview.js',
  'js/views/profile.js',
  'js/views/quicksearch.js',
  'js/views/rows.js',
  'js/views/saved.js',
  'js/views/search.js',
  'js/views/signin.js',
  'js/views/submit.js',
  'js/views/wanted.js',
  'manifest.webmanifest'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('acce-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

const keep = (request, response) => {
  if (response.ok) { const copy = response.clone(); caches.open(CACHE).then((c) => c.put(request, copy)).catch(() => {}); }
  return response;
};

self.addEventListener('fetch', (e) => {
  const { request } = e, url = new URL(request.url);
  if (request.method !== 'GET') return;
  // versioned, never changes: the Firebase SDK and font files
  if ((url.hostname === 'www.gstatic.com' && url.pathname.startsWith('/firebasejs/')) || url.hostname === 'fonts.gstatic.com') {
    e.respondWith(caches.match(request).then((hit) => hit || fetch(request).then((r) => keep(request, r))));
    return;
  }
  // "/__/" is reserved by Firebase Hosting (sign-in helper, project config)
  if (url.origin !== location.origin || url.pathname.startsWith('/__/')) return;
  const page = request.mode === 'navigate';
  if (page && url.pathname !== new URL('./', location).pathname) return;
  e.respondWith(fetch(request).then((r) => keep(request, r))
    .catch(() => caches.match(page ? './' : request, { ignoreSearch: true }).then((hit) => hit || Response.error())));
});

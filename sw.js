// Service worker: lets MetroIstanbul open without a connection (installed on a phone's
// home screen, or offline).
//
// Network first: every request goes to the network as usual (so edits show up at once,
// like serve.py's no-cache), and each answer is kept in the cache. Without a connection the
// cached copy is used. The app's files are cached when the worker installs, so the app
// opens offline even before every file has been fetched once.
// Our files are asked for with cache: 'no-cache': the server is always asked, but a file the
// browser already has and that hasn't changed comes back as a short "not modified" (it was
// 'no-store', which downloaded every file again on every visit: ~7 MB). The same when the worker
// installs: what the page has just loaded isn't downloaded a second time (27 → 16 MB on a first
// visit, where the server lets files be kept).
//
// Add new files to APP_FILES (and modules the page starts with to index.html's
// modulepreload list); bump VERSION to drop old caches.

const VERSION = 'metroistanbul-v79';
const APP_FILES = [
  './',
  'css/style.css',
  'data/coastline.json',
  'data/construction.json',
  'data/demand.json',
  'data/buses.json',
  'data/busstops.json',
  'data/streets.bin',
  'data/hillshade.jpg',
  'data/facilities.json',
  'data/parks.json',
  'data/lakes.json',
  'data/landcover.webp',
  'data/landmarks.json',
  'data/lines.json',
  'data/places.json',
  'data/ridership.json',
  'data/tracks.json',
  'data/timetables.json',
  'data/traffic.json',
  'data/meetspots.json',
  'data/walkgraph.bin',
  'data/roadgraph.bin',
  'data/access.bin',
  'data/search.json',
  'icons/apple-touch-icon.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon.svg',
  'icons/maskable-192.png',
  'icons/maskable-512.png',
  'index.html',
  'js/data/drawn.js',
  'js/data/faults.js',
  'js/data/history.js',
  'js/data/holidays.js',
  'js/data/facilities.js',
  'js/data/live.js',
  'js/data/parks.js',
  'js/data/saved.js',
  'js/data/loader.js',
  'js/data/scenario.js',
  'js/data/timetables.js',
  'js/data/weather.js',
  'js/main.js',
  'js/model/path.js',
  'js/model/train.js',
  'js/render/basemap.js',
  'js/render/journeyPlayer.js',
  'js/render/columns.js',
  'js/render/extras.js',
  'js/render/historyLayer.js',
  'js/render/mapRenderer.js',
  'js/render/gridLayout.js',
  'js/render/schematic.js',
  'js/render/schematic.worker.js',
  'js/render/schematicSea.js',
  'js/render/streets.js',
  'js/render/streets.worker.js',
  'js/render/trainRenderer.js',
  'js/render/viewport.js',
  'js/render/weather.js',
  'js/sim/clock.js',
  'js/sim/commute.js',
  'js/sim/config.js',
  'js/sim/demand.js',
  'js/sim/incidents.js',
  'js/sim/impact.js',
  'js/sim/closureImpact.js',
  'js/sim/busFleet.js',
  'js/sim/buses.js',
  'js/sim/calendar.js',
  'js/sim/car.js',
  'js/sim/parkRide.js',
  'js/sim/estimates.js',
  'js/sim/estimates.worker.js',
  'js/sim/events.js',
  'js/sim/seaWeather.js',
  'js/sim/timedClosures.js',
  'js/sim/fares.js',
  'js/sim/suggest.js',
  'js/sim/critical.js',
  'js/sim/points.js',
  'js/sim/walkgraph.js',
  'js/sim/walkgraph.worker.js',
  'js/sim/roadgraph.js',
  'js/sim/roadgraph.worker.js',
  'js/sim/tolls.js',
  'js/sim/access.js',
  'js/sim/accessMap.js',
  'js/sim/crossings.js',
  'js/sim/calibration.js',
  'js/data/closures.js',
  'js/sim/loads.js',
  'js/sim/onWay.js',
  'js/sim/passengers.js',
  'js/sim/ridership.js',
  'js/sim/planner.js',
  'js/sim/routing.js',
  'js/sim/scheduler.js',
  'js/sim/simulation.js',
  'js/sim/sun.js',
  'js/sim/trips.js',
  'js/ui/board.js',
  'js/ui/guide.js',
  'js/ui/reminders.js',
  'js/ui/draw.js',
  'js/ui/lineLegend.js',
  'js/ui/marey.js',
  'js/ui/myPlaces.js',
  'js/ui/holidayPanel.js',
  'js/ui/busPanel.js',
  'js/ui/controls.js',
  'js/ui/i18n.js',
  'js/ui/intro.js',
  'js/ui/icons.js',
  'js/ui/labels.js',
  'js/ui/sidePanel.js',
  'js/ui/timeline.js',
  'js/ui/topbar.js',
  'js/ui/palette.js',
  'js/ui/sheet.js',
  'manifest.webmanifest',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(VERSION)
      .then((cache) => cache.addAll(APP_FILES.map((f) => new Request(f, { cache: 'no-cache' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  // Our own files and the web font; anything else goes straight to the network.
  const ours = url.origin === self.location.origin;
  const font = url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';
  if (!ours && !font) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(VERSION);
      try {
        const response = await fetch(request, ours ? { cache: 'no-cache' } : undefined);
        if (response.ok || response.type === 'opaque') cache.put(request, response.clone());
        return response;
      } catch (err) {
        // Offline: the cached copy (the page itself for any navigation, e.g. with a #link).
        const cached = (await cache.match(request, { ignoreSearch: true })) ?? (request.mode === 'navigate' ? await cache.match('./') : undefined);
        if (cached) return cached;
        throw err;
      }
    })(),
  );
});

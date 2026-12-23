// Service worker: lets MetroIstanbul open at once on a later visit, and without a connection
// (installed on a phone's home screen, or offline).
//
// Published (RELEASE, set by tools/build_site.py): cache first. The app opens from the copy kept on
// the last visit without asking the network, which on a phone's connection took seconds (~120
// files, each asked about). An update comes as a new sw.js, which browsers look for at every
// visit: it fetches the new files while the page runs, and the next visit opens with them
// (main.js says so). build_site.py puts a mark of all the files in VERSION, so any change in
// them is a new version, and files of two versions never mix in a cache.
// While developing (serve.py): network first, so edits show up at once; the kept copy is used
// only without a connection.
//
// Kept in two steps: what the app starts with when the worker installs; the big files (LATER) once
// the page says it is up and idle (main.js keepForOffline), so they don't compete with the
// first picture of the map. A phone keeps its own, smaller pictures of the land only.
//
// Our files are asked for with cache: 'no-cache': a file the browser already has and that
// hasn't changed comes back as a short "not modified".
//
// Add new files to APP_FILES (and modules the page starts with to index.html's
// modulepreload list).

const RELEASE = true;
const VERSION = 'metroistanbul-v111-790f903629';
// Cache Storage is shared by all sites on this origin, including other project folders.
const PREFIX = `metroistanbul:${self.registration.scope}:`;
const CACHE = PREFIX + VERSION;
const legacy = /^metroistanbul-v\d+(-[a-f0-9]{10})?$/;
const APP_FILES = [
  './',
  'css/style.css',
  'fonts/inter-latin-wght-normal.woff2',
  'fonts/inter-latin-ext-wght-normal.woff2',
  'fonts/Inter-LICENSE.txt',
  'data/coastline.json',
  'data/construction.json',
  'data/demand.json',
  'data/buses.json',
  'data/busnet.bin',
  'data/streets.bin',
  'data/hillshade.jpg',
  'data/hillshade-phone.jpg',
  'data/facilities.json',
  'data/parks.json',
  'data/lakes.json',
  'data/landcover.webp',
  'data/landcover-phone.webp',
  'data/landmarks.json',
  'data/lines.json',
  'data/buildings.json',
  'data/arterials.json',
  'data/station-sites.json',
  'data/places.json',
  'data/ridership.json',
  'data/trips.bin',
  'data/tracks.json',
  'data/timetables.json',
  'data/traffic.json',
  'data/meetspots.json',
  'data/depots.json',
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
  'js/data/early.js',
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
  'js/first.js',
  'js/main.js',
  'js/app/accessView.js',
  'js/app/busLine.js',
  'js/app/closuresMap.js',
  'js/app/critical.js',
  'js/app/dayEvents.js',
  'js/app/drawing.js',
  'js/app/film.js',
  'js/app/follow.js',
  'js/app/link.js',
  'js/app/mapKeys.js',
  'js/app/meeting.js',
  'js/app/menus.js',
  'js/app/liveFaults.js',
  'js/app/nearMe.js',
  'js/app/page.js',
  'js/app/points.js',
  'js/app/reachMap.js',
  'js/app/pagePicture.js',
  'js/app/recording.js',
  'js/app/rider.js',
  'js/app/schematicMap.js',
  'js/app/timeMap.js',
  'js/app/timeline.js',
  'js/app/tour.js',
  'js/app/view3d.js',
  'js/ui/panel/draw.js',
  'js/ui/panel/line.js',
  'js/ui/panel/fleet.js',
  'js/ui/panel/meet.js',
  'js/ui/panel/near.js',
  'js/ui/panel/notices.js',
  'js/ui/panel/overview.js',
  'js/ui/panel/parts.js',
  'js/ui/panel/reach.js',
  'js/ui/panel/route.js',
  'js/ui/panel/routeWays.js',
  'js/ui/panel/station.js',
  'js/ui/panel/tools.js',
  'js/ui/panel/vehicles.js',
  'js/share.js',
  'js/sim/faultsOnWay.js',
  'js/ui/speech.js',
  'js/model/color.js',
  'js/model/path.js',
  'js/model/cab.js',
  'js/model/train.js',
  'js/render/basemap.js',
  'js/render/journeyPlayer.js',
  'js/render/columns.js',
  'js/render/city.js',
  'js/render/extras.js',
  'js/render/historyLayer.js',
  'js/render/mapRenderer.js',
  'js/render/stationSites.js',
  'js/render/depots.js',
  'js/render/gridLayout.js',
  'js/render/schematic.js',
  'js/render/schematic.worker.js',
  'js/render/schematicSea.js',
  'js/render/streets.js',
  'js/render/streets.worker.js',
  'js/render/gl/boxes.js',
  'js/render/gl/buildings.js',
  'js/render/gl/gl.js',
  'js/render/gl/ground.js',
  'js/render/gl/labels.js',
  'js/render/gl/layers.js',
  'js/render/gl/reader.js',
  'js/render/gl/scene.js',
  'js/render/gl/shapes.js',
  'js/render/gl/sprites.js',
  'js/render/gl/strips.js',
  'js/render/gl/tiles.js',
  'js/render/gl/triangles.js',
  'js/render/gl/vehicles.js',
  'js/render/landmarkModels.js',
  'js/render/cabScene.js',
  'js/render/trainRenderer.js',
  'js/render/busRoutes.js',
  'js/render/cellField.js',
  'js/render/busStops.js',
  'js/render/viewport.js',
  'js/render/weather.js',
  'js/sim/clock.js',
  'js/sim/commute.js',
  'js/sim/config.js',
  'js/sim/demand.js',
  'js/sim/incidents.js',
  'js/sim/fleet.js',
  'js/sim/impact.js',
  'js/sim/closureImpact.js',
  'js/sim/busFleet.js',
  'js/sim/busnet.js',
  'js/sim/busTimes.js',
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
  'js/sim/heap.js',
  'js/sim/search.js',
  'js/sim/planner.js',
  'js/sim/routing.js',
  'js/sim/dispatch.js',
  'js/sim/scheduler.js',
  'js/sim/simulation.js',
  'js/sim/sun.js',
  'js/sim/trips.js',
  'js/sim/tripPairs.js',
  'js/ui/board.js',
  'js/ui/guide.js',
  'js/ui/reminders.js',
  'js/ui/draw.js',
  'js/ui/lineLegend.js',
  'js/ui/marey.js',
  'js/ui/myPlaces.js',
  'js/ui/holidayPanel.js',
  'js/ui/busPanel.js',
  'js/ui/busSearch.js',
  'js/ui/chartKeys.js',
  'js/ui/controls.js',
  'js/ui/dom.js',
  'js/ui/firstPage.js',
  'js/ui/i18n.js',
  'js/ui/intro.js',
  'js/ui/icons.js',
  'js/ui/keyboard.js',
  'js/ui/labels.js',
  'js/ui/railViews.js',
  'js/ui/sidePanel.js',
  'js/ui/timeline.js',
  'js/ui/topbar.js',
  'js/ui/palette.js',
  'js/ui/sheet.js',
  'manifest.webmanifest',
];

// Not needed for the first picture: kept later (see above).
const PICTURES = {
  phone: ['data/hillshade-phone.jpg', 'data/landcover-phone.webp'],
  computer: ['data/hillshade.jpg', 'data/landcover.webp'],
};
const LATER = ['data/buildings.json', 'data/arterials.json', ...PICTURES.phone, ...PICTURES.computer, 'data/busnet.bin', 'data/streets.bin', 'data/walkgraph.bin', 'data/roadgraph.bin', 'data/access.bin', 'data/search.json'];

const paths = new Set(APP_FILES.map((f) => new URL(f, self.registration.scope).pathname));
const fresh = (f) => new Request(f, { cache: 'no-cache' });

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(APP_FILES.filter((f) => !LATER.includes(f)).map(fresh)))
      .then(() => self.skipWaiting()),
  );
});

async function removeOldCaches() {
  for (const key of await caches.keys()) {
    if (key === CACHE) continue;
    // Before v81 the scope was only in the cached URLs.
    if (key.startsWith(PREFIX) || (legacy.test(key) && await caches.match('./', { cacheName: key }))) {
      await caches.delete(key);
    }
  }
}

self.addEventListener('activate', (event) => {
  event.waitUntil(removeOldCaches().then(() => self.clients.claim()));
});

// The page is up and idle: keep the rest, one after the other. { keep: 'phone' | 'computer' };
// answers { kept: true, added } once everything is there.
self.addEventListener('message', (event) => {
  const { keep } = event.data ?? {};
  if (!PICTURES[keep]) return;
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      const others = Object.entries(PICTURES).flatMap(([kind, files]) => (kind === keep ? [] : files));
      let added = 0;
      for (const f of LATER) {
        if (others.includes(f) || (await cache.match(f))) continue;
        await cache.add(fresh(f));
        added++;
      }
      event.source?.postMessage({ kept: true, added });
    })().catch(() => {}), // (the connection went: asked again on the next visit)
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !paths.has(url.pathname)) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      // (The page itself for any navigation, e.g. with a #link.)
      const kept = async () => (await cache.match(request, { ignoreSearch: true })) ?? (request.mode === 'navigate' ? await cache.match('./') : undefined);
      if (RELEASE) {
        const have = await kept();
        if (have) return have;
      }
      try {
        const response = await fetch(request, { cache: 'no-cache' });
        // Keep the worker alive for the write, without delaying the response or failing on quota.
        if (response.ok && response.status !== 206) event.waitUntil(cache.put(url.pathname, response.clone()).catch(() => {}));
        return response;
      } catch (err) {
        const have = await kept();
        if (have) return have;
        throw err;
      }
    })(),
  );
});

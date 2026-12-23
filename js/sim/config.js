// Service defaults. A line in lines.json may override these with
// `headway` (s), `dwellTime` (s), `speedKmh` or `tripMinutes` fields.

export const DEFAULT_HEADWAY = 300; // a train every 5 minutes from each terminus
export const DEFAULT_DWELL = 30; // seconds stopped at each station
export const MIN_RUN_TIME = 45; // seconds; floor for very short (or badly placed) segments

// Average running speed between stations (not counting dwell), by line type.
export const SPEED_KMH = {
  metro: 40,
  marmaray: 55,
  tram: 20,
  funicular: 15,
  bus: 30,
  ferry: 22,
  cablecar: 12,
};

// ---- Service hours and frequency over the day ----

// First and last departure from a terminus, by line type ("HH:MM"; "24:00" is midnight,
// later values run past it). A line's `hours` in lines.json overrides these.
export const SERVICE_HOURS = {
  metro: ['06:00', '24:00'],
  marmaray: ['06:00', '24:00'],
  tram: ['06:00', '24:00'],
  funicular: ['06:00', '24:00'],
  bus: ['00:00', '24:00'], // Metrobüs runs all night
  ferry: ['07:00', '23:00'],
  cablecar: ['08:00', '22:00'],
};

// ---- Days of the week ----
// Simulation time counts seconds from Monday 00:00 of week 0: day d = floor(t / 86400),
// weekday = d mod 7 (0 = Monday). Monday–Friday run the weekday timetable, Saturday and
// Sunday their own.
export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const WEEKDAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

// A line's `headway` is its peak-hour value; at other times trains run less often.
// Hour bands [from, to) with the factor the headway is multiplied by, per day type.
// Weekends have no rush hours: fewer trains in the morning, a steady service all day.
export const HEADWAY_BANDS = {
  weekday: [
    { from: 0, to: 6, factor: 8 }, // night: only lines that run 24 h
    { from: 6, to: 7, factor: 1.5 },
    { from: 7, to: 10, factor: 1 }, // morning peak
    { from: 10, to: 16, factor: 1.4 },
    { from: 16, to: 20, factor: 1 }, // evening peak
    { from: 20, to: 22, factor: 1.4 },
    { from: 22, to: 24, factor: 2 },
  ],
  saturday: [
    { from: 0, to: 6, factor: 8 },
    { from: 6, to: 9, factor: 2 },
    { from: 9, to: 21, factor: 1.3 },
    { from: 21, to: 24, factor: 1.8 },
  ],
  sunday: [
    { from: 0, to: 6, factor: 8 },
    { from: 6, to: 10, factor: 2.2 },
    { from: 10, to: 21, factor: 1.5 },
    { from: 21, to: 24, factor: 2 },
  ],
};

// Night metro: on Friday and Saturday nights these lines keep running after their last
// regular train until the first one next morning, a train every `headway` seconds.
// (Metro İstanbul's Gece Metrosu, metro.istanbul/icerik/Gece-Metrosu, December 2026: from
// Friday 06:00 to Sunday 00:00 without a break on M1A, M1B, M2 (not Sanayi Mahallesi –
// Seyrantepe), M4, M5, M6 and M7, every 20 min at night. A line with a timetable, as all of
// these have in data/timetables.json, runs the night trains that has instead.)
export const NIGHT_SERVICE = {
  weekdays: [4, 5], // the nights after Friday and Saturday
  headway: 1200,
  lines: ['M1A', 'M1B', 'M2', 'M4', 'M5', 'M6', 'M7'],
};

// Passengers who would wait longer than this for their next train (service has ended
// for the night) give up and find another way.
export const MAX_WAIT = 3600;

export const SPEEDS = [1, 10, 60];

// ---- Passengers ----

// New passengers per second across the whole network when demand factor = 1
// (midday). Morning/evening peaks multiply this by ~3 (see demand.js).
export const BASE_SPAWN_RATE = 40;

// Real passengers one vehicle (a train, a bus, a ferry, a cabin) holds, seated and
// standing, by line type; a line's `capacity` in lines.json overrides it. The simulation
// divides it by RIDERSHIP.scale (one simulated passenger stands for that many real ones),
// so crowding follows real vehicle sizes and real numbers of passengers.
export const TRAIN_CAPACITY = {
  metro: 1250, // a 4-car train, ~310 a car (approximate)
  marmaray: 3000, // a 10-car TCDD E32000 set: 3,056 (UIC)
  tram: 100, // estimate: the official T3 page gives no capacity for its Tatra GT6 trams
  funicular: 150,
  bus: 190, // a Mercedes-Benz CapaCity articulated bus: 193 (İBB)
  ferry: 1500,
  cablecar: 8,
};

// How many trips a station generates/attracts, by the busiest line type serving it
// (relative to a metro station). A line's own `demandWeight` in lines.json overrides
// this; it is set from official daily passengers per station (M5 = 1).
export const STATION_DEMAND = {
  metro: 1,
  marmaray: 1,
  tram: 0.05,
  funicular: 0.1,
  bus: 1,
  ferry: 0.3,
  cablecar: 0.03,
};

// Cost of changing lines in route finding: walking + average wait (seconds).
export const TRANSFER_PENALTY = 240;
// Walking from one line's platform to another's inside a station (seconds): the route
// planner's change time, and the walk inside TRANSFER_PENALTY. Stations where it takes
// longer carry their own (lines.json "changeTimes"); the router adds the difference.
export const CHANGE_TIME = 120;
// By lift between the street and a platform (seconds: waiting for two of them, one after the other,
// riding, and the way between them), which a step-free journey takes at each end of its trains; half of
// it between a platform and the hall, at a change. On foot the planner counts nothing for the
// escalators. An estimate: nothing is published on the lifts' times. deep: the platforms far below
// the street (M11's Gayrettepe is 72 m down; the others by lines.json's changeTimes notes).
export const LIFT = {
  seconds: 90,
  deepSeconds: 180,
  types: ['metro', 'marmaray', 'funicular'], // (trams, the Metrobüs and piers: ramps, or a lift to a footbridge)
  deep: { gayrettepe: ['M11'], kagithane: ['M7', 'M11'], uskudar: ['MARMARAY'], sirkeci: ['MARMARAY'], yenikapi: ['MARMARAY'] },
};
export const liftSeconds = (stationId, line) => (!LIFT.types.includes(line.type) ? 0 : LIFT.deep[stationId]?.includes(line.code) ? LIFT.deepSeconds : LIFT.seconds);

// Ferries in the passengers' route choice (routing.js): a minute on board counts as `ride` of
// a minute on a train (a seat, the view, no crowd), so people take them a little out of
// their way. Most of the ferry riders come from the rule that a trip starting at a pier starts
// on a ferry (routing.js); this adds a few: a Tuesday's ferry crossings 108k at 1, 110k at
// 0.7, 114k at 0.6, 116k at 0.5 (PLAN.md, item 48). Getting on a ferry costs half the time
// between its boats at the peak, less `waitFree` seconds (what a train every 5 minutes makes
// one wait, which routes don't count): with a boat an hour, people wait half an hour.
export const FERRY = { ride: 0.6, waitFree: 150 };

// Crowding in the passengers' route choice (passengers.js, routing.js): every `every` seconds,
// how full each stretch of line has been each way over the last `window` (loads.js: people on
// board ÷ room, averaged over the vehicles); a minute on a stretch more than `from` full
// counts as 1 + `max` × (fill − from) / (1 − from) minutes, up to 1 + max when full. Not in
// the route planner, critical stretches or closure estimates, which stay as timetabled.
export const CROWD = { every: 1800, window: 1800, from: 0.5, max: 0.6 };

// İETT buses between rail stations (data/buses.json links, routing.js, buses.js): a bus trip
// takes its timetabled time + half the time between buses at that hour (waiting) +
// `access` (to the stop and back into the station); in route finding and the route
// planner it costs `penalty` more on top, for traffic and a bus being less attractive than
// a train. A bus holds `vehicle` people (a 12 m İETT bus); of that, `spare` is room for
// people who leave the rail network for it (the rest are its own riders): closure
// estimates fill buses only that far (closureImpact.js). Rough, not from data.
// The route planner takes any İETT bus from stop to stop by its timetable (busnet.js, search.js):
// one is at the stop `early` before it (it may be too), and a bus counts as `late` slower than a
// train when journeys are compared: it keeps to its timetable less well.
export const BUS = { access: 150, penalty: 420, vehicle: 100, spare: 0.4, early: 60, late: 180 };

// Station crowding = waiting passengers for a direction ÷ one train's capacity
// (the busiest direction counts). Tint starts at CROWD_TINT_FROM; fully red at 1,
// i.e. more people waiting than the next train can take.
export const CROWD_TINT_FROM = 0.2;

// Show waiting counts next to stations from this zoom level (1 = whole network);
// overcrowded stations show theirs from zoom 2 (mapRenderer.js, ZOOM.crowdedCounts).
export const LABEL_ZOOM = 6;
// Zoomed out further than this the map is drawn plainly: trains as short bars inside their
// line, boats and buses as small marks, small stations as small dots, no moving extras
// (mapRenderer.js, trainRenderer.js, extras.js).
export const PLAIN_ZOOM = 10; // (where lines part into two tracks: mapRenderer.js ZOOM.splitTracks)
// Line width on screen (px) by zoom, up to where a line is drawn as its two tracks: thin over
// the whole city, bolder as the map stops being plain.
export const lineWidthAt = (zoom) => {
  const z = Math.log2(Math.max(1, zoom));
  return z <= 2 ? 4.25 + z : Math.min(8.5, 6.25 + 2.25 * (z - 2));
};

// Simulated minutes before the initial clock time, so stations and trains aren't empty at the start.
export const WARMUP_SECONDS = 30 * 60;

// ---- Real passenger numbers (data/ridership.json, ridership.js) ----
export const RIDERSHIP = {
  // Real first boardings for each simulated passenger: one for one (~3.5 million trips on a
  // weekday), so every number shown is in people. Vehicle capacities (TRAIN_CAPACITY) are
  // divided by it too.
  scale: 1,
  // Where trips go: a station attracts trips at hour h like its boardings at hour
  // returnHourSum − h (08:30 ↔ 18:00), for returnShare of the weight; the rest by its daily total.
  returnHourSum: 26.5,
  returnShare: 0.6,
};

// ---- Where trips go without ridership data (data/demand.json) ----

// Share of the peak extra demand that is commuting (home → work in the morning,
// work → home in the evening); the rest of the trips go anywhere.
export const COMMUTE_SHARE = 0.8;
// Longer trips are less likely: a destination d km away is kept with probability
// exp(-d / TRIP_LENGTH_KM) (with retries, so far-away trips still happen).
export const TRIP_LENGTH_KM = 14;

// ---- Which stations people travel between (tripPairs.js) ----
// The gates of every line can be matched with very different trips. These are the values that ask the
// least of the gates' factors (numbers and network of 2025) among those with about 0.3 changes of line
// a trip (İBB's model has 1.2 vehicles to a trip by public transport) and 17-18% of the trips crossing
// the Bosphorus. That share is a judgment, as nobody publishes a count: it makes some 620,000 crossings
// a weekday, 290,000 on the Marmaray (at most 150,000 in 2016, when it had only the five stations by
// the strait), 185,000 on the Metrobüs (136,000 board it in Asia) and 160,000 on the ferries (178,000
// board at the piers).
export const TRIP_PAIRS = {
  // A zone's people go to a station d km away with weight exp(-d / near), against `none` for not going
  // to any, up to `reach` km.
  walk: { near: 0.7, none: 1.5, reach: 5 },
  evenly: 0.02, // this much of the average pair's trips go between any two stations
  change: 0.09, // of the trips that would need another change of line, this share is made
  // The bus along the same way: `start` seconds and the straight line at `kmh`, over the Bosphorus
  // `strait` seconds more. Half take the train where it is as quick, a change counting `change`
  // seconds; `spread`: how much quicker (s) it is where three in four do, roughly.
  bus: { start: 900, kmh: 13, strait: 5400, change: 600, spread: 500 },
  strait: 3, // trips across the Bosphorus, times the ones İBB's model and the above would give
};

// Without data/trips.bin (trips.js): a destination drawn for a trip is kept with probability
// exp(-cost / timeScale), cost = travel time on the fastest route + changeCost per change of line.
export const TRIP_CHOICE = { timeScale: 600, changeCost: 3000 };

// ---- Breakdowns and delays (incidents.js) ----
export const INCIDENTS = {
  // Random incidents per day across the network [min, max], between these hours.
  perDay: [4, 7],
  hours: [6.5, 22.5],
  // How likely a line is picked, per station, by type (cable cars and funiculars rarely).
  lineWeight: { metro: 1, marmaray: 1.2, tram: 1, bus: 0.8, ferry: 0.5, funicular: 0.4, cablecar: 0.4 },
  // Kinds, how often each happens and how long it stops the vehicle [min, max] minutes
  // (shorter ones are more likely).
  kinds: [
    { id: 'vehicle', weight: 4, minutes: [6, 30] },
    { id: 'signal', weight: 2, minutes: [5, 25] },
    { id: 'door', weight: 3, minutes: [3, 9] },
    { id: 'medical', weight: 2, minutes: [4, 12] },
  ],
  // Gap between trains leaving the blocked station once the line clears (s): half the
  // headway, within these bounds (but never over half the headway, e.g. Metrobüs).
  gapMin: 45,
  gapMax: 120,
  queueWindow: 4 * 3600, // look this far after the incident for trains that are held up
  maxQueue: 300,
};

// Vehicles between their trips (fleet.js), in seconds, by type of line.
export const FLEET = {
  // From the end of a trip to the start of the next one of the same vehicle, at least: the driver walks
  // to the other end. Judgments; with them each line needs about as many trains as it has.
  turn: { metro: 150, marmaray: 300, tram: 150, bus: 240, ferry: 300, funicular: 20, cablecar: 20 },
  layover: 900, // one that would wait longer than this for its next trip goes to the depot,
  away: 2400, // if another comes in time for that trip, or else for a wait of this long
  spur: 7, // m/s along a depot's own tracks
  ready: 60, // out of the depot, it stands at the terminus this long before its trip
  rest: 300, // back in the depot, it can leave again after this
  // A departure whose vehicle is late waits for it this long; later than that, a train standing in
  // reserve in the depot is called (it sets off `call` after the fault), while the line has any. One that
  // would leave later than that, and than halfway to the next one, doesn't run.
  patience: 240,
  call: 180,
  hurry: 0.6, // a vehicle that is late turns round in this much of `turn`
  gap: 90, // the least time between two leaving a terminus, where the timetable has that much
  day: 4 * 3600, // the hour a day's vehicles change over to the next day's: the quietest one
};

export const DEFAULT_HEADWAY = 300;
export const DEFAULT_DWELL = 30;
export const MIN_RUN_TIME = 45;
export const SPEED_KMH = {
metro: 40,
marmaray: 55,
tram: 20,
funicular: 15,
bus: 30,
ferry: 22,
cablecar: 12,
};
export const SERVICE_HOURS = {
metro: ['06:00', '24:00'],
marmaray: ['06:00', '24:00'],
tram: ['06:00', '24:00'],
funicular: ['06:00', '24:00'],
bus: ['00:00', '24:00'],
ferry: ['07:00', '23:00'],
cablecar: ['08:00', '22:00'],
};
export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const WEEKDAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const HEADWAY_BANDS = {
weekday: [
{ from: 0, to: 6, factor: 8 },
{ from: 6, to: 7, factor: 1.5 },
{ from: 7, to: 10, factor: 1 },
{ from: 10, to: 16, factor: 1.4 },
{ from: 16, to: 20, factor: 1 },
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
export const NIGHT_SERVICE = {
weekdays: [4, 5],
headway: 1200,
lines: ['M1A', 'M1B', 'M2', 'M4', 'M5', 'M6', 'M7'],
};
export const MAX_WAIT = 3600;
export const SPEEDS = [1, 10, 60];
export const BASE_SPAWN_RATE = 40;
export const TRAIN_CAPACITY = {
metro: 1250,
marmaray: 3000,
tram: 100,
funicular: 150,
bus: 190,
ferry: 1500,
cablecar: 8,
};
export const STATION_DEMAND = {
metro: 1,
marmaray: 1,
tram: 0.05,
funicular: 0.1,
bus: 1,
ferry: 0.3,
cablecar: 0.03,
};
export const TRANSFER_PENALTY = 240;
export const CHANGE_TIME = 120;
export const LIFT = {
seconds: 90,
deepSeconds: 180,
types: ['metro', 'marmaray', 'funicular'],
deep: { gayrettepe: ['M11'], kagithane: ['M7', 'M11'], uskudar: ['MARMARAY'], sirkeci: ['MARMARAY'], yenikapi: ['MARMARAY'] },
};
export const liftSeconds = (stationId, line) => (!LIFT.types.includes(line.type) ? 0 : LIFT.deep[stationId]?.includes(line.code) ? LIFT.deepSeconds : LIFT.seconds);
export const FERRY = { ride: 0.6, waitFree: 150 };
export const CROWD = { every: 1800, window: 1800, from: 0.5, max: 0.6 };
export const BUS = { access: 150, penalty: 420, vehicle: 100, spare: 0.4, early: 60, late: 180 };
export const CROWD_TINT_FROM = 0.2;
export const LABEL_ZOOM = 6;
export const PLAIN_ZOOM = 10;
export const lineWidthAt = (zoom) => {
const z = Math.log2(Math.max(1, zoom));
return z <= 2 ? 4.25 + z : Math.min(8.5, 6.25 + 2.25 * (z - 2));
};
export const WARMUP_SECONDS = 30 * 60;
export const RIDERSHIP = {
scale: 1,
returnHourSum: 26.5,
returnShare: 0.6,
};
export const COMMUTE_SHARE = 0.8;
export const TRIP_LENGTH_KM = 14;
export const TRIP_PAIRS = {
walk: { near: 0.7, none: 1.5, reach: 5 },
evenly: 0.02,
change: 0.09,
bus: { start: 900, kmh: 13, strait: 5400, change: 600, spread: 500 },
strait: 3,
};
export const TRIP_CHOICE = { timeScale: 600, changeCost: 3000 };
export const INCIDENTS = {
perDay: [4, 7],
hours: [6.5, 22.5],
lineWeight: { metro: 1, marmaray: 1.2, tram: 1, bus: 0.8, ferry: 0.5, funicular: 0.4, cablecar: 0.4 },
kinds: [
{ id: 'vehicle', weight: 4, minutes: [6, 30] },
{ id: 'signal', weight: 2, minutes: [5, 25] },
{ id: 'door', weight: 3, minutes: [3, 9] },
{ id: 'medical', weight: 2, minutes: [4, 12] },
],
gapMin: 45,
gapMax: 120,
queueWindow: 4 * 3600,
maxQueue: 300,
};
export const FLEET = {
turn: { metro: 150, marmaray: 300, tram: 150, bus: 240, ferry: 300, funicular: 20, cablecar: 20 },
layover: 900,
away: 2400,
spur: 7,
ready: 60,
rest: 300,
patience: 240,
call: 180,
hurry: 0.6,
gap: 90,
day: 4 * 3600,
};

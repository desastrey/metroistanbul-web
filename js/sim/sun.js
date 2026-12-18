// Sunrise and sunset in Istanbul through the year (for the day and night light).
// NOAA's approximate solar equations; local time is UTC+3 all year (Turkey has kept
// summer time since 2016). Accurate to a few minutes, plenty for shading a map.

const LAT = 41.01;
const LNG = 28.98;
const TZ_HOURS = 3;
const rad = Math.PI / 180;

// Day of the year (1–365) in the middle of a month (1–12).
export const midMonthDay = (month) => Math.round(30.44 * (month - 1) + 15);

// { sunrise, sunset } in hours after local midnight on day-of-year `day`.
export function sunTimes(day) {
  const g = ((2 * Math.PI) / 365) * (day - 1);
  const eqTime = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const decl =
    0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const cosHa = Math.cos(90.833 * rad) / (Math.cos(LAT * rad) * Math.cos(decl)) - Math.tan(LAT * rad) * Math.tan(decl);
  const ha = Math.acos(Math.min(1, Math.max(-1, cosHa))) / rad; // degrees
  const noon = 720 - 4 * LNG - eqTime + TZ_HOURS * 60; // minutes
  return { sunrise: (noon - 4 * ha) / 60, sunset: (noon + 4 * ha) / 60 };
}

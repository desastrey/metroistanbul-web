const LAT = 41.01;
const LNG = 28.98;
const TZ_HOURS = 3;
const rad = Math.PI / 180;
export const midMonthDay = (month) => Math.round(30.44 * (month - 1) + 15);
export function sunTimes(day) {
const g = ((2 * Math.PI) / 365) * (day - 1);
const eqTime = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
const decl =
0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
const cosHa = Math.cos(90.833 * rad) / (Math.cos(LAT * rad) * Math.cos(decl)) - Math.tan(LAT * rad) * Math.tan(decl);
const ha = Math.acos(Math.min(1, Math.max(-1, cosHa))) / rad;
const noon = 720 - 4 * LNG - eqTime + TZ_HOURS * 60;
return { sunrise: (noon - 4 * ha) / 60, sunset: (noon + 4 * ha) / 60 };
}

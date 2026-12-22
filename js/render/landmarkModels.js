// Three landmarks as small models for the 3D view (gl/buildings.js createModels), in metres from the
// middle of their foot: east, south, up.
//
// landmarkFaces(name) -> [{ points: [[east, south, up], …], color: [r, g, b] of 0–255, window }], or
// null for a landmark without a model; landmarkHeight(name): how high its top is

const names = ['Galata Kulesi', 'Kız Kulesi', 'Ayasofya'];
const stone = [206, 177, 142], ivory = [240, 220, 185], lead = [95, 119, 131];
const brick = [200, 121, 91], slate = [65, 78, 89], gold = [248, 188, 82];

const kept = new Map();
export function landmarkFaces(name) {
  if (!names.includes(name)) return null;
  if (!kept.has(name)) kept.set(name, build(name));
  return kept.get(name);
}
export const landmarkHeight = (name) => Math.max(...landmarkFaces(name).flatMap((f) => f.points.map((p) => p[2])));

function build(name) {
  const faces = [];
  const face = (points, color, window = false) => faces.push({ points, color, window });
  // A block standing on z: w wide (east–west), d deep, h high.
  function block(x, y, z, w, d, h, color, roof = lead) {
    const at = (i, j, up) => [x + (i * w) / 2, y + (j * d) / 2, z + up];
    for (const [a, b] of [[[-1, 1], [1, 1]], [[1, 1], [1, -1]], [[1, -1], [-1, -1]], [[-1, -1], [-1, 1]]]) {
      face([at(...a, 0), at(...b, 0), at(...b, h), at(...a, h)], color);
    }
    face([at(-1, 1, h), at(1, 1, h), at(1, -1, h), at(-1, -1, h)], roof);
  }
  // A round body: its radius at each height, [radius, up, the color from the one before].
  function turn(x, y, profile, n = 16) {
    const vertex = (i, r, z) => [x + r * Math.cos((i * 2 * Math.PI) / n), y + r * Math.sin((i * 2 * Math.PI) / n), z];
    for (let j = 1; j < profile.length; j++) {
      const [r, z] = profile[j - 1];
      const [s, h, color] = profile[j];
      for (let i = 0; i < n; i++) {
        const corners = [vertex(i, r, z), vertex(i + 1, r, z), vertex(i + 1, s, h), vertex(i, s, h)];
        face(r === 0 ? corners.slice(1) : s === 0 ? corners.slice(0, 3) : corners, color);
      }
    }
  }
  // Pointed windows round the side towards the eye.
  function windows(x, y, z, r, count, h) {
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * (i + 0.5)) / count;
      const [a, b] = [x + r * Math.cos(angle), y + r * Math.sin(angle)];
      const w = (r / count) * 0.68;
      const [u, v] = [-Math.sin(angle) * w, Math.cos(angle) * w]; // along the wall
      face([[a - u, b - v, z], [a + u, b + v, z], [a + u, b + v, z + h * 0.74], [a, b, z + h], [a - u, b - v, z + h * 0.74]], ivory, true);
    }
  }
  function spire(x, y, z) {
    turn(x, y, [[1.2, z], [1.2, z + 3, gold], [0, z + 7, gold]], 8);
  }
  if (name === names[0]) {
    turn(0, 0, [[10, 0], [9, 4, slate], [8.5, 35, stone], [10, 37, ivory], [10, 39, slate], [8.5, 40, ivory], [8.5, 45, stone], [10, 46, lead], [0.6, 64, slate]]);
    for (const z of [7, 17, 27, 40]) windows(0, 0, z, 8.7, z === 40 ? 10 : 5, 4);
    spire(0, 0, 62);
  } else if (name === names[1]) {
    turn(0, 0, [[20, 0], [19, 1.8, stone], [0, 1.8, ivory]]);
    block(-4, 0, 2, 23, 14, 7, ivory, brick);
    block(5, 0, 2, 11, 11, 14, stone, ivory);
    block(5, 0, 16, 13, 13, 1, slate);
    block(5, 0, 17, 9, 9, 5, ivory);
    windows(5, 4.6, 18, 4, 4, 3);
    turn(5, 0, [[6, 22], [5, 23, lead], [3, 25, lead], [2, 29, slate], [0, 31, lead]]);
    block(5, 0, 30, 0.42, 0.42, 9, ivory);
    face([[5, 0, 39], [13, 0, 38], [13, 0, 35], [5, 0, 36]], [218, 51, 50]);
  } else {
    const minaret = (x, y) => turn(x, y, [[3.6, 0], [3.6, 8, stone], [2.2, 11, ivory], [1.8, 41, ivory], [3.4, 43, stone], [3.4, 45, ivory], [1.6, 45, lead], [1.6, 51, stone], [2.1, 51, lead], [0, 63, slate]], 10);
    const dome = (x, y, z, r) => {
      turn(x, y, [[r, z], [r, z + 4, ivory], [r * 1.04, z + 5, lead], [r * 0.94, z + 5 + r * 0.24, lead], [r * 0.72, z + 5 + r * 0.52, lead], [r * 0.4, z + 5 + r * 0.68, lead], [0, z + 5 + r * 0.75, lead]]);
      windows(x, y, z, r, 10, 3.3);
    };
    for (const x of [-36, 36]) for (const y of [-26, 26]) minaret(x, y);
    block(0, 0, 0, 66, 49, 18, brick);
    block(0, 0, 18, 38, 35, 16, stone);
    for (const x of [-22, 22]) dome(x, 0, 18, 12);
    dome(0, 0, 34, 17);
    spire(0, 0, 51);
    for (const x of [-15, 15]) block(x, 18, 0, 7, 9, 33, ivory);
    for (const x of [-24, 0, 24]) dome(x, 22, 13, 8);
  }
  return faces;
}

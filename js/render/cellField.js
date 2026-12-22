// A value for each of data/access.bin's cells (sim/access.js) as a picture for the map: one pixel
// a cell, in the colour of its band, fainter where few people live; the browser blurs them into
// each other as it scales it up.
//
// createCellField(layer, project) -> { show(cells, band, colors), clear() }
//   band(cell) -> which of the colors ('#rrggbb') it has, or -1: none

const ALPHA = 0.62;
const SPARSE = 80; // people in a cell: with fewer it is drawn fainter

export function createCellField(layer, project) {
  return {
    clear: () => layer.replaceChildren(),
    show(cells, band, colors) {
      const { cols, rows, west, north, w, h, n, row, col, people } = cells;
      const canvas = document.createElement('canvas');
      canvas.width = cols;
      canvas.height = rows;
      const c = canvas.getContext('2d');
      const image = c.createImageData(cols, rows);
      const rgb = colors.map((x) => [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16)));
      for (let i = 0; i < n; i++) {
        const b = band(i);
        if (b < 0) continue;
        const o = (row[i] * cols + col[i]) * 4;
        [image.data[o], image.data[o + 1], image.data[o + 2]] = rgb[b];
        image.data[o + 3] = 255 * ALPHA * Math.min(1, Math.sqrt(people[i] / SPARSE));
      }
      c.putImageData(image, 0, 0);
      const [x0, y0] = project(west, north);
      const [x1, y1] = project(west + cols * w, north - rows * h);
      const picture = document.createElementNS('http://www.w3.org/2000/svg', 'image');
      const at = { x: x0, y: y0, width: x1 - x0, height: y1 - y0, preserveAspectRatio: 'none', href: canvas.toDataURL() };
      for (const [k, v] of Object.entries(at)) picture.setAttribute(k, v);
      layer.replaceChildren(picture);
    },
  };
}

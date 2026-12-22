// Readable text colour on a coloured badge: dark on light colours (M9 yellow,
// Metrobüs), white on dark ones. Uses WCAG relative luminance.
export function textOn(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? '');
  if (!m) return '#fff';
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(m[1].slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  // Contrast with white vs with near-black (#1d1d1b, L≈0.012); pick the higher.
  return (1.05 / (L + 0.05) >= (L + 0.05) / 0.062) ? '#fff' : '#1d1d1b';
}

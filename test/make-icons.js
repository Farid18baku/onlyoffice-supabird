'use strict';
// Draws the plugin's icon, an outlined feather made for this plugin, from the numbers below, and writes every size of it.
//   node test/make-icons.js        needs `playwright`
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const OUT = path.join(__dirname, '..', 'plugin', 'resources');
const GREY = { light: '#4a4f55', dark: '#d9dcdf' };

// The shaft is a curve from the quill's end over a bend to the tip. Everything else is measured from it:
// at(t, side) is the point `side` units beside the shaft, at `t` of its length.
const [END, BEND, TIP] = [[47, 61], [42, 33], [18, 5]];
function at(t, side = 0) {
  const mix = (a, b, c) => (1 - t) ** 2 * a + 2 * t * (1 - t) * b + t * t * c;
  const slope = (a, b, c) => 2 * (1 - t) * (b - a) + 2 * t * (c - b);
  const [dx, dy] = [0, 1].map((i) => slope(END[i], BEND[i], TIP[i]));
  const length = Math.hypot(dx, dy);
  return [mix(END[0], BEND[0], TIP[0]) + (dy / length) * side, mix(END[1], BEND[1], TIP[1]) - (dx / length) * side];
}
const xy = (point) => point.map((n) => +n.toFixed(1)).join(' ');
const line = (from, to) => `M${xy(from)}L${xy(to)}`;
// A smooth curve through the points, continuing from the first.
const curve = (points) => points.slice(1).map((to, i) => {
  const from = points[i];
  const before = points[i - 1] ?? from;
  const after = points[i + 2] ?? to;
  return `C${xy(from.map((n, k) => n + (to[k] - before[k]) / 6))} ${xy(to.map((n, k) => n - (after[k] - from[k]) / 6))} ${xy(to)}`;
}).join('');

const left = [at(0.5, -8.6), at(0.64, -9.4), at(0.8, -8.2), at(0.93, -5), at(1)];
const right = [at(0.46, 8.2), at(0.62, 9.6), at(0.8, 8.4), at(0.93, 5), at(1)];
const vane = `M${xy(at(0.33))}L${xy(left[0])}${curve(left)}${curve(right.reverse())}L${xy(at(0.29))}`;
const shaft = `M${xy(END)}Q${xy(END.map((n, k) => n + 0.9 * (BEND[k] - n)))} ${xy(at(0.9))}`;
const barbs = [[0.47, 0.62, -8.8], [0.61, 0.75, -8], [0.44, 0.59, 9], [0.58, 0.73, 8.6], [0.21, 0.34, -5.6], [0.18, 0.3, 5.4]]
  .map(([from, to, side]) => line(at(from), at(to, side))).join('');

const feather = (color, width) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round">
  <path d="${vane}"/>
  <path d="${shaft}"/>
  <path d="${barbs}"/>
</svg>
`;

(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const page = await browser.newPage();
  const png = async (file, svg, width, height) => {
    await page.setViewportSize({ width, height });
    await page.setContent(`<style>body{margin:0;display:grid;place-items:center;height:100vh}svg{width:${height}px;height:${height}px}</style>${svg}`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    await page.screenshot({ path: file, omitBackground: true });
  };
  for (const [name, scale] of [['', 1], ['@1.25x', 1.25], ['@1.5x', 1.5], ['@1.75x', 1.75], ['@2x', 2]]) {
    for (const theme of ['light', 'dark']) {
      await png(path.join(OUT, theme, `icon${name}.png`), feather(GREY[theme], 2.6), 28 * scale, 28 * scale);
      await png(path.join(OUT, 'store', 'icons', theme, `icon${name}.png`), feather(GREY[theme], 2), 120 * scale, 60 * scale);
    }
  }
  for (const theme of ['light', 'dark']) fs.writeFileSync(path.join(OUT, 'store', 'icons', theme, 'icon.svg'), feather(GREY[theme], 2));
  if (process.argv[2]) await png(process.argv[2], feather(GREY.light, 2), 512, 512);
  await browser.close();
})();

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { harnessBundle } from '../../harness/bundle.mjs';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';

// The grid's X and Y axes and the Z line stay straight and one line wide however close the view is. A model 6 m wide
// (STL units are millimetres) stands 2 m from the origin, so the grid and the axes reach tens of metres while a view is
// a fraction of a millimetre across: the card's 32-bit interpolation of far-off ends once drew them stepped and
// kinked at a few hundred micrometres, and gone below that.
const CORNERS = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
const TRIANGLES = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [2, 3, 7], [2, 7, 6], [1, 2, 6], [1, 6, 5], [3, 0, 4], [3, 4, 7]];
function binaryStl(min, max) {
  const points = CORNERS.map(corner => corner.map((at, axis) => (at ? max : min)[axis]));
  const bytes = Buffer.alloc(84 + TRIANGLES.length * 50);
  bytes.writeUInt32LE(TRIANGLES.length, 80);
  TRIANGLES.forEach((triangle, index) => triangle.flatMap(corner => points[corner]).forEach((value, at) => bytes.writeFloatLE(value, 84 + index * 50 + 12 + at * 4)));
  return bytes;
}
const FILES = { 'wide.stl': binaryStl([2000, -1500, 0], [8000, 1500, 3000]) };

const HARNESS_SIZE = '<style>#root > div { width: 800px !important; height: 500px !important; }</style>';
let server, browser;
before(async () => {
  const { bundle } = await harnessBundle();
  const css = await readFile(new URL('../../../../dist/styles.css', import.meta.url));
  server = createServer((request, response) => {
    const url = new URL(request.url, 'http://test');
    const name = url.pathname.split('/').pop();
    if (url.pathname === '/harness.js') { response.setHeader('Content-Type', 'text/javascript'); response.end(bundle); }
    else if (url.pathname === '/styles.css') { response.setHeader('Content-Type', 'text/css'); response.end(css); }
    else if (url.pathname.endsWith('/api/v1/documents') && request.method === 'GET') {
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ documents: Object.entries(FILES).map(([file, data]) => (
        { kind: file.split('.').pop(), file: `/models/${file}`, url: `/${file}`, hash: `axes-${file}`, bytes: data.length })).map(entry => ({ entry, revision: entry.hash })) }));
    } else if (url.pathname.endsWith('/api/v1/server')) {
      response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify({ backend: 'cadgen' }));
    } else if (FILES[name]) {
      response.setHeader('Content-Type', 'application/octet-stream'); response.end(FILES[name]);
    } else {
      response.setHeader('Content-Type', 'text/html');
      response.end(`<!doctype html><html><head><title>Host title</title><link rel="stylesheet" href="/styles.css">${HARNESS_SIZE}</head><body><div id="root"></div><script type="module" src="/harness.js"></script></body></html>`);
    }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  browser = await chromium.launch({ headless: true, args: (process.platform === 'darwin' && process.env.CAD_TEST_SWIFTSHADER !== '1')
    ? ['--use-angle=metal'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
});
after(async () => {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
});

async function open(t) {
  const page = await browser.newPage({ viewport: { width: 800, height: 500 }, deviceScaleFactor: 1 });
  t.after(() => page.close());
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/?file=wide.stl&scheme=light&background=light`);
  await page.getByTestId('one').locator('[aria-busy="false"] > div > canvas').first().waitFor();
  await settle(page);
  return { page, errors };
}
const settle = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
// The viewport's own pixels, with no chrome over them.
async function capture(page) {
  const encoded = await page.evaluate(async () => {
    const blob = await window.cadHarness.a.controller.capture();
    const data = new Uint8Array(await blob.arrayBuffer());
    let binary = ''; for (const byte of data) binary += String.fromCharCode(byte);
    return btoa(binary);
  });
  return PNG.sync.read(Buffer.from(encoded, 'base64'));
}
// Where the camera looks: `span` model units across the view's height, from `distance` along `from` (a perspective camera
// is that near, an orthographic one only has to see past the model).
async function look(page, { target, from, up, span, projection }) {
  const base = await page.evaluate(() => window.__cadCamera());
  const length = Math.hypot(...from);
  const place = distance => target.map((at, axis) => at + from[axis] / length * distance);
  const camera = projection === 'perspective'
    ? { projection, position: place(span * 2), target, up, focalLength: 50 }
    : { projection, position: place(3735), target, up, zoom: base.halfHeight * 2 / span };
  await page.evaluate(next => window.cadHarness.a.controller.setCamera(next), camera);
  await settle(page); await settle(page);
}

// The pixels that are one axis's colour: red X, green Y, blue Z (the Z line is the only saturated blue).
const INKS = {
  x: (r, g, b) => r - g > 50 && r - b > 40,
  y: (r, g, b) => g - r > 40 && g - b > 15,
  z: (r, g, b) => b - r > 60 && b - g > 40,
};
function inkPoints(image, ink) {
  const points = [];
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const at = (y * image.width + x) * 4;
      if (INKS[ink](image.data[at], image.data[at + 1], image.data[at + 2])) points.push([x + 0.5, y + 0.5]);
    }
  }
  return points;
}
// A straight line fitted to the pixels: how long it runs, how far the farthest pixel stands off it, and how wide it is.
function straightness(points) {
  const n = points.length;
  assert.ok(n > 20, `the axis is drawn (${n} pixels)`);
  const [mx, my] = [points.reduce((s, p) => s + p[0], 0) / n, points.reduce((s, p) => s + p[1], 0) / n];
  const sxx = points.reduce((s, p) => s + (p[0] - mx) ** 2, 0), syy = points.reduce((s, p) => s + (p[1] - my) ** 2, 0);
  const sxy = points.reduce((s, p) => s + (p[0] - mx) * (p[1] - my), 0);
  const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const [ux, uy] = [Math.cos(angle), Math.sin(angle)];
  const along = points.map(p => (p[0] - mx) * ux + (p[1] - my) * uy);
  const across = points.map(p => -(p[0] - mx) * uy + (p[1] - my) * ux);
  return { length: Math.max(...along) - Math.min(...along), offLine: Math.max(...across.map(Math.abs)) };
}
const MAX_OFF_LINE = 2;

const VIEWS = [
  ['top view, 1 mm across', { target: [0.03, 0.02, 0], from: [0, 0, 1], up: [0, 1, 0], span: 1, projection: 'orthographic' }, ['x', 'y']],
  ['top view, 0.4 mm across', { target: [0.03, 0.02, 0], from: [0, 0, 1], up: [0, 1, 0], span: 0.4, projection: 'orthographic' }, ['x', 'y']],
  ['top view, 0.05 mm across', { target: [0.03, 0.02, 0], from: [0, 0, 1], up: [0, 1, 0], span: 0.05, projection: 'orthographic' }, ['x', 'y']],
  ['side view, 0.4 mm across: the Z line', { target: [0.03, 0, 0.02], from: [0, -1, 0], up: [0, 0, 1], span: 0.4, projection: 'orthographic' }, ['z']],
  ['three-quarter view, 0.4 mm across', { target: [0.03, 0.02, 0.02], from: [0.5, -0.7, 0.5], up: [0, 0, 1], span: 0.4, projection: 'orthographic' }, ['x', 'y', 'z']],
  ['three-quarter view, 0.05 mm across', { target: [0.003, 0.002, 0.002], from: [0.5, -0.7, 0.5], up: [0, 0, 1], span: 0.05, projection: 'orthographic' }, ['x', 'y', 'z']],
  ['a perspective camera 0.4 mm away', { target: [0.03, 0.02, 0.02], from: [0.5, -0.7, 0.5], up: [0, 0, 1], span: 0.2, projection: 'perspective' }, ['x', 'y', 'z']],
];
for (const [name, view, axes] of VIEWS) {
  test(`${name}: ${axes.map(axis => axis.toUpperCase()).join(', ')} stay straight and a line wide`, async (t) => {
    const { page, errors } = await open(t);
    await look(page, view);
    const picture = await capture(page);
    for (const axis of axes) {
      const { length, offLine } = straightness(inkPoints(picture, axis));
      assert.ok(length > 250, `${axis.toUpperCase()} runs across the view (${length.toFixed(0)} px)`);
      assert.ok(offLine <= MAX_OFF_LINE, `${axis.toUpperCase()} is straight and thin: its farthest pixel is ${offLine.toFixed(1)} px off its line`);
    }
    assert.deepEqual(errors, []);
  });
}

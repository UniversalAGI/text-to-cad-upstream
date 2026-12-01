import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { harnessBundle } from '../../harness/bundle.mjs';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import { AXIS_COLORS } from '@cad/core/lib/viewportTheme.js';
import { ARM_PX } from './OriginTriad.jsx';

// The origin and its axes, end to end in a real browser: Show grid brings the blue Z line through the origin and the
// X, Y, Z triad at it (`OriginTriad.jsx`), and takes both away; the triad stands where the camera draws 0,0,0, is in
// no picture of the view, takes no click, and reads on the light and the dark Background. A post 10 x 10 x 50 mm
// stands on the origin, its up its file's: an STL's Z, a GLB's glTF Y (the viewer turns it to Z) and a GLB that says
// it is Z up already.
const CORNERS = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
const TRIANGLES = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [2, 3, 7], [2, 7, 6], [1, 2, 6], [1, 6, 5], [3, 0, 4], [3, 4, 7]];
const corners = (min, max) => CORNERS.map(corner => corner.map((at, axis) => (at ? max : min)[axis]));
function binaryStl(min, max) {
  const points = corners(min, max);
  const bytes = Buffer.alloc(84 + TRIANGLES.length * 50);
  bytes.writeUInt32LE(TRIANGLES.length, 80);
  TRIANGLES.forEach((triangle, index) => triangle.flatMap(corner => points[corner]).forEach((value, at) => bytes.writeFloatLE(value, 84 + index * 50 + 12 + at * 4)));
  return bytes;
}
// A GLB of one box (glTF metres), its node's extras as given (`cadUpAxis`, which the viewer reads).
function glbBox(min, max, extras) {
  const positions = Buffer.from(new Float32Array(corners(min, max).flat()).buffer);
  const indices = Buffer.from(new Uint16Array(TRIANGLES.flat()).buffer);
  const bin = Buffer.concat([positions, indices]);
  const json = Buffer.from(JSON.stringify({
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name: 'post', ...(extras ? { extras } : {}) }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, mode: 4 }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 8, type: 'VEC3', min, max }, { bufferView: 1, componentType: 5123, count: 36, type: 'SCALAR' }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: positions.length }, { buffer: 0, byteOffset: positions.length, byteLength: indices.length }],
    buffers: [{ byteLength: bin.length }]
  }));
  const text = Buffer.concat([json, Buffer.alloc((4 - json.length % 4) % 4, 0x20)]);
  const chunk = (type, data) => { const head = Buffer.alloc(8); head.writeUInt32LE(data.length, 0); head.write(type, 4, 'latin1'); return Buffer.concat([head, data]); };
  const body = Buffer.concat([chunk('JSON', text), chunk('BIN\0', bin)]);
  const head = Buffer.alloc(12);
  head.write('glTF', 0, 'latin1'); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + body.length, 8);
  return Buffer.concat([head, body]);
}
const FILES = {
  'post.stl': binaryStl([-5, -5, 0], [5, 5, 50]),
  'post-y-up.glb': glbBox([-0.005, 0, -0.005], [0.005, 0.05, 0.005]),
  'post-z-up.glb': glbBox([-0.005, -0.005, 0], [0.005, 0.005, 0.05], { cadUpAxis: 'z' }),
  // A cube about the origin, so the triad stands in the middle of the view, over the model.
  'cube.stl': binaryStl([-15, -15, -15], [15, 15, 15]),
};
const POSTS = ['post.stl', 'post-y-up.glb', 'post-z-up.glb'];

const HARNESS_SIZE = '<style>#root > div { width: 800px !important; height: 500px !important; }</style>';
let server, browser;
before(async () => {
  const { bundle } = await harnessBundle();
  const css = await readFile(new URL('../../../../dist/styles.css', import.meta.url));
  server = createServer((request, response) => {
    const url = new URL(request.url, 'http://test');
    const root = url.pathname.split('/')[1];
    const name = url.pathname.split('/').pop();
    if (url.pathname === '/harness.js') { response.setHeader('Content-Type', 'text/javascript'); response.end(bundle); }
    else if (url.pathname === '/styles.css') { response.setHeader('Content-Type', 'text/css'); response.end(css); }
    else if (url.pathname.endsWith('/api/v1/documents') && request.method === 'GET') {
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ documents: Object.entries(FILES).map(([file, data]) => (
        { kind: file.split('.').pop(), file: `/models/${file}`, url: `/${file}`, hash: `${root}-${file}`, bytes: data.length })).map(entry => ({ entry, revision: entry.hash })) }));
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

async function open(t, file, background = 'light') {
  const page = await browser.newPage({ viewport: { width: 800, height: 500 }, deviceScaleFactor: 1 });
  t.after(() => page.close());
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/?file=${file}&scheme=light&background=${background}`);
  const pane = page.getByTestId('one');
  await pane.locator('[aria-busy="false"] > div > canvas').first().waitFor();
  return { page, pane, errors };
}
const settle = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
const display = (page, patch) => page.evaluate(next => window.cadHarness.a.controller.setDisplaySettings(next), patch);
const triad = pane => pane.locator('[data-origin-triad]');
// The triad as drawn, in page pixels: where it stands, and each axis's arm end, letter centre and letter.
async function drawnTriad(pane) {
  await triad(pane).locator('[data-origin-axis="x"]').waitFor();
  return triad(pane).evaluate(svg => {
    const box = svg.getBoundingClientRect();
    const arms = [...svg.querySelectorAll('[data-origin-axis]')].map(group => {
      const [, ink] = group.querySelectorAll('line');
      const text = group.querySelector('text');
      const number = (element, name) => Number(element.getAttribute(name));
      return { axis: group.getAttribute('data-origin-axis'), from: [box.x + number(ink, 'x1'), box.y + number(ink, 'y1')], to: [box.x + number(ink, 'x2'), box.y + number(ink, 'y2')],
        label: [box.x + number(text, 'x'), box.y + number(text, 'y')], text: text.textContent, ink: ink.getAttribute('stroke'),
        takesPointer: getComputedStyle(svg).pointerEvents !== 'none' || getComputedStyle(text).pointerEvents !== 'none' };
    });
    return { box: { x: box.x, y: box.y, width: box.width, height: box.height }, arms };
  });
}
/** World point -> page coordinates, from the camera the viewport publishes (orthographic, as a file opens). */
function projector(camera, box) {
  const sub = (a, b) => a.map((value, index) => value - b[index]);
  const norm = vector => { const length = Math.hypot(...vector); return vector.map(value => value / length); };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a.reduce((sum, value, index) => sum + value * b[index], 0);
  const forward = norm(sub(camera.target, camera.position));
  const right = norm(cross(forward, camera.up));
  const up = cross(right, forward);
  const halfWidth = camera.halfHeight * (box.width / box.height);
  return point => {
    const offset = sub(point, camera.target);
    return [box.x + (dot(offset, right) / halfWidth * 0.5 + 0.5) * box.width, box.y + (0.5 - dot(offset, up) / camera.halfHeight * 0.5) * box.height];
  };
}
// The viewport's own pixels, as a host's capture (Copy picture, a Quick Edit's view) takes them: no chrome over them.
async function capture(page) {
  const encoded = await page.evaluate(async () => {
    const blob = await window.cadHarness.a.controller.capture();
    const data = new Uint8Array(await blob.arrayBuffer());
    let binary = ''; for (const byte of data) binary += String.fromCharCode(byte);
    return btoa(binary);
  });
  return PNG.sync.read(Buffer.from(encoded, 'base64'));
}
// Pixels of the Z line's blue in a 5px column from the picture's top down to `bottom`, x `column` (picture pixels).
// The grid's own ink is a paler cyan-blue, the model and the backdrop grey: neither is this saturated a blue.
function zLinePixels(image, column, bottom) {
  let count = 0;
  for (let y = 0; y < Math.min(bottom, image.height); y += 1) {
    for (let x = Math.round(column) - 2; x <= Math.round(column) + 2; x += 1) {
      const at = (y * image.width + x) * 4;
      const [r, g, b] = image.data.slice(at, at + 3);
      if (b - r > 60 && b - g > 40) count += 1;
    }
  }
  return count;
}
const differingPixels = (left, right) => {
  let count = 0;
  for (let at = 0; at < left.data.length; at += 4) {
    if (left.data[at] !== right.data[at] || left.data[at + 1] !== right.data[at + 1] || left.data[at + 2] !== right.data[at + 2]) count += 1;
  }
  return count;
};
const hex = value => [1, 3, 5].map(at => Number.parseInt(value.slice(at, at + 2), 16));
const near = (a, b, tolerance = 2) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= tolerance;

for (const file of POSTS) {
  test(`${file}: Show grid draws the Z line and the X, Y, Z triad at the origin, Z where the post stands up; off, both are gone`, async (t) => {
    const { page, pane, errors } = await open(t, file);
    await settle(page);
    // The post stands along world Z, 50 mm tall, whatever its file's up and unit (a GLB's metres read as millimetres).
    const bounds = await page.evaluate(() => window.__cadStage().bounds);
    const extent = bounds.max.map((max, axis) => Math.round(max - bounds.min[axis]));
    assert.deepEqual(extent, [10, 10, 50], `the post stands up along Z: ${JSON.stringify(bounds)}`);

    const drawn = await drawnTriad(pane);
    assert.deepEqual(drawn.arms.map(arm => [arm.axis, arm.text]).sort(), [['x', 'X'], ['y', 'Y'], ['z', 'Z']]);
    assert.deepEqual(Object.fromEntries(drawn.arms.map(arm => [arm.axis, arm.ink])), AXIS_COLORS.light, 'in the view cube\'s colours');
    const canvasBox = await pane.locator('[aria-busy="false"] > div > canvas').first().boundingBox();
    const at = projector(await page.evaluate(() => window.__cadCamera()), canvasBox);
    const origin = at([0, 0, 0]);
    for (const arm of drawn.arms) assert.ok(near(arm.from, origin), `${arm.axis} starts at the origin on screen: ${arm.from} vs ${origin}`);
    // Z rises up the screen as the post does, from its foot to its top.
    const z = drawn.arms.find(arm => arm.axis === 'z');
    const [foot, top] = [at([0, 0, 0]), at([0, 0, 50])];
    const rise = [top[0] - foot[0], top[1] - foot[1]], arm = [z.to[0] - z.from[0], z.to[1] - z.from[1]];
    assert.ok(Math.abs(rise[0] * arm[1] - rise[1] * arm[0]) / (Math.hypot(...rise) * Math.hypot(...arm)) < 0.02 && rise[1] * arm[1] > 0, 'Z along the post');
    for (const { axis, to, label } of drawn.arms) {
      const reach = Math.hypot(to[0] - origin[0], to[1] - origin[1]);
      assert.ok(reach > ARM_PX / 4 && reach <= ARM_PX + 0.5, `${axis}: a short arm, sized on screen (${reach}px)`);
      assert.ok(Math.hypot(label[0] - to[0], label[1] - to[1]) > ARM_PX / 4, `${axis}: its letter past its end`);
    }

    // The Z line: blue up the screen above the post, in the viewport's own pixels, which carry no triad.
    const column = origin[0] - canvasBox.x, above = at([0, 0, 60])[1] - canvasBox.y;
    const shown = await capture(page);
    const withGrid = zLinePixels(shown, column, above);
    assert.ok(withGrid > 40, `the Z line rises through the origin (${withGrid} blue pixels)`);

    // Show grid off: the grid, the Z line and the triad go together.
    await display(page, { grid: false });
    await triad(pane).waitFor({ state: 'detached' });
    await settle(page);
    assert.equal(zLinePixels(await capture(page), column, above), 0, 'no Z line without the grid');
    // And on again: the same picture, the Z line over the grid's paper however the two were made.
    await display(page, { grid: true });
    await drawnTriad(pane);
    await settle(page);
    assert.equal(differingPixels(shown, await capture(page)), 0, 'the grid and its Z line come back as they were');
    assert.deepEqual(errors, []);
  });
}

test('the triad takes no click: a press on its Z over the model picks the model behind it', async (t) => {
  const { page, pane, errors } = await open(t, 'cube.stl');
  await settle(page);
  const z = (await drawnTriad(pane)).arms.find(arm => arm.axis === 'z');
  assert.equal(z.takesPointer, false);
  // Halfway up the Z arm, over the cube's face.
  const press = [(z.from[0] + z.to[0]) / 2, (z.from[1] + z.to[1]) / 2];
  assert.equal(await page.evaluate(([x, y]) => Boolean(document.elementFromPoint(x, y)?.closest('[data-origin-triad]')), press), false,
    'the page finds the view under the triad, not the triad');
  await page.mouse.click(...press);
  await page.waitForFunction(() => window.cadHarness.a.controller.readState().selectedObjects?.join() === 'b1');
  assert.deepEqual(errors, []);
});

for (const background of ['light', 'dark']) {
  test(`the triad reads on the ${background} Background: each letter in its axis's colour on a halo of the canvas`, async (t) => {
    const { page, pane, errors } = await open(t, 'cube.stl', background);
    await settle(page);
    const drawn = await drawnTriad(pane);
    const colors = AXIS_COLORS[background];
    assert.deepEqual(Object.fromEntries(drawn.arms.map(arm => [arm.axis, arm.ink])), colors);
    const shot = PNG.sync.read(await page.screenshot());
    for (const { axis, label } of drawn.arms) {
      // The letter's own ink, in a 12px box round its centre.
      const ink = hex(colors[axis]);
      let found = false;
      for (let y = Math.round(label[1]) - 6; y <= Math.round(label[1]) + 6 && !found; y += 1) {
        for (let x = Math.round(label[0]) - 6; x <= Math.round(label[0]) + 6 && !found; x += 1) {
          const at = (y * shot.width + x) * 4;
          found = Math.hypot(...[0, 1, 2].map(channel => shot.data[at + channel] - ink[channel])) < 40;
        }
      }
      assert.ok(found, `${axis.toUpperCase()} drawn in ${colors[axis]}`);
    }
    assert.deepEqual(errors, []);
  });
}

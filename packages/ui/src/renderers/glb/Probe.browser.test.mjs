import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { harnessBundle } from '../harness/bundle.mjs';
import { chromium } from 'playwright';

// Probe on a result, end to end in a real browser: `cantilever.result.glb` (`feaRealGlb.test.ts`), a real `cad solve`
// result, a bar 100 mm long, and `surface-fields.result.glb` (`fieldResult.test.ts`), a simulation result converter's
// real quick look of a 2 x 1 x 1 m body's surface fields. With Probe in hand, the pointer resting on the part reads the
// field shown there with its units and where the point is, in the file's metres, beside the pointer (drawn on Probe's
// layer) and in words for a screen reader; a press pins the place as a chip in Probe's row and a numbered mark, which
// show while the tool is in hand.
const FILES = {
  'cantilever.result.glb': readFileSync(new URL('./__tests__/cantilever.result.glb', import.meta.url)),
  'surface-fields.result.glb': readFileSync(new URL('./__tests__/surface-fields.result.glb', import.meta.url)),
};
const HARNESS_SIZE = '<style>#root > div { width: 800px !important; height: 500px !important; }</style>';
let server, browser;
before(async () => {
  const { bundle } = await harnessBundle();
  const css = await readFile(new URL('../../../dist/styles.css', import.meta.url));
  server = createServer((request, response) => {
    const url = new URL(request.url, 'http://test');
    const root = url.pathname.split('/')[1];
    const name = url.pathname.split('/').pop();
    if (url.pathname === '/harness.js') { response.setHeader('Content-Type', 'text/javascript'); response.end(bundle); }
    else if (url.pathname === '/styles.css') { response.setHeader('Content-Type', 'text/css'); response.end(css); }
    else if (url.pathname.endsWith('/api/v1/documents') && request.method === 'GET') {
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ documents: Object.entries(FILES).map(([file, data]) => (
        { kind: 'glb', file: `/models/${file}`, url: `/${file}`, hash: `${root}-${file}`, bytes: data.length })).map(entry => ({ entry, revision: entry.hash })) }));
    } else if (url.pathname.endsWith('/api/v1/server')) {
      response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify({ backend: 'cadgen' }));
    } else if (FILES[name]) {
      response.setHeader('Content-Type', 'model/gltf-binary'); response.end(FILES[name]);
    } else {
      response.setHeader('Content-Type', 'text/html');
      const width = Number(url.searchParams.get('width')) || 800;
      response.end(`<!doctype html><html><head><title>Host title</title><link rel="stylesheet" href="/styles.css">${HARNESS_SIZE.replace('800px', `${width}px`)}</head><body><div id="root"></div><script type="module" src="/harness.js"></script></body></html>`);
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

// `width`: the view's; from 872 px a field result opens with its panel, Result, open (`viewer-ux.md`, The panel).
async function open(t, file = 'cantilever.result.glb', width = 800) {
  const page = await browser.newPage({ viewport: { width, height: 500 }, deviceScaleFactor: 1 });
  t.after(() => page.close());
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/?file=${file}&width=${width}&scheme=light&background=light`);
  const pane = page.getByTestId('one');
  await pane.locator('[aria-busy="false"] > div > canvas').first().waitFor();
  return { page, pane, errors };
}
const settle = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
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
// Where a point of the part's top is drawn on the page: `along` its length in x (0 its start, 1 its end), midway
// across, at its top.
async function onTheBar(page, pane, along = 0.5) {
  const { bounds, camera } = await page.evaluate(() => ({ bounds: window.__cadStage().bounds, camera: window.__cadCamera() }));
  const box = await pane.locator('[aria-busy="false"] > div > canvas').first().boundingBox();
  const point = bounds.min.map((min, axis) => (axis === 2 ? bounds.max[2] : axis === 0 ? min + along * (bounds.max[0] - min) : (min + bounds.max[axis]) / 2));
  return projector(camera, box)(point);
}
// Probe's own layer's ink within `radius` px of a page point: what it draws beside the pointer or at a pin.
const inkNear = (pane, [x, y], radius = 40) => pane.locator('[data-scene-probe]').evaluate((canvas, [px, py, r]) => {
  const rect = canvas.getBoundingClientRect();
  const scale = canvas.width / rect.width;
  const left = Math.max(0, Math.round((px - rect.left - r) * scale)), top = Math.max(0, Math.round((py - rect.top - r) * scale));
  const data = canvas.getContext('2d').getImageData(left, top, Math.round(2 * r * scale), Math.round(2 * r * scale)).data;
  let count = 0;
  for (let at = 3; at < data.length; at += 4) if (data[at] > 0) count += 1;
  return count;
}, [x, y, radius]);
// A reading in words: the field's word, its value and units, then where it is in metres.
// The value as the colour bar writes it (its minus the real one, U+2212), the place as Measure reads a vertex.
const readingOf = (word, units) => new RegExp(`^${word} (\u2212?[\\d.]+(?:e[-+]?\\d+)?)${units ? ` ${units}` : ''} {2}X (-?[\\d.]+) {2}Y (-?[\\d.]+) {2}Z (-?[\\d.]+) m$`);
const numbers = (pattern, text) => pattern.exec(text).map(each => Number(String(each).replace('\u2212', '-')));
const READING = readingOf('Stress', 'MPa');

test('Probe stands beside Measure on a result\'s strip; resting on the bar reads the stress with its units and where it is, in the file\'s metres', async (t) => {
  const { page, pane, errors } = await open(t);
  const strip = await pane.getByRole('group', { name: 'Interaction tools' }).getByRole('button')
    .evaluateAll(buttons => buttons.filter(button => button.hasAttribute('aria-pressed') && !button.closest('[data-view-controls]')).map(button => button.getAttribute('aria-label')));
  assert.equal(strip[strip.indexOf('Measure') + 1], 'Probe', `Probe right after Measure: ${strip}`);
  await pane.getByRole('button', { name: 'Probe', exact: true }).click();
  assert.equal(await pane.getByRole('button', { name: 'Probe', exact: true }).getAttribute('aria-pressed'), 'true');
  await settle(page);
  const at = await onTheBar(page, pane);
  await page.mouse.move(at[0] - 3, at[1]);
  await page.mouse.move(...at);
  const said = pane.locator('[data-probe-reading]');
  await assert.doesNotReject(said.filter({ hasText: READING }).waitFor({ state: 'attached' }), 'a reading in words');
  const [, value, x, y, z] = numbers(READING, await said.textContent());
  // The bar's stress runs 0 to 29.38 MPa; its top face is z = 5 mm, x 0 to 100 mm, y -5 to 5 mm (the source's metres).
  assert.ok(value >= 0 && value <= 29.39, `the stress there: ${value}`);
  assert.ok(x > 0 && x < 0.1 && Math.abs(y) <= 0.005 && Math.abs(z - 0.005) < 1e-4, `where it is: ${[x, y, z]}`);
  assert.ok(await inkNear(pane, at) > 50, 'the reading is drawn beside the pointer');
  // Off the bar, no reading.
  await page.mouse.move(at[0], 20);
  await said.filter({ hasText: /^$/ }).waitFor({ state: 'attached' });
  assert.deepEqual(errors, []);
});

// Rest the pointer on the bar `along` its length and press there: a pin. Returns the reading pinned, in words.
async function pinAt(page, pane, along) {
  const at = await onTheBar(page, pane, along);
  await page.mouse.move(at[0] - 3, at[1]);
  await page.mouse.move(...at);
  const said = pane.locator('[data-probe-reading]');
  await said.filter({ hasText: READING }).waitFor({ state: 'attached' });
  const reading = (await said.textContent()).split('  ')[0];
  await page.mouse.click(...at);
  return { at, reading };
}

test('a press pins the reading as a chip in Probe\'s row and a mark on the bar; the marks and their row go down and come back with the tool', async (t) => {
  const { page, pane, errors } = await open(t);
  await pane.getByRole('button', { name: 'Probe', exact: true }).click();
  await settle(page);
  assert.equal(await pane.locator('[data-probe-readings]').count(), 0, 'no row while nothing is pinned');
  const { at, reading } = await pinAt(page, pane, 0.5);
  const row = pane.locator('[data-probe-readings]');
  await row.waitFor();
  assert.equal(await row.locator(`[aria-label="Reading 1: ${reading}"]`).count(), 1, `the chip names the reading: ${await row.textContent()}`);
  assert.equal(await row.textContent(), reading, 'and shows it');
  await page.mouse.move(at[0], 20);
  await settle(page);
  assert.ok(await inkNear(pane, at, 12) > 20, 'the pin is drawn where it was read');
  // Select up: Probe's row and its marks go together.
  await pane.getByRole('button', { name: 'Select', exact: true }).click();
  await row.waitFor({ state: 'detached' });
  assert.equal(await pane.locator('[data-scene-probe]').count(), 0, 'no mark left on the bar without its row');
  // Measure up: the same.
  await pane.getByRole('button', { name: 'Measure', exact: true }).click();
  await settle(page);
  assert.equal(await pane.locator('[data-probe-readings]').count() + await pane.locator('[data-scene-probe]').count(), 0, 'nor under Measure');
  // Probe again: the pin and its row are back as they were; Clear readings takes both.
  await pane.getByRole('button', { name: 'Probe', exact: true }).click();
  await row.waitFor();
  await settle(page);
  assert.ok(await inkNear(pane, at, 12) > 20, 'the pin is back');
  await row.getByRole('button', { name: 'Clear readings' }).click();
  await row.waitFor({ state: 'detached' });
  await settle(page);
  assert.ok(await inkNear(pane, at, 12) < 5, 'and gone with Clear');
  assert.deepEqual(errors, []);
});

test('a pin keeps its number for its life: removing pin 2 leaves pins 1 and 3, on their chips and on the bar', async (t) => {
  const { page, pane, errors } = await open(t, 'cantilever.result.glb', 1000);
  await pane.getByRole('button', { name: 'Probe', exact: true }).click();
  await settle(page);
  const pins = [];
  for (const along of [0.2, 0.5, 0.8]) pins.push(await pinAt(page, pane, along));
  const row = pane.locator('[data-probe-readings]');
  // The row uses the width it has: three readings side by side, none under "+N more".
  await row.locator('[aria-label^="Reading 3: "]').waitFor();
  assert.equal(await row.locator('[data-quick-edit-ref-more]').count(), 0, `every chip in the row: ${await row.textContent()}`);
  await row.getByRole('button', { name: `Remove Reading 2: ${pins[1].reading}` }).click();
  await row.locator('[aria-label^="Reading 2: "]').waitFor({ state: 'detached' });
  assert.deepEqual(await row.locator('[aria-label^="Reading "]').evaluateAll(chips => chips.map(chip => chip.getAttribute('aria-label').split(':')[0])),
    ['Reading 1', 'Reading 3'], 'pin 3 is still 3');
  // A new pin takes a number not given before (the pointer first off the chips, so no chip's card stands over the bar).
  await page.mouse.move(1, 1);
  await page.locator('[data-quick-edit-ref-card]').waitFor({ state: 'detached' });
  await pinAt(page, pane, 0.35);
  await row.locator('[aria-label^="Reading 4: "]').waitFor();
  assert.deepEqual(errors, []);
});

test('one Escape closes one thing: a chip\'s open card first, then Probe, its row and its marks together', async (t) => {
  const { page, pane, errors } = await open(t);
  await pane.getByRole('button', { name: 'Probe', exact: true }).click();
  await settle(page);
  const { at, reading } = await pinAt(page, pane, 0.5);
  const row = pane.locator('[data-probe-readings]');
  const chip = row.locator(`[aria-label="Reading 1: ${reading}"]`);
  await chip.hover();
  const card = page.locator('[data-quick-edit-ref-card="probe-1"]');
  await card.waitFor();
  // Where, to the places the caption gives.
  assert.match(await card.textContent(), /Position \(m\)\s*X-?[\d.]+Y-?[\d.]+Z-?[\d.]+$/, `the card says where: ${await card.textContent()}`);
  await page.keyboard.press('Escape');
  await card.waitFor({ state: 'detached' });
  assert.equal(await pane.getByRole('button', { name: 'Probe', exact: true }).getAttribute('aria-pressed'), 'true', 'Probe stays in hand');
  assert.equal(await row.count(), 1, 'its row stays');
  await page.mouse.move(at[0], 20);
  await page.keyboard.press('Escape');
  await row.waitFor({ state: 'detached' });
  assert.equal(await pane.getByRole('button', { name: 'Select', exact: true }).getAttribute('aria-pressed'), 'true', 'the second Escape puts Probe down');
  assert.equal(await pane.locator('[data-scene-probe]').count(), 0, 'and its marks go with its row');
  assert.deepEqual(errors, []);
});

test('on a simulation result, Probe reads the field shown, pressure in pascals, where the body is in its own metres; picking Pressure Coefficient, it reads that', async (t) => {
  const { page, pane, errors } = await open(t, 'surface-fields.result.glb', 1000);
  await pane.getByRole('button', { name: 'Probe', exact: true }).click();
  await settle(page);
  const at = await onTheBar(page, pane, 0.5);
  await page.mouse.move(at[0] - 3, at[1]);
  await page.mouse.move(...at);
  const said = pane.locator('[data-probe-reading]');
  const pressure = readingOf('Pressure', 'Pa');
  await assert.doesNotReject(said.filter({ hasText: pressure }).waitFor({ state: 'attached' }), 'a reading of the pressure in words');
  const [, value, x, y, z] = numbers(pressure, await said.textContent());
  // The file's pressure runs -306.25 to 240.31 Pa; the body is 2 x 1 x 1 m about the origin, read at its top.
  assert.ok(value >= -306.25 && value <= 240.31, `the pressure there: ${value}`);
  assert.ok(Math.abs(x) <= 1 && Math.abs(y) <= 0.5 && z > 0 && z <= 0.5, `where it is: ${[x, y, z]}`);
  await page.mouse.click(...at);
  const row = pane.locator('[data-probe-readings]');
  await row.getByText(/^Pressure \u2212?[\d.]+ Pa$/).waitFor();
  // The field picked in the dropdown under the bar: Probe reads Pressure Coefficient, which has no units, and the pin,
  // a place, reads it there too.
  await pane.locator('[data-field-picker]').click();
  await page.getByRole('menuitemradio', { name: 'Pressure Coefficient', exact: true }).click();
  await page.mouse.move(at[0] - 3, at[1]);
  await page.mouse.move(...at);
  await assert.doesNotReject(said.filter({ hasText: readingOf('Pressure Coefficient', '') }).waitFor({ state: 'attached' }), 'a reading of Pressure Coefficient');
  await assert.doesNotReject(row.getByText(/^Pressure Coefficient \u2212?[\d.]+$/).waitFor(), `the pin reads the field shown: ${await row.textContent()}`);
  assert.deepEqual(errors, []);
});

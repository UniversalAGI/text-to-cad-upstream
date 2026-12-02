import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { harnessBundle } from '../harness/bundle.mjs';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import { COLOUR_MAPS } from './colourMaps.js';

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

// `width`: the view's; from 872 px a field result opens with its panel open on Results (`viewer-ux.md`, The panel).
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
// A page point on the side of `surface-fields.result.glb`'s body (an ellipsoid within its bounds) facing the eye, at
// `along` of its length.
async function onTheSide(page, pane, along) {
  const { bounds, camera } = await page.evaluate(() => ({ bounds: window.__cadStage().bounds, camera: window.__cadCamera() }));
  const box = await pane.locator('[aria-busy="false"] > div > canvas').first().boundingBox();
  const [centre, radii] = [0, 1].map((half) => [0, 1, 2].map((axis) => (bounds.max[axis] + (half ? -1 : 1) * bounds.min[axis]) / 2));
  const x = bounds.min[0] + along * (bounds.max[0] - bounds.min[0]);
  const ring = Math.sqrt(1 - ((x - centre[0]) / radii[0]) ** 2);
  // Where the ring's normal points most toward the camera.
  const turn = Math.atan2((camera.position[2] - camera.target[2]) * radii[2], (camera.position[1] - camera.target[1]) * radii[1]);
  return projector(camera, box)([x, centre[1] + radii[1] * ring * Math.cos(turn), centre[2] + radii[2] * ring * Math.sin(turn)]);
}
// Probe's own layer's pixels within `radius` px of a page point (RGBA, row by row): what it draws there.
const pixelsNear = (pane, [x, y], radius) => pane.locator('[data-scene-probe]').evaluate((canvas, [px, py, r]) => {
  const rect = canvas.getBoundingClientRect();
  const scale = canvas.width / rect.width;
  const left = Math.max(0, Math.round((px - rect.left - r) * scale)), top = Math.max(0, Math.round((py - rect.top - r) * scale));
  return Array.from(canvas.getContext('2d').getImageData(left, top, Math.round(2 * r * scale), Math.round(2 * r * scale)).data);
}, [x, y, radius]);
// How many of those pixels have ink: what it draws beside the pointer or at a pin.
const inkNear = async (pane, at, radius = 40) => (await pixelsNear(pane, at, radius)).filter((value, index) => index % 4 === 3 && value > 0).length;
// Whether the pin at `at` shows its whole reading (lit), not its number alone: its words reach 80 px from the point, on
// whichever side they stand.
const showsWhole = async (pane, [x, y]) => await inkNear(pane, [x + 90, y], 6) + await inkNear(pane, [x - 90, y], 6) > 10;
// Away from the part, the strip, the row and the bar: the view's bottom-left corner.
const away = async pane => {
  const box = await pane.locator('[aria-busy="false"] > div > canvas').first().boundingBox();
  return [box.x + 6, box.y + box.height - 6];
};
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
  assert.equal(await row.textContent(), `1${reading}`, 'and shows it, after its number');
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
  // Each chip shows its pin's number, as its mark does.
  assert.deepEqual(await row.locator('[data-probe-number]').allTextContents(), ['1', '3'], 'the chips say 1 and 3');
  // Pin 3's chip slid under the resting pointer: nothing opens or lights by itself. The keyboard is on chip 3, whose card
  // opens on a press of Enter, not on focus.
  await page.waitForTimeout(700);
  assert.equal(await page.locator('[data-quick-edit-ref-card]').count(), 0, 'no card opened by itself');
  assert.equal(await showsWhole(pane, pins[2].at), false, 'mark 3 shows its number alone');
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), `Reading 3: ${pins[2].reading}`, 'the keyboard on chip 3');
  await page.keyboard.press('Enter');
  await page.locator('[data-quick-edit-ref-card="probe-3"]').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('[data-quick-edit-ref-card]').waitFor({ state: 'detached' });
  // A new pin takes a number not given before.
  await pinAt(page, pane, 0.35);
  await row.locator('[aria-label^="Reading 4: "]').waitFor();
  assert.deepEqual(errors, []);
});

test('a pin shows its whole reading while its chip is under the pointer or its card is open, or the pointer is on its mark; nothing is left lit once Probe is put down', async (t) => {
  const { page, pane, errors } = await open(t, 'cantilever.result.glb', 1000);
  await pane.getByRole('button', { name: 'Probe', exact: true }).click();
  await settle(page);
  const { at, reading } = await pinAt(page, pane, 0.5);
  const row = pane.locator('[data-probe-readings]');
  const chip = row.locator(`[aria-label="Reading 1: ${reading}"]`);
  // The pointer on the chip: its card opens and its pin is lit. Two Escapes with the pointer still there: the card, then
  // Probe. Probe again, the pointer away: pin 1 shows its number alone.
  await chip.hover();
  await page.locator('[data-quick-edit-ref-card="probe-1"]').waitFor();
  assert.equal(await showsWhole(pane, at), true, 'lit with its chip under the pointer');
  await page.keyboard.press('Escape');
  await page.locator('[data-quick-edit-ref-card]').waitFor({ state: 'detached' });
  await page.keyboard.press('Escape');
  await row.waitFor({ state: 'detached' });
  await page.mouse.move(...await away(pane));
  await pane.getByRole('button', { name: 'Probe', exact: true }).click();
  await row.waitFor();
  await settle(page);
  assert.equal(await showsWhole(pane, at), false, 'nothing left lit after Probe was put down');
  // The pointer on the mark: the pin's whole reading, shown by it and said, and no caption beside the pointer.
  await page.mouse.move(at[0] - 3, at[1]);
  await page.mouse.move(...at);
  const said = pane.locator('[data-probe-reading]');
  await said.filter({ hasText: `1  ${reading}` }).waitFor({ state: 'attached' });
  await settle(page);
  assert.equal(await showsWhole(pane, at), true, 'lit with the pointer on its mark');
  await page.mouse.move(...await away(pane));
  await settle(page);
  assert.equal(await showsWhole(pane, at), false, 'not once the pointer left it');
  // Its card opened from the keyboard: lit while it is open.
  await chip.focus();
  await page.keyboard.press('Enter');
  await page.locator('[data-quick-edit-ref-card="probe-1"]').waitFor();
  await settle(page);
  assert.equal(await showsWhole(pane, at), true, 'lit with its card open');
  await page.keyboard.press('Escape');
  await page.locator('[data-quick-edit-ref-card]').waitFor({ state: 'detached' });
  await settle(page);
  assert.equal(await showsWhole(pane, at), false, 'not once it closed');
  assert.deepEqual(errors, []);
});

test('the caption beside the pointer never covers a pinned mark: where its side would, it stands on the other', async (t) => {
  const { page, pane, errors } = await open(t);
  await pane.getByRole('button', { name: 'Probe', exact: true }).click();
  await settle(page);
  const { at } = await pinAt(page, pane, 0.6);
  // The pointer a little left of the pin, on the bar: the caption's own side, the right, would cover the mark.
  const near = await onTheBar(page, pane, 0.55);
  assert.ok(at[0] - near[0] > 20 && at[0] - near[0] < 60, `the pointer ${at[0] - near[0]} px left of the pin`);
  await page.mouse.move(near[0] - 3, near[1]);
  await page.mouse.move(...near);
  await pane.locator('[data-probe-reading]').filter({ hasText: READING }).waitFor({ state: 'attached' });
  await settle(page);
  assert.ok(await inkNear(pane, [near[0] - 60, near[1]], 6) > 10, 'the caption stands left of the pointer');
  // Over the mark's crosshair, only its own amber: none of a caption's dark ground or its light words.
  const pixels = await pixelsNear(pane, at, 9);
  const caption = pixels.filter((value, index) => index % 4 === 3 && value > 150
    && (pixels[index - 3] + pixels[index - 2] + pixels[index - 1] < 200 || Math.min(pixels[index - 3], pixels[index - 2], pixels[index - 1]) > 220)).length;
  assert.equal(caption, 0, 'the mark uncovered');
  assert.deepEqual(errors, []);
});

// The view's own pixels (no chrome, no Probe layer): the colour the part is drawn in at a page point.
async function partColourAt(page, pane, [x, y]) {
  const encoded = await page.evaluate(async () => {
    const data = new Uint8Array(await (await window.cadHarness.a.controller.capture()).arrayBuffer());
    let binary = ''; for (const byte of data) binary += String.fromCharCode(byte);
    return btoa(binary);
  });
  const shot = PNG.sync.read(Buffer.from(encoded, 'base64'));
  const box = await pane.locator('[aria-busy="false"] > div > canvas').first().boundingBox();
  const at = (Math.round((y - box.y) * shot.height / box.height) * shot.width + Math.round((x - box.x) * shot.width / box.width)) * 4;
  return [...shot.data.subarray(at, at + 3)];
}
const JET_TOP = COLOUR_MAPS.find(map => map.id === 'jet').ramp.at(-1)[1].map(channel => Math.round(channel * 255));
const numberOf = text => Number(text.replace('−', '-'));

test('a pin read above the range drawn says its own value, over the part in the range\'s top colour there: at rest on the field\'s 2 % to 95 % and over a typed range', async (t) => {
  const { page, pane, errors } = await open(t, 'surface-fields.result.glb', 1000);
  const bar = pane.getByRole('group', { name: 'Pressure colour bar' });
  // From the nose: the stagnation point, the file's most pressure (240.31 Pa at X 0.9957 Y 0 Z 0.0461 m), faces the eye.
  await page.evaluate(() => window.cadHarness.a.controller.setCamera({ position: [5000, 0, 0], target: [0, 0, 0], up: [0, 0, 1] }));
  await page.waitForFunction(() => window.__cadCamera()?.settling === false);
  await pane.getByRole('button', { name: 'Probe', exact: true }).click();
  await settle(page);
  const box = await pane.locator('[aria-busy="false"] > div > canvas').first().boundingBox();
  const nose = projector(await page.evaluate(() => window.__cadCamera()), box)([995.7, 0, 46.1]);
  await page.mouse.move(nose[0] - 3, nose[1]);
  await page.mouse.move(...nose);
  await page.mouse.click(...nose);
  const row = pane.locator('[data-probe-readings]');
  await row.waitFor();
  const pinned = async () => numberOf(/^Pressure (−?[\d.]+) Pa$/.exec(await row.locator('[aria-label^="Reading 1: "]')
    .evaluate(chip => chip.getAttribute('aria-label').split(': ')[1]))[1]);
  await page.mouse.move(...await away(pane));
  for (const typed of [null, ['-100', '200']]) {
    if (typed) {
      for (const [end, text] of [['low', typed[0]], ['high', typed[1]]]) {
        await bar.getByRole('textbox', { name: `Pressure ${end} end` }).click();
        await page.keyboard.press('Backspace');
        await page.keyboard.type(text);
        await page.keyboard.press('Enter');
      }
      await page.mouse.move(...await away(pane));
    }
    const high = numberOf(await bar.getByRole('textbox', { name: 'Pressure high end' }).inputValue());
    const value = await pinned();
    assert.ok(value > high, `the pin says its own value, above the range's ${high}: ${value}`);
    await page.waitForTimeout(200);
    const drawn = await partColourAt(page, pane, nose);
    assert.ok(drawn.every((channel, k) => Math.abs(channel - JET_TOP[k]) <= 24), `over a high end of ${high}, the part there is drawn ${drawn}, the top colour ${JET_TOP}`);
  }
  assert.deepEqual(errors, []);
});

test('with Probe in hand the bar\'s handles are the bar\'s: a drag or a key moves a handle and pins nothing; a press on the part pins and moves no handle', async (t) => {
  const { page, pane, errors } = await open(t, 'surface-fields.result.glb', 1000);
  const bar = pane.getByRole('group', { name: 'Pressure colour bar' });
  await pane.getByRole('button', { name: 'Probe', exact: true }).click();
  await settle(page);
  const high = bar.getByRole('slider', { name: 'Pressure high end' });
  const low = bar.getByRole('slider', { name: 'Pressure low end' });
  const ends = async () => [await low.getAttribute('aria-valuenow'), await high.getAttribute('aria-valuenow')];
  const rest = await ends();
  // Dragged to the bar's middle.
  const ramp = await bar.locator('[data-fea-ramp]').boundingBox();
  const grip = await high.boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(ramp.x + ramp.width / 2, ramp.y + ramp.height / 2, { steps: 6 });
  await page.mouse.up();
  const dragged = await ends();
  assert.ok(dragged[1] !== rest[1] && dragged[0] === rest[0], `the high handle moved: ${rest} to ${dragged}`);
  // By its keys.
  await low.focus();
  await page.keyboard.press('ArrowRight');
  const keyed = await ends();
  assert.ok(keyed[0] !== dragged[0], `the low handle moved by its key: ${dragged} to ${keyed}`);
  await settle(page);
  assert.equal(await pane.locator('[data-probe-readings]').count(), 0, 'no pin from the drag or the key');
  // A press on the part: a pin, the handles where they were.
  const at = await onTheBar(page, pane, 0.5);
  await page.mouse.move(at[0] - 3, at[1]);
  await page.mouse.move(...at);
  await pane.locator('[data-probe-reading]').filter({ hasText: readingOf('Pressure', 'Pa') }).waitFor({ state: 'attached' });
  await page.mouse.click(...at);
  await pane.locator('[data-probe-readings] [aria-label^="Reading 1: "]').waitFor();
  assert.deepEqual(await ends(), keyed, 'no handle moved by the press');
  assert.deepEqual(errors, []);
});

for (const width of [1280, 700, 420]) {
  test(`at ${width} px wide, presses on the part pin readings: three chips, each with its number, and three marks; the row clear of the bar`, async (t) => {
    const { page, pane, errors } = await open(t, 'surface-fields.result.glb', width);
    await pane.getByRole('button', { name: 'Probe', exact: true }).click();
    await settle(page);
    const marks = [];
    // Points on the body's side facing the eye, a quarter of its length apart (in a narrow view the part is framed clear of the bar
    // under it, its top beneath Probe's row of chips once that wraps), the pointer away after each press, so the pin it
    // made shows its number alone, not its whole reading over the next point.
    for (const along of [0.25, 0.5, 0.75]) {
      const at = await onTheSide(page, pane, along);
      await page.mouse.move(at[0] - 3, at[1]);
      await page.mouse.move(...at);
      await pane.locator('[data-probe-reading]').filter({ hasText: readingOf('Pressure', 'Pa') }).waitFor({ state: 'attached' });
      await page.mouse.click(...at);
      marks.push(at);
      await page.mouse.move(...await away(pane));
    }
    const row = pane.locator('[data-probe-readings]');
    await page.waitForFunction(() => {
      const row = document.querySelector('[data-probe-readings]');
      const more = row?.querySelector('[data-quick-edit-ref-more]')?.textContent.match(/\d+/)?.[0];
      return Boolean(row) && row.querySelectorAll('[data-probe-number]').length + Number(more ?? 0) === 3;
    });
    // The row within the view and clear of the bar: the bar in Results beside the view where the panel opens (1280),
    // over the view's foot, the bar alone, where it does not, the row above it. What the row has no room for is under
    // "+N more", each with its number there too.
    const view = await pane.boundingBox();
    const room = await row.boundingBox();
    assert.ok(room.x >= view.x && room.x + room.width <= view.x + view.width, 'the row within the view');
    const bar = pane.getByRole('group', { name: 'Pressure colour bar' });
    const [stack, docked] = [await bar.boundingBox(), await bar.evaluate((group) => Boolean(group.closest('[data-flat-panel]')))];
    assert.equal(docked, width === 1280, `the bar ${docked ? 'in Results' : 'floating'} at ${width} px`);
    if (docked) {
      const panel = await pane.locator('[data-flat-panel]').boundingBox();
      assert.ok(room.x >= panel.x + panel.width, `the row ${JSON.stringify(room)} right of the panel ${JSON.stringify(panel)}`);
    } else {
      assert.ok(room.y + room.height <= stack.y, `the row ${JSON.stringify(room)} above ${JSON.stringify(stack)}`);
      assert.equal(await pane.locator('[data-field-picker]').isVisible(), false, 'no dropdown with the floating bar');
    }
    const more = row.locator('[data-quick-edit-ref-more]');
    if (await more.count()) await more.click();
    assert.deepEqual(await page.locator('[data-probe-number]').allTextContents(), ['1', '2', '3']);
    if (await more.count()) await page.keyboard.press('Escape');
    await page.mouse.move(...await away(pane));
    await settle(page);
    for (const at of marks) assert.ok(await inkNear(pane, at, 8) > 20, `a mark at ${at}`);
    assert.deepEqual(errors, []);
  });
}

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
  // The field picked in Results' dropdown: Probe reads Pressure Coefficient, which has no units, and the pin, a place,
  // reads it there too.
  await pane.locator('[data-field-picker]').click();
  await page.getByRole('menuitemradio', { name: 'Pressure Coefficient', exact: true }).click();
  // Beside the pin: on its mark the pointer reads the pin.
  const beside = await onTheBar(page, pane, 0.45);
  await page.mouse.move(beside[0] - 3, beside[1]);
  await page.mouse.move(...beside);
  await assert.doesNotReject(said.filter({ hasText: readingOf('Pressure Coefficient', '') }).waitFor({ state: 'attached' }), 'a reading of Pressure Coefficient');
  await assert.doesNotReject(row.getByText(/^Pressure Coefficient \u2212?[\d.]+$/).waitFor(), `the pin reads the field shown: ${await row.textContent()}`);
  assert.deepEqual(errors, []);
});

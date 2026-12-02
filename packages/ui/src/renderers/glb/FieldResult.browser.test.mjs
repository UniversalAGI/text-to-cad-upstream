import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { harnessBundle } from '../harness/bundle.mjs';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';

// A field result end to end in a real browser (`fieldResult.js`, `useFieldResult.jsx`), as UniversalAGI's platform shows
// one: a simulation result converter's real quick look of a body's surface fields (`surface-fields.result.glb`,
// `fieldResult.test.ts` says what it holds) opens in Jet with the colour bar (the field and its units, the range's ends)
// and the field's dropdown under it, its grouped list opening upward; picking a field, Geometry or another colour map
// recolours the part and the bar; a field opens over the platform's range (2% to 95% of its values) between two
// handles, dragged, moved by their keys or set by typing an end, the part recolouring over the range set, every entry
// not applied saying why, and Reset setting the data's own range.
// A real stress result (`cantilever.result.glb`) keeps Study, its own colours and a bar
// without a dropdown, just above Quick Edit's bar.
const FIXTURES = new URL('./__tests__/', import.meta.url);
const FILES = {
  'fields.glb': readFileSync(new URL('surface-fields.result.glb', FIXTURES)),
  'stress.glb': readFileSync(new URL('cantilever.result.glb', FIXTURES)),
};

// The panel opens by itself from 872px of view (`viewer-ux.md`, The panel): 1000 wide, so a field result opens on Result.
const HARNESS_SIZE = '<style>#root > div { width: 1000px !important; height: 560px !important; }</style>';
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

// `record`: the tab's stored record the page opens with (`window.__cadTabRecord`), as a host hands a viewer the file's saved view.
async function open(t, file, record = null, background = 'light') {
  const page = await browser.newPage({ viewport: { width: 1000, height: 560 }, deviceScaleFactor: 1 });
  t.after(() => page.close());
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript((stored) => { window.Worker = undefined; if (stored) window.__cadTabRecord = stored; }, record);
  await page.goto(`http://127.0.0.1:${server.address().port}/?file=${file}&scheme=${background}&background=${background}`);
  const pane = page.getByTestId('one');
  await pane.locator('[aria-busy="false"] > div > canvas').first().waitFor();
  return { page, errors, pane };
}

// The bar's words: its title, its low end and its high end (each end a typed number).
async function barText(bar) {
  return [await bar.locator('[data-fea-field]').innerText(), await bar.locator('[data-fea-min] input').inputValue(),
    await bar.locator('[data-fea-max] input').inputValue()];
}
// The bar's two handles: each one's value and where it stands along the bar (0 to 1).
async function handles(bar, field) {
  const ramp = await bar.locator('[data-fea-ramp]').boundingBox();
  return Promise.all(['low', 'high'].map(async (end) => {
    const handle = bar.getByRole('slider', { name: `${field} ${end} end` });
    const mark = await handle.locator('[data-fea-mark]').boundingBox();
    return { handle, now: Number(await handle.getAttribute('aria-valuenow')), at: (mark.x + mark.width / 2 - ramp.x) / ramp.width };
  }));
}
// Pressure's own range in the fixture, and its span.
const PRESSURE = [-306.25, 240.3069610595703];
const PRESSURE_SPAN = PRESSURE[1] - PRESSURE[0];
const near = (value, expected, within) => Math.abs(value - expected) <= within;
// The viewport's own pixels, without any chrome over them.
async function capture(page) {
  const encoded = await page.evaluate(async () => {
    const blob = await window.cadHarness.a.controller.capture();
    const data = new Uint8Array(await blob.arrayBuffer());
    let binary = ''; for (const byte of data) binary += String.fromCharCode(byte);
    return btoa(binary);
  });
  return PNG.sync.read(Buffer.from(encoded, 'base64'));
}
const differing = (a, b) => {
  let count = 0;
  for (let at = 0; at < a.data.length; at += 4) if (Math.abs(a.data[at] - b.data[at]) + Math.abs(a.data[at + 1] - b.data[at + 1]) + Math.abs(a.data[at + 2] - b.data[at + 2]) > 24) count += 1;
  return count;
};
// A frame drawn since the last one read: the capture changes once the view has drawn the field chosen.
async function changedFrom(page, before) {
  for (let tries = 0; tries < 50; tries += 1) {
    const now = await capture(page);
    if (differing(before, now) > 0) return now;
    await page.waitForTimeout(100);
  }
  return capture(page);
}
// The field's dropdown under the bar, and its list (upward, over the view).
const picker = pane => pane.locator('[data-field-picker]');
async function pick(page, pane, field) {
  await picker(pane).click();
  await page.getByRole('menuitemradio', { name: field, exact: true }).click();
  await page.getByRole('menu').waitFor({ state: 'detached' });
}
const listed = page => page.getByRole('menuitemradio').allInnerTexts();

test('a field result opens in Jet on the field it was painted with: the bar names it with its units and the platform\'s range between its handles, the dropdown under it lists the fields as the platform groups them', async (t) => {
  const { page, errors, pane } = await open(t, 'fields.glb');
  const bar = pane.getByRole('group', { name: 'Pressure colour bar' });
  await bar.waitFor();
  // The platform's range: from the value 2% of the field's values lie below (here its least: its lowest 2% hold it) to
  // the one 95% lie below, about 178.5 Pa; each end under its handle.
  const [low, high] = await handles(bar, 'Pressure');
  assert.equal(low.now, PRESSURE[0]);
  assert.ok(near(high.now, 178.5, 2), `the high end opens at the 95th percentile: ${high.now}`);
  assert.deepEqual(await barText(bar), ['Pressure [Pa]', '\u2212306', String(Math.round(high.now))]);
  assert.ok(near(low.at, 0, 0.01) && near(high.at, (high.now - PRESSURE[0]) / PRESSURE_SPAN, 0.01), `the handles at ${low.at}, ${high.at}`);
  assert.equal(await bar.getByRole('button', { name: 'Reset the Pressure range' }).isDisabled(), false);
  assert.equal(await bar.locator('[data-colour-map-picker]').getAttribute('aria-label'), 'Colour scheme: Jet');
  // Jet's two ends: its dark navy at the low end and its dark red at the high one.
  const ramp = await bar.locator('[data-fea-ramp] > div').evaluateAll((parts) => parts.map((part) => getComputedStyle(part).backgroundImage));
  assert.match(ramp[1], /^linear-gradient\(to right, rgb\(0, 0, 128\) 0%, rgb\(0, 0, 255\) 20%, rgb\(0, 255, 255\) 40%, rgb\(255, 255, 0\) 60%, rgb\(255, 0, 0\) 80%, rgb\(128, 0, 0\) 100%\)$/);
  // Under the bar, and above Quick Edit: no Result tab.
  const [box, under, quickEdit] = [await bar.locator('[data-fea-ramp]').boundingBox(), await picker(pane).boundingBox(), await pane.locator('[data-quick-edit]').boundingBox()];
  assert.ok(under.y > box.y + box.height && under.y + under.height <= quickEdit.y, 'the dropdown under the bar, above Quick Edit');
  assert.equal(await pane.getByRole('tab', { name: 'Result' }).count(), 0);
  // Opening upward over the view, Geometry first, the chosen field's group open under it.
  await picker(pane).click();
  const menu = page.getByRole('menu');
  await menu.waitFor();
  assert.ok((await menu.boundingBox()).y + (await menu.boundingBox()).height <= under.y, 'the list opens upward');
  assert.deepEqual(await listed(page), ['Geometry', 'Pressure', 'Pressure Coefficient', 'Wall Shear Stress']);
  await page.getByRole('menuitem', { name: 'Expand Wall Shear Stress' }).click();
  assert.deepEqual(await listed(page), ['Geometry', 'Pressure', 'Pressure Coefficient', 'Wall Shear Stress', 'x', 'y', 'z', 'Skin Friction Coefficient']);
  await page.keyboard.press('Escape');
  assert.deepEqual(errors, []);
});

test('picking a field, Geometry or a colour scheme recolours the part and the bar; Pressure Coefficient draws Pressure\'s colours', async (t) => {
  const { page, errors, pane } = await open(t, 'fields.glb');
  await pane.getByRole('group', { name: 'Pressure colour bar' }).waitFor();
  const pressure = await capture(page);
  await pick(page, pane, 'Wall Shear Stress');
  const shear = pane.getByRole('group', { name: 'WallShearStress colour bar' });
  await shear.waitFor();
  assert.deepEqual([await shear.locator('[data-fea-field]').innerText(), await shear.locator('[data-fea-max] input').inputValue()],
    ['Wall Shear Stress [Pa]', await shear.getByRole('slider', { name: 'Wall Shear Stress high end' }).getAttribute('aria-valuetext')]);
  assert.equal(await picker(pane).innerText(), 'Wall Shear Stress');
  const drawn = await changedFrom(page, pressure);
  assert.ok(differing(pressure, drawn) / (drawn.width * drawn.height) > 0.02, 'the part recoloured');
  await pick(page, pane, 'Pressure');
  await pick(page, pane, 'Pressure Coefficient');
  await pane.getByRole('group', { name: 'Cp colour bar' }).waitFor();
  assert.ok(differing(pressure, await changedFrom(page, drawn)) / (drawn.width * drawn.height) < 0.002, 'Pressure Coefficient draws as Pressure does');
  // Viridis: the part and the bar in its colours.
  await pane.locator('[data-colour-map-picker]').click();
  await page.getByRole('menuitemradio', { name: 'Viridis', exact: true }).click();
  await pane.locator('[data-colour-map-picker][aria-label="Colour scheme: Viridis"]').waitFor();
  const viridis = await changedFrom(page, pressure);
  assert.ok(differing(pressure, viridis) / (viridis.width * viridis.height) > 0.02, 'the part in Viridis');
  // Geometry: the part plain, no bar, the dropdown alone.
  await pick(page, pane, 'Geometry');
  await pane.getByRole('group', { name: 'Result field' }).waitFor();
  assert.equal(await pane.locator('[data-fea-ramp]').count(), 0);
  assert.equal(await picker(pane).innerText(), 'Geometry');
  assert.ok(differing(viridis, await changedFrom(page, viridis)) / (viridis.width * viridis.height) > 0.02, 'the part plain');
  assert.deepEqual(errors, []);
});

// The fixture's surface as the file holds it: each vertex's position (glTF's Y up, metres) and its Pressure.
function fixtureVertices() {
  const glb = FILES['fields.glb'];
  const json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString());
  const binary = glb.subarray(28 + glb.readUInt32LE(12));
  const read = (index, size) => {
    const accessor = json.accessors[index];
    const view = json.bufferViews[accessor.bufferView];
    const floats = new Float32Array(binary.buffer.slice(binary.byteOffset + (view.byteOffset || 0) + (accessor.byteOffset || 0)), 0, accessor.count * size);
    return Array.from({ length: accessor.count }, (_, row) => Array.from(floats.subarray(row * size, row * size + size)));
  };
  const { attributes } = json.meshes[0].primitives[0];
  const pressure = read(attributes._PRESSURE, 1).map(([value]) => value);
  return read(attributes.POSITION, 3).map((position, index) => ({ position, value: pressure[index] }));
}
/** World point -> page coordinates, from the camera the viewport publishes (an orthographic view). */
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
    return [(dot(offset, right) / halfWidth * 0.5 + 0.5) * box.width, (0.5 - dot(offset, up) / camera.halfHeight * 0.5) * box.height];
  };
}
// Jet's colour at t, as the bar draws it (sRGB bytes): the platform's six stops, evenly spaced.
const JET = [[0, 0, 0.5], [0, 0, 1], [0, 1, 1], [1, 1, 0], [1, 0, 0], [0.5, 0, 0]];
const jetAt = (t) => {
  const at = Math.min(Math.max(t, 0), 1) * (JET.length - 1);
  const [low, high] = [JET[Math.floor(at)], JET[Math.min(Math.floor(at) + 1, JET.length - 1)]];
  return low.map((value, k) => Math.round((value + (high[k] - value) * (at - Math.floor(at))) * 255));
};

for (const background of ['light', 'dark']) {
  test(`the part is drawn in the bar's colours on the ${background} Background: a vertex's colour on screen is the bar's colour at its value, at rest and over a typed range, past either end that end's colour`, async (t) => {
    const { page, errors, pane } = await open(t, 'fields.glb', null, background);
    const bar = pane.getByRole('group', { name: 'Pressure colour bar' });
    await bar.waitFor();
    // Seen from straight above: the top half of the body faces the eye.
    await page.evaluate(() => window.cadHarness.a.controller.setCamera({ position: [0, 0, 5000], target: [0, 0, 0], up: [0, 1, 0] }));
    await page.waitForFunction(() => window.__cadCamera()?.settling === false);
    const box = await pane.locator('[data-cad-surface] canvas').first().boundingBox();
    const at = projector(await page.evaluate(() => window.__cadCamera()), box);
    // The file's top half (glTF Y up is the view's Z, its metres the view's millimetres).
    const top = fixtureVertices().filter(({ position }) => position[1] > 0.45);
    const nearest = (value) => top.reduce((best, vertex) => (Math.abs(vertex.value - value) < Math.abs(best.value - value) ? vertex : best));
    const drawnAt = (shot, vertex) => {
      const [x, y, z] = vertex.position;
      const [px, py] = at([x * 1000, -z * 1000, y * 1000]).map((value, axis) => Math.round(value * (axis ? shot.height / box.height : shot.width / box.width)));
      const offset = (py * shot.width + px) * 4;
      return [shot.data[offset], shot.data[offset + 1], shot.data[offset + 2]];
    };
    const check = (shot, vertex, [low, high]) => {
      const drawn = drawnAt(shot, vertex);
      const expected = jetAt((vertex.value - low) / (high - low));
      assert.ok(drawn.every((value, k) => Math.abs(value - expected[k]) <= 24),
        `the vertex of ${vertex.value.toFixed(1)} Pa over ${low} to ${high} is drawn ${drawn}, the bar's colour there is ${expected}`);
    };
    // At rest, over the platform's range.
    const rest = (await handles(bar, 'Pressure')).map(({ now }) => now);
    const byValue = [...top].sort((a, b) => a.value - b.value);
    const own = await capture(page);
    for (const vertex of [byValue[0], nearest((rest[0] + rest[1]) / 2), byValue.at(-1)]) check(own, vertex, rest);
    // A typed range: a vertex above its high end is the map's last colour (the bar's past its high mark), one below its
    // low end its first, one inside it the bar's colour at its value.
    const [least, most] = [byValue[0].value, byValue.at(-1).value];
    const range = [0.25, 0.75].map((share) => Math.round(least + (most - least) * share));
    await typeEnd(page, bar.getByRole('textbox', { name: 'Pressure low end' }), String(range[0]));
    await typeEnd(page, bar.getByRole('textbox', { name: 'Pressure high end' }), String(range[1]));
    const typed = await changedFrom(page, own);
    assert.ok(byValue[0].value < range[0] - 10 && byValue.at(-1).value > range[1] + 10, 'the ends checked lie past the typed range');
    for (const vertex of [byValue[0], nearest((range[0] + range[1]) / 2), byValue.at(-1)]) check(typed, vertex, range);
    assert.deepEqual(errors, []);
  });
}

test('a stress result is the FEA viewer\'s: Study, Stress [MPa] on its colour bar in its own colours just above Quick Edit, no dropdown; its field select recolours it', async (t) => {
  const { page, errors, pane } = await open(t, 'stress.glb');
  const bar = pane.getByRole('group', { name: 'von Mises stress colour bar' });
  await bar.waitFor();
  assert.equal(await bar.locator('[data-fea-field]').innerText(), 'Stress [MPa]');
  assert.equal(await bar.locator('[data-field-picker], [data-colour-map-picker]').count(), 0);
  await pane.getByRole('tabpanel', { name: 'Study' }).waitFor();
  const [box, quickEdit] = [await bar.boundingBox(), await pane.locator('[data-quick-edit]').boundingBox()];
  assert.ok(box.y + box.height <= quickEdit.y, 'above Quick Edit');
  const stress = await capture(page);
  await pane.getByRole('combobox', { name: 'Result field' }).click();
  await page.getByRole('option', { name: 'Displacement', exact: true }).click();
  await pane.getByRole('group', { name: 'displacement colour bar' }).waitFor();
  const drawn = await changedFrom(page, stress);
  assert.ok(differing(stress, drawn) / (drawn.width * drawn.height) > 0.02, 'the part recoloured');
  assert.deepEqual(errors, []);
});

// An end of the bar typed as a person does: a click selects its number, the keys replace it, Enter applies it.
async function typeEnd(page, end, text) {
  await end.click();
  await page.keyboard.press('Backspace');
  if (text) await page.keyboard.type(text);
  await page.keyboard.press('Enter');
}
const share = (a, b) => differing(a, b) / (b.width * b.height);
const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

test('the colour bar\'s ends are typed: the part recolours over the range at once, Reset sets the data\'s own range, and an end that is no range is refused', async (t) => {
  const { page, errors, pane } = await open(t, 'fields.glb');
  const bar = pane.getByRole('group', { name: 'Pressure colour bar' });
  await bar.waitFor();
  const reset = bar.getByRole('button', { name: 'Reset the Pressure range' });
  assert.deepEqual([await reset.innerText(), await reset.isDisabled()], ['Reset', false]);
  assert.equal(await bar.locator('[data-fea-mark]').count(), 2);
  const own = await capture(page);
  await typeEnd(page, bar.getByRole('textbox', { name: 'Pressure low end' }), '-100');
  await typeEnd(page, bar.getByRole('textbox', { name: 'Pressure high end' }), '100');
  assert.deepEqual(await barText(bar), ['Pressure [Pa]', '\u2212100', '100']);
  // Inside the data's -306 to 240, the range typed stands between two marks, where it sits on the data.
  const ramp = await bar.locator('[data-fea-ramp]').boundingBox();
  const marks = await bar.locator('[data-fea-mark]').evaluateAll((all) => all.map((mark) => mark.getBoundingClientRect().x + 1));
  assert.deepEqual(marks.map((x) => Math.round(((x - ramp.x) / ramp.width) * 100)), [38, 74]);
  const narrowed = await changedFrom(page, own);
  assert.ok(share(own, narrowed) > 0.02, `the part recoloured over the range typed: ${(share(own, narrowed) * 100).toFixed(1)}% of the view changed`);
  // Every entry not applied says why beside its end, after Enter too, over neither the dropdown nor Quick Edit; the
  // bar, the stack and the part as they were.
  const low = bar.getByRole('textbox', { name: 'Pressure low end' });
  const hint = bar.locator('[data-fea-range-hint]');
  const [stack, under, quickEdit] = [await bar.boundingBox(), await picker(pane).boundingBox(), await pane.locator('[data-quick-edit]').boundingBox()];
  for (const [text, reason] of [['abc', 'Enter a number'], ['', 'Enter a number'], ['-20,5', 'Use a point for decimals'],
    ['5 kPa', 'Unknown unit: kPa'], ['500', 'Must be below 100']]) {
    await low.click();
    await page.keyboard.press('Backspace');
    if (text) await page.keyboard.type(text);
    await page.keyboard.press('Enter');
    assert.deepEqual([text, await hint.innerText()], [text, reason]);
    // Said just over the bar, toward its end: over neither end, the dropdown nor Quick Edit.
    const said = await hint.boundingBox();
    const ends = [await low.boundingBox(), await bar.getByRole('textbox', { name: 'Pressure high end' }).boundingBox()];
    assert.ok(![under, quickEdit, ...ends].some((box) => overlaps(said, box)), `"${reason}" covers no control`);
    assert.deepEqual(await bar.boundingBox(), stack, 'the stack has not moved');
    assert.deepEqual(await barText(bar), ['Pressure [Pa]', '\u2212100', '100']);
  }
  await page.waitForTimeout(300);
  assert.ok(share(narrowed, await capture(page)) < 0.002, 'the part unchanged by what was refused');
  // Reset: the data's own range, its handles at the bar's two ends, and off while that is the range.
  await reset.click();
  assert.deepEqual(await barText(bar), ['Pressure [Pa]', '\u2212306', '240']);
  assert.equal(await hint.innerText(), '');
  const back = await changedFrom(page, narrowed);
  assert.ok(share(narrowed, back) > 0.02, `Reset recolours the part: ${(share(narrowed, back) * 100).toFixed(1)}% of the view changed`);
  assert.deepEqual((await handles(bar, 'Pressure')).map(({ now, at }) => [now, Math.round(at * 100)]), [[PRESSURE[0], 0], [PRESSURE[1], 100]]);
  assert.equal(await reset.isDisabled(), true);
  assert.deepEqual(errors, []);
});

test('the range typed is the file\'s saved view, kept whole: a viewer opening the file with the record it wrote draws it again', async (t) => {
  const first = await open(t, 'fields.glb');
  const bar = first.pane.getByRole('group', { name: 'Pressure colour bar' });
  await bar.waitFor();
  await typeEnd(first.page, bar.getByRole('textbox', { name: 'Pressure low end' }), '0');
  await typeEnd(first.page, bar.getByRole('textbox', { name: 'Pressure high end' }), '0.0123456');
  await first.page.waitForFunction(() => JSON.stringify(window.cadHarness.tabStore.getSnapshot().files).includes('[0,0.0123456]'));
  const record = await first.page.evaluate(() => window.cadHarness.tabStore.getSnapshot());
  await first.page.close();
  const again = await open(t, 'fields.glb', record);
  const reopened = again.pane.getByRole('group', { name: 'Pressure colour bar' });
  await reopened.waitFor();
  // The ends show it to the range's figures; the record and the colours hold it whole.
  assert.deepEqual(await barText(reopened), ['Pressure [Pa]', '0.0000', '0.0123']);
  assert.equal(await reopened.getByRole('button', { name: 'Reset the Pressure range' }).isDisabled(), false);
  assert.deepEqual([...first.errors, ...again.errors], []);
});

test('a colour scheme changed over a typed range recolours the part and the bar together, and the field, the range and the scheme are the file\'s saved view', async (t) => {
  const first = await open(t, 'fields.glb');
  await first.pane.getByRole('group', { name: 'Pressure colour bar' }).waitFor();
  await pick(first.page, first.pane, 'Pressure Coefficient');
  const bar = first.pane.getByRole('group', { name: 'Cp colour bar' });
  await bar.waitFor();
  await typeEnd(first.page, bar.getByRole('textbox', { name: 'Pressure Coefficient low end' }), '-0.5');
  await typeEnd(first.page, bar.getByRole('textbox', { name: 'Pressure Coefficient high end' }), '0.5');
  await typeEnd(first.page, bar.getByRole('textbox', { name: 'Pressure Coefficient high end' }), '-0.6');
  assert.equal(await bar.locator('[data-fea-range-hint]').innerText(), 'Must be above \u22120.50');
  await first.page.waitForTimeout(300);
  const jet = await capture(first.page);
  const gradient = () => bar.locator('[data-fea-ramp] > div').nth(1).evaluate((part) => getComputedStyle(part).backgroundImage);
  const jetGradient = await gradient();
  await first.pane.locator('[data-colour-map-picker]').click();
  await first.page.getByRole('menuitemradio', { name: 'Seismic', exact: true }).click();
  await first.pane.locator('[data-colour-map-picker][aria-label="Colour scheme: Seismic"]').waitFor();
  const seismic = await changedFrom(first.page, jet);
  // A reason said for an entry before the scheme changed is not said over the new one.
  assert.equal(await bar.locator('[data-fea-range-hint]').innerText(), '');
  assert.ok(share(jet, seismic) > 0.02, 'the part recoloured in Seismic');
  assert.notEqual(await gradient(), jetGradient, 'the bar recoloured with it');
  // The range typed stays the range drawn, in the new scheme.
  assert.deepEqual(await barText(bar), ['Pressure Coefficient', '\u22120.50', '0.50']);
  assert.equal(await bar.locator('[data-fea-mark]').count(), 2);
  await first.page.waitForFunction(() => {
    const files = JSON.stringify(window.cadHarness.tabStore.getSnapshot().files);
    return files.includes('seismic') && files.includes('[-0.5,0.5]');
  });
  const record = await first.page.evaluate(() => window.cadHarness.tabStore.getSnapshot());
  await first.page.close();
  const again = await open(t, 'fields.glb', record);
  const reopened = again.pane.getByRole('group', { name: 'Cp colour bar' });
  await reopened.waitFor();
  assert.deepEqual(await barText(reopened), ['Pressure Coefficient', '\u22120.50', '0.50']);
  assert.equal(await reopened.locator('[data-colour-map-picker]').getAttribute('aria-label'), 'Colour scheme: Seismic');
  assert.equal(await picker(again.pane).innerText(), 'Pressure Coefficient');
  assert.ok(share(seismic, await changedFrom(again.page, jet)) < 0.002, 'drawn again as it was left');
  assert.deepEqual([...first.errors, ...again.errors], []);
});

for (const background of ['light', 'dark']) {
  test(`the handles are the platform's on the ${background} Background: dragged, moved by their keys or set by a typed end, the part recolouring; Reset to the data's range; ends close together stand together`, async (t) => {
    const { page, errors, pane } = await open(t, 'fields.glb', null, background);
    const bar = pane.getByRole('group', { name: 'Pressure colour bar' });
    await bar.waitFor();
    const rest = await capture(page);
    const [, high] = await handles(bar, 'Pressure');
    // Dragged: the high handle to the bar's middle; the range, its end and the part follow.
    const ramp = await bar.locator('[data-fea-ramp]').boundingBox();
    const grip = await high.handle.boundingBox();
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
    await page.mouse.down();
    await page.mouse.move(ramp.x + ramp.width * 0.75, ramp.y + ramp.height / 2, { steps: 4 });
    await page.mouse.move(ramp.x + ramp.width / 2, ramp.y + ramp.height / 2, { steps: 4 });
    await page.mouse.up();
    let [lowNow, highNow] = await handles(bar, 'Pressure');
    assert.ok(near(highNow.now, PRESSURE[0] + PRESSURE_SPAN / 2, PRESSURE_SPAN * 0.01) && near(highNow.at, 0.5, 0.01), `dragged to the middle: ${highNow.now} at ${highNow.at}`);
    assert.equal((await barText(bar))[2], String(Math.round(highNow.now)).replace('-', '\u2212'));
    const dragged = await changedFrom(page, rest);
    assert.ok(share(rest, dragged) > 0.02, `the part recoloured as it was dragged: ${(share(rest, dragged) * 100).toFixed(1)}%`);
    // Its keys: the arrows by a hundredth of the bar, Page Up by a tenth.
    await lowNow.handle.focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('PageUp');
    [lowNow] = await handles(bar, 'Pressure');
    assert.ok(near(lowNow.now, PRESSURE[0] + PRESSURE_SPAN * 0.11, 0.01) && near(lowNow.at, 0.11, 0.01), `moved by its keys: ${lowNow.now} at ${lowNow.at}`);
    const keyed = await changedFrom(page, dragged);
    assert.ok(share(dragged, keyed) > 0.005, 'the part recoloured as it was moved');
    // A typed end moves its handle.
    await typeEnd(page, bar.getByRole('textbox', { name: 'Pressure low end' }), '-200');
    [lowNow] = await handles(bar, 'Pressure');
    assert.ok(lowNow.now === -200 && near(lowNow.at, (-200 - PRESSURE[0]) / PRESSURE_SPAN, 0.01), `typed: ${lowNow.now} at ${lowNow.at}`);
    // Ends close together stand together between their handles, "low – high", neither over the other.
    await typeEnd(page, bar.getByRole('textbox', { name: 'Pressure high end' }), '-150');
    const together = bar.locator('[data-fea-ends-together]');
    await together.waitFor();
    assert.equal((await together.innerText()).replace(/\s+/g, ' ').includes('\u2013'), true);
    const [lowBox, highBox] = [await bar.locator('[data-fea-min]').boundingBox(), await bar.locator('[data-fea-max]').boundingBox()];
    assert.ok(lowBox.x + lowBox.width <= highBox.x, 'the two ends side by side');
    const [a, b] = await handles(bar, 'Pressure');
    const middle = ramp.x + ramp.width * (a.at + b.at) / 2;
    const group = await together.boundingBox();
    assert.ok(group.x < middle && middle < group.x + group.width, 'together between their handles');
    // Reset: the data's own range, the handles at the bar's ends.
    await bar.getByRole('button', { name: 'Reset the Pressure range' }).click();
    assert.deepEqual((await handles(bar, 'Pressure')).map(({ now, at }) => [now, Math.round(at * 100)]), [[PRESSURE[0], 0], [PRESSURE[1], 100]]);
    assert.equal(await together.count(), 0);
    assert.deepEqual(errors, []);
  });
}

test('a stress result\'s colour bar takes a typed range too, through the same bar', async (t) => {
  const { page, errors, pane } = await open(t, 'stress.glb');
  const bar = pane.getByRole('group', { name: 'von Mises stress colour bar' });
  await bar.waitFor();
  const own = await capture(page);
  await typeEnd(page, bar.getByRole('textbox', { name: 'Stress high end' }), '5');
  assert.deepEqual(await barText(bar), ['Stress [MPa]', '0.00', '5.00']);
  const narrowed = await changedFrom(page, own);
  assert.ok(share(own, narrowed) > 0.02, `the part recoloured: ${(share(own, narrowed) * 100).toFixed(1)}% of the view changed`);
  await bar.getByRole('button', { name: 'Reset the von Mises stress range' }).click();
  const back = await changedFrom(page, narrowed);
  assert.ok(share(own, back) < 0.002, 'Reset draws its own colours');
  assert.deepEqual(errors, []);
});

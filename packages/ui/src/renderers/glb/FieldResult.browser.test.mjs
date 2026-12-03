import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { harnessBundle } from '../harness/bundle.mjs';
import { pressInPreview } from '../harness/preview.mjs';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';

// A field result end to end in a real browser (`fieldResult.js`, `useFieldResult.jsx`), as UniversalAGI's reservoir viewer
// shows its fields: a simulation result converter's real quick look of a body's surface fields (`surface-fields.result.glb`,
// `fieldResult.test.ts` says what it holds) opens in Jet with the colour bar under the view cube (a card of one size
// whatever it reads: the field, which is its field menu, and its units on the ramp's left edge, the range's ends at two
// handles and the values between them in a column beside it) and the field dock at the foot, which folds to the field
// chosen while the pointer is elsewhere; picking a field, a vector's part or Geometry there, or a field or a part in
// the bar's menu, recolours the part and the bar; a field opens over the platform's range (2% to 95% of its values), dragged, moved by keys or typed, every
// entry not applied saying why; the colour settings (the kit's settings card, from the bar's gear) set the map, its
// reverse, the scale, the surface view and where the bar stands, all kept with the file, and Reset puts back the range
// the field opened over. The bar is drawn once, over
// the view (Preview's while it is open). A file of more than one layer lists them in Scene, the file sidebar's first
// section, each picked or hidden from its row; a file of one layer has no Scene. A real stress result
// (`cantilever.result.glb`) keeps Study and its own colours, with the same bar and no dock.
const FIXTURES = new URL('./__tests__/', import.meta.url);
const FILES = {
  'fields.glb': readFileSync(new URL('surface-fields.result.glb', FIXTURES)),
  'stress.glb': readFileSync(new URL('cantilever.result.glb', FIXTURES)),
};
FILES['cells.glb'] = cellData(FILES['fields.glb']);
FILES['layers.glb'] = twoLayers(FILES['fields.glb']);

// The fixture with a second layer, `slice`, beside its `surface` under the source file's node: the same mesh and fields
// (its accessors shared), moved clear of the first along y, as a converter writes a surface and a slice of one result.
function twoLayers(glb) {
  const json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString());
  const binChunk = glb.subarray(20 + glb.readUInt32LE(12));
  json.meshes.push({ ...structuredClone(json.meshes[0]), name: 'slice' });
  json.nodes.push({ name: 'slice', mesh: json.meshes.length - 1, translation: [0, 1.4, 0] });
  json.nodes.find((node) => node.children).children.push(json.nodes.length - 1);
  const text = Buffer.from(JSON.stringify(json));
  const jsonChunk = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
  const head = Buffer.alloc(20);
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + jsonChunk.length + binChunk.length, 8);
  head.writeUInt32LE(jsonChunk.length, 12); head.writeUInt32LE(0x4e4f534a, 16);
  return Buffer.concat([head, jsonChunk, binChunk]);
}

// The fixture's Pressure as a converter writes cell data: each triangle its own three corners, all at one value (the
// mean of its stored corners), so Smooth (the values averaged where triangles meet) and As computed (each triangle
// flat) draw it differently; the fixture itself holds a value per point, which both views draw alike.
function cellData(glb) {
  const json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString());
  const binary = glb.subarray(28 + glb.readUInt32LE(12));
  const read = (index) => {
    const accessor = json.accessors[index];
    const view = json.bufferViews[accessor.bufferView];
    const Type = { 5126: Float32Array, 5125: Uint32Array, 5123: Uint16Array }[accessor.componentType];
    const start = binary.byteOffset + (view.byteOffset || 0) + (accessor.byteOffset || 0);
    return new Type(binary.buffer.slice(start, start + accessor.count * { SCALAR: 1, VEC3: 3 }[accessor.type] * Type.BYTES_PER_ELEMENT));
  };
  const [mesh] = json.meshes;
  const { attributes, indices } = mesh.primitives[0];
  const [position, pressure, corners] = [read(attributes.POSITION), read(attributes._PRESSURE), read(indices)];
  const positions = new Float32Array(corners.length * 3);
  const values = new Float32Array(corners.length);
  for (let corner = 0; corner < corners.length; corner += 1) {
    positions.set(position.subarray(corners[corner] * 3, corners[corner] * 3 + 3), corner * 3);
    const first = corner - (corner % 3);
    values[corner] = (pressure[corners[first]] + pressure[corners[first + 1]] + pressure[corners[first + 2]]) / 3;
  }
  const [min, max] = [Math.min(...values), Math.max(...values)];
  const axis = (k, pick) => pick(...Array.from({ length: corners.length }, (_, corner) => positions[corner * 3 + k]));
  const bin = Buffer.concat([Buffer.from(positions.buffer), Buffer.from(values.buffer)]);
  const pressureField = { ...mesh.extras.fields.find((field) => field.attribute === '_PRESSURE'), min, max };
  const gltf = {
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: 'surface', mesh: 0 }],
    meshes: [{ name: 'surface', extras: { generator: mesh.extras.generator, name: 'cells.vtp', fields: [pressureField], ramp: mesh.extras.ramp,
      shown: { attribute: '_PRESSURE', component: null, range: [min, max] } },
    primitives: [{ attributes: { POSITION: 0, _PRESSURE: 1 }, mode: 4, material: 0 }] }],
    materials: [{ doubleSided: true, pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.85 } }],
    buffers: [{ byteLength: bin.length }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: positions.byteLength }, { buffer: 0, byteOffset: positions.byteLength, byteLength: values.byteLength }],
    accessors: [{ bufferView: 0, componentType: 5126, count: corners.length, type: 'VEC3',
      min: [0, 1, 2].map((k) => axis(k, Math.min)), max: [0, 1, 2].map((k) => axis(k, Math.max)) },
    { bufferView: 1, componentType: 5126, count: corners.length, type: 'SCALAR' }],
  };
  const text = Buffer.from(JSON.stringify(gltf));
  const jsonChunk = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
  const binChunk = Buffer.concat([bin, Buffer.alloc((4 - (bin.length % 4)) % 4)]);
  const head = Buffer.alloc(20);
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + jsonChunk.length + 8 + binChunk.length, 8);
  head.writeUInt32LE(jsonChunk.length, 12); head.writeUInt32LE(0x4e4f534a, 16);
  const binHead = Buffer.alloc(8);
  binHead.writeUInt32LE(binChunk.length, 0); binHead.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([head, jsonChunk, binHead, binChunk]);
}

// The panel opens by itself from 872px of view (`viewer-ux.md`, The panel): 1000 wide unless a test asks (`?width=`).
const HARNESS_SIZE = width => `<style>#root > div { width: ${width}px !important; height: 560px !important; }</style>`;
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
      response.end(`<!doctype html><html><head><title>Host title</title><link rel="stylesheet" href="/styles.css">${HARNESS_SIZE(Number(url.searchParams.get('width')) || 1000)}</head><body><div id="root"></div><script type="module" src="/harness.js"></script></body></html>`);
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
// `width`: the view's; `locale`: the language the pane reads in.
async function open(t, file, record = null, background = 'light', { width = 1000, locale = 'en' } = {}) {
  const page = await browser.newPage({ viewport: { width, height: 560 }, deviceScaleFactor: 1 });
  t.after(() => page.close());
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript((stored) => { window.Worker = undefined; if (stored) window.__cadTabRecord = stored; }, record);
  await page.goto(`http://127.0.0.1:${server.address().port}/?file=${file}&scheme=${background}&background=${background}&width=${width}&locale=${locale}`);
  const pane = page.getByTestId('one');
  await pane.locator('[aria-busy="false"] > div > canvas').first().waitFor();
  return { page, errors, pane };
}

// The bar's words: its title, its low end and its high end (each end a typed number).
async function barText(bar) {
  return [await bar.locator('[data-fea-field]').innerText(), await bar.locator('[data-fea-min] input').inputValue(),
    await bar.locator('[data-fea-max] input').inputValue()];
}
// Where a handle stands along the bar's rail, 0 at its low end to 1 at its high end, upright or flat.
async function along(bar, handle) {
  const [rail, box] = [await bar.locator('[data-fea-ramp]').boundingBox(), await handle.boundingBox()];
  return rail.width > rail.height ? (box.x + box.width / 2 - rail.x) / rail.width : 1 - (box.y + box.height / 2 - rail.y) / rail.height;
}
// The bar's two handles: each one's value and where it stands along the bar (0 to 1).
async function handles(bar, field) {
  return Promise.all(['low', 'high'].map(async (end) => {
    const handle = bar.getByRole('slider', { name: `${field} ${end} end` });
    return { handle, now: Number(await handle.getAttribute('aria-valuenow')), at: await along(bar, handle) };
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
const share = (a, b) => differing(a, b) / (b.width * b.height);
const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

// The field dock at the view's foot; the pointer on it wakes it (every chip shown), off it lets it fold to the chip chosen.
const dock = pane => pane.locator('[data-field-dock]');
async function wake(pill) {
  await pill.hover();
  await pill.page().waitForTimeout(350);
}
async function rest(page, pane) {
  const box = await pane.boundingBox();
  await page.mouse.move(box.x + 20, box.y + box.height / 2);
  await page.waitForTimeout(900);
}
async function pick(pane, attribute) {
  await wake(dock(pane));
  await dock(pane).locator(`[data-field-chip="${attribute}"]`).click();
}
// The dock's chips and the chosen field's parts that take room now, as they read: each folds in the box round it
// (`Fold`), clipping it.
const shownChips = pane => dock(pane).locator('[data-field-chip], [data-field-part]').evaluateAll((all) => all
  .filter((chip) => chip.parentElement.parentElement.getBoundingClientRect().width > 1 && getComputedStyle(chip).visibility === 'visible')
  .map((chip) => chip.innerText.trim()));
// The bar's card as it stands: its box, to a pixel.
const cardBox = async (pane) => Object.values(await pane.locator('[data-colour-bar-card]').first().boundingBox()).map(Math.round);
// The bar's field menu, opened from its name; a field there, and a part of one (its row opens to them).
async function fieldMenu(page, pane) {
  await pane.locator('[data-fea-field-menu]').first().click();
  const menu = page.locator('[data-field-menu]');
  await menu.waitFor();
  return menu;
}
// The colour settings: the kit's settings card, opened from the gear on the bar's card.
async function settings(page, bar) {
  await bar.locator('[data-fea-settings]').click();
  const menu = page.locator('[data-colour-settings]');
  await menu.waitFor();
  return menu;
}
// A row's dropdown there (by the row's id), an option of its list by its value, and a choice: the two together.
const OPTION = Object.freeze({ 'colour-map': 'data-colour-map-option', scale: 'data-colour-scale-option', surface: 'data-surface-view-option',
  position: 'data-bar-position-option' });
const dropdown = (menu, id) => menu.locator(`[data-settings-select="${id}"]`);
const option = (page, id, value) => page.getByRole('menu').locator(`[${OPTION[id]}="${value}"]`);
async function choose(menu, id, value) {
  await dropdown(menu, id).click();
  await option(menu.page(), id, value).click();
}
// The rail's colours: the gradient it is drawn in.
const railColours = bar => bar.locator('[data-fea-ramp]').evaluate((rail) => getComputedStyle(rail).backgroundImage);
// The bars drawn now, each "panel" in the file sidebar or "view" over the view.
const barsShown = pane => pane.locator('[data-colour-bar]').evaluateAll((bars) => bars.filter((bar) => bar.getClientRects().length)
  .map((bar) => (bar.closest('[data-flat-panel]') ? 'panel' : 'view')));
// The pointer off the part and the panel: the view's top right corner, so no hover marks the picture.
const clear = async (page, pane) => {
  const box = await pane.locator('[aria-busy="false"] > div > canvas').first().boundingBox();
  await page.mouse.move(box.x + box.width - 8, box.y + 8);
};
// Scene, a field result's section of the file sidebar where it has more than one layer.
const scene = pane => pane.locator('[data-flat-panel-section="scene"]');

test('a field result opens in Jet on the field it was painted with: the bar under the view cube names it over its units on the ramp\'s left edge, the platform\'s range between its handles and the values between them in a column beside it; the dock at the foot lists the file\'s fields by their own names', async (t) => {
  const { page, errors, pane } = await open(t, 'fields.glb');
  const bar = pane.getByRole('group', { name: 'Pressure colour bar' });
  await bar.waitFor();
  // The platform's range: from the value 2% of the field's values lie below (here its least: its lowest 2% hold it) to
  // the one 95% lie below, about 178.5 Pa; each end beside its handle.
  const [low, high] = await handles(bar, 'Pressure');
  assert.equal(low.now, PRESSURE[0]);
  assert.ok(near(high.now, 178.5, 2), `the high end opens at the 95th percentile: ${high.now}`);
  assert.deepEqual(await barText(bar), ['Pressure', '−306', String(Math.round(high.now))]);
  assert.equal(await bar.locator('[data-fea-units]').innerText(), 'Pa');
  // One left edge for the title, its units and the ramp; the numbers (the typed ends, the values between them, the
  // bar's own end) in one column beside the ramp, ending on one edge, the settings' gear's glyph on the card's own.
  const edge = async (selector) => (await bar.locator(selector).boundingBox()).x;
  const [title, units, ramp] = [await edge('[data-fea-field]'), await edge('[data-fea-units]'), await edge('[data-fea-ramp]')];
  assert.ok(near(units, title, 0.5) && near(ramp, title, 1), `the title, its units and the ramp on one edge: ${[title, units, ramp]}`);
  const numbers = await bar.locator('[data-fea-max] input, [data-fea-min] input, [data-fea-tick] span:last-child, [data-fea-bar-to]')
    .evaluateAll((all) => all.map((each) => each.getBoundingClientRect().right));
  assert.ok(numbers.length >= 4 && numbers.every((right) => near(right, numbers[0], 1)), `every number ends on one edge: ${numbers}`);
  const [rampBox, gearGlyph] = [await bar.locator('[data-fea-ramp]').boundingBox(), await bar.locator('[data-fea-settings] svg').boundingBox()];
  assert.ok(numbers[0] - (rampBox.x + rampBox.width) <= 48 && numbers[0] < gearGlyph.x + gearGlyph.width,
    `the numbers beside the ramp: ${JSON.stringify([numbers[0], rampBox])}`);
  // The values between the handles: evenly spaced, in the bar's own numbers, each lower than the one above.
  const between = (await bar.locator('[data-fea-tick]').allInnerTexts()).map((text) => Number(text.replace('−', '-')));
  assert.ok(between.length >= 2 && between.every((value, at) => value > PRESSURE[0] && value < high.now && (at === 0 || value > between[at - 1])),
    `the values between the ends: ${between}`);
  assert.ok(near(low.at, 0, 0.02) && near(high.at, (high.now - PRESSURE[0]) / PRESSURE_SPAN, 0.02), `the handles at ${low.at}, ${high.at}`);
  // Jet's two ends, its dark navy at the low end and its dark red at the high one, up the bar.
  assert.match(await railColours(bar), /^linear-gradient\(to top, rgb\(0, 0, 128\) 0%, .*rgb\(128, 0, 0\) 100%\)$/);
  // Upright on the right, under the view cube's corner, its settings' gear in its corner, always in sight.
  const [card, cube, view, gear] = [await bar.locator('[data-colour-bar-card]').boundingBox(), await pane.locator('[data-view-cube]').boundingBox(),
    await pane.locator('[data-cad-surface]').boundingBox(), await bar.locator('[data-fea-settings]').boundingBox()];
  assert.ok(card.y >= cube.y + cube.height && card.x + card.width <= view.x + view.width && card.x > view.x + view.width / 2, 'under the cube, at the right');
  assert.ok(gear.x + gear.width <= card.x + card.width && gear.y >= card.y, 'the gear inside the card');
  // Its settings: the kit's card, Reset off (the range is the one it opens over); Escape shuts it, the keyboard back on
  // the gear.
  const menu = await settings(page, bar);
  assert.equal(await menu.locator('[data-settings-title]').innerText(), 'Colour bar');
  assert.deepEqual(await menu.locator('[data-settings-row]').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-settings-row'))),
    ['colour-map', 'reverse', 'scale', 'surface', 'position']);
  assert.equal(await menu.getByRole('button', { name: 'Reset range' }).isDisabled(), true);
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'detached' });
  assert.equal(await bar.locator('[data-fea-settings]').evaluate((button) => button === document.activeElement), true);
  // The dock: just above Quick Edit and centred on it; at rest, the field chosen alone; woken, Geometry and every field
  // the file holds, as it names them. No Result tab.
  await rest(page, pane);
  const [docked, quickEdit] = [await dock(pane).boundingBox(), await pane.locator('[data-quick-edit]').boundingBox()];
  assert.ok(docked.y + docked.height <= quickEdit.y && near(docked.x + docked.width / 2, quickEdit.x + quickEdit.width / 2, 2),
    `over Quick Edit, centred: ${JSON.stringify([docked, quickEdit, await pane.locator('[data-quick-edit-row]').boundingBox()])}`);
  assert.deepEqual(await shownChips(pane), ['Pressure']);
  await wake(dock(pane));
  // The wall shear stress's _x, _y and _z arrays are its parts, not chips of their own.
  assert.deepEqual(await shownChips(pane), ['Geometry', 'Pressure', 'WallShearStress', 'Cp', 'Cf']);
  assert.equal(await pane.getByRole('tab', { name: 'Result' }).count(), 0);
  assert.deepEqual(errors, []);
});

test('picking a field, a vector\'s part or Geometry in the dock recolours the part and the bar, whose card never changes size and whose name picks them too; a vector\'s parts are its own capsule, its X the file\'s own _x array; Cp draws Pressure\'s colours', async (t) => {
  const { page, errors, pane } = await open(t, 'fields.glb');
  await pane.getByRole('group', { name: 'Pressure colour bar' }).waitFor();
  const pressure = await capture(page);
  const box = await cardBox(pane);
  await pick(pane, '_wallshearstress');
  const shear = pane.getByRole('group', { name: 'WallShearStress colour bar' });
  await shear.waitFor();
  assert.equal((await barText(shear))[0], 'WallShearStress');
  const drawn = await changedFrom(page, pressure);
  assert.ok(share(pressure, drawn) > 0.02, 'the part recoloured');
  // A vector: one capsule, its name and, open beside it now it is chosen, its parts (its magnitude, and the file's _x,
  // _y and _z arrays), its magnitude chosen.
  const parts = dock(pane).getByRole('group', { name: 'WallShearStress components' });
  assert.deepEqual(await parts.getByRole('button').allInnerTexts(), ['WallShearStress', 'Magnitude', 'X', 'Y', 'Z']);
  assert.equal(await parts.locator('[data-field-chip="_wallshearstress"]').getAttribute('aria-pressed'), 'true');
  assert.equal(await parts.getByRole('button', { name: 'Magnitude' }).getAttribute('aria-pressed'), 'true');
  // The bar's card is one size whatever it reads: this field's, with parts and a longer name, as Pressure's was.
  assert.deepEqual(await cardBox(pane), box, 'the card as it stood');
  await parts.getByRole('button', { name: 'X', exact: true }).click();
  const x = pane.getByRole('group', { name: 'WallShearStress X colour bar' });
  await x.waitFor();
  assert.equal(await parts.locator('[data-field-part="0"]').getAttribute('aria-pressed'), 'true');
  // At rest the dock folds to the capsule, whole: the field's name and its parts, the chosen one still pressed.
  await rest(page, pane);
  assert.deepEqual(await shownChips(pane), ['WallShearStress', 'Magnitude', 'X', 'Y', 'Z']);
  // The bar's name is its field menu, the dock's choice made there too: a part of this field, then another field.
  assert.deepEqual([await x.locator('[data-fea-field]').innerText(), await x.locator('[data-fea-part]').innerText()], ['WallShearStress', 'X']);
  assert.deepEqual(await cardBox(pane), box, 'the card as it stood, a part chosen');
  let menu = await fieldMenu(page, pane);
  assert.equal(await menu.locator('[data-field-part-option="0"]').getAttribute('aria-checked'), 'true');
  const [beside, card] = [await menu.boundingBox(), await pane.locator('[data-colour-bar-card]').first().boundingBox()];
  assert.ok(beside.x + beside.width <= card.x, `the menu beside the card, not over it: ${JSON.stringify([beside, card])}`);
  await menu.locator('[data-field-part-option="1"]').click();
  await pane.getByRole('group', { name: 'WallShearStress Y colour bar' }).waitFor();
  assert.equal(await parts.locator('[data-field-part="1"]').getAttribute('aria-pressed'), 'true');
  menu = await fieldMenu(page, pane);
  await menu.locator('[data-field-option="_pressure"]').click();
  await pane.getByRole('group', { name: 'Pressure colour bar' }).waitFor();
  assert.equal(await dock(pane).locator('[data-field-chip="_pressure"]').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await cardBox(pane), box, 'the card as it stood, another field chosen');
  // A field of one value: the vector's parts shut beside its name, no part offered.
  await wake(dock(pane));
  assert.deepEqual(await shownChips(pane), ['Geometry', 'Pressure', 'WallShearStress', 'Cp', 'Cf']);
  await pick(pane, '_cp');
  await pane.getByRole('group', { name: 'Cp colour bar' }).waitFor();
  assert.ok(share(pressure, await changedFrom(page, drawn)) < 0.002, 'Cp draws as Pressure does');
  // Geometry: the part plain, no bar, the dock alone.
  const cp = await capture(page);
  await pick(pane, '');
  assert.equal(await pane.locator('[data-colour-bar]').count(), 0);
  assert.equal(await dock(pane).locator('[data-field-chip=""]').getAttribute('aria-pressed'), 'true');
  assert.ok(share(cp, await changedFrom(page, cp)) > 0.02, 'the part plain');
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
      // The colour at the vertex itself: a pixel shows the colour at its centre, so the four centres around the vertex
      // are blended by how near each lies (on a steep gradient one pixel's centre is a different value).
      const [fx, fy] = at([x * 1000, -z * 1000, y * 1000]).map((value, axis) => value * (axis ? shot.height / box.height : shot.width / box.width) - 0.5);
      const [px, py] = [Math.floor(fx), Math.floor(fy)];
      const [wx, wy] = [fx - px, fy - py];
      const pixel = (cx, cy) => shot.data.subarray((cy * shot.width + cx) * 4, (cy * shot.width + cx) * 4 + 3);
      return [0, 1, 2].map((k) => Math.round(
        (pixel(px, py)[k] * (1 - wx) + pixel(px + 1, py)[k] * wx) * (1 - wy) + (pixel(px, py + 1)[k] * (1 - wx) + pixel(px + 1, py + 1)[k] * wx) * wy));
    };
    const check = (shot, vertex, [low, high]) => {
      const drawn = drawnAt(shot, vertex);
      const expected = jetAt((vertex.value - low) / (high - low));
      assert.ok(drawn.every((value, k) => Math.abs(value - expected[k]) <= 24),
        `the vertex of ${vertex.value.toFixed(1)} Pa over ${low} to ${high} is drawn ${drawn}, the bar's colour there is ${expected}`);
    };
    // At rest, over the platform's range.
    const opened = (await handles(bar, 'Pressure')).map(({ now }) => now);
    const byValue = [...top].sort((a, b) => a.value - b.value);
    const own = await capture(page);
    for (const vertex of [byValue[0], nearest((opened[0] + opened[1]) / 2), byValue.at(-1)]) check(own, vertex, opened);
    // A typed range: a vertex above its high end is the map's last colour, one below its low end its first, one inside
    // it the bar's colour at its value.
    const [least, most] = [byValue[0].value, byValue.at(-1).value];
    const range = [0.25, 0.75].map((part) => Math.round(least + (most - least) * part));
    await typeEnd(page, bar.getByRole('textbox', { name: 'Pressure low end' }), String(range[0]));
    await typeEnd(page, bar.getByRole('textbox', { name: 'Pressure high end' }), String(range[1]));
    const typed = await changedFrom(page, own);
    assert.ok(byValue[0].value < range[0] - 10 && byValue.at(-1).value > range[1] + 10, 'the ends checked lie past the typed range');
    for (const vertex of [byValue[0], nearest((range[0] + range[1]) / 2), byValue.at(-1)]) check(typed, vertex, range);
    assert.deepEqual(errors, []);
  });
}

// An end of the bar typed as a person does: a click selects its number, the keys replace it, Enter applies it.
async function typeEnd(page, end, text) {
  await end.click();
  await page.keyboard.press('Backspace');
  if (text) await page.keyboard.type(text);
  await page.keyboard.press('Enter');
}

test('the colour bar\'s ends are typed: the part recolours over the range at once, an end that is no range is refused beside the card, Home and End take the data\'s own range and the settings\' Reset the one it opened over', async (t) => {
  const { page, errors, pane } = await open(t, 'fields.glb');
  const bar = pane.getByRole('group', { name: 'Pressure colour bar' });
  await bar.waitFor();
  const opened = (await handles(bar, 'Pressure')).map(({ now }) => now);
  const own = await capture(page);
  await typeEnd(page, bar.getByRole('textbox', { name: 'Pressure low end' }), '-100');
  await typeEnd(page, bar.getByRole('textbox', { name: 'Pressure high end' }), '100');
  assert.deepEqual(await barText(bar), ['Pressure', '−100', '100']);
  // Inside the data's -306 to 240, the range typed stands between its handles, where it sits on the data.
  assert.deepEqual((await handles(bar, 'Pressure')).map(({ at }) => Math.round(at * 100)), [38, 74]);
  const narrowed = await changedFrom(page, own);
  assert.ok(share(own, narrowed) > 0.02, `the part recoloured over the range typed: ${(share(own, narrowed) * 100).toFixed(1)}% of the view changed`);
  // Every entry not applied says why beside the card, after Enter too, over neither end, the dock nor Quick Edit; the
  // bar and the part as they were.
  const low = bar.getByRole('textbox', { name: 'Pressure low end' });
  const hint = bar.locator('[data-fea-range-hint]');
  const [stack, docked, quickEdit] = [await bar.boundingBox(), await dock(pane).boundingBox(), await pane.locator('[data-quick-edit]').boundingBox()];
  for (const [text, reason] of [['abc', 'Enter a number'], ['', 'Enter a number'], ['-20,5', 'Use a point for decimals'],
    ['5 kPa', 'Unknown unit: kPa'], ['500', 'Must be below 100']]) {
    await low.click();
    await page.keyboard.press('Backspace');
    if (text) await page.keyboard.type(text);
    await page.keyboard.press('Enter');
    assert.deepEqual([text, await hint.innerText()], [text, reason]);
    const said = await hint.boundingBox();
    const ends = [await low.boundingBox(), await bar.getByRole('textbox', { name: 'Pressure high end' }).boundingBox()];
    assert.ok(![docked, quickEdit, ...ends].some((box) => overlaps(said, box)), `"${reason}" covers no control`);
    assert.deepEqual(await bar.boundingBox(), stack, 'the bar has not moved');
    assert.deepEqual(await barText(bar), ['Pressure', '−100', '100']);
  }
  await page.waitForTimeout(300);
  assert.ok(share(narrowed, await capture(page)) < 0.002, 'the part unchanged by what was refused');
  // The data's own range: each handle to its end of the bar (Home, End).
  await bar.getByRole('slider', { name: 'Pressure low end' }).focus();
  await page.keyboard.press('Home');
  await bar.getByRole('slider', { name: 'Pressure high end' }).focus();
  await page.keyboard.press('End');
  assert.deepEqual(await barText(bar), ['Pressure', '−306', '240']);
  assert.equal(await hint.innerText(), '');
  const all = await changedFrom(page, narrowed);
  assert.ok(share(narrowed, all) > 0.02, `the data's range recolours the part: ${(share(narrowed, all) * 100).toFixed(1)}% of the view changed`);
  const ends = await handles(bar, 'Pressure');
  assert.ok(ends.every(({ now, at }, end) => near(now, PRESSURE[end], 1e-6) && near(at, end, 0.005)), JSON.stringify(ends.map(({ now, at }) => [now, at])));
  // Reset, in the settings: the range it opened over, drawn as it opened; off once it is.
  const menu = await settings(page, bar);
  const reset = menu.getByRole('button', { name: 'Reset range' });
  await reset.click();
  assert.deepEqual((await handles(bar, 'Pressure')).map(({ now }) => now), opened);
  assert.equal(await reset.isDisabled(), true);
  assert.ok(share(own, await changedFrom(page, all)) < 0.002, 'Reset draws it as it opened');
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
  assert.deepEqual(await barText(reopened), ['Pressure', '0.0000', '0.0123']);
  assert.equal(await (await settings(again.page, reopened)).getByRole('button', { name: 'Reset range' }).isDisabled(), false);
  assert.deepEqual([...first.errors, ...again.errors], []);
});

test('the colour settings: a colour map, reversed, recolours the part and the bar together; a log scale only for a range above zero; the bar stands left, right, at the top or the foot; all of it the file\'s saved view', async (t) => {
  const first = await open(t, 'fields.glb');
  await first.pane.getByRole('group', { name: 'Pressure colour bar' }).waitFor();
  await pick(first.pane, '_cp');
  const bar = first.pane.getByRole('group', { name: 'Cp colour bar' });
  await bar.waitFor();
  await typeEnd(first.page, bar.getByRole('textbox', { name: 'Cp low end' }), '-0.5');
  await typeEnd(first.page, bar.getByRole('textbox', { name: 'Cp high end' }), '0.5');
  await typeEnd(first.page, bar.getByRole('textbox', { name: 'Cp high end' }), '-0.6');
  assert.equal(await bar.locator('[data-fea-range-hint]').innerText(), 'Must be above −0.50');
  await first.page.waitForTimeout(300);
  const jet = await capture(first.page);
  const jetRail = await railColours(bar);
  const menu = await settings(first.page, bar);
  // Linear, Log off for a range below zero (why, under the pointer); on the right.
  const shows = (id) => dropdown(menu, id).locator('[data-field-value]').innerText();
  assert.deepEqual([await shows('scale'), await shows('position')], ['Linear', 'Right']);
  await dropdown(menu, 'scale').click();
  assert.equal(await option(first.page, 'scale', 'log').getAttribute('aria-disabled'), 'true');
  assert.equal(await option(first.page, 'scale', 'log').locator('[title]').getAttribute('title'), 'A log scale needs a range above zero');
  await first.page.keyboard.press('Escape');
  await first.page.getByRole('menu').waitFor({ state: 'detached' });
  // The reservoir viewer's four maps, each with its swatch, Jet chosen.
  assert.equal(await shows('colour-map'), 'Jet');
  await dropdown(menu, 'colour-map').click();
  const maps = first.page.getByRole('menu').locator('[data-colour-map-option]');
  assert.deepEqual(await maps.allInnerTexts(), ['Viridis', 'Coolwarm', 'Jet', 'Seismic']);
  assert.deepEqual(await maps.evaluateAll((items) => items.map((item) => /^linear-gradient/.test(item.querySelector('span[style]')?.style.background))),
    [true, true, true, true]);
  assert.equal(await option(first.page, 'colour-map', 'jet').getAttribute('aria-checked'), 'true');
  await option(first.page, 'colour-map', 'seismic').click();
  const seismic = await changedFrom(first.page, jet);
  // A reason said for an entry before the map changed is not said over the new one.
  assert.equal(await bar.locator('[data-fea-range-hint]').innerText(), '');
  assert.ok(share(jet, seismic) > 0.02, 'the part recoloured in Seismic');
  const seismicRail = await railColours(bar);
  assert.notEqual(seismicRail, jetRail, 'the bar recoloured with it');
  // Reversed: the dark red at the low end.
  await menu.getByRole('switch', { name: 'Reverse colours' }).click();
  await first.page.waitForFunction(() => /^linear-gradient\(to top, rgb\(77, 0, 0\) 0%/.test(getComputedStyle(document.querySelector('[data-fea-ramp]')).backgroundImage));
  const reversed = await changedFrom(first.page, seismic);
  assert.ok(share(seismic, reversed) > 0.02, 'the part reversed');
  // At the foot, flat, over the dock; on the left, upright.
  await choose(menu, 'position', 'bottom');
  await first.page.keyboard.press('Escape');
  const card = bar.locator('[data-colour-bar-card]');
  await first.pane.locator('[data-colour-bar="bottom"]').waitFor();
  const [flat, docked] = [await card.boundingBox(), await dock(first.pane).boundingBox()];
  const quickEdit = await first.pane.locator('[data-quick-edit-box]').boundingBox();
  assert.ok(flat.width > flat.height && flat.y + flat.height <= docked.y, 'flat, over the dock');
  assert.ok(near(flat.x, quickEdit.x, 1) && near(flat.width, quickEdit.width, 1), `as wide as Quick Edit's bar, on its edges: ${JSON.stringify([flat, quickEdit])}`);
  await choose(await settings(first.page, bar), 'position', 'left');
  await first.page.keyboard.press('Escape');
  await first.pane.locator('[data-colour-bar="left"]').waitFor();
  const [upright, view] = [await card.boundingBox(), await first.pane.locator('[data-cad-surface]').boundingBox()];
  assert.ok(upright.height > upright.width && upright.x < view.x + view.width / 2, 'upright, at the left');
  // The range typed stays the range drawn, in the new map.
  assert.deepEqual(await barText(bar), ['Cp', '−0.50', '0.50']);
  await first.page.waitForFunction(() => {
    const files = JSON.stringify(window.cadHarness.tabStore.getSnapshot().files);
    return files.includes('"map":"seismic"') && files.includes('"reversed":true') && files.includes('"position":"left"') && files.includes('[-0.5,0.5]');
  });
  const record = await first.page.evaluate(() => window.cadHarness.tabStore.getSnapshot());
  await first.page.close();
  const again = await open(t, 'fields.glb', record);
  const reopened = again.pane.getByRole('group', { name: 'Cp colour bar' });
  await reopened.waitFor();
  assert.deepEqual(await barText(reopened), ['Cp', '−0.50', '0.50']);
  assert.equal(await reopened.getAttribute('data-colour-bar'), 'left');
  assert.match(await railColours(reopened), /^linear-gradient\(to top, rgb\(77, 0, 0\) 0%/);
  assert.equal(await dock(again.pane).locator('[data-field-chip="_cp"]').getAttribute('aria-pressed'), 'true');
  assert.deepEqual([...first.errors, ...again.errors], []);
});

test('the bar hides and comes back from Display\'s Colour bar, after Show grid and there only while a field is drawn', async (t) => {
  const { page, errors, pane } = await open(t, 'fields.glb');
  const bar = pane.getByRole('group', { name: 'Pressure colour bar' });
  await bar.waitFor();
  await pane.locator('[data-navbar-view-controls] [data-display-settings]').click();
  const card = page.locator('[data-display-settings-card]');
  await card.waitFor();
  const switches = await card.getByRole('switch').evaluateAll((all) => all.map((each) => each.getAttribute('aria-label')));
  assert.equal(switches.indexOf('Colour bar'), switches.indexOf('Show grid') + 1, JSON.stringify(switches));
  const toggle = card.getByRole('switch', { name: 'Colour bar', exact: true });
  assert.equal(await toggle.getAttribute('aria-checked'), 'true');
  await toggle.click();
  await bar.waitFor({ state: 'detached' });
  assert.equal(await toggle.getAttribute('aria-checked'), 'false');
  await rest(page, pane);
  assert.deepEqual(await shownChips(pane), ['Pressure']);
  await toggle.click();
  await bar.waitFor();
  assert.equal(await toggle.getAttribute('aria-checked'), 'true');
  // Geometry draws no field and has no bar: no Colour bar in Display.
  await pick(pane, '');
  await toggle.waitFor({ state: 'detached' });
  assert.equal(await card.getByRole('switch', { name: 'Show grid', exact: true }).count(), 1);
  assert.deepEqual(errors, []);
});

for (const background of ['light', 'dark']) {
  test(`the handles are the platform's on the ${background} Background: dragged, moved by their keys or set by a typed end, the part recolouring; ends close together stand apart`, async (t) => {
    const { page, errors, pane } = await open(t, 'fields.glb', null, background);
    const bar = pane.getByRole('group', { name: 'Pressure colour bar' });
    await bar.waitFor();
    const opened = await capture(page);
    const [, high] = await handles(bar, 'Pressure');
    // Dragged: the high handle to the bar's middle; the range, its end and the part follow.
    const rail = await bar.locator('[data-fea-ramp]').boundingBox();
    const grip = await high.handle.boundingBox();
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
    await page.mouse.down();
    await page.mouse.move(rail.x + rail.width / 2, rail.y + rail.height * 0.25, { steps: 4 });
    await page.mouse.move(rail.x + rail.width / 2, rail.y + rail.height / 2, { steps: 4 });
    await page.mouse.up();
    let [lowNow, highNow] = await handles(bar, 'Pressure');
    assert.ok(near(highNow.now, PRESSURE[0] + PRESSURE_SPAN / 2, PRESSURE_SPAN * 0.01) && near(highNow.at, 0.5, 0.01), `dragged to the middle: ${highNow.now} at ${highNow.at}`);
    assert.equal((await barText(bar))[2], String(Math.round(highNow.now)).replace('-', '−'));
    const dragged = await changedFrom(page, opened);
    assert.ok(share(opened, dragged) > 0.02, `the part recoloured as it was dragged: ${(share(opened, dragged) * 100).toFixed(1)}%`);
    // Its keys: the arrows by a hundredth of the bar, Page Up by a tenth.
    await lowNow.handle.focus();
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('PageUp');
    [lowNow] = await handles(bar, 'Pressure');
    assert.ok(near(lowNow.now, PRESSURE[0] + PRESSURE_SPAN * 0.11, 0.01) && near(lowNow.at, 0.11, 0.01), `moved by its keys: ${lowNow.now} at ${lowNow.at}`);
    const keyed = await changedFrom(page, dragged);
    assert.ok(share(dragged, keyed) > 0.005, 'the part recoloured as it was moved');
    // A typed end moves its handle.
    await typeEnd(page, bar.getByRole('textbox', { name: 'Pressure low end' }), '-200');
    [lowNow] = await handles(bar, 'Pressure');
    assert.ok(lowNow.now === -200 && near(lowNow.at, (-200 - PRESSURE[0]) / PRESSURE_SPAN, 0.01), `typed: ${lowNow.now} at ${lowNow.at}`);
    // Ends close together: their values spread round their middle, neither over the other.
    await typeEnd(page, bar.getByRole('textbox', { name: 'Pressure high end' }), '-190');
    const [lowBox, highBox] = [await bar.locator('[data-fea-min]').boundingBox(), await bar.locator('[data-fea-max]').boundingBox()];
    assert.ok(!overlaps(lowBox, highBox) && highBox.y + highBox.height <= lowBox.y + 1, 'the high end above the low one, apart');
    assert.deepEqual(errors, []);
  });
}

test('a stress result is the FEA viewer\'s: Study, Stress in MPa on its bar under the view cube in its own colours, no field dock and only where the bar stands to set; its field select recolours it; a typed range and Reset', async (t) => {
  const { page, errors, pane } = await open(t, 'stress.glb');
  const bar = pane.getByRole('group', { name: 'Stress colour bar' });
  await bar.waitFor();
  assert.deepEqual([await bar.locator('[data-fea-field]').innerText(), await bar.locator('[data-fea-units]').innerText()], ['Stress', 'MPa']);
  assert.equal(await pane.locator('[data-field-dock]').count(), 0);
  await pane.getByRole('tabpanel', { name: 'Study' }).waitFor();
  const menu = await settings(page, bar);
  assert.deepEqual(await menu.locator('[data-settings-row]').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-settings-row'))), ['position']);
  await page.keyboard.press('Escape');
  const own = await capture(page);
  await typeEnd(page, bar.getByRole('textbox', { name: 'Stress high end' }), '5');
  assert.deepEqual(await barText(bar), ['Stress', '0.00', '5.00']);
  const narrowed = await changedFrom(page, own);
  assert.ok(share(own, narrowed) > 0.02, `the part recoloured: ${(share(own, narrowed) * 100).toFixed(1)}% of the view changed`);
  // Reset: the range it opens over, its own.
  await (await settings(page, bar)).getByRole('button', { name: 'Reset range' }).click();
  await page.keyboard.press('Escape');
  const back = await changedFrom(page, narrowed);
  assert.ok(share(own, back) < 0.002, 'Reset draws its own colours');
  await pane.getByRole('combobox', { name: 'Result field' }).click();
  await page.getByRole('option', { name: 'Displacement', exact: true }).click();
  await pane.getByRole('group', { name: 'Displacement colour bar' }).waitFor();
  const drawn = await changedFrom(page, back);
  assert.ok(share(back, drawn) > 0.02, 'the part recoloured');
  assert.deepEqual(errors, []);
});

test('a result of one layer has no Scene: the panel is the file\'s Model, its nodes, and the bar is drawn once, over the view', async (t) => {
  const { errors, pane } = await open(t, 'fields.glb');
  await pane.getByRole('group', { name: 'Pressure colour bar' }).waitFor();
  const panel = pane.locator('[data-flat-panel]');
  assert.deepEqual(await panel.locator('[data-flat-panel-section]').evaluateAll((all) => all.map((section) => section.getAttribute('data-flat-panel-section'))), ['tree']);
  assert.equal(await scene(pane).count(), 0);
  assert.equal(await pane.locator('[data-field-layers]').count(), 0);
  assert.equal(await panel.getByText('surface-fields.vtp', { exact: true }).count(), 1);
  assert.deepEqual(await barsShown(pane), ['view']);
  assert.deepEqual(errors, []);
});

test('a result of two layers lists both in Scene, not the file\'s group; hiding one hides it in the picture, its name picks it', async (t) => {
  const { page, errors, pane } = await open(t, 'layers.glb');
  await pane.getByRole('group', { name: 'Pressure colour bar' }).waitFor();
  const layers = pane.locator('[data-flat-panel] [data-field-layers]');
  assert.equal(await layers.getByText('Layers', { exact: true }).count(), 1);
  assert.deepEqual(await layers.locator('[data-field-layer]').evaluateAll((rows) => rows.map((row) => row.textContent.trim())), ['surface', 'slice']);
  assert.equal(await pane.locator('[data-flat-panel]').getByText('surface-fields.vtp', { exact: true }).count(), 0);
  // Scene holds the layers alone: the field, the bar and its settings stand over the view.
  assert.equal(await pane.locator('[data-flat-panel] [data-flat-panel-heading]').textContent(), 'Scene');
  assert.equal(await scene(pane).locator('[data-field-layers]').count(), 1);
  assert.equal(await scene(pane).locator('[data-colour-bar], [data-field-dock], [data-colour-settings]').count(), 0);
  assert.deepEqual(await barsShown(pane), ['view']);

  await clear(page, pane);
  await page.waitForTimeout(300);
  const both = await capture(page);
  await layers.locator('[data-field-layer]').nth(1).hover();
  await pane.getByRole('button', { name: 'Hide slice' }).click();
  await clear(page, pane);
  await page.waitForTimeout(300);
  const one = await capture(page);
  assert.equal(await layers.locator('[data-field-layer-hidden]').count(), 1);
  assert.ok(share(both, one) > 0.01, 'the slice is gone from the picture');
  await pane.getByRole('button', { name: 'Reveal slice' }).click();
  await clear(page, pane);
  await page.waitForTimeout(300);
  assert.ok(share(both, await capture(page)) < 0.002, 'back as it was');

  const name = pane.getByRole('button', { name: 'Select slice' });
  await name.click();
  assert.equal(await name.getAttribute('aria-pressed'), 'true');
  assert.equal(await pane.getByRole('button', { name: 'Select surface' }).getAttribute('aria-pressed'), 'false');
  assert.deepEqual(errors, []);
});

test('in Preview the bar stands over Preview\'s view, once, with its settings (no dock there); leaving Preview puts back the view\'s', async (t) => {
  const { page, errors, pane } = await open(t, 'fields.glb');
  const bar = pane.getByRole('group', { name: 'Pressure colour bar' });
  await bar.waitFor();
  await pane.getByRole('button', { name: 'Preview', exact: true }).click();
  await pane.locator('[data-preview-view]').waitFor();
  // Once Preview has come together under its cover.
  await page.waitForFunction(() => !document.querySelector('[data-testid="one"] [data-preview-cover]'), null, { timeout: 60000 });
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="one"] [data-colour-bar]')].filter((each) => each.getClientRects().length).length === 1);
  const inPreview = pane.locator('[data-preview-view] [data-colour-bar]');
  assert.equal(await inPreview.count(), 1);
  assert.equal(await inPreview.locator('[data-fea-settings]').count(), 1);
  await pressInPreview(page, pane, pane.getByRole('button', { name: 'Exit preview', exact: true }));
  await pane.locator('[data-preview-view]').waitFor({ state: 'detached' });
  assert.deepEqual(await barsShown(pane), ['view']);
  assert.equal(await bar.locator('[data-fea-settings]').count(), 1);
  assert.deepEqual(errors, []);
});

test('the surface view changes the picture of cell data: As computed draws each triangle flat, Smooth the values averaged where they meet, and Smooth draws the first picture again', async (t) => {
  const { page, errors, pane } = await open(t, 'cells.glb');
  const bar = pane.getByRole('group', { name: 'Pressure colour bar' });
  await bar.waitFor();
  await rest(page, pane);
  const smooth = await capture(page);
  let menu = await settings(page, bar);
  assert.equal(await dropdown(menu, 'surface').locator('[data-field-value]').innerText(), 'Smooth');
  await dropdown(menu, 'surface').click();
  assert.equal(await option(page, 'surface', 'computed').locator('[title]').getAttribute('title'), 'As computed: one value per triangle, as the solver stored it');
  await option(page, 'surface', 'computed').click();
  await pane.locator('[data-colour-bar][data-surface-view="computed"]').waitFor();
  await page.keyboard.press('Escape');
  await rest(page, pane);
  const computed = await changedFrom(page, smooth);
  assert.ok(share(smooth, computed) > 0.005, `As computed redrew the part: ${(share(smooth, computed) * 100).toFixed(2)}% of the view changed`);
  menu = await settings(page, bar);
  await choose(menu, 'surface', 'smooth');
  await pane.locator('[data-colour-bar][data-surface-view="smooth"]').waitFor();
  await page.keyboard.press('Escape');
  await rest(page, pane);
  const back = await changedFrom(page, computed);
  assert.ok(share(smooth, back) < 0.002, `Smooth drew the first picture again: ${(share(smooth, back) * 100).toFixed(2)}% differs`);
  assert.deepEqual(errors, []);
});

// The colour settings in each language: every label, value, title and Reset whole, none past the card's edge.
for (const locale of ['en', 'ja', 'ko', 'zh-CN', 'zh-TW']) {
  test(`in ${locale}, no word of the colour settings is cut and no choice runs past their edge`, async (t) => {
    const { page, errors, pane } = await open(t, 'fields.glb', null, 'light', { locale });
    const bar = pane.locator('[data-colour-bar]');
    await bar.waitFor();
    const menu = await settings(page, bar);
    const cut = await menu.evaluate((card) => {
      const edge = card.getBoundingClientRect();
      return [...card.querySelectorAll('[data-settings-title], [data-settings-label], [data-field-value], [data-settings-card-foot] button')]
        .filter((each) => each.scrollWidth > each.clientWidth + 0.5 || each.getBoundingClientRect().right > edge.right + 0.5)
        .map((each) => `${each.textContent} (${each.scrollWidth} > ${each.clientWidth})`);
    });
    assert.deepEqual(cut, []);
    assert.deepEqual(errors, []);
  });
}

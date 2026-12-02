import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { harnessBundle } from '../harness/bundle.mjs';
import { pressInPreview } from '../harness/preview.mjs';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';

// A field result end to end in a real browser (`fieldResult.js`, `useFieldResult.jsx`), as UniversalAGI's platform shows
// one: a simulation result converter's real quick look of a body's surface fields (`surface-fields.result.glb`,
// `fieldResult.test.ts` says what it holds) opens on Results, the file sidebar's one section: the field's dropdown (its
// grouped list), the colour bar (the field and its units, the range's ends), the colour scheme and the surface view.
// Picking a field, Geometry, another colour map or the other surface view recolours the part and the bar; a field
// opens over the platform's range (2% to 95% of its values) between two handles, dragged, moved by their keys or set by
// typing an end, the part recolouring over the range set, every entry not applied saying why, and Reset setting the
// data's own range. The bar is drawn in one place at a time: in Results while it is on screen; over the view's foot,
// the bar alone, while it is not (the panel closed or collapsed, Preview). Results is the panel's one section, no tab
// strip; a file of more than one layer lists them under its settings, each picked or hidden from its row.
// A real stress result (`cantilever.result.glb`) keeps Study, its own colours and a bar
// without a dropdown, just above Quick Edit's bar.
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

// The panel opens by itself from 872px of view (`viewer-ux.md`, The panel): 1000 wide unless a test asks (`?width=`),
// so a field result opens on Results.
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
// The field's dropdown at the head of Results, and its list.
const picker = pane => pane.locator('[data-field-picker]');
async function pick(page, pane, field) {
  await picker(pane).click();
  await page.getByRole('menuitemradio', { name: field, exact: true }).click();
  await page.getByRole('menu').waitFor({ state: 'detached' });
}
const listed = page => page.getByRole('menuitemradio').allInnerTexts();
// A setting of Results picked from its dropdown (`PanelSelectRow`): the colour scheme's or the surface view's.
async function choose(page, trigger, option) {
  await trigger.click();
  await page.getByRole('menuitemradio', { name: option, exact: true }).click();
  await page.getByRole('menu').waitFor({ state: 'detached' });
}
const colours = pane => pane.locator('[data-colour-map-picker]');
const surface = pane => pane.locator('[data-surface-view] [data-panel-dropdown]');
// Where each colour bar drawn is: "section" in Results, "floating" over the view.
const places = pane => pane.locator('[data-colour-bar]').evaluateAll((bars) => bars.filter((bar) => bar.getClientRects().length)
  .map((bar) => (bar.closest('[data-flat-panel]') ? 'section' : 'floating')));
// The bar in one place: waits for it there, nowhere else.
async function barIn(page, pane, place) {
  await page.waitForFunction((want) => {
    const shown = [...document.querySelectorAll('[data-testid="one"] [data-colour-bar]')].filter((bar) => bar.getClientRects().length);
    return shown.length === 1 && Boolean(shown[0].closest('[data-flat-panel]')) === (want === 'section');
  }, place, { timeout: 5000 }).catch(() => {});
  assert.deepEqual(await places(pane), [place]);
}
// The floating bar is the bar alone: no field, scheme or surface view in or beside it, none of Results' settings shown.
async function barAlone(pane) {
  const inside = await pane.locator('[data-colour-bar]').evaluateAll((bars) => bars
    .filter((bar) => bar.getClientRects().length && !bar.closest('[data-flat-panel]'))
    .map((bar) => bar.parentElement.querySelectorAll('[data-field-picker], [data-colour-map-picker], [data-surface-view]').length));
  assert.deepEqual(inside, [0]);
  for (const control of [picker(pane), colours(pane), surface(pane)]) assert.equal(await control.isVisible(), false);
}
// The pointer off the part and the panel: the view's top right corner, so no hover marks the picture.
const clear = async (page, pane) => {
  const box = await pane.locator('[aria-busy="false"] > div > canvas').first().boundingBox();
  await page.mouse.move(box.x + box.width - 8, box.y + 8);
};
// Results, the panel's one section; the panel's own Hide panel and Show panel.
const results = pane => pane.locator('[data-flat-panel-section="results"]');
const panelButton = (pane, name) => pane.getByRole('button', { name: new RegExp(`^${name}`) }).first();

test('a field result opens on Results in Jet on the field it was painted with: the dropdown, then the bar naming it with its units and the platform\'s range between its handles, then the scheme and the surface view; nothing floats', async (t) => {
  const { page, errors, pane } = await open(t, 'fields.glb');
  const bar = pane.getByRole('group', { name: 'Pressure colour bar' });
  await bar.waitFor();
  // (a) The panel open on Results, its one section: the bar in it, none over the view.
  await barIn(page, pane, 'section');
  assert.equal(await results(pane).getByRole('group', { name: 'Pressure colour bar' }).count(), 1);
  // The platform's range: from the value 2% of the field's values lie below (here its least: its lowest 2% hold it) to
  // the one 95% lie below, about 178.5 Pa; each end under its handle.
  const [low, high] = await handles(bar, 'Pressure');
  assert.equal(low.now, PRESSURE[0]);
  assert.ok(near(high.now, 178.5, 2), `the high end opens at the 95th percentile: ${high.now}`);
  assert.deepEqual(await barText(bar), ['Pressure [Pa]', '\u2212306', String(Math.round(high.now))]);
  assert.ok(near(low.at, 0, 0.01) && near(high.at, (high.now - PRESSURE[0]) / PRESSURE_SPAN, 0.01), `the handles at ${low.at}, ${high.at}`);
  assert.equal(await bar.getByRole('button', { name: 'Reset the Pressure range' }).isDisabled(), false);
  assert.equal(await colours(pane).getAttribute('aria-label'), 'Colours: Jet');
  assert.equal(await surface(pane).getAttribute('aria-label'), 'Surface: Smooth');
  // Jet's two ends: its dark navy at the low end and its dark red at the high one.
  const ramp = await bar.locator('[data-fea-ramp] > div').evaluateAll((parts) => parts.map((part) => getComputedStyle(part).backgroundImage));
  assert.match(ramp[1], /^linear-gradient\(to right, rgb\(0, 0, 128\) 0%, rgb\(0, 0, 255\) 20%, rgb\(0, 255, 255\) 40%, rgb\(255, 255, 0\) 60%, rgb\(255, 0, 0\) 80%, rgb\(128, 0, 0\) 100%\)$/);
  // In order down Results: the field, the bar, the scheme, the surface view.
  const [field, box, scheme, view] = [await picker(pane).boundingBox(), await bar.boundingBox(), await colours(pane).boundingBox(), await surface(pane).boundingBox()];
  assert.ok(field.y + field.height <= box.y && box.y + box.height <= scheme.y && scheme.y + scheme.height <= view.y,
    `field ${field.y}, bar ${box.y}, scheme ${scheme.y}, surface view ${view.y}`);
  // The list opens under the dropdown, Geometry first, the chosen field's group open under it.
  await picker(pane).click();
  const menu = page.getByRole('menu');
  await menu.waitFor();
  assert.ok((await menu.boundingBox()).y >= field.y + field.height, 'the list opens downward');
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
  await choose(page, colours(pane), 'Viridis');
  await pane.locator('[data-colour-map-picker][aria-label="Colours: Viridis"]').waitFor();
  const viridis = await changedFrom(page, pressure);
  assert.ok(differing(pressure, viridis) / (viridis.width * viridis.height) > 0.02, 'the part in Viridis');
  // Geometry: the part plain, no bar anywhere, the dropdown alone.
  await pick(page, pane, 'Geometry');
  await pane.locator('[data-field-picker][aria-label="Result field: Geometry"]').waitFor();
  assert.equal(await pane.locator('[data-fea-ramp]').count(), 0);
  assert.equal(await colours(pane).count() + await surface(pane).count(), 0);
  assert.deepEqual(await places(pane), []);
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
      // The pixel the vertex falls in (the part's colour is read at each pixel's centre, from the value there).
      const [px, py] = at([x * 1000, -z * 1000, y * 1000]).map((value, axis) => Math.floor(value * (axis ? shot.height / box.height : shot.width / box.width)));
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
  // Every entry not applied says why under the ends, toward its end, after Enter too, over no control of Results; the
  // bar's ramp and the part as they were.
  const low = bar.getByRole('textbox', { name: 'Pressure low end' });
  const hint = bar.locator('[data-fea-range-hint]');
  const scale = await bar.locator('[data-fea-ramp]').boundingBox();
  for (const [text, reason] of [['abc', 'Enter a number'], ['', 'Enter a number'], ['-20,5', 'Use a point for decimals'],
    ['5 kPa', 'Unknown unit: kPa'], ['500', 'Must be below 100']]) {
    await low.click();
    await page.keyboard.press('Backspace');
    if (text) await page.keyboard.type(text);
    await page.keyboard.press('Enter');
    assert.deepEqual([text, await hint.innerText()], [text, reason]);
    // Said on a line of its own under the ends: over neither end, the field, the scheme, the surface view nor Quick Edit.
    const said = await hint.boundingBox();
    const controls = [await low.boundingBox(), await bar.getByRole('textbox', { name: 'Pressure high end' }).boundingBox(),
      await picker(pane).boundingBox(), await colours(pane).boundingBox(), await surface(pane).boundingBox(), await pane.locator('[data-quick-edit]').boundingBox()];
    assert.ok(!controls.some((box) => overlaps(said, box)), `"${reason}" covers no control`);
    assert.deepEqual(await bar.locator('[data-fea-ramp]').boundingBox(), scale, 'the ramp has not moved');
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
  await choose(first.page, colours(first.pane), 'Seismic');
  await first.pane.locator('[data-colour-map-picker][aria-label="Colours: Seismic"]').waitFor();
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
  assert.equal(await colours(again.pane).getAttribute('aria-label'), 'Colours: Seismic');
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

// The bar is drawn in exactly one place at a time: in Results while Results is on screen, over the view's foot (the bar
// alone, as a stress result's) wherever it is not.
test('a result of one layer: the panel is Results alone, its name the heading, no tab strip, no Model tab, no search and no layer list', async (t) => {
  const { page, errors, pane } = await open(t, 'fields.glb');
  await pane.getByRole('group', { name: 'Pressure colour bar' }).waitFor();
  const panel = pane.locator('[data-flat-panel]');
  assert.deepEqual(await panel.locator('[data-flat-panel-section]').evaluateAll((all) => all.map((section) => section.getAttribute('data-flat-panel-section'))), ['results']);
  assert.equal(await panel.getByRole('tab').count(), 0);
  assert.equal(await panel.getByRole('tablist').count(), 0);
  assert.equal(await panel.getByText('Model', { exact: true }).count(), 0);
  assert.equal(await panel.locator('[data-flat-panel-heading]').textContent(), 'Results');
  assert.equal(await panel.locator('[data-flat-panel-search-open]').count(), 0);
  assert.equal(await pane.locator('[data-field-layers]').count(), 0);
  assert.deepEqual(errors, []);
});

test('a result of two layers lists both under Results\' settings, not the file\'s group; hiding one hides it in the picture, its name picks it', async (t) => {
  const { page, errors, pane } = await open(t, 'layers.glb');
  await pane.getByRole('group', { name: 'Pressure colour bar' }).waitFor();
  const layers = pane.locator('[data-flat-panel] [data-field-layers]');
  assert.equal(await layers.getByText('Layers', { exact: true }).count(), 1);
  assert.deepEqual(await layers.locator('[data-field-layer]').evaluateAll((rows) => rows.map((row) => row.textContent.trim())), ['surface', 'slice']);
  assert.equal(await pane.locator('[data-flat-panel]').getByText('surface-fields.vtp', { exact: true }).count(), 0);
  // Under the controls, in the same section.
  assert.equal(await results(pane).locator('[data-field-layers]').count(), 1);
  const [controls, list] = [await surface(pane).boundingBox(), await layers.boundingBox()];
  assert.ok(list.y >= controls.y + controls.height, 'under the controls');

  await clear(page, pane);
  await page.waitForTimeout(300);
  const both = await capture(page);
  await layers.locator('[data-field-layer]').nth(1).hover();
  await pane.getByRole('button', { name: 'Hide slice' }).click();
  await clear(page, pane);
  await page.waitForTimeout(300);
  const one = await capture(page);
  assert.equal(await layers.locator('[data-field-layer-hidden]').count(), 1);
  assert.ok(differing(both, one) / (both.width * both.height) > 0.01, 'the slice is gone from the picture');
  await pane.getByRole('button', { name: 'Reveal slice' }).click();
  await clear(page, pane);
  await page.waitForTimeout(300);
  assert.ok(differing(both, await capture(page)) / (both.width * both.height) < 0.002, 'back as it was');

  const name = pane.getByRole('button', { name: 'Select slice' });
  await name.click();
  assert.equal(await name.getAttribute('aria-pressed'), 'true');
  assert.equal(await pane.getByRole('button', { name: 'Select surface' }).getAttribute('aria-pressed'), 'false');
  assert.deepEqual(errors, []);
});

test('with the panel closed by the person the bar floats over the view\'s foot, the bar alone, above Quick Edit; Show panel puts it back in Results', async (t) => {
  const { page, errors, pane } = await open(t, 'fields.glb');
  await pane.getByRole('group', { name: 'Pressure colour bar' }).waitFor();
  await barIn(page, pane, 'section');
  await panelButton(pane, 'Hide panel').click();
  await barIn(page, pane, 'floating');
  await barAlone(pane);
  const [box, quickEdit] = [await pane.getByRole('group', { name: 'Pressure colour bar' }).boundingBox(), await pane.locator('[data-quick-edit]').boundingBox()];
  assert.ok(box.y + box.height <= quickEdit.y, 'above Quick Edit');
  await panelButton(pane, 'Show panel').click();
  await barIn(page, pane, 'section');
  assert.deepEqual(errors, []);
});

test('in a view under the width the panel opens in, the bar floats, the bar alone; Show panel puts it in Results and nothing floats', async (t) => {
  const { page, errors, pane } = await open(t, 'fields.glb', null, 'light', { width: 700 });
  await pane.getByRole('group', { name: 'Pressure colour bar' }).waitFor();
  await barIn(page, pane, 'floating');
  await barAlone(pane);
  await panelButton(pane, 'Show panel').click();
  await barIn(page, pane, 'section');
  assert.deepEqual(errors, []);
});

test('in Preview the bar floats over the view, the bar alone; leaving Preview puts it back in Results', async (t) => {
  const { page, errors, pane } = await open(t, 'fields.glb');
  await pane.getByRole('group', { name: 'Pressure colour bar' }).waitFor();
  await barIn(page, pane, 'section');
  await pane.getByRole('button', { name: 'Preview', exact: true }).click();
  await pane.locator('[data-preview-view]').waitFor();
  // Once Preview has come together under its cover.
  await page.waitForFunction(() => !document.querySelector('[data-testid="one"] [data-preview-cover]'), null, { timeout: 60000 });
  await barIn(page, pane, 'floating');
  await barAlone(pane);
  await pressInPreview(page, pane, pane.getByRole('button', { name: 'Exit preview', exact: true }));
  await pane.locator('[data-preview-view]').waitFor({ state: 'detached' });
  await barIn(page, pane, 'section');
  assert.deepEqual(errors, []);
});

test('the range is one: set by a handle or a typed end in either place, the other place shows it once it is the one drawn', async (t) => {
  const { page, errors, pane } = await open(t, 'fields.glb');
  const bar = pane.getByRole('group', { name: 'Pressure colour bar' });
  await bar.waitFor();
  const ends = async () => (await handles(bar, 'Pressure')).map(({ now }) => now);
  // In Results: a typed low end and the high handle a tenth down by its key.
  await barIn(page, pane, 'section');
  const rest = await capture(page);
  await typeEnd(page, bar.getByRole('textbox', { name: 'Pressure low end' }), '-100');
  await bar.getByRole('slider', { name: 'Pressure high end' }).focus();
  await page.keyboard.press('PageDown');
  const set = await ends();
  assert.equal(set[0], -100);
  const inSection = await barText(bar);
  const recoloured = await changedFrom(page, rest);
  // Floating, the panel closed: the same range, which its own handle and end then change.
  await panelButton(pane, 'Hide panel').click();
  await barIn(page, pane, 'floating');
  assert.deepEqual([await ends(), await barText(bar)], [set, inSection]);
  await typeEnd(page, bar.getByRole('textbox', { name: 'Pressure high end' }), '100');
  await bar.getByRole('slider', { name: 'Pressure low end' }).focus();
  await page.keyboard.press('PageUp');
  const moved = await ends();
  assert.ok(moved[1] === 100 && moved[0] > -100, `set from the floating bar: ${moved}`);
  const floatingText = await barText(bar);
  assert.ok(share(recoloured, await changedFrom(page, recoloured)) > 0.005, 'the part recoloured from the floating bar');
  // Back in Results: what the floating bar set.
  await panelButton(pane, 'Show panel').click();
  await barIn(page, pane, 'section');
  assert.deepEqual([await ends(), await barText(bar)], [moved, floatingText]);
  assert.deepEqual(errors, []);
});

test('the surface view changes the picture of cell data: As computed draws each triangle flat, Smooth the values averaged where they meet, and Smooth draws the first picture again', async (t) => {
  const { page, errors, pane } = await open(t, 'cells.glb');
  await pane.getByRole('group', { name: 'Pressure colour bar' }).waitFor();
  assert.equal(await surface(pane).getAttribute('aria-label'), 'Surface: Smooth');
  await page.waitForTimeout(300);
  const smooth = await capture(page);
  await choose(page, surface(pane), 'As computed');
  await pane.locator('[data-surface-view="computed"]').waitFor();
  const computed = await changedFrom(page, smooth);
  assert.ok(share(smooth, computed) > 0.005, `As computed redrew the part: ${(share(smooth, computed) * 100).toFixed(2)}% of the view changed`);
  await choose(page, surface(pane), 'Smooth');
  await pane.locator('[data-surface-view="smooth"]').waitFor();
  const back = await changedFrom(page, computed);
  assert.ok(share(smooth, back) < 0.002, `Smooth drew the first picture again: ${(share(smooth, back) * 100).toFixed(2)}% differs`);
  assert.deepEqual(errors, []);
});

// The panel at its narrowest (`MIN_PANEL_WIDTH`, 200 px): every label of Results whole, in each language.
for (const locale of ['en', 'ja', 'ko', 'zh-CN', 'zh-TW']) {
  test(`at the panel's narrowest, 200 px, in ${locale}, no label of Results is cut and no control runs past its edge`, async (t) => {
    const { page, errors, pane } = await open(t, 'fields.glb', null, 'light', { locale });
    await pane.locator('[data-colour-bar]').waitFor();
    const grip = pane.locator('[data-flat-panel] [role="separator"]').first();
    const box = await grip.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + 200);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 - 200, box.y + 200, { steps: 6 });
    await page.mouse.up();
    const width = await pane.locator('[data-flat-panel]').evaluate((panel) => panel.getBoundingClientRect().width);
    assert.ok(Math.abs(width - 200) <= 1, `the panel at its narrowest: ${width}`);
    const cut = await pane.locator('[data-field-result]').evaluate((section) => [...section.querySelectorAll('[data-field-label], [data-fea-field], [data-fea-range-reset]')]
      .filter((label) => label.scrollWidth > label.clientWidth).map((label) => `${label.textContent} (${label.scrollWidth} > ${label.clientWidth})`));
    assert.deepEqual(cut, []);
    // Nor does a control run past the section's edge: each row ends where the bar does.
    const over = await pane.locator('[data-field-result]').evaluate((section) => {
      const edge = section.getBoundingClientRect().right;
      return [...section.querySelectorAll('button, [data-colour-bar]')].filter((element) => element.getBoundingClientRect().right > edge + 0.5)
        .map((element) => `${element.getAttribute('aria-label') || element.textContent} (${element.getBoundingClientRect().right} > ${edge})`);
    });
    assert.deepEqual(over, []);
    assert.deepEqual(errors, []);
  });
}

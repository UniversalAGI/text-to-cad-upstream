import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { harnessBundle } from '../harness/bundle.mjs';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';

// A simulation result's Model tab end to end in a real browser (`cfdResults.js`, `useCfdResults.js`,
// `CfdResultsSection.jsx`, `resultCarry.js`): a folder of thirty results as CADx writes them, each its picture
// `<name>.cfd.glb` (a field result: the quick look of `surface-fields.result.glb`, its fields scaled for each run so
// each draws its own colours) and its numbers `<name>.cfd.json` beside it, run on two parts at several conditions.
// The tab lists them grouped by part and ordered by their conditions; a row pressed shows its result in the same view,
// the camera, the field, the colours, the surface view and the bar's range as they were; the rows walk by the tree's
// keys; a result written or removed comes and goes on its own; no other picture is fetched before its row is pressed.
// Both ways a view is told of its folder are driven: polled, as the web viewer's client reads it, and told, as the CAD
// app's views are by their sync (`client.applyFolder`), each with a host that shows the file a row opens in place
// (`?follow=1`: the web viewer's page moving to it, the CAD app's tab told to show it).
const FIXTURES = new URL('./__tests__/', import.meta.url);
const QUICK_LOOK = readFileSync(new URL('surface-fields.result.glb', FIXTURES));
// A plain part: core's two-node GLB.
const PLAIN = readFileSync(join(dirname(createRequire(import.meta.url).resolve('@cad/core/lib/render/glbMeshData.js')), 'fixtures', 'pair.glb'));
// Pressure's own range in the quick look.
const PRESSURE = [-306.25, 240.3069610595703];

// The quick look with every field's values times `scale`: what a run at other conditions draws over the same part.
function scaled(glb, scale) {
  const length = glb.readUInt32LE(12);
  const json = JSON.parse(glb.subarray(20, 20 + length).toString());
  const binary = Buffer.from(glb.subarray(28 + length));
  for (const mesh of json.meshes) {
    const { attributes } = mesh.primitives[0];
    for (const field of mesh.extras.fields) {
      const accessor = json.accessors[attributes[field.attribute]];
      const view = json.bufferViews[accessor.bufferView];
      const start = (view.byteOffset || 0) + (accessor.byteOffset || 0);
      const count = accessor.count * { SCALAR: 1, VEC3: 3 }[accessor.type];
      for (let at = 0; at < count; at += 1) binary.writeFloatLE(binary.readFloatLE(start + at * 4) * scale, start + at * 4);
      field.min *= scale; field.max *= scale;
    }
    mesh.extras.shown.range = mesh.extras.shown.range.map((end) => end * scale);
  }
  const text = Buffer.from(JSON.stringify(json));
  const jsonChunk = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
  const head = Buffer.alloc(20);
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + jsonChunk.length + 8 + binary.length, 8);
  head.writeUInt32LE(jsonChunk.length, 12); head.writeUInt32LE(0x4e4f534a, 16);
  const binHead = Buffer.alloc(8);
  binHead.writeUInt32LE(binary.length, 0); binHead.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([head, jsonChunk, binHead, binary]);
}
// A result's numbers as CADx writes them; the wing's fastest, steepest run says more than fits a narrow panel.
const LONG = ', the flow attached over the whole span and the wake steady downstream';
const numbers = (part, velocity, angle) => Buffer.from(JSON.stringify({
  generator: 'CADx simulation result', analysis: 'aerodynamics', document: `assemblies/${part}.step`, findings: [],
  verdict: { headline: `Lift ${(velocity * velocity * 0.02 * (angle + 1)).toFixed(1)} N${part === 'wing' && velocity === 40 && angle === 6 ? LONG : ''}` },
  measurements: { outputs: [], conditions: [{ name: 'Velocity', value: velocity, units: 'm/s' }, { name: 'Angle of attack', value: angle, units: 'deg' }],
    source: `simulations/aerodynamics/${part}.vtp`, time: null },
}));

// Thirty runs: twenty of the wing (five speeds by four angles), ten of the tail (five speeds by two angles). Named so
// their names sort otherwise than their conditions: "wing-5mps" after "wing-40mps" by name, first by speed. Each
// draws its fields at its own scale, far from the next one's, so one result's picture is never the next one's.
const SPEEDS = [5, 10, 20, 30, 40];
const RUNS = [
  ...SPEEDS.flatMap((velocity) => [0, 2, 4, 6].map((angle) => ({ part: 'wing', velocity, angle }))),
  ...SPEEDS.flatMap((velocity) => [0, 4].map((angle) => ({ part: 'tail', velocity, angle }))),
].map((run, index) => ({ ...run, name: `${run.part}-${run.velocity}mps-${run.angle}deg`, scale: 0.3 + ((index * 11) % 30) * 0.1 }));
// The Model tab's order: by part ("tail" before "wing"), then by speed, then by angle.
const ORDER = [...RUNS].sort((a, b) => a.part.localeCompare(b.part) || a.velocity - b.velocity || a.angle - b.angle);

// The folder the fixture server serves: each file by name, with when it was written.
const FILES = new Map();
const put = (name, bytes) => FILES.set(name, { bytes, mtime: Date.now() + FILES.size });
function reset() {
  FILES.clear();
  for (const run of RUNS) { put(`${run.name}.cfd.glb`, scaled(QUICK_LOOK, run.scale)); put(`${run.name}.cfd.json`, numbers(run.part, run.velocity, run.angle)); }
  // A picture whose numbers are missing; a field result that is no simulation result's; a stress result; a plain part.
  put('lone.cfd.glb', scaled(QUICK_LOOK, 1));
  put('fields.glb', QUICK_LOOK);
  put('stress.glb', readFileSync(new URL('cantilever.result.glb', FIXTURES)));
  put('part.glb', PLAIN);
}
// The folder's listing as the CAD server answers it (`viewer/folders.py`): its CAD files, each with when it was written
// and, a GLB, when its numbers beside it were; its revision a digest of them.
function listing() {
  const entries = [...FILES.keys()].filter((name) => name.endsWith('.glb')).sort().map((name) => {
    const beside = FILES.get(name.replace(/\.glb$/, '.json'));
    return { name, kind: 'file', mtime: FILES.get(name).mtime, ...(beside ? { beside: beside.mtime } : {}) };
  });
  return { path: '/models', entries, truncated: false, revision: createHash('sha1').update(JSON.stringify(entries)).digest('hex').slice(0, 16) };
}

const HARNESS_SIZE = width => `<style>#root > div { width: ${width}px !important; height: 640px !important; }</style>`;
let server, browser;
// Every request the page made, by path: which pictures and numbers it fetched.
const requests = [];
before(async () => {
  const { bundle } = await harnessBundle();
  const css = await readFile(new URL('../../../dist/styles.css', import.meta.url));
  server = createServer((request, response) => {
    const url = new URL(request.url, 'http://test');
    const root = url.pathname.split('/')[1];
    const name = decodeURIComponent(url.pathname.split('/').pop());
    requests.push(name);
    if (url.pathname === '/harness.js') { response.setHeader('Content-Type', 'text/javascript'); response.end(bundle); }
    else if (url.pathname === '/styles.css') { response.setHeader('Content-Type', 'text/css'); response.end(css); }
    else if (url.pathname.endsWith('/api/v1/documents') && request.method === 'GET') {
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ documents: [...FILES].filter(([file]) => file.endsWith('.glb')).map(([file, { bytes, mtime }]) => (
        { kind: 'glb', file: `/models/${file}`, url: `/${file}`, hash: `${root}-${file}-${mtime}`, bytes: bytes.length })).map(entry => ({ entry, revision: entry.hash })) }));
    } else if (url.pathname.endsWith('/api/v1/server')) {
      response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify({ backend: 'cadgen' }));
    } else if (url.pathname.endsWith('/api/v1/local/folder')) {
      response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify(listing()));
    } else if (FILES.has(name)) {
      response.setHeader('Content-Type', name.endsWith('.json') ? 'application/json' : 'model/gltf-binary'); response.end(FILES.get(name).bytes);
    } else if (/\.(json|glb)$/.test(name)) {
      response.statusCode = 404; response.end();
    } else {
      response.setHeader('Content-Type', 'text/html');
      response.end(`<!doctype html><html><head><title>Host title</title><link rel="stylesheet" href="/styles.css">${HARNESS_SIZE(Number(url.searchParams.get('width')) || 1200)}</head><body><div id="root"></div><script type="module" src="/harness.js"></script></body></html>`);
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

// The two ways a view hears of its folder: `polled`, the web viewer's (its client reads it every so often); `told`, the
// CAD app's (its sync carries the listing, which the page hands the client as `ModelView` does).
const FEEDS = { polled: '&poll=150', told: '' };
// `follow`: whether the host shows the file a row opens at once (the web viewer), or leaves it to the spec, which
// points the view at it a moment later as the CAD app does (`cadHarness.show`, its show on the view's sync).
async function open(t, file, { feed = 'polled', width = 1200, scheme = 'dark', told = true, follow = true } = {}) {
  reset();
  requests.length = 0;
  const page = await browser.newPage({ viewport: { width, height: 640 }, deviceScaleFactor: 1 });
  t.after(() => page.close());
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => { window.Worker = undefined; });
  await page.goto(`http://127.0.0.1:${server.address().port}/?file=${file}&follow=${follow ? 1 : 0}&scheme=${scheme}&background=${scheme}&width=${width}${FEEDS[feed]}`);
  const pane = page.getByTestId('one');
  await pane.locator('[aria-busy="false"] > div > canvas').first().waitFor();
  const tell = () => page.evaluate((listed) => window.cadHarness.a.client.applyFolder('/models', listed), listing());
  if (feed === 'told' && told) await tell();
  return { page, errors, pane, tell: feed === 'told' ? tell : async () => {} };
}

// The panel's tabs, by id, in order; the Model tab's rows, by file, and its parts' headings.
const tabs = pane => pane.locator('[data-flat-panel-tab]').evaluateAll((all) => all.map((tab) => tab.getAttribute('data-flat-panel-tab')));
const rows = pane => pane.locator('[data-cfd-result]').evaluateAll((all) => all.map((row) => row.getAttribute('data-cfd-result')));
const headings = pane => pane.locator('[data-cfd-results-part]').evaluateAll((all) => all.map((part) => part.getAttribute('data-cfd-results-part')));
const current = pane => pane.locator('[data-cfd-result-current]').getAttribute('data-cfd-result');
const row = (pane, name) => pane.locator(`[data-cfd-result="${name}"] [data-cfd-result-row]`);
async function rowsAre(page, count) {
  await page.waitForFunction((want) => document.querySelectorAll('[data-testid="one"] [data-cfd-result]').length === want, count, { timeout: 10000 }).catch(() => {});
}
// What the view shows, by its live state (the file, loaded or not, the camera), and what names it in the navbar.
const state = page => page.evaluate(() => { const { resource, loading, camera } = window.cadHarness.a.controller.readState(); return { path: resource.path, loading, camera }; });
const named = pane => pane.locator('[data-file-name]').first().innerText();
async function showing(page, name) {
  await page.waitForFunction((path) => {
    const live = window.cadHarness.a.controller?.readState();
    return live?.resource.path === path && !live.loading;
  }, `/models/${name}`, { timeout: 20000 });
}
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
  if (a.width !== b.width || a.height !== b.height) return a.width * a.height;
  let count = 0;
  for (let at = 0; at < a.data.length; at += 4) if (Math.abs(a.data[at] - b.data[at]) + Math.abs(a.data[at + 1] - b.data[at + 1]) + Math.abs(a.data[at + 2] - b.data[at + 2]) > 24) count += 1;
  return count;
};
// The bar's words (its title, its two ends) and its handles' values.
async function barText(bar) {
  return [await bar.locator('[data-fea-field]').innerText(), await bar.locator('[data-fea-min] input').inputValue(),
    await bar.locator('[data-fea-max] input').inputValue()];
}
const handleValues = bar => Promise.all(['low', 'high'].map(async (end) => Number(await bar.getByRole('slider', { name: `Pressure ${end} end` }).getAttribute('aria-valuenow'))));
async function typeEnd(page, input, value) {
  await input.click();
  await input.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A');
  await input.type(value);
  await input.press('Enter');
}
async function choose(page, trigger, option) {
  await trigger.click();
  await page.getByRole('menuitemradio', { name: option, exact: true }).click();
  await page.getByRole('menu').waitFor({ state: 'detached' });
}
const colours = pane => pane.locator('[data-colour-map-picker]');
const surface = pane => pane.locator('[data-surface-view] [data-panel-dropdown]');
// Two cameras the same, to a hair (a camera is numbers: a position, a target, an up and a lens).
function sameCamera(a, b, path = 'camera') {
  if (typeof a === 'number' && typeof b === 'number') { assert.ok(Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a)), `${path}: ${a} vs ${b}`); return; }
  if (a && b && typeof a === 'object') { for (const key of Object.keys(a)) if (key !== 'modelKey') sameCamera(a[key], b[key], `${path}.${key}`); return; }
  assert.deepEqual(a, b, path);
}
const median = values => [...values].sort((x, y) => x - y)[Math.floor(values.length / 2)];

test('thirty results across two parts: Model, after Scene, lists every one, grouped by part and ordered by their conditions, two lines each; only the open picture is fetched', async (t) => {
  const first = ORDER[0];
  const { page, pane, errors } = await open(t, `${first.name}.cfd.glb`);
  assert.deepEqual(await tabs(pane), ['scene', 'tree']);
  assert.equal(await pane.locator('[data-flat-panel-tab="tree"]').innerText(), 'Model');
  await pane.locator('[data-flat-panel-tab="tree"]').click();
  await rowsAre(page, 30);
  assert.deepEqual(await rows(pane), ORDER.map((run) => `${run.name}.cfd.glb`));
  assert.deepEqual(await headings(pane), ['tail.step', 'wing.step']);
  assert.equal(await current(pane), `${first.name}.cfd.glb`);
  // Two lines: the conditions over the verdict's headline, muted.
  const wing = ORDER.find((run) => run.part === 'wing' && run.velocity === 20 && run.angle === 4);
  const text = await pane.locator(`[data-cfd-result="${wing.name}.cfd.glb"]`).innerText();
  assert.deepEqual(text.split('\n'), ['20 m/s · 4 deg', `Lift ${(20 * 20 * 0.02 * 5).toFixed(1)} N`]);
  // The open one is the row marked current, and says so.
  assert.equal(await row(pane, `${first.name}.cfd.glb`).getAttribute('aria-current'), 'true');
  // (e) Only the open result's picture was fetched; every result's numbers were.
  const pictures = requests.filter((name) => name.endsWith('.cfd.glb'));
  assert.deepEqual([...new Set(pictures)], [`${first.name}.cfd.glb`]);
  assert.deepEqual(new Set(requests.filter((name) => name.endsWith('.cfd.json'))), new Set(RUNS.map((run) => `${run.name}.cfd.json`)));
  // A picture whose numbers are missing is no row; neither is a GLB that is no simulation result's.
  assert.ok(!(await rows(pane)).includes('lone.cfd.glb') && !(await rows(pane)).includes('fields.glb'));
  // A row pressed fetches its picture, and no other.
  requests.length = 0;
  const next = ORDER[1];
  await row(pane, `${next.name}.cfd.glb`).click();
  await showing(page, `${next.name}.cfd.glb`);
  assert.deepEqual([...new Set(requests.filter((name) => name.endsWith('.cfd.glb')))], [`${next.name}.cfd.glb`]);
  assert.deepEqual(errors, []);
});

test('the time to list thirty: from the sync\'s word of the folder to every row drawn, each one\'s numbers read', async (t) => {
  const times = [];
  for (let round = 0; round < 5; round += 1) {
    const { page, pane, errors } = await open(t, `${ORDER[0].name}.cfd.glb`, { feed: 'told', told: false });
    await pane.locator('[data-flat-panel-tab="tree"]').click();
    await rowsAre(page, 1);
    times.push(await page.evaluate(async (listed) => {
      const started = performance.now();
      window.cadHarness.a.client.applyFolder('/models', listed);
      while (document.querySelectorAll('[data-testid="one"] [data-cfd-result]').length < 30) await new Promise(requestAnimationFrame);
      return performance.now() - started;
    }, listing()));
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log(`# told: 30 rows listed in median ${Math.round(median(times))} ms (${times.map(Math.round).join(', ')}), 29 numbers files read each time`);
});

for (const feed of ['polled', 'told']) {
  test(`click through all thirty (${feed}): each row shows its result in the same view, the picture changing and the camera, the bar's range, the colours and the surface view kept; Reset then gives the result shown its own range`, async (t) => {
    const first = ORDER[0];
    const { page, pane, errors } = await open(t, `${first.name}.cfd.glb`, { feed });
    const bar = pane.getByRole('group', { name: 'Pressure colour bar' });
    await bar.waitFor();
    // The view set as a person would: another scheme, the other surface view, a typed range, the camera turned.
    await choose(page, colours(pane), 'Seismic');
    await choose(page, surface(pane), 'As computed');
    await typeEnd(page, bar.getByRole('textbox', { name: 'Pressure low end' }), '-100');
    await typeEnd(page, bar.getByRole('textbox', { name: 'Pressure high end' }), '100');
    await page.evaluate(async () => {
      const { camera } = window.cadHarness.a.controller.readState();
      const turned = { ...camera, position: camera.position.map((value, axis) => value + [0.3, -0.2, 0.15][axis] * Math.max(1, Math.abs(value))) };
      await window.cadHarness.a.controller.setCamera(turned);
    });
    await page.waitForTimeout(300);
    const camera = (await state(page)).camera;
    const words = await barText(bar);
    assert.deepEqual(words, ['Pressure [Pa]', '−100', '100']);
    await pane.locator('[data-flat-panel-tab="tree"]').click();
    await rowsAre(page, 30);
    let before = await capture(page);
    const switches = [];
    for (const run of ORDER.slice(1)) {
      const name = `${run.name}.cfd.glb`;
      const pressed = Date.now();
      await row(pane, name).click();
      await showing(page, name);
      switches.push(Date.now() - pressed);
      // The shown file is the one pressed: the view's, the navbar's, the row marked current.
      assert.equal(await named(pane), name);
      await rowsAre(page, 30);
      assert.equal(await current(pane), name);
      // Model still open; the camera, the range, the colours and the surface view as they were.
      assert.equal(await pane.locator('[data-flat-panel-tab="tree"]').getAttribute('aria-selected'), 'true');
      sameCamera((await state(page)).camera, camera);
      const shownBar = pane.getByRole('group', { name: 'Pressure colour bar' });
      assert.deepEqual(await barText(shownBar), words);
      assert.equal(await colours(pane).getAttribute('aria-label'), 'Colours: Seismic');
      assert.equal(await surface(pane).getAttribute('aria-label'), 'Surface: As computed');
      // The picture is this result's: its own values over the same range.
      let now = await capture(page);
      for (let tries = 0; tries < 30 && differing(before, now) < 200; tries += 1) { await page.waitForTimeout(100); now = await capture(page); }
      assert.ok(differing(before, now) >= 200, `${name}: the picture changed (${differing(before, now)} pixels of ${now.width}x${now.height})`);
      before = now;
    }
    assert.equal(switches.length, 29);
    console.log(`# ${feed}: 29 switches, median ${median(switches)} ms, slowest ${Math.max(...switches)} ms`);
    // Reset, in Scene: the range of the result shown, its own data's.
    const last = ORDER.at(-1);
    await pane.locator('[data-flat-panel-tab="scene"]').click();
    const shownBar = pane.getByRole('group', { name: 'Pressure colour bar' });
    await shownBar.getByRole('button', { name: 'Reset the Pressure range' }).click();
    const [low, high] = await handleValues(shownBar);
    assert.ok(Math.abs(low - PRESSURE[0] * last.scale) < 1e-3 && Math.abs(high - PRESSURE[1] * last.scale) < 1e-3, `Reset to ${low}, ${high}`);
    assert.deepEqual(errors, []);
  });
}

test('a host that points the view at the result a moment after the press (the CAD app\'s show on the sync) gets the same view: the camera, the range, the colours, the surface view and Model, the keyboard on its row', async (t) => {
  const { page, pane, errors } = await open(t, `${ORDER[0].name}.cfd.glb`, { feed: 'told', follow: false });
  const bar = pane.getByRole('group', { name: 'Pressure colour bar' });
  await bar.waitFor();
  await choose(page, colours(pane), 'Viridis');
  await typeEnd(page, bar.getByRole('textbox', { name: 'Pressure low end' }), '-50');
  await page.evaluate(async () => {
    const { camera } = window.cadHarness.a.controller.readState();
    await window.cadHarness.a.controller.setCamera({ ...camera, position: camera.position.map((value) => value * 1.4) });
  });
  await page.waitForTimeout(300);
  const camera = (await state(page)).camera;
  const words = await barText(bar);
  await pane.locator('[data-flat-panel-tab="tree"]').click();
  await rowsAre(page, 30);
  const next = `${ORDER[3].name}.cfd.glb`;
  await row(pane, next).focus();
  await page.keyboard.press('Enter');
  // The host was asked to open it in place; until it says so, the view is the one it was.
  await page.waitForFunction((path) => window.cadHarness.opened.at(-1) === path, `/models/${next}`);
  await page.waitForTimeout(1000);
  assert.equal((await state(page)).path, `/models/${ORDER[0].name}.cfd.glb`);
  await page.evaluate((path) => window.cadHarness.show(path), `/models/${next}`);
  await showing(page, next);
  assert.equal(await named(pane), next);
  await rowsAre(page, 30);
  assert.equal(await current(pane), next);
  assert.equal(await pane.locator('[data-flat-panel-tab="tree"]').getAttribute('aria-selected'), 'true');
  sameCamera((await state(page)).camera, camera);
  assert.deepEqual(await barText(pane.getByRole('group', { name: 'Pressure colour bar' })), words);
  assert.equal(await colours(pane).getAttribute('aria-label'), 'Colours: Viridis');
  await page.waitForFunction((name) => document.activeElement?.closest('[data-cfd-result]')?.getAttribute('data-cfd-result') === name, next);
  assert.deepEqual(errors, []);
});

test('the rows walk by the tree\'s keys: Down and Up move along them, Enter shows the one there, and the next view gives the keyboard back to its row', async (t) => {
  const { page, pane, errors } = await open(t, `${ORDER[0].name}.cfd.glb`, { feed: 'told' });
  await pane.locator('[data-flat-panel-tab="tree"]').click();
  await rowsAre(page, 30);
  const focused = () => page.evaluate(() => document.activeElement?.closest('[data-cfd-result]')?.getAttribute('data-cfd-result') ?? null);
  await row(pane, `${ORDER[0].name}.cfd.glb`).focus();
  await page.keyboard.press('ArrowDown');
  assert.equal(await focused(), `${ORDER[1].name}.cfd.glb`);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowUp');
  assert.equal(await focused(), `${ORDER[1].name}.cfd.glb`);
  // Up from the first row leaves it where it is; End and Home go to the ends.
  await page.keyboard.press('End');
  assert.equal(await focused(), `${ORDER.at(-1).name}.cfd.glb`);
  await page.keyboard.press('Home');
  assert.equal(await focused(), `${ORDER[0].name}.cfd.glb`);
  await page.keyboard.press('ArrowUp');
  assert.equal(await focused(), `${ORDER[0].name}.cfd.glb`);
  // Enter on a row shows its result; the keyboard is back on its row in the next view, and walks on from there.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await showing(page, `${ORDER[1].name}.cfd.glb`);
  await page.waitForFunction((name) => document.activeElement?.closest('[data-cfd-result]')?.getAttribute('data-cfd-result') === name, `${ORDER[1].name}.cfd.glb`);
  assert.equal(await current(pane), `${ORDER[1].name}.cfd.glb`);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press(' ');
  await showing(page, `${ORDER[2].name}.cfd.glb`);
  assert.equal(await named(pane), `${ORDER[2].name}.cfd.glb`);
  assert.deepEqual(errors, []);
});

for (const feed of ['polled', 'told']) {
  test(`a result written beside the open one comes into the list, and one removed goes, with no reload (${feed})`, async (t) => {
    const { page, pane, errors, tell } = await open(t, `${ORDER[0].name}.cfd.glb`, { feed });
    await pane.locator('[data-flat-panel-tab="tree"]').click();
    await rowsAre(page, 30);
    // A new pair: its picture first, its numbers a moment later (no row until they are there).
    put('wing-45mps-2deg.cfd.glb', scaled(QUICK_LOOK, 3));
    await tell();
    await page.waitForTimeout(600);
    assert.equal((await rows(pane)).length, 30, 'a picture without its numbers is no row');
    put('wing-45mps-2deg.cfd.json', numbers('wing', 45, 2));
    await tell();
    await rowsAre(page, 31);
    const after = await rows(pane);
    assert.equal(after.indexOf('wing-45mps-2deg.cfd.glb'), after.indexOf('wing-40mps-6deg.cfd.glb') + 1);
    assert.ok(!requests.includes('wing-45mps-2deg.cfd.glb'), 'its picture is not fetched');
    // A pair removed.
    FILES.delete(`${ORDER[5].name}.cfd.glb`);
    FILES.delete(`${ORDER[5].name}.cfd.json`);
    await tell();
    await rowsAre(page, 30);
    assert.ok(!(await rows(pane)).includes(`${ORDER[5].name}.cfd.glb`));
    assert.deepEqual(errors, []);
  });
}

test('a result without its numbers has #9\'s Scene alone; a plain field result, a stress result and a plain part keep their panels, with no list of results', async (t) => {
  const lone = await open(t, 'lone.cfd.glb');
  await lone.pane.getByRole('group', { name: 'Pressure colour bar' }).waitFor();
  assert.deepEqual(await tabs(lone.pane), []);
  assert.equal(await lone.pane.locator('[data-flat-panel-section="scene"]').count(), 1);
  assert.equal(await lone.pane.locator('[data-cfd-results]').count(), 0);
  const plain = await open(t, 'fields.glb');
  await plain.pane.getByRole('group', { name: 'Pressure colour bar' }).waitFor();
  assert.deepEqual(await tabs(plain.pane), []);
  assert.equal(await plain.pane.locator('[data-cfd-results]').count(), 0);
  const stress = await open(t, 'stress.glb');
  await stress.pane.locator('[data-flat-panel-section]').first().waitFor();
  const sections = await stress.pane.locator('[data-flat-panel-section]').evaluateAll((all) => all.map((section) => section.getAttribute('data-flat-panel-section')));
  assert.ok(!sections.includes('tree') && (await stress.pane.locator('[data-cfd-results]').count()) === 0, `a stress result's panel: ${sections}`);
  // A plain part: Model, its node tree, as ever.
  const part = await open(t, 'part.glb');
  await part.pane.locator('[data-scene-node]').first().waitFor();
  assert.equal(await part.pane.locator('[data-flat-panel-section="tree"] [data-scene-node]').count() > 0, true);
  assert.equal(await part.pane.locator('[data-cfd-results]').count(), 0);
  // Nothing beside any of them was listed or read: no folder, no numbers.
  assert.ok(!requests.some((name) => name.endsWith('.cfd.json') || name === 'folder'), `requested: ${requests.filter((name) => name.endsWith('.json') || name === 'folder')}`);
  assert.deepEqual([...lone.errors, ...plain.errors, ...stress.errors, ...part.errors], []);
});

for (const scheme of ['dark', 'light']) {
  test(`at the panel's narrowest (${scheme}), every row of Model stays inside the panel`, async (t) => {
    const { page, pane, errors } = await open(t, `${ORDER[0].name}.cfd.glb`, { scheme });
    await pane.locator('[data-flat-panel-tab="tree"]').click();
    await rowsAre(page, 30);
    const grip = pane.locator('[data-flat-panel-grip]');
    await grip.focus();
    await page.keyboard.press('Home');
    await page.waitForFunction(() => Number(document.querySelector('[data-testid="one"] [data-flat-panel-grip]')?.getAttribute('aria-valuenow')) === 200);
    const past = await pane.locator('[data-cfd-results]').evaluate((list) => {
      const panel = list.closest('[data-flat-panel]').getBoundingClientRect();
      const out = [];
      for (const element of list.querySelectorAll('*')) {
        const box = element.getBoundingClientRect();
        if (box.width && (box.right > panel.right + 0.5 || box.left < panel.left - 0.5)) out.push(`${element.tagName}.${element.className}`);
      }
      // Nothing that scrolls sideways, from the list up to the panel: the rows' hang past the list is the kit's own.
      let scrolls = false;
      for (let element = list; element && element !== list.closest('[data-flat-panel]').parentElement; element = element.parentElement) {
        if (/auto|scroll/.test(getComputedStyle(element).overflowX) && element.scrollWidth > element.clientWidth) scrolls = true;
      }
      return { out, scrolls };
    });
    assert.deepEqual(past, { out: [], scrolls: false });
    // Each row's words are cut with an ellipsis, never wrapped: two lines a row.
    const heights = await pane.locator('[data-cfd-result]').evaluateAll((all) => [...new Set(all.map((element) => Math.round(element.getBoundingClientRect().height)))]);
    assert.equal(heights.length, 1, `one row height: ${heights}`);
    const long = await pane.locator('[data-cfd-result="wing-40mps-6deg.cfd.glb"] button > span > span:last-child').evaluate((line) =>
      ({ cut: line.scrollWidth > line.clientWidth, overflow: getComputedStyle(line).textOverflow, text: line.textContent }));
    assert.deepEqual({ cut: long.cut, overflow: long.overflow }, { cut: true, overflow: 'ellipsis' }, long.text);
    // Scrolled to its end, the list still says which part its rows were run on: the wing's heading, held at its top.
    await pane.locator('[data-cfd-result="wing-40mps-6deg.cfd.glb"]').scrollIntoViewIfNeeded();
    const held = await pane.locator('[data-cfd-results-part="wing.step"] [data-tree-heading]').evaluate((heading) => {
      const box = heading.getBoundingClientRect();
      const there = document.elementFromPoint(box.left + 4, box.top + box.height / 2);
      return { inside: heading.contains(there), top: Math.round(box.top) };
    });
    assert.equal(held.inside, true, `the wing's heading is drawn over its rows at ${held.top}`);
    assert.deepEqual(errors, []);
  });
}

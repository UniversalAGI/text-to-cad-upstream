import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, normalize } from 'node:path';
import { buildHarness } from '../harness/bundle.mjs';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';

// A simulation result's docked column end to end in a real browser (`cfdResults.js`, `useCfdResults.js`,
// `CfdResultsSection.jsx`, Studio's dock, the GLB renderer's `continues`): a folder of thirty results as CADx writes them,
// each its picture `<name>.cfd.glb` (a field result: the quick look of `surface-fields.result.glb`, its fields scaled for
// each run so each draws its own colours) and its numbers `<name>.cfd.json` beside it, run on two parts at several
// conditions. Runs lists them grouped by part and ordered by their conditions, the open one's numbers under it in
// Results; a row pressed shows its result in the same view, in place: the view, its dock and its canvas stay mounted, the old picture drawn until the next one is in, the row
// marked at once, the camera, the field, the colours, the surface view and the bar's range as they were; the rows walk
// by the tree's keys; a result written or removed comes and goes on its own; no other picture is fetched before its row
// is pressed. Both ways a view is told of its folder are driven: polled, as the web viewer's client reads it, and told,
// as the CAD app's views are by their sync (`client.applyFolder`), each with a host that shows the file a row opens in
// place (`?follow=1`: the web viewer's page moving to it, the CAD app's tab told to show it).
const FIXTURES = new URL('./__tests__/', import.meta.url);
const QUICK_LOOK = readFileSync(new URL('surface-fields.result.glb', FIXTURES));
// A plain part: core's two-node GLB.
const PLAIN = readFileSync(join(dirname(createRequire(import.meta.url).resolve('@cad/core/lib/render/glbMeshData.js')), 'fixtures', 'pair.glb'));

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
// A result's numbers as CADx writes them; the wing's fastest, steepest run has a finding longer than a line of the dock.
const LONG = 'The flow stays attached over the whole span and the wake steady downstream';
const lift = (velocity, angle) => Number((velocity * velocity * 0.02 * (angle + 1)).toFixed(1));
const numbers = (part, velocity, angle) => Buffer.from(JSON.stringify({
  generator: 'CADx simulation result', analysis: 'aerodynamics', document: `assemblies/${part}.step`,
  findings: part === 'wing' && velocity === 40 && angle === 6 ? [{ severity: 'info', code: 'flow', message: LONG }] : [],
  verdict: { headline: `Lift ${lift(velocity, angle)} N` },
  measurements: { outputs: [{ name: 'Lift', value: lift(velocity, angle), units: 'N' }],
    conditions: [{ name: 'Velocity', value: velocity, units: 'm/s' }, { name: 'Angle of attack', value: angle, units: 'deg' }],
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
// Runs' order: by part ("tail" before "wing"), then by speed, then by angle.
const ORDER = [...RUNS].sort((a, b) => a.part.localeCompare(b.part) || a.velocity - b.velocity || a.angle - b.angle);

// The folder the fixture server serves: each file by name, with when it was written.
const FILES = new Map();
// Pictures the server holds back until the spec lets them go (`hold`), and what became of each picture asked for:
// `sent` in full, or `dropped`, the page letting go of it before it came.
const HOLDS = new Map();
const pictures = { sent: [], dropped: [] };
// Numbers files whose next read the server fails, as a host refusing a request or a dropped connection would: once each.
const REFUSE = new Set();
function hold(name) {
  let release;
  HOLDS.set(name, new Promise((resolve) => { release = resolve; }));
  return () => { HOLDS.delete(name); release(); };
}
const put = (name, bytes) => FILES.set(name, { bytes, mtime: Date.now() + FILES.size });
function reset() {
  FILES.clear();
  HOLDS.clear();
  REFUSE.clear();
  pictures.sent.length = 0; pictures.dropped.length = 0;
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
// The harness as the apps load it (`split`): the results viewer (`feaView.js`) and every other module imported lazily
// its own file, fetched when imported, so a spec can hold it back as a picture is held (`hold`).
let harness;
before(async () => {
  harness = await mkdtemp(join(tmpdir(), 'cfd-results-harness-'));
  await buildHarness(harness, { split: true });
  const css = await readFile(new URL('../../../dist/styles.css', import.meta.url));
  server = createServer((request, response) => {
    const url = new URL(request.url, 'http://test');
    const root = url.pathname.split('/')[1];
    // A file by its name; a script by its module's, less the hash in its file's (`feaView.js`).
    const name = decodeURIComponent(url.pathname.split('/').pop()).replace(/-[A-Z0-9]{8}\.js$/, '.js');
    requests.push(name);
    const script = url.pathname.endsWith('.js') ? join(harness, normalize(decodeURIComponent(url.pathname))) : null;
    if (script?.startsWith(`${harness}/`) && existsSync(script)) {
      Promise.resolve(HOLDS.get(name)).then(() => { response.setHeader('Content-Type', 'text/javascript'); response.end(readFileSync(script)); });
    } else if (url.pathname === '/styles.css') { response.setHeader('Content-Type', 'text/css'); response.end(css); }
    else if (url.pathname.endsWith('/api/v1/documents') && request.method === 'GET') {
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ documents: [...FILES].filter(([file]) => file.endsWith('.glb')).map(([file, { bytes, mtime }]) => (
        { kind: 'glb', file: `/models/${file}`, url: `/${file}`, hash: `${root}-${file}-${mtime}`, bytes: bytes.length })).map(entry => ({ entry, revision: entry.hash })) }));
    } else if (url.pathname.endsWith('/api/v1/server')) {
      response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify({ backend: 'cadgen' }));
    } else if (url.pathname.endsWith('/api/v1/local/folder')) {
      response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify(listing()));
    } else if (FILES.has(name) && name.endsWith('.glb')) {
      response.on('close', () => (response.writableFinished ? pictures.sent : pictures.dropped).push(name));
      Promise.resolve(HOLDS.get(name)).then(() => {
        if (response.destroyed || !FILES.has(name)) return;
        response.setHeader('Content-Type', 'model/gltf-binary'); response.end(FILES.get(name).bytes);
      });
    } else if (REFUSE.delete(name)) {
      response.statusCode = 503; response.end();
    } else if (FILES.has(name)) {
      response.setHeader('Content-Type', 'application/json'); response.end(FILES.get(name).bytes);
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
  if (harness) await rm(harness, { recursive: true, force: true });
});

// The two ways a view hears of its folder: `polled`, the web viewer's (its client reads it every so often); `told`, the
// CAD app's (its sync carries the listing, which the page hands the client as `ModelView` does).
const FEEDS = { polled: '&poll=150', told: '' };
// `follow`: whether the host shows the file a row opens at once (the web viewer), or leaves it to the spec, which
// points the view at it a moment later as the CAD app does (`cadHarness.show`, its show on the view's sync).
// `opening`: what the spec does while the file opens, before its picture is drawn (`prepare`: what it does first);
// `opened`: what says it has (its picture drawn, or for one that fails, its alert).
const drawn = pane => pane.locator('[aria-busy="false"] > div > canvas').first().waitFor();
async function open(t, file, { feed = 'polled', width = 1200, scheme = 'dark', told = true, follow = true, prepare = null, opening = null, opened = drawn } = {}) {
  reset();
  prepare?.();
  requests.length = 0;
  const page = await browser.newPage({ viewport: { width, height: 640 }, deviceScaleFactor: 1 });
  t.after(() => page.close());
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => { window.Worker = undefined; });
  await page.goto(`http://127.0.0.1:${server.address().port}/?file=${file}&follow=${follow ? 1 : 0}&scheme=${scheme}&background=${scheme}&width=${width}${FEEDS[feed]}`);
  const pane = page.getByTestId('one');
  await opening?.(pane);
  await opened(pane);
  const tell = () => page.evaluate((listed) => window.cadHarness.a.client.applyFolder('/models', listed), listing());
  if (feed === 'told' && told) await tell();
  return { page, errors, pane, tell: feed === 'told' ? tell : async () => {} };
}

// The panel's tabs, by id, in order; Runs' rows, by file, and its parts' headings; Results' rows, as they read.
const tabs = pane => pane.locator('[data-flat-panel-tab]').evaluateAll((all) => all.map((tab) => tab.getAttribute('data-flat-panel-tab')));
const measures = pane => pane.locator('[data-tool-panel-id="results"] [data-cfd-measure]').evaluateAll((all) => all.map((row) =>
  [...row.lastElementChild.children].map((label) => label.textContent).join(' ')));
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
async function typeEnd(page, input, value) {
  await input.click();
  await input.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A');
  await input.type(value);
  await input.press('Enter');
}
// The bar's settings, the kit's settings card opened from the gear on the card, `act` done in it, closed after.
async function inSettings(page, pane, act) {
  await pane.locator('[data-colour-bar] [data-fea-settings]').click();
  const card = page.locator('[data-colour-settings]');
  await act(card);
  await page.keyboard.press('Escape');
  await card.waitFor({ state: 'detached' });
}
// A colour setting chosen there: its row's dropdown (by the row's id), then its option by its value.
const OPTION = Object.freeze({ 'colour-map': 'data-colour-map-option', surface: 'data-surface-view-option' });
const choose = (page, pane, id, value) => inSettings(page, pane, async (card) => {
  await card.locator(`[data-settings-select="${id}"]`).click();
  await page.getByRole('menu').locator(`[${OPTION[id]}="${value}"]`).click();
});
// The settings' Reset, at the card's foot.
const resetRange = (page, pane) => inSettings(page, pane, (card) => card.locator('[data-fea-range-reset]').click());
// The colour map and the surface view the bar says the part is drawn in.
const drawnIn = pane => pane.locator('[data-colour-bar]').evaluate((bar) => [bar.getAttribute('data-colour-map'), bar.getAttribute('data-surface-view')]);
// The docked column, Studio's (`studioWorkspace.jsx`), headed Runs, in the view's panel's place.
const dock = pane => pane.getByRole('complementary', { name: 'Runs' });
// Two cameras the same, to a hair (a camera is numbers: a position, a target, an up and a lens).
function sameCamera(a, b, path = 'camera') {
  if (typeof a === 'number' && typeof b === 'number') { assert.ok(Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a)), `${path}: ${a} vs ${b}`); return; }
  if (a && b && typeof a === 'object') { for (const key of Object.keys(a)) if (key !== 'modelKey') sameCamera(a[key], b[key], `${path}.${key}`); return; }
  assert.deepEqual(a, b, path);
}
const median = values => [...values].sort((x, y) => x - y)[Math.floor(values.length / 2)];

// Every frame from here on, what the person sees while rows are pressed (`window.__switches`): the opening indicator,
// placeholder rows, an alert or a cover over the viewport, each a fault, as is the docked column, the list or the
// canvas being any other node than the ones there now (one unmounted and mounted again), the canvas hidden or
// blank (its picture, drawn small, with under a third of the model's pixels it has now: the model gone from it), or,
// from the frame after a press (a click, Enter or Space on a row), any row but the pressed one marked. The update status
// is noted: when it came after the latest press (from none), and on how many frames.
async function watchSwitches(page) {
  await page.evaluate(() => {
    const pane = document.querySelector('[data-testid="one"]');
    const dock = pane.querySelector('[data-cad-dock="navigator"]');
    const list = pane.querySelector('[data-cfd-results]');
    const canvas = pane.querySelector('[aria-busy] > div > canvas');
    // The canvas drawn small, and its pixels that are not the backdrop's (its corner's): the model's.
    const probe = document.createElement('canvas');
    probe.width = 64; probe.height = 40;
    const ink = probe.getContext('2d', { willReadFrequently: true });
    const drawn = () => {
      ink.drawImage(canvas, 0, 0, probe.width, probe.height);
      const { data } = ink.getImageData(0, 0, probe.width, probe.height);
      let count = 0;
      for (let at = 0; at < data.length; at += 4) if (Math.abs(data[at] - data[0]) + Math.abs(data[at + 1] - data[1]) + Math.abs(data[at + 2] - data[2]) > 30) count += 1;
      return count;
    };
    const log = { frames: 0, faults: [], press: null, status: false, statusFrames: 0, drawn: drawn(), least: Infinity };
    const fault = (what) => { if (log.faults.length < 40) log.faults.push(`frame ${log.frames}: ${what}`); };
    const pressed = (event) => {
      const row = event.target.closest?.('[data-cfd-result]');
      if (row && (event.type === 'click' || event.key === 'Enter' || event.key === ' ')) {
        log.press = { name: row.getAttribute('data-cfd-result'), frame: log.frames, at: performance.now(), status: null };
      }
    };
    list.addEventListener('click', pressed, true);
    list.addEventListener('keydown', pressed, true);
    const sample = () => {
      log.frames += 1;
      if (pane.querySelector('[data-viewer-loading]')) fault('the opening indicator');
      if (pane.querySelector('[data-tree-rows-loading], [data-tree-row-placeholder]')) fault('placeholder rows');
      if (pane.querySelector('[role="alert"]')) fault('an alert');
      if (pane.querySelector('[data-viewer-transition]')) fault('a cover over the viewport');
      if (!dock?.isConnected || pane.querySelector('[data-cad-dock="navigator"]') !== dock) fault('the dock was mounted again');
      if (!list.isConnected || pane.querySelector('[data-cfd-results]') !== list) fault('the list was mounted again');
      if (!canvas.isConnected || pane.querySelector('[aria-busy] > div > canvas') !== canvas) fault('the canvas was mounted again');
      else {
        const count = drawn();
        log.least = Math.min(log.least, count);
        if (count < log.drawn / 3) fault(`the canvas blank (${count} of the model's ${log.drawn} pixels)`);
        const box = canvas.getBoundingClientRect();
        const style = getComputedStyle(canvas);
        if (box.width < 100 || box.height < 100 || style.visibility !== 'visible' || Number(style.opacity) < 1) fault('the canvas hidden');
      }
      if (log.press && log.frames > log.press.frame) {
        const marked = pane.querySelector('[data-cfd-result-current]')?.getAttribute('data-cfd-result');
        if (marked !== log.press.name) fault(`${marked} marked, ${log.press.name} pressed`);
      }
      const status = Boolean(pane.querySelector('[data-view-update-status]'));
      if (status) log.statusFrames += 1;
      if (status && !log.status && log.press && log.press.status === null) log.press.status = performance.now() - log.press.at;
      log.status = status;
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
    window.__switches = log;
  });
}
const switches = page => page.evaluate(() => structuredClone(window.__switches));

test('thirty results across two parts: Studio\'s docked column, Runs, lists every one, grouped by part and ordered by their conditions, one line each, the open one\'s numbers under it in Results; only the open picture is fetched', async (t) => {
  const first = ORDER[0];
  const { page, pane, errors } = await open(t, `${first.name}.cfd.glb`);
  // No view's panel: the dock stands in for it, headed Runs.
  assert.deepEqual(await tabs(pane), []);
  assert.equal(await pane.locator('[data-flat-panel]').count(), 0);
  assert.equal(await dock(pane).locator(':scope > button').innerText(), 'Runs');
  await rowsAre(page, 30);
  assert.deepEqual(await rows(pane), ORDER.map((run) => `${run.name}.cfd.glb`));
  assert.deepEqual(await headings(pane), ['tail.step', 'wing.step']);
  assert.equal(await current(pane), `${first.name}.cfd.glb`);
  // One line: the conditions.
  const wing = ORDER.find((run) => run.part === 'wing' && run.velocity === 20 && run.angle === 4);
  assert.equal(await pane.locator(`[data-cfd-result="${wing.name}.cfd.glb"]`).innerText(), '20 m/s · 4 deg');
  // The open one is the row marked current, and says so; its numbers are Results, docked under Runs: what it measured
  // under the file's word for its analysis, then its conditions, each its name and its value.
  assert.equal(await row(pane, `${first.name}.cfd.glb`).getAttribute('aria-current'), 'true');
  const results = dock(pane).locator('[data-tool-panel-id="results"]');
  assert.equal(await results.locator('[data-tool-panel-heading]').innerText(), 'Results');
  assert.deepEqual(await results.locator('[data-settings-section] h2').evaluateAll((all) => all.map((heading) => heading.textContent)), ['aerodynamics', 'Conditions']);
  assert.deepEqual(await measures(pane), [`Lift ${lift(first.velocity, first.angle)} N`, `Velocity ${first.velocity} m/s`, `Angle of attack ${first.angle} deg`]);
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
  // Results reads the run now open.
  assert.deepEqual((await measures(pane)).slice(1), [`Velocity ${next.velocity} m/s`, `Angle of attack ${next.angle} deg`]);
  assert.deepEqual(errors, []);
});

test('the time to list thirty: from the sync\'s word of the folder to every row drawn, each one\'s numbers read', async (t) => {
  const times = [];
  for (let round = 0; round < 5; round += 1) {
    const { page, pane, errors } = await open(t, `${ORDER[0].name}.cfd.glb`, { feed: 'told', told: false });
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
  test(`thirty presses and five arrow moves (${feed}): each shows its result in place, never an opening screen, the panel and the canvas the same nodes throughout, the row marked at once, the picture changing and the camera, the bar's range, the colours and the surface view kept; Reset then gives the result shown its own range`, async (t) => {
    const first = ORDER[0];
    const { page, pane, errors } = await open(t, `${first.name}.cfd.glb`, { feed });
    const bar = pane.getByRole('group', { name: 'Pressure colour bar' });
    await bar.waitFor();
    // The view set as a person would: another scheme, the other surface view, a typed range, the camera turned.
    await choose(page, pane, 'colour-map', 'seismic');
    await choose(page, pane, 'surface', 'computed');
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
    assert.deepEqual(words, ['Pressure', '−100', '100']);
    await rowsAre(page, 30);
    await watchSwitches(page);
    let before = await capture(page);
    const times = [];
    async function shown(name, pressed) {
      await showing(page, name);
      times.push(Date.now() - pressed);
      // The shown file is the one pressed: the view's, the navbar's, the row marked current.
      assert.equal(await named(pane), name);
      assert.equal(await current(pane), name);
      // Runs still docked; the camera, the range, the colours and the surface view as they were.
      assert.equal(await dock(pane).isVisible(), true);
      sameCamera((await state(page)).camera, camera);
      assert.deepEqual(await barText(pane.getByRole('group', { name: 'Pressure colour bar' })), words);
      assert.deepEqual(await drawnIn(pane), ['seismic', 'computed']);
      // The picture is this result's: its own values over the same range.
      let now = await capture(page);
      for (let tries = 0; tries < 30 && differing(before, now) < 200; tries += 1) { await page.waitForTimeout(100); now = await capture(page); }
      assert.ok(differing(before, now) >= 200, `${name}: the picture changed (${differing(before, now)} pixels of ${now.width}x${now.height})`);
      before = now;
    }
    // Thirty presses: down the list to its end, then the first again.
    for (const run of [...ORDER.slice(1), first]) {
      const name = `${run.name}.cfd.glb`;
      const pressed = Date.now();
      await row(pane, name).click();
      await shown(name, pressed);
    }
    // Five arrow moves from there, each a step down and Enter: the keyboard never left its row.
    for (const run of ORDER.slice(1, 6)) {
      await page.keyboard.press('ArrowDown');
      const pressed = Date.now();
      await page.keyboard.press('Enter');
      await shown(`${run.name}.cfd.glb`, pressed);
    }
    assert.equal(times.length, 35);
    const log = await switches(page);
    assert.deepEqual(log.faults, []);
    assert.ok(log.frames > 35 && log.drawn > 200, `sampled ${log.frames} frames, the model ${log.drawn} pixels of the probe's`);
    console.log(`# ${feed}: 35 switches, median ${median(times)} ms, slowest ${Math.max(...times)} ms; ${log.frames} frames sampled, none faulted (the model never under ${log.least} of its ${log.drawn} probe pixels); update status on ${log.statusFrames}`);
    // Reset: the range the result shown opens over, its own, the typed one let go.
    await resetRange(page, pane);
    assert.notDeepEqual(await barText(pane.getByRole('group', { name: 'Pressure colour bar' })), words);
    assert.deepEqual(errors, []);
  });
}

test('the bar\'s range across a switch: one nobody set is each result\'s own; one typed goes with every result until Reset, after which the next opens on its own', async (t) => {
  const [a, b, c] = ORDER.slice(0, 3).map((run) => `${run.name}.cfd.glb`);
  // Each result's own range, as it opens alone.
  const own = {};
  for (const name of [b, c]) {
    const alone = await open(t, name, { feed: 'told' });
    const bar = alone.pane.getByRole('group', { name: 'Pressure colour bar' });
    await bar.waitFor();
    own[name] = await barText(bar);
    await alone.page.close();
  }
  assert.notDeepEqual(own[b], own[c]);
  const { page, pane, errors } = await open(t, a, { feed: 'told' });
  const bar = () => pane.getByRole('group', { name: 'Pressure colour bar' });
  await bar().waitFor();
  await rowsAre(page, 30);
  // Nobody set it: the next result opens on its own range.
  await row(pane, b).click();
  await showing(page, b);
  assert.deepEqual(await barText(bar()), own[b]);
  // Typed: the next result is drawn over it.
  await typeEnd(page, bar().getByRole('textbox', { name: 'Pressure low end' }), '-50');
  await typeEnd(page, bar().getByRole('textbox', { name: 'Pressure high end' }), '60');
  await row(pane, c).click();
  await showing(page, c);
  assert.deepEqual(await barText(bar()), ['Pressure', '\u221250', '60']);
  // Reset: the range the shown result opens over, its own, and the carry ends: the next opens on its own range.
  await resetRange(page, pane);
  assert.deepEqual(await barText(bar()), own[c]);
  await row(pane, b).click();
  await showing(page, b);
  assert.deepEqual(await barText(bar()), own[b]);
  assert.deepEqual(errors, []);
});

test('a picture slow to come: the old one stays drawn under the same camera, the row marked at once, the small update status after 150 ms, and the next picture in its place once it is in', async (t) => {
  const { page, pane, errors } = await open(t, `${ORDER[0].name}.cfd.glb`, { feed: 'told' });
  await rowsAre(page, 30);
  await watchSwitches(page);
  const camera = (await state(page)).camera;
  // The canvas as the page shows it, from the screen: what the view has drawn there, loading or not.
  const canvas = pane.locator('[aria-busy] > div > canvas');
  const seen = async () => PNG.sync.read(await canvas.screenshot());
  const before = await seen();
  const next = `${ORDER[1].name}.cfd.glb`;
  const release = hold(next);
  await pane.locator('[data-view-update-status]').waitFor({ state: 'detached' });
  await row(pane, next).click();
  await pane.locator('[data-view-update-status]').waitFor();
  const held = await switches(page);
  assert.ok(held.press.status >= 140 && held.press.status < 1000, `the update status came ${Math.round(held.press.status)} ms after the press`);
  assert.match(await pane.locator('[data-view-update-status]').innerText(), /Updating model/);
  // Held a second: the old picture as it was, under the same camera, the pressed row marked.
  await page.waitForTimeout(1000);
  // Every pixel as it was, but where the status is drawn over the canvas.
  const [box, status] = await Promise.all([canvas.boundingBox(), pane.locator('[data-view-update-status]').boundingBox()]);
  const mid = await seen();
  for (let y = Math.floor(status.y - box.y); y < Math.ceil(status.y - box.y + status.height); y += 1) {
    for (let x = Math.floor(status.x - box.x); x < Math.ceil(status.x - box.x + status.width); x += 1) {
      const at = (y * mid.width + x) * 4;
      if (at >= 0 && at < mid.data.length) for (let channel = 0; channel < 4; channel += 1) mid.data[at + channel] = before.data[at + channel];
    }
  }
  assert.ok(differing(before, mid) < 50, `the old picture is still drawn (${differing(before, mid)} pixels differ)`);
  sameCamera((await state(page)).camera, camera);
  assert.equal(await current(pane), next);
  assert.equal(await pane.getByRole('alert').count(), 0);
  // The view is on the next file, still loading it: its live state says so.
  assert.deepEqual(await page.evaluate(() => { const { resource, loading } = window.cadHarness.a.controller.readState(); return { path: resource.path, loading }; }),
    { path: `/models/${next}`, loading: true });
  release();
  await showing(page, next);
  await pane.locator('[data-view-update-status]').waitFor({ state: 'detached' });
  assert.ok(differing(before, await seen()) >= 200, 'the next picture took its place');
  sameCamera((await state(page)).camera, camera);
  assert.deepEqual((await switches(page)).faults, []);
  assert.deepEqual(errors, []);
});

test('rows pressed faster than their pictures come: the last press wins, each marked as it is pressed, and the pictures it passed over are let go before they come', async (t) => {
  const { page, pane, errors } = await open(t, `${ORDER[0].name}.cfd.glb`, { feed: 'told' });
  await rowsAre(page, 30);
  await watchSwitches(page);
  const passed = ORDER.slice(1, 4).map((run) => `${run.name}.cfd.glb`);
  const releases = passed.map(hold);
  t.after(() => releases.forEach((release) => release()));
  const last = `${ORDER[4].name}.cfd.glb`;
  for (const name of [...passed, last]) {
    await row(pane, name).click();
    await page.waitForTimeout(60);
  }
  await showing(page, last);
  assert.equal(await current(pane), last);
  assert.equal(await named(pane), last);
  // Every picture passed over and asked for was dropped by the page, never sent in full.
  await page.waitForTimeout(300);
  assert.deepEqual(pictures.sent.filter((name) => passed.includes(name)), []);
  assert.ok(pictures.dropped.every((name) => passed.includes(name)), `dropped: ${pictures.dropped}`);
  assert.deepEqual((await switches(page)).faults, []);
  assert.deepEqual(errors, []);
});

// A first open, its numbers (a few hundred bytes) read before the results viewer (its own file, `feaView.js`, which the
// CAD app inflates when it is first imported) or before its picture (megabytes in the CAD app): either way, the opening
// screen and nothing else until the picture is in, never an alert.
for (const [late, held] of [['the results viewer', 'feaView.js'], ['its picture', `${ORDER[0].name}.cfd.glb`]]) {
  test(`the first open, ${late} in a second after its numbers: the opening screen with no alert, then the picture and Runs with every row`, async (t) => {
    const first = `${ORDER[0].name}.cfd.glb`;
    let release;
    t.after(() => release?.());
    const { page, pane, errors } = await open(t, first, {
      prepare: () => { release = hold(held); },
      opening: async (shown) => {
        await shown.locator('[data-viewer-loading]').waitFor();
        for (const until = Date.now() + 10000; !requests.includes(`${ORDER[0].name}.cfd.json`) || !requests.includes(held);) {
          assert.ok(Date.now() < until, `its numbers and ${held} asked for (asked: ${[...new Set(requests)]})`);
          await shown.page().waitForTimeout(20);
        }
        await shown.page().waitForTimeout(1000);
        // Its numbers in a second ago, the one held still out: the opening screen, as it was.
        await shown.locator('[data-viewer-loading]').waitFor();
        assert.equal(await shown.getByRole('alert').count(), 0);
        assert.equal(await shown.getByText('Could not display that file').count(), 0);
        release();
      },
    });
    await pane.locator('[data-viewer-loading]').waitFor({ state: 'detached' });
    assert.equal(await pane.getByRole('alert').count(), 0);
    assert.deepEqual(await tabs(pane), []);
    await rowsAre(page, 30);
    assert.deepEqual(await rows(pane), ORDER.map((run) => `${run.name}.cfd.glb`));
    assert.equal(await current(pane), first);
    assert.deepEqual(errors, []);
  });
}

test('the first open of a result whose picture does not load: the kit\'s alert with Runs beside it, every row there and its own marked, and a press on another row shows that one', async (t) => {
  const broken = `${ORDER[0].name}.cfd.glb`;
  const { page, pane, errors } = await open(t, broken, {
    prepare: () => { FILES.get(broken).bytes = Buffer.from('not a GLB at all'); },
    opened: (shown) => shown.getByRole('alert').waitFor(),
  });
  const alert = pane.getByRole('alert');
  assert.match(await alert.innerText(), /Couldn’t load the model/);
  await rowsAre(page, 30);
  assert.deepEqual(await rows(pane), ORDER.map((run) => `${run.name}.cfd.glb`));
  assert.equal(await current(pane), broken);
  // The dock stands beside the alert, its numbers under it: they are the file beside the picture, not the picture.
  assert.equal(await dock(pane).isVisible(), true);
  assert.equal((await measures(pane)).length, 3);
  const next = `${ORDER[1].name}.cfd.glb`;
  await row(pane, next).click();
  await showing(page, next);
  await alert.waitFor({ state: 'detached' });
  assert.equal(await named(pane), next);
  assert.equal(await current(pane), next);
  assert.deepEqual(errors, []);
});

test('a result whose picture does not load: the kit\'s alert, Runs still beside it, and a press on another row shows that one', async (t) => {
  const { page, pane, errors } = await open(t, `${ORDER[0].name}.cfd.glb`, { feed: 'told' });
  await rowsAre(page, 30);
  const broken = `${ORDER[2].name}.cfd.glb`;
  FILES.get(broken).bytes = Buffer.from('not a GLB at all');
  await row(pane, broken).click();
  const alert = pane.getByRole('alert');
  await alert.waitFor();
  assert.match(await alert.innerText(), /Couldn’t load the model/);
  assert.equal(await current(pane), broken);
  assert.deepEqual(await rows(pane), ORDER.map((run) => `${run.name}.cfd.glb`));
  const next = `${ORDER[3].name}.cfd.glb`;
  await row(pane, next).click();
  await showing(page, next);
  await alert.waitFor({ state: 'detached' });
  assert.equal(await named(pane), next);
  assert.equal(await current(pane), next);
  assert.deepEqual(errors, []);
});

test('a host that points the view at the result a moment after the press (the CAD app\'s show on the sync) gets the same in-place switch: the row marked at once, the view as it was until the show, then the camera, the range, the colours, the surface view and Runs kept, the keyboard on its row', async (t) => {
  const { page, pane, errors } = await open(t, `${ORDER[0].name}.cfd.glb`, { feed: 'told', follow: false });
  const bar = pane.getByRole('group', { name: 'Pressure colour bar' });
  await bar.waitFor();
  await choose(page, pane, 'colour-map', 'viridis');
  await typeEnd(page, bar.getByRole('textbox', { name: 'Pressure low end' }), '-50');
  await page.evaluate(async () => {
    const { camera } = window.cadHarness.a.controller.readState();
    await window.cadHarness.a.controller.setCamera({ ...camera, position: camera.position.map((value) => value * 1.4) });
  });
  await page.waitForTimeout(300);
  const camera = (await state(page)).camera;
  const words = await barText(bar);
  await rowsAre(page, 30);
  await watchSwitches(page);
  const next = `${ORDER[3].name}.cfd.glb`;
  await row(pane, next).focus();
  await page.keyboard.press('Enter');
  // The host was asked to open it in place; until it says so, the view is the one it was.
  await page.waitForFunction((path) => window.cadHarness.opened.at(-1) === path, `/models/${next}`);
  await page.waitForTimeout(1000);
  assert.equal((await state(page)).path, `/models/${ORDER[0].name}.cfd.glb`);
  assert.equal(await current(pane), next);
  await page.evaluate((path) => window.cadHarness.show(path), `/models/${next}`);
  await showing(page, next);
  assert.equal(await named(pane), next);
  await rowsAre(page, 30);
  assert.equal(await current(pane), next);
  assert.equal(await dock(pane).isVisible(), true);
  sameCamera((await state(page)).camera, camera);
  assert.deepEqual(await barText(pane.getByRole('group', { name: 'Pressure colour bar' })), words);
  assert.equal((await drawnIn(pane))[0], 'viridis');
  assert.equal(await page.evaluate(() => document.activeElement?.closest('[data-cfd-result]')?.getAttribute('data-cfd-result')), next);
  assert.deepEqual((await switches(page)).faults, []);
  assert.deepEqual(errors, []);
});

test('the rows walk by the tree\'s keys: Down and Up move along them, Enter shows the one there, and the keyboard stays on its row through the switch', async (t) => {
  const { page, pane, errors } = await open(t, `${ORDER[0].name}.cfd.glb`, { feed: 'told' });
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
  // Enter on a row shows its result; the keyboard stays on its row, and walks on from there.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await showing(page, `${ORDER[1].name}.cfd.glb`);
  assert.equal(await focused(), `${ORDER[1].name}.cfd.glb`);
  assert.equal(await current(pane), `${ORDER[1].name}.cfd.glb`);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press(' ');
  await showing(page, `${ORDER[2].name}.cfd.glb`);
  assert.equal(await named(pane), `${ORDER[2].name}.cfd.glb`);
  assert.deepEqual(errors, []);
});

test('a hundred results: every one a row, under its part, in the one order', async (t) => {
  const { page, pane, errors, tell } = await open(t, `${ORDER[0].name}.cfd.glb`, { feed: 'told' });
  await rowsAre(page, 30);
  // Seventy more, written at once: thirty-five of each part, at speeds the thirty's lie between.
  const more = Array.from({ length: 70 }, (_, at) => ({ part: at % 2 ? 'wing' : 'tail', velocity: 6 + Math.floor(at / 2), angle: 1 }))
    .map((run) => ({ ...run, name: `${run.part}-${run.velocity}mps-${run.angle}deg` }));
  for (const run of more) { put(`${run.name}.cfd.glb`, scaled(QUICK_LOOK, 1)); put(`${run.name}.cfd.json`, numbers(run.part, run.velocity, run.angle)); }
  await tell();
  await rowsAre(page, 100);
  const all = [...RUNS, ...more].sort((a, b) => a.part.localeCompare(b.part) || a.velocity - b.velocity || a.angle - b.angle);
  assert.deepEqual(await rows(pane), all.map((run) => `${run.name}.cfd.glb`));
  assert.deepEqual(await headings(pane), ['tail.step', 'wing.step']);
  assert.deepEqual(await pane.locator('[data-cfd-results-part] [data-tree-heading]').evaluateAll((all) => all.map((heading) => heading.textContent)), ['tail.step45', 'wing.step55']);
  assert.deepEqual(errors, []);
});

test('a result whose numbers could not be read is a row by its name, and read again with the folder\'s next listing: its row then in its place', async (t) => {
  const refused = ORDER.filter((_, at) => at % 7 === 3).map((run) => `${run.name}.cfd.json`);
  const { page, pane, errors, tell } = await open(t, `${ORDER[0].name}.cfd.glb`, { feed: 'told', told: false, prepare: () => refused.forEach((name) => REFUSE.add(name)) });
  await tell();
  await rowsAre(page, 30);
  // Every result a row: the ones not read by their names, under no part, after the parts.
  const stems = refused.map((name) => name.replace(/\.cfd\.json$/, ''));
  const first = await rows(pane);
  const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare;
  assert.deepEqual(first.slice(-refused.length), [...stems].sort(byName).map((stem) => `${stem}.cfd.glb`));
  assert.deepEqual(await headings(pane), ['tail.step', 'wing.step', 'Other results']);
  for (const stem of stems) assert.equal(await pane.locator(`[data-cfd-result="${stem}.cfd.glb"] [data-cfd-result-row]`).innerText(), stem);
  // The folder listed again (a result written beside them): each read again, every row in its place.
  put('wing-45mps-2deg.cfd.glb', scaled(QUICK_LOOK, 3));
  put('wing-45mps-2deg.cfd.json', numbers('wing', 45, 2));
  await tell();
  await rowsAre(page, 31);
  await page.waitForFunction(() => !document.querySelector('[data-testid="one"] [data-cfd-results-part="Other results"]'));
  const all = [...RUNS, { part: 'wing', velocity: 45, angle: 2, name: 'wing-45mps-2deg' }].sort((a, b) => a.part.localeCompare(b.part) || a.velocity - b.velocity || a.angle - b.angle);
  assert.deepEqual(await rows(pane), all.map((run) => `${run.name}.cfd.glb`));
  assert.deepEqual(await headings(pane), ['tail.step', 'wing.step']);
  assert.deepEqual(errors, []);
});

for (const feed of ['polled', 'told']) {
  test(`a result written beside the open one comes into the list, and one removed goes, with no reload (${feed})`, async (t) => {
    const { page, pane, errors, tell } = await open(t, `${ORDER[0].name}.cfd.glb`, { feed });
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

test('a result without its numbers has the file\'s own Model, its nodes; a plain field result, a stress result and a plain part keep their panels, with no dock and no list of results', async (t) => {
  const lone = await open(t, 'lone.cfd.glb');
  await lone.pane.getByRole('group', { name: 'Pressure colour bar' }).waitFor();
  assert.deepEqual(await tabs(lone.pane), []);
  assert.equal(await lone.pane.locator('[data-flat-panel-section="scene"]').count(), 0);
  assert.equal(await lone.pane.locator('[data-flat-panel-section="tree"] [data-scene-node]').count() > 0, true);
  assert.equal(await lone.pane.locator('[data-cfd-results]').count(), 0);
  assert.equal(await lone.pane.locator('[data-cad-dock="navigator"]').count(), 0);
  const plain = await open(t, 'fields.glb');
  await plain.pane.getByRole('group', { name: 'Pressure colour bar' }).waitFor();
  assert.deepEqual(await tabs(plain.pane), []);
  assert.equal(await plain.pane.locator('[data-cfd-results]').count(), 0);
  assert.equal(await plain.pane.locator('[data-cad-dock="navigator"]').count(), 0);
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

// Results sit at the column's foot, Runs from its top, a heavier rule between: with one run, the gap is between them;
// with thirty, Runs scrolls inside itself and Results keeps its place.
for (const [count, keep] of [[1, ORDER.slice(0, 1)], [30, ORDER]]) {
  test(`Results are snapped to the column's foot under a rule, Runs from its top (${count} run${count > 1 ? 's' : ''})`, async (t) => {
    const first = ORDER[0];
    const { page, pane, errors } = await open(t, `${first.name}.cfd.glb`, { prepare: () => {
      for (const run of RUNS) if (!keep.includes(run)) { FILES.delete(`${run.name}.cfd.glb`); FILES.delete(`${run.name}.cfd.json`); }
    } });
    await rowsAre(page, count);
    const box = await pane.locator('[data-cad-dock="navigator"]').evaluate((column) => {
      const edge = column.getBoundingClientRect();
      const sections = column.querySelector('[data-cad-dock="sections"]').getBoundingClientRect();
      const lastRow = [...column.querySelectorAll('[data-cfd-result]')].at(-1).getBoundingClientRect();
      const rule = parseFloat(getComputedStyle(column.querySelector('[data-cad-dock="sections"]')).borderTopWidth);
      return { footGap: Math.round(edge.bottom - sections.bottom), rule, runsEnd: lastRow.bottom <= sections.top + 0.5, sectionsTop: sections.top, runsTop: column.querySelector('[data-cfd-results]').getBoundingClientRect().top - edge.top };
    });
    assert.equal(box.footGap, 0, 'Results end where the column does');
    assert.ok(box.rule >= 2, `the rule between Runs and Results is heavier than a hairline (${box.rule} px)`);
    assert.ok(box.runsTop < 100, `Runs start at the column's top (${box.runsTop} px down)`);
    if (count === 1) assert.ok(box.runsEnd && box.sectionsTop > 200, `with one run, a gap lies between Runs and Results (Results from ${box.sectionsTop} px)`);
    assert.equal(await dock(pane).locator('[data-tool-panel-id="results"]').isVisible(), true);
    assert.deepEqual(errors, []);
  });
}

for (const scheme of ['dark', 'light']) {
  test(`in the docked column (${scheme}), every row of Runs and Results stays inside it, a run one line and a note over as many as it takes`, async (t) => {
    const { page, pane, errors } = await open(t, 'wing-40mps-6deg.cfd.glb', { scheme });
    await rowsAre(page, 30);
    const past = await dock(pane).evaluate((column) => {
      const edge = column.getBoundingClientRect();
      const out = [];
      for (const element of column.querySelectorAll('[data-cfd-results] *, [data-tool-panel-id="results"] *')) {
        const box = element.getBoundingClientRect();
        if (box.width && (box.right > edge.right + 0.5 || box.left < edge.left - 0.5)) out.push(`${element.tagName}.${element.className}`);
      }
      // Nothing in the column that scrolls sideways.
      const scrolls = [...column.querySelectorAll('*')].some((element) => /auto|scroll/.test(getComputedStyle(element).overflowX) && element.scrollWidth > element.clientWidth);
      return { out, scrolls };
    });
    assert.deepEqual(past, { out: [], scrolls: false });
    // Each run one line, its words cut, never wrapped.
    const heights = await pane.locator('[data-cfd-result]').evaluateAll((all) => [...new Set(all.map((element) => Math.round(element.getBoundingClientRect().height)))]);
    assert.equal(heights.length, 1, `one row height: ${heights}`);
    // Its finding, under Notes, whole over more than one line.
    const note = await pane.locator('[data-tool-panel-id="results"] [data-cfd-note]').evaluate((row) => ({ height: row.getBoundingClientRect().height, text: row.textContent }));
    assert.equal(note.text, LONG);
    assert.ok(note.height > heights[0], `the note wraps (${note.height} px against a row's ${heights[0]})`);
    // At its open row, the wing's last, Runs still says which part its rows were run on: the wing's heading, held at its top.
    const held = await pane.locator('[data-cfd-results-part="wing.step"] [data-tree-heading]').evaluate((heading) => {
      const box = heading.getBoundingClientRect();
      const there = document.elementFromPoint(box.left + 4, box.top + box.height / 2);
      return { inside: heading.contains(there), top: Math.round(box.top) };
    });
    assert.equal(held.inside, true, `the wing's heading is drawn over its rows at ${held.top}`);
    assert.deepEqual(errors, []);
  });
}

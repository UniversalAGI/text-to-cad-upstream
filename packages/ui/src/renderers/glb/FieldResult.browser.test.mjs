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
// recolours the part and the bar. A real stress result (`cantilever.result.glb`) keeps Study, its own colours and a bar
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

async function open(t, file) {
  const page = await browser.newPage({ viewport: { width: 1000, height: 560 }, deviceScaleFactor: 1 });
  t.after(() => page.close());
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => { window.Worker = undefined; });
  await page.goto(`http://127.0.0.1:${server.address().port}/?file=${file}&scheme=light&background=light`);
  const pane = page.getByTestId('one');
  await pane.locator('[aria-busy="false"] > div > canvas').first().waitFor();
  return { page, errors, pane };
}

// The bar's words: the field, its low end, its high end with its units.
const barText = bar => bar.locator('span').allInnerTexts();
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

test('a field result opens in Jet on the field it was painted with: the bar names it with its units and range, the dropdown under it lists the fields as the platform groups them', async (t) => {
  const { page, errors, pane } = await open(t, 'fields.glb');
  const bar = pane.getByRole('group', { name: 'Pressure colour bar' });
  await bar.waitFor();
  assert.deepEqual(await Promise.all(['[data-fea-field]', '[data-fea-min]', '[data-fea-max]'].map((at) => bar.locator(at).innerText())),
    ['Pressure [Pa]', '\u2212306', '240']);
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
  const shear = pane.getByRole('group', { name: 'Wall Shear Stress colour bar' });
  await shear.waitFor();
  assert.deepEqual([await shear.locator('[data-fea-field]').innerText(), await shear.locator('[data-fea-max]').innerText()], ['Wall Shear Stress [Pa]', '3.54']);
  assert.equal(await picker(pane).innerText(), 'Wall Shear Stress');
  const drawn = await changedFrom(page, pressure);
  assert.ok(differing(pressure, drawn) / (drawn.width * drawn.height) > 0.02, 'the part recoloured');
  await pick(page, pane, 'Pressure');
  await pick(page, pane, 'Pressure Coefficient');
  await pane.getByRole('group', { name: 'Pressure Coefficient colour bar' }).waitFor();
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

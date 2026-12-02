import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { harnessBundle } from '../harness/bundle.mjs';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';

// A field result end to end in a real browser (`fieldResult.js`, `useFieldResult.jsx`): a simulation result
// converter's real quick look of a body's surface fields (`surface-fields.result.glb`, `fieldResult.test.ts` says
// what it holds) opens with the colour bar a stress result has, naming the field shown, its range and units, and
// Result, whose field select lists every field the file holds; picking one recolours the part and its bar; the bar's
// ends are typed, recolouring the part over the range typed, and Reset puts back the field's own. A real stress
// result (`cantilever.result.glb`) is drawn by the FEA viewer as it was, its bar just above Quick Edit's and its
// ends typed as a field result's.
const FIXTURES = new URL('./__tests__/', import.meta.url);
const FILES = {
  'fields.glb': readFileSync(new URL('surface-fields.result.glb', FIXTURES)),
  'stress.glb': readFileSync(new URL('cantilever.result.glb', FIXTURES)),
};
// The platform's names for its fields, in its order, as the converter writes them into the file.
const FIELDS = ['Pressure', 'Pressure Coefficient', 'Wall Shear Stress', 'Wall Shear Stress (x)', 'Wall Shear Stress (y)',
  'Wall Shear Stress (z)', 'Skin Friction Coefficient'];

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
async function open(t, file, record = null) {
  const page = await browser.newPage({ viewport: { width: 1000, height: 560 }, deviceScaleFactor: 1 });
  t.after(() => page.close());
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript((stored) => { window.Worker = undefined; if (stored) window.__cadTabRecord = stored; }, record);
  await page.goto(`http://127.0.0.1:${server.address().port}/?file=${file}&scheme=light&background=light`);
  const pane = page.getByTestId('one');
  await pane.locator('[aria-busy="false"] > div > canvas').first().waitFor();
  return { page, errors, pane };
}

// The bar's words: the field, its low end, its high end with its units (each end a typed number, its units after it).
async function barText(bar) {
  const unit = bar.locator('[data-fea-max] [data-slider-field-unit]');
  const units = await unit.count() ? ` ${await unit.innerText()}` : '';
  return [await bar.locator('[data-fea-field]').innerText(), await bar.locator('[data-fea-min] input').inputValue(),
    `${await bar.locator('[data-fea-max] input').inputValue()}${units}`];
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
async function pick(page, pane, field) {
  await pane.getByRole('combobox', { name: 'Result field' }).click();
  await page.getByRole('option', { name: field, exact: true }).click();
}

test('a field result opens on the field it was painted with: its colour bar names it with its range and units, and Result lists every field', async (t) => {
  const { page, errors, pane } = await open(t, 'fields.glb');
  const bar = pane.getByRole('group', { name: 'Pressure colour bar' });
  await bar.waitFor();
  assert.deepEqual(await barText(bar), ['Pressure', '\u2212306', '240 Pa']);
  const result = pane.getByRole('tabpanel', { name: 'Result' });
  await result.waitFor();
  assert.equal(await result.getByRole('combobox', { name: 'Result field' }).innerText(), 'Pressure');
  await result.getByRole('combobox', { name: 'Result field' }).click();
  assert.deepEqual(await page.getByRole('option').allInnerTexts(), FIELDS);
  await page.keyboard.press('Escape');
  // No Study: a field result has no study. Quick Edit's bar covers none of the colour bar.
  assert.equal(await pane.getByRole('tabpanel', { name: 'Study' }).count(), 0);
  const [box, quickEdit] = [await bar.boundingBox(), await pane.locator('[data-quick-edit]').boundingBox()];
  assert.ok(box.y + box.height <= quickEdit.y, 'above Quick Edit');
  assert.deepEqual(errors, []);
});

test('picking a field recolours the part and its colour bar; Pressure Coefficient, Pressure over the dynamic pressure, draws Pressure\'s colours', async (t) => {
  const { page, errors, pane } = await open(t, 'fields.glb');
  await pane.getByRole('group', { name: 'Pressure colour bar' }).waitFor();
  const pressure = await capture(page);
  await pick(page, pane, 'Wall Shear Stress');
  const shear = pane.getByRole('group', { name: 'Wall Shear Stress colour bar' });
  await shear.waitFor();
  assert.deepEqual(await barText(shear), ['Wall Shear Stress', '0.05', '3.54 Pa']);
  const drawn = await changedFrom(page, pressure);
  const share = differing(pressure, drawn) / (drawn.width * drawn.height);
  assert.ok(share > 0.02, `the part recoloured: ${(share * 100).toFixed(1)}% of the view changed`);
  await pick(page, pane, 'Pressure Coefficient');
  const cp = pane.getByRole('group', { name: 'Pressure Coefficient colour bar' });
  await cp.waitFor();
  assert.deepEqual(await barText(cp), ['Pressure Coefficient', '\u22121.25', '0.98']);
  assert.ok(differing(pressure, await changedFrom(page, drawn)) / (drawn.width * drawn.height) < 0.002, 'Cp draws as Pressure does');
  assert.deepEqual(errors, []);
});

test('a stress result is the FEA viewer\'s: Study, Stress on its colour bar just above Quick Edit, no Result; its field select recolours it', async (t) => {
  const { page, errors, pane } = await open(t, 'stress.glb');
  const bar = pane.getByRole('group', { name: 'von Mises stress colour bar' });
  await bar.waitFor();
  assert.equal(await bar.locator('[data-fea-field]').innerText(), 'Stress');
  await pane.getByRole('tabpanel', { name: 'Study' }).waitFor();
  assert.equal(await pane.getByRole('tabpanel', { name: 'Result' }).count(), 0);
  const [box, quickEdit] = [await bar.boundingBox(), await pane.locator('[data-quick-edit]').boundingBox()];
  assert.ok(box.y + box.height <= quickEdit.y, 'above Quick Edit');
  // Its file paints stress through its ramp's texture: Displacement is drawn in its own colours, red at the free end.
  const stress = await capture(page);
  await pick(page, pane, 'Displacement');
  await pane.getByRole('group', { name: 'displacement colour bar' }).waitFor();
  const drawn = await changedFrom(page, stress);
  const share = differing(stress, drawn) / (drawn.width * drawn.height);
  assert.ok(share > 0.02, `the part recoloured: ${(share * 100).toFixed(1)}% of the view changed`);
  assert.deepEqual(errors, []);
});

// An end of the bar typed as a person does: a click selects its number, the keys replace it, Enter applies it.
async function typeEnd(page, end, text) {
  await end.click();
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
}
const share = (a, b) => differing(a, b) / (b.width * b.height);

test('the colour bar\'s ends are typed: the part recolours over the range at once, Reset puts back the field\'s own, and an end that is no range is refused', async (t) => {
  const { page, errors, pane } = await open(t, 'fields.glb');
  const bar = pane.getByRole('group', { name: 'Pressure colour bar' });
  await bar.waitFor();
  const reset = bar.getByRole('button', { name: 'Reset range' });
  assert.equal(await reset.isDisabled(), true);
  const own = await capture(page);
  await typeEnd(page, bar.getByRole('textbox', { name: 'Pressure low end' }), '-100');
  await typeEnd(page, bar.getByRole('textbox', { name: 'Pressure high end' }), '100');
  assert.deepEqual(await barText(bar), ['Pressure', '\u2212100', '100 Pa']);
  const narrowed = await changedFrom(page, own);
  assert.ok(share(own, narrowed) > 0.02, `the part recoloured over the range typed: ${(share(own, narrowed) * 100).toFixed(1)}% of the view changed`);
  // Every entry not applied says why where the end's hints are, after Enter too; the bar and the part as they were.
  const low = bar.getByRole('textbox', { name: 'Pressure low end' });
  const hint = page.locator('[data-slider-field-hint]');
  for (const [text, reason] of [['abc', 'Enter a number'], ['', 'Enter a number'], ['-20,5', 'Use a point for decimals'],
    ['5 kPa', 'Unknown unit: kPa'], ['500', 'The low end must be below the high end']]) {
    await low.click();
    await page.keyboard.press('Backspace');
    if (text) await page.keyboard.type(text);
    await page.keyboard.press('Enter');
    assert.deepEqual([text, await hint.innerText(), await hint.getAttribute('data-hint-kind')], [text, reason, 'refused']);
    assert.deepEqual(await barText(bar), ['Pressure', '\u2212100', '100 Pa']);
  }
  await page.waitForTimeout(300);
  assert.ok(share(narrowed, await capture(page)) < 0.002, 'the part unchanged by what was refused');
  // Reset: the field's own range, its colours as they opened.
  await reset.click();
  assert.deepEqual(await barText(bar), ['Pressure', '\u2212306', '240 Pa']);
  assert.equal(await hint.count(), 0);
  const back = await changedFrom(page, narrowed);
  assert.ok(share(own, back) < 0.002, `Reset draws the field's own colours: ${(share(own, back) * 100).toFixed(2)}% of the view differs`);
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
  assert.deepEqual(await barText(reopened), ['Pressure', '0.0000', '0.0123 Pa']);
  assert.equal(await reopened.getByRole('button', { name: 'Reset range' }).isDisabled(), false);
  assert.deepEqual([...first.errors, ...again.errors], []);
});

test('a stress result\'s colour bar takes a typed range too, through the same bar', async (t) => {
  const { page, errors, pane } = await open(t, 'stress.glb');
  const bar = pane.getByRole('group', { name: 'von Mises stress colour bar' });
  await bar.waitFor();
  const own = await capture(page);
  await typeEnd(page, bar.getByRole('textbox', { name: 'von Mises stress high end' }), '5');
  assert.deepEqual(await barText(bar), ['Stress', '0.00', '5.00 MPa']);
  const narrowed = await changedFrom(page, own);
  assert.ok(share(own, narrowed) > 0.02, `the part recoloured: ${(share(own, narrowed) * 100).toFixed(1)}% of the view changed`);
  await bar.getByRole('button', { name: 'Reset range' }).click();
  const back = await changedFrom(page, narrowed);
  assert.ok(share(own, back) < 0.002, 'Reset draws its own colours');
  assert.deepEqual(errors, []);
});

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { BufferAttribute, BufferGeometry, Color, Group, Mesh, MeshStandardMaterial, SRGBColorSpace } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildGlbDocumentFromBuffer } from '@cad/core/lib/render/glbMeshData.js';
import { carriesFeaResult, carriesFieldResult } from './fea/generator.js';
import { HIGH_PERCENTILE, LOW_PERCENTILE, alongRange, feaRamp, fieldParts, fieldValues, logScaleFits, openingRange, paintPlain, percentileRange, rangeKey, rangeWithEnd, readFieldResult, recolorByField, shownRange, valueAlong, withRange } from './fieldResult.js';
import { fieldTitle } from './fea/fields.js';
import { colourMap } from './colourMaps.js';

const { ramp: JET } = colourMap('jet');

/*
 * A real field result, not made by hand: `surface-fields.result.glb`, a simulation result converter's quick look
 * (CADx's `simulation_result_show`) of `surface-fields.vtp`, a 2 x 1 x 1 m body in a 20 m/s flow along x with the
 * surface fields a UniversalAGI platform export carries, listed as its wing results list them (Pressure in Pa, the
 * wall shear stress as a vector and as its _x, _y and _z parts, in Pa, Cp and Cf), shown as Pressure, each under the
 * name the file gives it, which the viewer keeps (`fea/fields.js`). Loaded as the viewer loads it (GLTFLoader through core's GLB document):
 * one mesh, the surface, each field a lower-cased float attribute, its extras on the mesh, coloured by the ramp's
 * texture at `TEXCOORD_0`.
 */
const fixture = (name: string) => {
  const file = readFileSync(join(__dirname, '__tests__', name));
  const copy = new Uint8Array(file.byteLength);
  copy.set(file);
  return copy;
};

// jsdom decodes no image, so the ramp's PNG never loads: the image is handed over as it is, and its pixels are no part of the reading.
beforeEach(() => {
  vi.spyOn(THREE.ImageLoader.prototype, 'load').mockImplementation(function (_url: string, onLoad?: (image: HTMLImageElement) => void) {
    const image = document.createElement('img');
    queueMicrotask(() => onLoad?.(image));
    return image;
  });
});
afterEach(() => { vi.restoreAllMocks(); });

const RAMP = [[0, [0.05, 0.1, 0.9]], [0.25, [0.05, 0.85, 0.95]], [0.5, [0.1, 0.85, 0.15]], [0.75, [0.98, 0.9, 0.1]], [1, [0.9, 0.08, 0.05]]];
// A ramp colour as the vertex colours hold it: linear, the ramp's stops being the colours seen (sRGB).
const bytesOf = (rgb: number[]) => { const linear = new Color().setRGB(rgb[0], rgb[1], rgb[2], SRGBColorSpace); return [linear.r, linear.g, linear.b].map((c) => Math.round(c * 255)); };
const colourAt = (mesh: Mesh, index: number) => Array.from((mesh.geometry.getAttribute('color').array as Uint8Array).slice(index * 4, index * 4 + 3));

describe('a real field result', () => {
  it('is found as a field result and not an FEA one, every field the file holds read with its units and range, the field shown first', async () => {
    const document = await buildGlbDocumentFromBuffer(fixture('surface-fields.result.glb').buffer, {});
    const root = document.scene;
    expect([carriesFieldResult(root), carriesFeaResult(root)]).toEqual([true, false]);
    const result = readFieldResult(root)!;
    expect(result.meshes.map((mesh: Mesh) => mesh.userData.name)).toEqual(['surface']);
    expect(result.fields.map((field: any) => [field.attribute, field.name, field.units])).toEqual([
      ['_pressure', 'Pressure', 'Pa'], ['_wallshearstress', 'WallShearStress', 'Pa'], ['_wallshearstress_x', 'WallShearStress_x', 'Pa'],
      ['_wallshearstress_y', 'WallShearStress_y', 'Pa'], ['_wallshearstress_z', 'WallShearStress_z', 'Pa'], ['_cp', 'Cp', ''], ['_cf', 'Cf', '']]);
    expect(result.fields[0]).toMatchObject({ min: -306.25, component: null, noValue: null });
    expect(result.fields[0].max).toBeCloseTo(240.307, 3);
    // The dock calls each by the name the file gives it, and says nothing the file does not.
    expect(result.fields.map((field: any) => fieldTitle(field))).toEqual(['Pressure', 'WallShearStress', 'WallShearStress_x', 'WallShearStress_y',
      'WallShearStress_z', 'Cp', 'Cf']);
    expect(result.fields[0].shown).toEqual({ component: null });
    // The wall shear stress's parts are read off its own attribute, three to a vertex: its X is the file's own _x field.
    const [shear, shearX] = [result.fields[1], result.fields[2]];
    const parts = fieldParts(result.meshes, shear);
    expect(parts.map((part: any) => [fieldTitle(part), part.component])).toEqual([['WallShearStress', null], ['WallShearStress X', 0],
      ['WallShearStress Y', 1], ['WallShearStress Z', 2]]);
    expect(parts[1].min).toBeCloseTo(shearX.min, 3);
    expect(parts[1].max).toBeCloseTo(shearX.max, 3);
    expect(Array.from(fieldValues(result.meshes[0], parts[1]))).toEqual(Array.from(fieldValues(result.meshes[0], shearX)));
    expect(fieldParts(result.meshes, result.fields[0])).toEqual([]);
  });

  it('recolours from its texture to the field chosen: each field\'s lowest vertex in Jet\'s navy and its highest in its dark red, a vector by its magnitude', async () => {
    const document = await buildGlbDocumentFromBuffer(fixture('surface-fields.result.glb').buffer, {});
    const result = readFieldResult(document.scene)!;
    const [mesh] = result.meshes;
    expect(mesh.material.map).toBeTruthy();
    expect(recolorByField(mesh, result.fields[0], JET)).toBe(true);
    // Its texture gives way to the colours written, in every look the viewer dresses it in (core's `surfaceLook.js`).
    expect([mesh.material.map, mesh.material.vertexColors, mesh.userData.cadVertexColors]).toEqual([null, true, true]);
    const byName = (name: string) => result.fields.find((field: any) => field.name === name)!;
    const [pressureField, cp, shear] = [byName('Pressure'), byName('Cp'), byName('WallShearStress')];
    for (const field of [pressureField, cp, shear]) {
      recolorByField(mesh, field, JET);
      const values = Array.from(fieldValues(mesh, field));
      expect(Math.min(...values)).toBeCloseTo(field.min, 3);
      expect(Math.max(...values)).toBeCloseTo(field.max, 3);
      expect(colourAt(mesh, values.indexOf(Math.min(...values)))).toEqual(bytesOf(feaRamp(0, JET)));
      expect(colourAt(mesh, values.indexOf(Math.max(...values)))).toEqual(bytesOf(feaRamp(1, JET)));
    }
    // Cp is Pressure over the dynamic pressure: the two draw the same colours, the wall shear stress others.
    recolorByField(mesh, pressureField, JET);
    const pressure = Array.from(mesh.geometry.getAttribute('color').array as Uint8Array);
    recolorByField(mesh, cp, JET);
    expect(Array.from(mesh.geometry.getAttribute('color').array as Uint8Array)).toEqual(pressure);
    recolorByField(mesh, shear, JET);
    expect(Array.from(mesh.geometry.getAttribute('color').array as Uint8Array)).not.toEqual(pressure);
  });
});

/** A one-triangle layer of a field result as GLTFLoader hands it over: lower-cased attributes, the extras in userData. */
function layer(extras: Record<string, unknown>, attributes: Record<string, [number[], number]>, name = 'surface') {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3));
  for (const [attribute, [values, size]] of Object.entries(attributes)) geometry.setAttribute(attribute, new BufferAttribute(new Float32Array(values), size));
  const mesh = new Mesh(geometry, new MeshStandardMaterial());
  mesh.name = name;
  Object.assign(mesh.userData, extras);
  return mesh;
}
const NO_VALUE = -3.4028234663852886e38;
const U = { attribute: '_U', name: 'U', units: 'm/s', min: 0, max: 5, attribute_scale: 1.0, no_value: NO_VALUE };
const P = { attribute: '_P', name: 'p', units: 'Pa', min: -310, max: 420, attribute_scale: 1.0 };
const EXTRAS = { generator: 'CADx simulation result', fields: [P, U], ramp: RAMP, shown: { attribute: '_P', component: null, range: [-100, 100] } };
const ATTRIBUTES: Record<string, [number[], number]> = { _p: [[-310, 0, 420], 1], _u: [[3, 4, 0, NO_VALUE, NO_VALUE, NO_VALUE, 0, 0, 5], 3] };
const rootOf = (...meshes: Mesh[]) => { const root = new Group(); for (const mesh of meshes) root.add(mesh); return root; };

describe('a field result as a writer gives it', () => {
  it('opens on the field shown, each field over its own range; a vertex without a value is grey, past an end that end\'s colour', () => {
    const mesh = layer(EXTRAS, ATTRIBUTES);
    const [p, u] = readFieldResult(rootOf(mesh))!.fields;
    expect([p.min, p.max, p.shown, u.min, u.max, u.noValue, u.shown]).toEqual([-310, 420, { component: null }, 0, 5, NO_VALUE, undefined]);
    recolorByField(mesh, p, RAMP, null, null, null, { range: [-100, 100] });
    expect([colourAt(mesh, 0), colourAt(mesh, 1), colourAt(mesh, 2)]).toEqual([bytesOf(feaRamp(0, RAMP)), bytesOf(feaRamp(128 / 255, RAMP)), bytesOf(feaRamp(1, RAMP))]);
    expect(Array.from(fieldValues(mesh, u))).toEqual([5, Number.NaN, 5]);
    recolorByField(mesh, u, RAMP);
    expect([colourAt(mesh, 0), colourAt(mesh, 1)]).toEqual([bytesOf(feaRamp(1, RAMP)), bytesOf([128 / 255, 128 / 255, 128 / 255])]);
  });

  it('opens a vector shown by one component on that part, its axis after its name, over the part\'s own values; the field itself by its magnitude', () => {
    const mesh = layer({ ...EXTRAS, fields: [U, P], shown: { attribute: '_U', component: 1, range: [0, 4] } }, ATTRIBUTES);
    const { meshes, fields: [u] } = readFieldResult(rootOf(mesh))!;
    expect([u.name, u.component, u.min, u.max, u.shown]).toEqual(['U', null, 0, 5, { component: 1 }]);
    const parts = fieldParts(meshes, u);
    expect(parts.map((part: any) => [fieldTitle(part), part.component, part.min, part.max])).toEqual([['U', null, 0, 5], ['U X', 0, 0, 3],
      ['U Y', 1, 0, 4], ['U Z', 2, 0, 5]]);
    expect(Array.from(fieldValues(mesh, parts[2]))).toEqual([4, Number.NaN, 0]);
    expect(parts.map(rangeKey)).toEqual(['_u', '_u:0', '_u:1', '_u:2']);
  });

  it('recolours every layer it has; one without a field the first lists does not read', () => {
    const surface = layer(EXTRAS, ATTRIBUTES);
    const slice = layer(EXTRAS, ATTRIBUTES, 'slice z=0');
    expect(readFieldResult(rootOf(surface, slice))!.meshes).toEqual([surface, slice]);
    expect(() => readFieldResult(rootOf(surface, layer(EXTRAS, { _p: ATTRIBUTES._p }, 'slice z=1')))).toThrow(/field _U is not on its mesh slice z=1/);
  });

  it('opens on the field it was painted with wherever the file lists it', () => {
    const mesh = layer({ ...EXTRAS, shown: { attribute: '_U', component: null, range: [0, 5] } }, ATTRIBUTES);
    const { fields } = readFieldResult(rootOf(mesh))!;
    expect(fields.map((field: any) => [field.attribute, Boolean(field.shown)])).toEqual([['_p', false], ['_u', true]]);
  });

  it('places a value along a range in proportion, or by its logarithm where the range is above zero; and back', () => {
    expect([alongRange(0, [-100, 100]), alongRange(-500, [-100, 100]), alongRange(500, [-100, 100]), alongRange(3, [3, 3])]).toEqual([0.5, 0, 1, 0]);
    expect(alongRange(10, [1, 100], 'log')).toBeCloseTo(0.5, 9);
    expect([alongRange(0, [1, 100], 'log'), alongRange(-5, [1, 100], 'log')]).toEqual([0, 0]);
    // A log scale that does not fit the range draws it in proportion.
    expect([logScaleFits([1, 100]), logScaleFits([0, 100]), logScaleFits([-1, 100]), logScaleFits([5, 5])]).toEqual([true, false, false, false]);
    expect(alongRange(0, [-100, 100], 'log')).toBe(0.5);
    expect(valueAlong(0.5, [1, 100], 'log')).toBeCloseTo(10, 9);
    expect([valueAlong(0.25, [-100, 100]), valueAlong(2, [-100, 100])]).toEqual([-50, 100]);
  });


  it('draws a mesh in no field plain: one grey everywhere, once', () => {
    const mesh = layer(EXTRAS, ATTRIBUTES);
    recolorByField(mesh, readFieldResult(rootOf(mesh))!.fields[0], JET);
    expect(paintPlain(mesh)).toBe(true);
    expect(paintPlain(mesh)).toBe(false);
    expect(new Set([0, 1, 2].map((index) => colourAt(mesh, index).join()))).toEqual(new Set(['125,125,125']));
  });

  it('opens on its first field over its own range where it says nothing of what it shows', () => {
    const { shown: _shown, ...unsaid } = EXTRAS;
    const [p] = readFieldResult(rootOf(layer(unsaid, ATTRIBUTES)))!.fields;
    expect([p.attribute, p.min, p.max]).toEqual(['_p', -310, 420]);
  });

  it('is no field result without fields and a ramp, nor an FEA result; one not as a writer gives it does not read', () => {
    expect(readFieldResult(rootOf(layer({}, ATTRIBUTES)))).toBeNull();
    expect(readFieldResult(rootOf(layer({ ...EXTRAS, ramp: [[0, [0, 0, 1]]] }, ATTRIBUTES)))).toBeNull();
    expect(carriesFieldResult(rootOf(layer({ ...EXTRAS, generator: 'cad solve' }, ATTRIBUTES)))).toBe(false);
    expect(readFieldResult(null)).toBeNull();
    for (const [shown, message] of [
      [{ attribute: '_Q', component: null, range: [0, 1] }, /shows a field it does not hold/],
      [{ attribute: '_U', component: 3, range: [0, 1] }, /shows a field it does not hold/],
      [{ attribute: '_P', component: null, range: [2, 1] }, /no range for it/],
    ] as const) expect(() => readFieldResult(rootOf(layer({ ...EXTRAS, shown }, ATTRIBUTES)))).toThrow(message);
    expect(() => readFieldResult(rootOf(layer({ ...EXTRAS, fields: [{ ...P, no_value: 'none' }] }, ATTRIBUTES)))).toThrow(/field _P has no name, units, range or scale/);
    // A range that is no number (JSON writes NaN as null) never reaches the colours: the field, or what it shows, does not read.
    for (const ends of [{ min: null }, { max: Number.NaN }]) {
      expect(() => readFieldResult(rootOf(layer({ ...EXTRAS, fields: [{ ...P, ...ends }] }, ATTRIBUTES)))).toThrow(/field _P has no name, units, range or scale/);
    }
    expect(() => readFieldResult(rootOf(layer({ ...EXTRAS, shown: { attribute: '_P', component: null, range: [null, 1] } }, ATTRIBUTES)))).toThrow(/no range for it/);
    expect(() => readFieldResult(rootOf(layer(EXTRAS, { _p: ATTRIBUTES._p })))).toThrow(/field _U is not on its geometry/);
  });
});

describe('a range set on the colour bar', () => {
  // p's three vertices hold -310, 0 and 420, its own range; the file painted it over -100 to 100.
  const colours = (mesh: Mesh) => [0, 1, 2].map((index) => colourAt(mesh, index));

  it('recolours over the range typed: a value inside it takes its place on the ramp, one past an end that end\'s colour', () => {
    const mesh = layer(EXTRAS, ATTRIBUTES);
    const [p] = readFieldResult(rootOf(mesh))!.fields;
    recolorByField(mesh, p, RAMP, null, null, null, { range: shownRange(p, null, 1, null).range });
    const own = colours(mesh);
    // 0 to 840: -310 is below the low end, 0 at it, 420 halfway.
    expect(recolorByField(mesh, p, RAMP, null, null, null, { range: [0, 840] })).toBe(true);
    expect(colours(mesh)).toEqual([bytesOf(feaRamp(0, RAMP)), bytesOf(feaRamp(0, RAMP)), bytesOf(feaRamp(128 / 255, RAMP))]);
    expect(colours(mesh)).not.toEqual(own);
    // -1000 to -500: every value is past the high end.
    recolorByField(mesh, p, RAMP, null, null, null, { range: [-1000, -500] });
    expect(colours(mesh)).toEqual([0, 1, 2].map(() => bytesOf(feaRamp(1, RAMP))));
    // The same range again changes nothing.
    expect(recolorByField(mesh, p, RAMP, null, null, null, { range: [-1000, -500] })).toBe(false);
  });

  it('narrows a real result\'s Pressure: the vertices between the ends spread over the whole map, those below it Jet\'s navy and those above its dark red', async () => {
    const document = await buildGlbDocumentFromBuffer(fixture('surface-fields.result.glb').buffer, {});
    const result = readFieldResult(document.scene)!;
    const [mesh] = result.meshes;
    const [pressure] = result.fields;
    const values = Array.from(fieldValues(mesh, pressure));
    recolorByField(mesh, pressure, JET, null, null, null, { range: [-100, 100] });
    const lowest = values.indexOf(Math.min(...values));
    const highest = values.indexOf(Math.max(...values));
    const middle = values.findIndex((value) => value > -50 && value < 50);
    expect(colourAt(mesh, lowest)).toEqual(bytesOf(feaRamp(0, JET)));
    expect(colourAt(mesh, highest)).toEqual(bytesOf(feaRamp(1, JET)));
    expect(colourAt(mesh, middle)).toEqual(bytesOf(feaRamp(Math.round(((values[middle] + 100) / 200) * 255) / 255, JET)));
    expect(values.filter((value) => value < -100).length).toBeGreaterThan(0);
    // Past the ends: the platform's navy below, its dark red above.
    expect([feaRamp(0, JET), feaRamp(1, JET)]).toEqual([[0, 0, 0.5], [0.5, 0, 0]]);
    for (const [index, value] of values.entries()) {
      if (value <= -100) expect(colourAt(mesh, index)).toEqual(bytesOf(feaRamp(0, JET)));
      if (value >= 100) expect(colourAt(mesh, index)).toEqual(bytesOf(feaRamp(1, JET)));
    }
  });

  it('is kept per field; with none set, a field is drawn over the range it opens over, else its own, at the load shown', () => {
    const mesh = layer(EXTRAS, ATTRIBUTES);
    const [p, u] = readFieldResult(rootOf(mesh))!.fields;
    expect(shownRange(p, null, 1, null)).toEqual({ range: [-310, 420], data: [-310, 420], extent: [-310, 420] });
    expect(shownRange(p, null, 1, [-50, 80])).toEqual({ range: [-50, 80], data: [-310, 420], extent: [-310, 420] });
    expect(shownRange(u, null, 2, null)).toEqual({ range: [0, 10], data: [0, 10], extent: [0, 10] });
    let ranges = withRange(null, p, [0, 50]);
    ranges = withRange(ranges, u, [1, 2]);
    expect([shownRange(p, ranges, 1, [-50, 80]), shownRange(u, ranges, 1, null)]).toEqual([{ range: [0, 50], data: [-310, 420], extent: [-310, 420] },
      { range: [1, 2], data: [0, 5], extent: [0, 5] }]);
    // A vector's part keeps its own, apart from the field's.
    const [, uy] = fieldParts([mesh], u).slice(1);
    expect(shownRange(uy, ranges, 1, null).range).toEqual([0, 4]);
    expect(shownRange(uy, withRange(ranges, uy, [1, 3]), 1, null).range).toEqual([1, 3]);
    expect(withRange(ranges, uy, [1, 3])).toEqual({ _p: [0, 50], _u: [1, 2], '_u:1': [1, 3] });
    // A range set is the person's, whatever the load.
    expect(shownRange(p, ranges, 2, null)).toEqual({ range: [0, 50], data: [-620, 840], extent: [-620, 840] });
    // A range set past the field's own: the bar spans both.
    expect(shownRange(p, withRange(null, p, [-500, 50]), 1, null).extent).toEqual([-500, 420]);
    // Fit All sets the data's own range.
    ranges = withRange(ranges, p, shownRange(p, ranges, 1, null).data);
    expect([shownRange(p, ranges, 1, [-50, 80]), shownRange(u, ranges, 1, null)]).toEqual([{ range: [-310, 420], data: [-310, 420], extent: [-310, 420] },
      { range: [1, 2], data: [0, 5], extent: [0, 5] }]);
    recolorByField(mesh, p, RAMP, null, null, null, { range: [0, 50] });
    const typed = colours(mesh);
    recolorByField(mesh, p, RAMP, null, null, null, { range: shownRange(p, ranges, 1, null).range });
    expect(colours(mesh)).not.toEqual(typed);
    expect(colours(mesh)).toEqual([bytesOf(feaRamp(0, RAMP)), bytesOf(feaRamp(Math.round((310 / 730) * 255) / 255, RAMP)), bytesOf(feaRamp(1, RAMP))]);
  });

  it('opens a field over the platform\'s range: from the value 2% of its values lie below to the one 95% lie below, read off its histogram', () => {
    expect([LOW_PERCENTILE, HIGH_PERCENTILE]).toEqual([0.02, 0.95]);
    // 0 to 999 once each: the 20th and the 950th, to the platform's two bins (999 / 1024 each).
    const ramp = Float32Array.from({ length: 1000 }, (_, index) => index);
    const [low, high] = percentileRange(ramp, LOW_PERCENTILE, HIGH_PERCENTILE)!;
    expect(Math.abs(low - 20)).toBeLessThanOrEqual(2);
    expect(Math.abs(high - 950)).toBeLessThanOrEqual(2);
    // A value not held is not counted; one value throughout is its own range; none held, no range.
    expect(percentileRange(Float32Array.from([Number.NaN, 3, 3]), LOW_PERCENTILE, HIGH_PERCENTILE)).toEqual([3, 3]);
    expect(percentileRange(Float32Array.from([Number.NaN]), LOW_PERCENTILE, HIGH_PERCENTILE)).toBeNull();
    // A few far values do not stretch it: 990 values in 0..1 and ten at 1000.
    const spiked = Float32Array.from({ length: 1000 }, (_, index) => (index < 990 ? index / 990 : 1000));
    expect(percentileRange(spiked, LOW_PERCENTILE, HIGH_PERCENTILE)![1]).toBeLessThan(2);
  });

  it('opens a real result\'s Pressure over the platform\'s range, every mesh\'s values counted', async () => {
    const document = await buildGlbDocumentFromBuffer(fixture('surface-fields.result.glb').buffer, {});
    const result = readFieldResult(document.scene)!;
    const [pressure] = result.fields;
    const values = result.meshes.flatMap((mesh) => Array.from(fieldValues(mesh, pressure))).sort((a, b) => a - b);
    const [low, high] = openingRange(result.meshes, pressure)!;
    const bin = (values.at(-1)! - values[0]) / 1024;
    expect(Math.abs(low - values[Math.floor(values.length * 0.02)])).toBeLessThanOrEqual(2 * bin);
    expect(Math.abs(high - values[Math.ceil(values.length * 0.95) - 1])).toBeLessThanOrEqual(2 * bin);
    // Its lowest 2% all hold its least value, so the range opens at the data's low end, and well below its high one.
    expect([low, high < values.at(-1)! - 50]).toEqual([values[0], true]);
  });

  it('draws over the number typed, whole, not the end as it shows it', () => {
    const mesh = layer({ ...EXTRAS, fields: [{ ...P, min: 0, max: 1 }], shown: undefined }, { _p: [[0, 0.0123, 0.0123456], 1], _u: ATTRIBUTES._u });
    const [p] = readFieldResult(rootOf(mesh))!.fields;
    // 0.0123 of 0..0.0123456 is just under the top (254 of 255); over 0..0.0123, as "0.0123" shows it, it would be the top.
    recolorByField(mesh, p, RAMP, null, null, null, { range: [0, 0.0123456] });
    expect([colourAt(mesh, 1), colourAt(mesh, 2)]).toEqual([bytesOf(feaRamp(254 / 255, RAMP)), bytesOf(feaRamp(1, RAMP))]);
    recolorByField(mesh, p, RAMP, null, null, null, { range: [0, 0.0123] });
    expect(colourAt(mesh, 1)).toEqual(bytesOf(feaRamp(1, RAMP)));
  });

  it('takes an end only where it leaves the low end below the high one; a saved range that is not one is the field\'s own', () => {
    expect(rangeWithEnd([-100, 100], 0, -200)).toEqual([-200, 100]);
    expect(rangeWithEnd([-100, 100], 1, 50)).toEqual([-100, 50]);
    expect(rangeWithEnd([-100, 100], 0, 100)).toBeNull();
    expect(rangeWithEnd([-100, 100], 1, -150)).toBeNull();
    expect(rangeWithEnd([-100, 100], 1, Number.NaN)).toBeNull();
    const p = { ...readFieldResult(rootOf(layer(EXTRAS, ATTRIBUTES)))!.fields[0] };
    for (const saved of [[5, 1], [1, 1], ['a', 2], [1], 'x']) expect(shownRange(p, { _p: saved }, 1, null).range).toEqual([-310, 420]);
    expect(withRange('x', p, [0, 1])).toEqual({ _p: [0, 1] });
  });
});

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { BufferAttribute, BufferGeometry, Color, Group, Mesh, MeshStandardMaterial, SRGBColorSpace } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildGlbDocumentFromBuffer } from '@cad/core/lib/render/glbMeshData.js';
import { carriesFeaResult, carriesFieldResult } from './fea/generator.js';
import { HIGH_PERCENTILE, LOW_PERCENTILE, feaRamp, fieldValues, openingRange, paintPlain, percentileRange, rangeWithEnd, readFieldResult, recolorByField, shownRange, withRange } from './fieldResult.js';
import { fieldGroups, fieldWord } from './fea/fields.js';
import { colourMap } from './colourMaps.js';

const { ramp: JET } = colourMap('jet');

/*
 * A real field result, not made by hand: `surface-fields.result.glb`, a simulation result converter's quick look
 * (CADx's `simulation_result_show`) of `surface-fields.vtp`, a 2 x 1 x 1 m body in a 20 m/s flow along x with the
 * surface fields a UniversalAGI platform export carries, listed as its wing results list them (Pressure in Pa, the
 * wall shear stress as a vector and as its _x, _y and _z parts, in Pa, Cp and Cf), shown as Pressure, each under the
 * name the file gives it: the viewer names and groups them (`fea/fields.js`). Loaded as the viewer loads it (GLTFLoader through core's GLB document):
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
    // The picker lists them as the platform does, in its words: Pressure with its coefficient, Wall Shear Stress with its parts and its.
    expect(fieldGroups(result.fields).map(({ field, members }: any) => [fieldWord(field), members.map((member: any) => member.label)])).toEqual([
      ['Pressure', ['Pressure Coefficient']], ['Wall Shear Stress', ['x', 'y', 'z', 'Skin Friction Coefficient']]]);
    expect(result.fields[0].shown).toBe(true);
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
  it('opens on the field shown, over the range it was painted with; a vertex without a value is grey, past an end that end\'s colour', () => {
    const mesh = layer(EXTRAS, ATTRIBUTES);
    const [p, u] = readFieldResult(rootOf(mesh))!.fields;
    expect([p.min, p.max, u.min, u.max, u.noValue]).toEqual([-100, 100, 0, 5, NO_VALUE]);
    recolorByField(mesh, p, RAMP);
    expect([colourAt(mesh, 0), colourAt(mesh, 1), colourAt(mesh, 2)]).toEqual([bytesOf(feaRamp(0, RAMP)), bytesOf(feaRamp(128 / 255, RAMP)), bytesOf(feaRamp(1, RAMP))]);
    expect(Array.from(fieldValues(mesh, u))).toEqual([5, Number.NaN, 5]);
    recolorByField(mesh, u, RAMP);
    expect([colourAt(mesh, 0), colourAt(mesh, 1)]).toEqual([bytesOf(feaRamp(1, RAMP)), bytesOf([128 / 255, 128 / 255, 128 / 255])]);
  });

  it('draws a vector shown by one component as that component, named for it; every other field by its magnitude', () => {
    const mesh = layer({ ...EXTRAS, fields: [U, P], shown: { attribute: '_U', component: 1, range: [0, 4] } }, ATTRIBUTES);
    const [u] = readFieldResult(rootOf(mesh))!.fields;
    expect([u.name, u.component, u.min, u.max]).toEqual(['U[1]', 1, 0, 4]);
    expect(Array.from(fieldValues(mesh, u))).toEqual([4, Number.NaN, 0]);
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
    expect(fields.map((field: any) => [field.attribute, field.shown ?? false])).toEqual([['_p', false], ['_u', true]]);
  });

  it('groups and names fields by the platform\'s table from the file\'s own names, whatever order the file lists them in; others after them, as named', () => {
    const field = (attribute: string, name: string) => ({ attribute, name, component: null });
    const fields = [field('_t', 'T'), field('_cf', 'Cf'), field('_wallshearstress_x', 'WallShearStress_x'), field('_pressure', 'Pressure'),
      field('_wallshearstress', 'WallShearStress'), field('_u', 'U')];
    expect(fieldGroups(fields).map(({ field: head, members }: any) => [fieldWord(head), members.map((member: any) => member.label)]))
      .toEqual([['Pressure', []], ['Wall Shear Stress', ['x', 'Skin Friction Coefficient']], ['T', []], ['U', []]]);
    // A part whose group the file does not hold stands alone, in its own words.
    expect(fieldGroups([field('_cp', 'Cp')]).map(({ field: head }: any) => fieldWord(head))).toEqual(['Pressure Coefficient']);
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
  // p's three vertices hold -310, 0 and 420; the file painted it over -100 to 100.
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
    expect(shownRange(p, null, 1, null)).toEqual({ range: [-100, 100], data: [-100, 100], extent: [-100, 100] });
    expect(shownRange(p, null, 1, [-50, 80])).toEqual({ range: [-50, 80], data: [-100, 100], extent: [-100, 100] });
    expect(shownRange(u, null, 2, null)).toEqual({ range: [0, 10], data: [0, 10], extent: [0, 10] });
    let ranges = withRange(null, p, [0, 50]);
    ranges = withRange(ranges, u, [1, 2]);
    expect([shownRange(p, ranges, 1, [-50, 80]), shownRange(u, ranges, 1, null)]).toEqual([{ range: [0, 50], data: [-100, 100], extent: [-100, 100] },
      { range: [1, 2], data: [0, 5], extent: [0, 5] }]);
    // A range set is the person's, whatever the load.
    expect(shownRange(p, ranges, 2, null)).toEqual({ range: [0, 50], data: [-200, 200], extent: [-200, 200] });
    // A range set past the field's own: the bar spans both.
    expect(shownRange(p, withRange(null, p, [-500, 50]), 1, null).extent).toEqual([-500, 100]);
    // Reset sets the data's own range.
    ranges = withRange(ranges, p, shownRange(p, ranges, 1, null).data);
    expect([shownRange(p, ranges, 1, [-50, 80]), shownRange(u, ranges, 1, null)]).toEqual([{ range: [-100, 100], data: [-100, 100], extent: [-100, 100] },
      { range: [1, 2], data: [0, 5], extent: [0, 5] }]);
    recolorByField(mesh, p, RAMP, null, null, null, { range: [0, 50] });
    const typed = colours(mesh);
    recolorByField(mesh, p, RAMP, null, null, null, { range: shownRange(p, ranges, 1, null).range });
    expect(colours(mesh)).not.toEqual(typed);
    expect(colours(mesh)).toEqual([bytesOf(feaRamp(0, RAMP)), bytesOf(feaRamp(128 / 255, RAMP)), bytesOf(feaRamp(1, RAMP))]);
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
    for (const saved of [[5, 1], [1, 1], ['a', 2], [1], 'x']) expect(shownRange(p, { _p: saved }, 1, null).range).toEqual([-100, 100]);
    expect(withRange('x', p, [0, 1])).toEqual({ _p: [0, 1] });
  });
});

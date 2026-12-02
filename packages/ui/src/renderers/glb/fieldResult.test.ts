import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { BufferAttribute, BufferGeometry, Color, Group, Mesh, MeshStandardMaterial, SRGBColorSpace } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildGlbDocumentFromBuffer } from '@cad/core/lib/render/glbMeshData.js';
import { carriesFeaResult, carriesFieldResult } from './fea/generator.js';
import { feaRamp, fieldGroups, fieldValues, paintPlain, readFieldResult, recolorByField } from './fieldResult.js';
import { colourMap } from './colourMaps.js';

const { ramp: JET } = colourMap('jet');

/*
 * A real field result, not made by hand: `surface-fields.result.glb`, a simulation result converter's quick look
 * (CADx's `simulation_result_show`) of `surface-fields.vtp`, a 2 x 1 x 1 m body in a 20 m/s flow along x with the
 * surface fields a UniversalAGI platform export carries, listed as its wing results list them (Pressure in Pa, the
 * wall shear stress as a vector and as its _x, _y and _z parts, in Pa, Cp and Cf), shown as Pressure. The converter
 * names each field as the platform does and lists them in its order. Loaded as the viewer loads it (GLTFLoader through core's GLB document):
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
    expect(result.meshes.map((mesh: Mesh) => mesh.userData.name)).toEqual(['surface · Pressure']);
    expect(result.fields.map((field: any) => [field.attribute, field.name, field.units])).toEqual([
      ['_pressure', 'Pressure', 'Pa'], ['_cp', 'Pressure Coefficient', ''], ['_wallshearstress', 'Wall Shear Stress', 'Pa'],
      ['_wallshearstress_x', 'Wall Shear Stress (x)', 'Pa'], ['_wallshearstress_y', 'Wall Shear Stress (y)', 'Pa'],
      ['_wallshearstress_z', 'Wall Shear Stress (z)', 'Pa'], ['_cf', 'Skin Friction Coefficient', '']]);
    expect(result.fields[0]).toMatchObject({ min: -306.25, component: null, noValue: null });
    expect(result.fields[0].max).toBeCloseTo(240.307, 3);
    // The picker lists them as the platform does: Pressure with its coefficient, Wall Shear Stress with its parts and its.
    expect(fieldGroups(result.fields).map(({ field, members }: any) => [field.name, members.map((member: any) => member.label)])).toEqual([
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
    for (const field of [result.fields[0], result.fields[1], result.fields[2]]) {
      recolorByField(mesh, field, JET);
      const values = Array.from(fieldValues(mesh, field));
      expect(Math.min(...values)).toBeCloseTo(field.min, 3);
      expect(Math.max(...values)).toBeCloseTo(field.max, 3);
      expect(colourAt(mesh, values.indexOf(Math.min(...values)))).toEqual(bytesOf(feaRamp(0, JET)));
      expect(colourAt(mesh, values.indexOf(Math.max(...values)))).toEqual(bytesOf(feaRamp(1, JET)));
    }
    // Cp is Pressure over the dynamic pressure: the two draw the same colours, the wall shear stress others.
    recolorByField(mesh, result.fields[0], JET);
    const pressure = Array.from(mesh.geometry.getAttribute('color').array as Uint8Array);
    recolorByField(mesh, result.fields[1], JET);
    expect(Array.from(mesh.geometry.getAttribute('color').array as Uint8Array)).toEqual(pressure);
    recolorByField(mesh, result.fields[2], JET);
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

  it('groups fields under the field they name as their parent, a part named for its group by what tells it apart', () => {
    const field = (attribute: string, name: string, parent: string | null = null) => ({ attribute, name, parent });
    expect(fieldGroups([field('_u', 'Velocity'), field('_t', 'T'), field('_u_x', 'Velocity (x)', '_u'), field('_c', 'Courant', '_u'),
      field('_q', 'Orphan', '_missing')]).map(({ field: head, members }: any) => [head.name, members.map((member: any) => member.label)]))
      .toEqual([['Velocity', ['x', 'Courant']], ['T', []], ['Orphan', []]]);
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
    expect(() => readFieldResult(rootOf(layer(EXTRAS, { _p: ATTRIBUTES._p })))).toThrow(/field _U is not on its geometry/);
  });
});

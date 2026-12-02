import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { buildGlbDocumentFromBuffer } from '@cad/core/lib/render/glbMeshData.js';
import { createGlbScene } from '@cad/core/lib/render/glbScene.js';
import { readFeaResult, restPositions } from '../../../dist/renderers/glb/feaResult.js';
import { formatValue, ownPositions, probedField, readFieldResult } from '../../../dist/renderers/glb/fieldResult.js';
import { positionText, probeAt, valueText } from '../../../dist/renderers/kit/tools/probe/probeReading.js';

/*
 * Probe on real results, opened as the viewer opens them. Each file holds its part in glTF's metres and Y up, written
 * from a Z-up source as (x, y, z) -> (x, z, -y); the viewer draws it a thousand times over and Z up
 * (`glbMeshData.js`). A probe must read a point back in the source's own coordinates and unit, where the point is on
 * the part, and the field's value there.
 * - `cantilever.result.glb` (`feaRealGlb.test.ts`): a stress result, a bar 100 x 10 x 10 mm, x from 0 to 100 mm, y
 *   and z from -5 to 5 mm, fixed at x = 0 and drawn bent 17 times over (its `deformation_scale`).
 * - `surface-fields.result.glb` (`fieldResult.test.ts`): a simulation result converter's quick look, a 2 x 1 x 1 m
 *   body in a flow along x, its fields in the source's axes (`field_axes`), shown as Pressure.
 */
const fixture = (name: string) => {
  const file = readFileSync(join(__dirname, '__tests__', name));
  const copy = new Uint8Array(file.byteLength);
  copy.set(file);
  return copy;
};

// jsdom decodes no image, so the ramp's PNG never loads: the image is handed over as it is (`feaRealGlb.test.ts`).
beforeEach(() => {
  vi.spyOn(THREE.ImageLoader.prototype, 'load').mockImplementation(function (_url: string, onLoad?: (image: HTMLImageElement) => void) {
    const image = document.createElement('img');
    queueMicrotask(() => onLoad?.(image));
    return image;
  });
});
afterEach(() => { vi.restoreAllMocks(); });

const UNITS = { unit: 'm', perWorld: 0.001 };
// The bar's corner at its free end, top, on the -y side: in the source, metres.
const CORNER = [0.1, -0.005, 0.005];

async function load(name: string) {
  const document = await buildGlbDocumentFromBuffer(fixture(name).buffer, {});
  const scene = createGlbScene(THREE, document);
  let top: THREE.Object3D = document.scene;
  while (top.parent) top = top.parent;
  top.updateMatrixWorld(true);
  return { scene, root: document.scene };
}
async function opened() {
  const { scene, root } = await load('cantilever.result.glb');
  return { scene, result: readFeaResult(root)! };
}
const stressOf = (result: any, loadScale: number) => probedField([result.mesh], result.fields.find((field: { attribute: string }) => field.attribute === '_von_mises'),
  { valueScale: loadScale, rest: () => restPositions(result), range: [0, 1] });

// The file's vertex at the corner, found from its own attributes: its position less the deformation baked into it is
// the corner, written in glTF's axes, (x, y, z) of the source as (x, z, -y).
function cornerVertex(mesh: THREE.Mesh, deformationScale: number) {
  const position = mesh.geometry.getAttribute('position');
  const moved = mesh.geometry.getAttribute('_displacement');
  const wanted = [CORNER[0], CORNER[2], -CORNER[1]];
  let best = -1, nearest = Infinity;
  for (let vertex = 0; vertex < position.count; vertex += 1) {
    const rest = [position.getX(vertex) - deformationScale * moved.getX(vertex), position.getY(vertex) - deformationScale * moved.getY(vertex),
      position.getZ(vertex) - deformationScale * moved.getZ(vertex)];
    const distance = Math.hypot(...rest.map((value, axis) => value - wanted[axis]));
    if (distance < nearest) { nearest = distance; best = vertex; }
  }
  expect(nearest).toBeLessThan(1e-6);
  return best;
}

// A ray onto the free end face from beyond it, along -x, a ten-thousandth of a millimetre inside the corner as drawn.
function rayOnto(mesh: THREE.Mesh, vertex: number) {
  const drawn = new THREE.Vector3().fromBufferAttribute(mesh.geometry.getAttribute('position') as THREE.BufferAttribute, vertex).applyMatrix4(mesh.matrixWorld);
  const inward = new THREE.Vector3(0, 1, -1).normalize().multiplyScalar(1e-4);
  const at = drawn.clone().add(inward);
  return { drawn, ray: new THREE.Ray(at.clone().add(new THREE.Vector3(200, 0, 0)), new THREE.Vector3(-1, 0, 0)) };
}

it('a probe at the free end\'s corner reads the corner in the source\'s metres and its stress, though the bar is drawn bent 17 times over', async () => {
  const { scene, result } = await opened();
  const { mesh } = result;
  const vertex = cornerVertex(mesh, result.deformationScale);
  const { drawn, ray } = rayOnto(mesh, vertex);
  const reading = probeAt(stressOf(result, 1), ray, [], UNITS)!;
  expect(reading).not.toBeNull();
  reading.at.forEach((value: number, axis: number) => expect(Math.abs(value - CORNER[axis])).toBeLessThan(1e-6));
  expect(positionText(reading, UNITS)).toBe('X 0.1000  Y -0.0050  Z 0.0050 m');
  // The file's own von Mises at that vertex, in MPa.
  const own = (mesh.geometry.getAttribute('_von_mises').array as Float32Array)[vertex];
  expect(Math.abs(reading.value - own)).toBeLessThan(1e-3);
  // Drawn, the corner stands well away from where it is on the bar: a reading of the drawn point would miss the corner.
  expect(Math.hypot(...drawn.toArray().map((value, axis) => value * UNITS.perWorld - CORNER[axis]))).toBeGreaterThan(1e-4);
  scene.dispose();
});

it('a probe reads the stress at the load shown: twice the load, twice the stress', async () => {
  const { scene, result } = await opened();
  const vertex = cornerVertex(result.mesh, result.deformationScale);
  const { ray } = rayOnto(result.mesh, vertex);
  const once = probeAt(stressOf(result, 1), ray, [], UNITS)!;
  const twice = probeAt(stressOf(result, 2), ray, [], UNITS)!;
  expect(Math.abs(twice.value - 2 * once.value)).toBeLessThan(1e-6);
  scene.dispose();
});

// The field result's stagnation point: the vertex the most pressure is at, the body's nose. Its place in the source
// is its glTF position read back through the converter's axes, (x, y, z) of glTF as (x, -z, y).
async function stagnation() {
  const { scene, root } = await load('surface-fields.result.glb');
  const result = readFieldResult(root)!;
  const [mesh] = result.meshes;
  const pressure = mesh.geometry.getAttribute('_pressure').array as Float32Array;
  const vertex = pressure.indexOf(Math.max(...pressure));
  const position = mesh.geometry.getAttribute('position');
  const source = [position.getX(vertex), -position.getZ(vertex), position.getY(vertex)];
  // Onto the nose from upstream, along -x, a ten-thousandth of a millimetre off the vertex as drawn.
  const drawn = new THREE.Vector3().fromBufferAttribute(position as THREE.BufferAttribute, vertex).applyMatrix4(mesh.matrixWorld);
  const at = drawn.clone().add(new THREE.Vector3(0, 1e-4, -1e-4));
  const ray = new THREE.Ray(at.add(new THREE.Vector3(500, 0, 0)), new THREE.Vector3(-1, 0, 0));
  return { scene, result, mesh, vertex, source, ray, pressure };
}

it('a probe at a simulation result\'s known vertex reads its place in the source\'s metres and its pressure: the nose, at the top of the bar', async () => {
  const { scene, result, vertex, source, ray, pressure } = await stagnation();
  const shown = result.fields[0];
  expect([shown.attribute, shown.units]).toEqual(['_pressure', 'Pa']);
  const probed = probedField(result.meshes, shown, { valueScale: 1, rest: ownPositions, range: [shown.min, shown.max] });
  const reading = probeAt(probed, ray, [], UNITS)!;
  expect(reading).not.toBeNull();
  reading.at.forEach((value: number, axis: number) => expect(Math.abs(value - source[axis])).toBeLessThan(1e-6));
  // The nose of the 2 m body, on its axis, a little above its middle.
  expect(positionText(reading, UNITS)).toBe('X 0.9957  Y 0.0000  Z 0.0461 m');
  expect(Math.abs(reading.value - pressure[vertex])).toBeLessThan(1e-2);
  // In the colour bar's own format (`formatValue`): the bar's top end reads "240 Pa", and so does the most pressure.
  expect(valueText(probed, reading.value, 'no value')).toBe(`Pressure ${formatValue(shown.max, shown.min, shown.max)} Pa`);
  expect(valueText(probed, reading.value, 'no value')).toBe('Pressure 240 Pa');
  expect(shown.max).toBeCloseTo(240.307, 3);
  scene.dispose();
});

it('a probe where the file holds no value reads no value, never a blend of its sentinel', async () => {
  const { scene, result, mesh, vertex, ray } = await stagnation();
  // The contract's NO_VALUE (float32's lowest) at that vertex, and the field saying so, as the converter writes one.
  const NO_VALUE = -3.4028234663852886e38;
  (mesh.geometry.getAttribute('_cp').array as Float32Array)[vertex] = NO_VALUE;
  const cp = { ...result.fields.find((field: { attribute: string }) => field.attribute === '_cp'), noValue: NO_VALUE };
  const probed = probedField(result.meshes, cp, { valueScale: 1, rest: ownPositions, range: [cp.min, cp.max] });
  const reading = probeAt(probed, ray, [], UNITS)!;
  expect(reading.value).toBeNull();
  expect(valueText(probed, reading.value, 'no value')).toBe('Pressure Coefficient no value');
  scene.dispose();
});

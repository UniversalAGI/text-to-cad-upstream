import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three";
import { amountText, interpolate, positionText, probeAt, valueAt, valueText } from "./probeReading.js";
import { addPin } from "./useProbeSession.js";

// A file in glTF's metres and Y up, under the root the viewer puts it in (scaled 1000 times and turned Z up, as
// `glbMeshData.js` places a GLB): one triangle of the source's Z-up plane z = 0.5 m, corners A (0, 0), B (1, 0) and
// C (0, 1), written as glTF writes a Z-up source, (x, y, z) -> (x, z, -y), its field 10, 20 and 40 at the corners.
const UNITS = Object.freeze({ unit: "m", perWorld: 0.001 });
const SOURCE = [[0, 0, 0.5], [1, 0, 0.5], [0, 1, 0.5]];
const gltf = ([x, y, z]) => [x, z, -y];
function placed({ rest = null } = {}) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(SOURCE.flatMap(gltf), 3));
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  const root = new THREE.Group();
  root.matrixAutoUpdate = false;
  root.matrix.makeScale(1000, 1000, 1000).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2));
  root.add(mesh);
  root.updateMatrixWorld(true);
  const field = { name: "Pressure", units: "Pa", format: String, targets: [{ mesh, values: new Float32Array([10, 20, 40]), rest: rest ?? geometry.getAttribute("position").array }] };
  return { mesh, field };
}
// Straight down the world's Z (the source's, a thousand times over) onto the source point (x, y).
const downOnto = (x, y) => new THREE.Ray(new THREE.Vector3(x * 1000, y * 1000, 2000), new THREE.Vector3(0, 0, -1));
const close = (actual, expected, what, tolerance = 1e-6) => actual.forEach((value, index) => assert.ok(Math.abs(value - expected[index]) < tolerance, `${what}: ${actual} against ${expected}`));

test("interpolate weighs the three corners' values by the point's barycentric weights, a vector's component by its stride", () => {
  assert.equal(interpolate([10, 20, 40], [0, 1, 2], [0.2, 0.3, 0.5], 1, 0), 28);
  assert.equal(interpolate([0, 1, 2, 3, 4, 5, 6, 7, 8], [2, 0, 1], [1, 0, 0], 3, 1), 7);
  assert.equal(interpolate([10, Number.NaN, 40], [0, 1, 2], [0.9, 0.05, 0.05], 1, 0), null, "a corner with no value: no value, never a blend");
});

test("a probe reads the field interpolated across the triangle hit, and the point in the source's own coordinates and unit", () => {
  const { field } = placed();
  // The point a quarter of the way along A-B and A-C: weights A 0.5, B 0.25, C 0.25, so 5 + 5 + 10.
  const reading = probeAt(field, downOnto(0.25, 0.25), [], UNITS);
  assert.ok(Math.abs(reading.value - 20) < 1e-5, `the value interpolated: ${reading.value}`);
  close(reading.at, [0.25, 0.25, 0.5], "where it is in the source, in metres");
  close(reading.point, [250, 250, 500], "where the view draws it", 1e-3);
  // Beside a corner it reads that corner's value and place.
  const nearB = probeAt(field, downOnto(0.9999, 0.00005), [], UNITS);
  assert.ok(Math.abs(nearB.value - 20) < 1e-2, `beside B: ${nearB.value}`);
  close(nearB.at, SOURCE[1], "beside corner B", 1e-3);
});

test("a probe reads where the point is on the part as the file placed it (`rest`), not where a drawn deformation moved it", () => {
  const rest = new Float32Array(SOURCE.flatMap(gltf));
  const { mesh, field } = placed({ rest });
  // The triangle drawn 0.1 m higher in the source's Z (glTF's Y), as a result drawn deformed is.
  const drawn = mesh.geometry.getAttribute("position");
  for (let vertex = 0; vertex < 3; vertex += 1) drawn.setY(vertex, drawn.getY(vertex) + 0.1);
  mesh.geometry.computeBoundingSphere();
  const reading = probeAt(field, downOnto(0.25, 0.25), [], UNITS);
  close(reading.point, [250, 250, 600], "the ray meets the triangle where it is drawn", 1e-3);
  close(reading.at, [0.25, 0.25, 0.5], "but reads where the point is on the part");
});

test("a probe reads nothing off the model, and nothing Clip has cut away", () => {
  const { field } = placed();
  assert.equal(probeAt(field, downOnto(0.8, 0.8), [], UNITS), null, "beside the triangle");
  // Clip keeps the positive side of its plane: x < 100 world (0.1 m) is cut away.
  const cut = new THREE.Plane(new THREE.Vector3(1, 0, 0), -100);
  assert.equal(probeAt(field, downOnto(0.05, 0.05), [cut], UNITS), null, "cut away");
  assert.ok(probeAt(field, downOnto(0.25, 0.25), [cut], UNITS), "kept");
  // A mesh the view hides is not read.
  field.targets[0].mesh.visible = false;
  assert.equal(probeAt(field, downOnto(0.25, 0.25), [], UNITS), null, "hidden");
});

test("a reading in words: the field, its value in the surface's own format (the colour bar's) and its units; where it is as Measure reads a vertex", () => {
  const field = { name: "Pressure", units: "Pa", format: value => value.toFixed(0) };
  assert.equal(valueText(field, 388.0849, "no value"), "Pressure 388 Pa");
  assert.equal(valueText(field, null, "no value"), "Pressure no value");
  assert.equal(amountText({ units: "", format: String }, 2, "no value"), "2", "a field without units says none");
  assert.equal(positionText({ at: [0.1, -0.005, 0.005] }, UNITS), "X 0.1000  Y -0.0050  Z 0.0050 m");
});

test("a pin is a place: another field drawn there reads at it, so every pin reads the field shown", () => {
  const { field } = placed();
  const { place } = probeAt(field, downOnto(0.25, 0.25), [], UNITS);
  const cp = { ...field, name: "Cp", units: "", targets: [{ ...field.targets[0], values: new Float32Array([1, 2, 4]) }] };
  assert.ok(Math.abs(valueAt(cp, place) - 2) < 1e-5, `Cp at the pressure's pin: ${valueAt(cp, place)}`);
  assert.equal(valueAt({ ...field, targets: [] }, place), null, "a field not drawn on that mesh reads none");
});

test("a pin keeps its number for its life: removing one renumbers none, and numbering starts again once none is left", () => {
  const reading = { place: null, at: [0, 0, 0], point: [0, 0, 0] };
  let session = { pins: [], next: 1 };
  for (let count = 0; count < 3; count += 1) session = addPin(session, reading);
  assert.deepEqual(session.pins.map(pin => pin.number), [1, 2, 3]);
  session = { ...session, pins: session.pins.filter(pin => pin.number !== 2) };
  assert.deepEqual(session.pins.map(pin => pin.number), [1, 3], "pin 3 stays 3");
  session = addPin(session, reading);
  assert.deepEqual(session.pins.map(pin => pin.number), [1, 3, 4], "a new pin takes a number not given before");
  session = addPin({ ...session, pins: [] }, reading);
  assert.deepEqual(session.pins.map(pin => pin.number), [1], "with none left, from 1");
});

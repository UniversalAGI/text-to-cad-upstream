import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";

import { createAxisSpan } from "./stageAxisSpan.js";

function camera(kind, position, target) {
  const view = kind === "orthographic"
    ? new THREE.OrthographicCamera(-0.32, 0.32, 0.2, -0.2, 0.1, 100)
    : new THREE.PerspectiveCamera(30, 1.6, 0.01, 100);
  view.position.set(...position);
  view.up.set(0, 0, 1);
  view.lookAt(...target);
  view.updateMatrixWorld();
  view.updateProjectionMatrix();
  return view;
}
const near = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-9, `${message}: ${actual} vs ${expected}`);

test("the part of a vertical line in view is cut to the view, wherever its ends are", () => {
  const span = createAxisSpan(THREE);
  const side = camera("orthographic", [0.03, -9, 0.02], [0.03, 0, 0.02]);
  const seen = span(side, 0, 0, -20, 20);
  near(seen.low, 0.02 - 0.2 * 1.1, "the line starts a margin below the view");
  near(seen.high, 0.02 + 0.2 * 1.1, "and ends a margin above it");
  assert.equal(span(side, 5, 0, -20, 20), null, "a line off to the side is not drawn");
  const top = camera("orthographic", [0.03, 0.02, 10], [0.03, 0.02, 0]);
  assert.deepEqual(span(top, 0, 0, -20, 20), { low: -20, high: 20 }, "looking along the line, all of it is in view");
});

test("a perspective camera draws only the line in front of it", () => {
  const span = createAxisSpan(THREE);
  const behind = camera("perspective", [0, -10, 0], [0, -20, 0]);
  assert.equal(span(behind, 0, 0, -20, 20), null);
  const facing = camera("perspective", [0, -0.4, 0], [0, 0, 0]);
  const seen = span(facing, 0, 0, -20, 20);
  assert.ok(seen.low < 0 && seen.high > 0 && seen.high - seen.low < 1, `a short stretch about the target: ${JSON.stringify(seen)}`);
});

import assert from "node:assert/strict";
import test from "node:test";

import { viewerDepthSettings, viewerLogarithmicDepthBuffer } from "./renderDepthPolicy.js";

test("all interactive presets use one shadow-compatible depth policy", () => {
  assert.equal(viewerLogarithmicDepthBuffer(false), false);
  assert.equal(viewerLogarithmicDepthBuffer(true), false);
});

test("depth fitting includes Grid, as drawn where it follows the view, independently of Floor and omits disabled guides", () => {
  const runtime = { gridHelper: { position: { x: 10, y: 20, z: 0 }, scale: { x: 800, y: 600, z: 1 } } };
  assert.deepEqual(viewerDepthSettings(runtime).gridBounds, { min: [-390, -280, 0], max: [410, 320, 0] });
  assert.equal(viewerDepthSettings(runtime).groundZ, null);
  runtime.photographicStudio = { ground: { position: { z: -5 } } };
  assert.equal(viewerDepthSettings(runtime).groundZ, -5);
  runtime.gridHelper = null;
  assert.equal(viewerDepthSettings(runtime).gridBounds, null);
});

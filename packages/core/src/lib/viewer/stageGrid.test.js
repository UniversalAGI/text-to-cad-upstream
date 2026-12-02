import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";

import { THEME_FLOOR_MODES } from "../themeSettings.js";
import { DEFAULT_AUTO_ZOOM_PADDING } from "./autoZoom.js";
import { VIEWER_SCENE_SCALE } from "./sceneScale.js";
import { viewGridDefaults } from "../../common/viewSettings.js";
import { resolveCadGridSettings } from "../../common/cadInk.js";
import {
  buildGridConfig,
  createGridMesh,
  gridScreenMap,
  GRID_FADE_END_FRAMINGS,
  GRID_FADE_START_FRAMINGS,
  GRID_LINE_DEFAULTS,
  GRID_TARGET_VISIBLE_CELLS,
  niceGridStep,
  updateGridHelper,
  updateOriginAxis
} from "./stageGrid.js";

function createRuntime() {
  return { THREE, scene: new THREE.Scene() };
}

const style = { color: "#123456", xAxisColor: "#ff0000", yAxisColor: "#00ff00", opacity: 0.5 };
const hex = color => `#${color.getHexString()}`;

test("grid steps are round: 1, 2 or 5 x 10^n, a major every 5 minors, as on UniversalAGI's platform", () => {
  assert.equal(niceGridStep(0.06), 0.1);
  assert.equal(niceGridStep(6), 10);
  assert.equal(niceGridStep(1.5), 2);
  for (const radius of [0.3, 4, 12, 75, 260, 3000]) {
    const { cellSize, majorEvery } = buildGridConfig(radius, VIEWER_SCENE_SCALE.CAD);
    const digit = Math.round(cellSize / 10 ** Math.floor(Math.log10(cellSize) + 1e-9));
    assert.ok([1, 2, 5].includes(digit), `${cellSize} is a round step`);
    assert.equal(majorEvery, 5);
  }
});

test("about ten minor cells cross the default framing, at any scale; density scales the count", () => {
  for (const [radius, scale] of [[12, VIEWER_SCENE_SCALE.CAD], [480, VIEWER_SCENE_SCALE.CAD], [0.12, VIEWER_SCENE_SCALE.URDF]]) {
    const framing = radius * 2 * DEFAULT_AUTO_ZOOM_PADDING;
    const cells = framing / buildGridConfig(radius, scale).cellSize;
    // The nearest round step is within a factor of ~1.6 of the target.
    assert.ok(cells > GRID_TARGET_VISIBLE_CELLS / 1.6 && cells < GRID_TARGET_VISIBLE_CELLS * 1.6, `${cells} cells at radius ${radius}`);
  }
  const normal = buildGridConfig(12, VIEWER_SCENE_SCALE.CAD);
  const dense = buildGridConfig(12, VIEWER_SCENE_SCALE.CAD, { grid: { density: 4 } });
  assert.ok(dense.cellSize < normal.cellSize / 2);
  // Density changes the step, never the grid's reach.
  assert.equal(dense.size, normal.size);
});

test("the grid fills the default view and only dissolves far out; its square holds the whole fade", () => {
  const config = buildGridConfig(12, VIEWER_SCENE_SCALE.CAD);
  const framing = 24 * DEFAULT_AUTO_ZOOM_PADDING;
  // Full strength past the corners of the default framing, gone only several framings out.
  assert.ok(GRID_FADE_START_FRAMINGS >= 1, "no fade inside the default view");
  assert.ok(GRID_FADE_END_FRAMINGS >= GRID_FADE_START_FRAMINGS * 3, "a long, gentle fade");
  assert.equal(config.fadeStart, framing * GRID_FADE_START_FRAMINGS);
  assert.equal(config.fadeEnd, framing * GRID_FADE_END_FRAMINGS);
  assert.equal(config.size, config.fadeEnd * 2);
});

test("graph paper: the platform's neutral grey ink the viewer and the snapshot share, majors stronger than minors", () => {
  for (const appearance of ["light", "dark"]) {
    const { color, opacity } = GRID_LINE_DEFAULTS[appearance];
    const { r, g, b } = new THREE.Color(color);
    assert.ok(Math.max(r, g, b) - Math.min(r, g, b) < 0.1, `${appearance} ${color} is a grey, not a hue`);
    const viewer = viewGridDefaults(appearance);
    assert.deepEqual([viewer.color, viewer.opacity], [color, opacity], `the viewer's ${appearance} grid`);
    const snapshot = resolveCadGridSettings({ enabled: true }, { colorMode: appearance });
    assert.deepEqual([snapshot.color, snapshot.opacity], [color, opacity], `the snapshot's ${appearance} grid`);
  }
  const { fragmentShader } = createGridMesh(THREE, { ...buildGridConfig(12, VIEWER_SCENE_SCALE.CAD), ...style }).material;
  const [, minorWidth] = fragmentShader.match(/gridLines\(minorAt \/ minorStep, unitsPerPixel \/ minorStep, ([\d.]+)/);
  const [, majorWidth] = fragmentShader.match(/gridLines\(majorAt \/ majorStep, unitsPerPixel \/ majorStep, ([\d.]+)/);
  const [, minorStrength] = fragmentShader.match(/max\(minor \* ([\d.]+), major\)/);
  assert.ok(Number(majorWidth) >= Number(minorWidth));
  assert.ok(Number(minorStrength) < 0.5, "the minors are the fainter lines");
});

test("the grid is one shader quad on the XY plane, drawn behind what is on its plane and never picked", () => {
  const config = { ...buildGridConfig(12, VIEWER_SCENE_SCALE.CAD), ...style };
  const grid = createGridMesh(THREE, config);
  assert.equal(grid.geometry.getAttribute("position").count, 4);
  assert.deepEqual([grid.scale.x, grid.scale.y], [config.size, config.size]);
  const { material } = grid;
  assert.equal(material.isShaderMaterial, true);
  assert.equal(material.transparent, true);
  assert.equal(material.depthWrite, false);
  assert.equal(material.polygonOffset, true);
  assert.ok(material.polygonOffsetFactor > 0);
  assert.equal(hex(material.uniforms.color.value), "#123456");
  assert.equal(hex(material.uniforms.xAxisColor.value), "#ff0000");
  assert.equal(hex(material.uniforms.yAxisColor.value), "#00ff00");
  assert.equal(material.uniforms.minorStep.value, config.cellSize);
  assert.equal(material.uniforms.majorStep.value, config.cellSize * config.majorEvery);
  // Anti-aliased with derivatives, faded by distance and by a grazing view.
  assert.match(material.fragmentShader, /fwidth/);
  assert.match(material.fragmentShader, /smoothstep\(fadeStart, fadeEnd/);
  const hits = [];
  grid.raycast(new THREE.Raycaster(), hits);
  assert.deepEqual(hits, []);
});

test("updateGridHelper keeps one grid, restyles it in place, and disposes it when the grid is off", () => {
  const runtime = createRuntime();
  const disposed = [];
  const disposeSceneObject = object => object && disposed.push(object);
  const draw = (floorZ, grid) => updateGridHelper(runtime, {}, 10, floorZ, VIEWER_SCENE_SCALE.CAD, THEME_FLOOR_MODES.NONE,
    { disposeSceneObject, floorSettings: { grid: { enabled: true, ...style, ...grid } } });

  draw(-2);
  const first = runtime.gridHelper;
  assert.equal(runtime.scene.children[0], first);
  assert.deepEqual(first.position.toArray(), [0, 0, -2]);
  assert.equal(runtime.floorMode, THEME_FLOOR_MODES.GRID);

  draw(3, { color: "#abcdef", opacity: 0.25, density: 2 });
  assert.equal(runtime.gridHelper, first);
  assert.deepEqual(first.position.toArray(), [0, 0, 3]);
  assert.equal(hex(first.material.uniforms.color.value), "#abcdef");
  assert.equal(first.material.uniforms.opacity.value, 0.25);
  assert.equal(first.material.uniforms.minorStep.value, runtime.gridConfig.cellSize);
  assert.deepEqual(disposed, []);

  updateGridHelper(runtime, {}, 10, 0, VIEWER_SCENE_SCALE.CAD, THEME_FLOOR_MODES.STAGE, { disposeSceneObject });
  assert.equal(runtime.gridHelper, null);
  assert.equal(runtime.gridConfig, null);
  assert.deepEqual(disposed, [first]);
});

// The floor point under a pixel, as the grid's shader finds it from `gridScreenMap`: every step in
// single precision, as a GPU works it out. `[x, y]` on the floor, and the same from the nearest major line.
function shaderFloorPoint(map, pixel) {
  const f = Math.fround;
  const m = map.screenToPlane.map(f);
  const px = f(f(pixel[0]) - f(map.viewCentre[0])), py = f(f(pixel[1]) - f(map.viewCentre[1]));
  const part = r => f(f(f(m[r * 3] * px) + f(m[r * 3 + 1] * py)) + m[r * 3 + 2]);
  const rel = [f(part(0) / part(2)), f(part(1) / part(2))];
  return {
    plane: rel.map((value, axis) => f(f(map.anchor[axis]) + value)),
    fromMajor: rel.map((value, axis) => f(f(map.anchorMajor[axis]) + value))
  };
}

// The floor point under a pixel in double precision: where the eye's line through it meets the floor.
function exactFloorPoint(camera, viewport, pixel, floorZ) {
  const ndc = [(pixel[0] - viewport.x) / viewport.z * 2 - 1, (pixel[1] - viewport.y) / viewport.w * 2 - 1];
  const near = new THREE.Vector3(ndc[0], ndc[1], -1).unproject(camera);
  const far = new THREE.Vector3(ndc[0], ndc[1], 1).unproject(camera);
  const t = (floorZ - near.z) / (far.z - near.z);
  return [near.x + (far.x - near.x) * t, near.y + (far.y - near.y) * t];
}

function gridMapFor(camera, viewport, floorZ, steps = { minorStep: 1000, majorStep: 5000 }) {
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();
  return gridScreenMap({ projection: camera.projectionMatrix.elements, view: camera.matrixWorldInverse.elements, viewport, floorZ, ...steps });
}

const PIXELS = [[0, 0], [1, 1], [511.5, 383.5], [800, 100], [137, 700], [1023, 767]];

test("the grid finds a pixel's floor point to a small part of a pixel in a view a twentieth of a millimetre wide", () => {
  // A six-metre model's sheet is some hundred metres wide; a position interpolated across it in
  // single precision is good to a few thousandths of a millimetre, a tenth of this whole view.
  const viewport = new THREE.Vector4(0, 0, 1024, 768);
  const pixelSize = 0.05 / viewport.z;
  for (const target of [[0, 0, 0], [5000, 0, 0], [0, -10000, 0], [15000, 5000.01, 0], [1234.5678, 987.6543, 0]]) {
    const camera = new THREE.OrthographicCamera(-0.025, 0.025, 0.01875, -0.01875, 1, 40000);
    camera.up.set(0, 0, 1);
    camera.position.set(target[0] + 4000, target[1] - 5000, 6000);
    camera.lookAt(...target);
    const map = gridMapFor(camera, viewport, 0);
    assert.ok(map, "a slanted view has a map");
    for (const pixel of PIXELS) {
      const exact = exactFloorPoint(camera, viewport, pixel, 0);
      const { plane, fromMajor } = shaderFloorPoint(map, pixel);
      for (const axis of [0, 1]) {
        // The axes: the place itself, wherever the axis it is measured from runs through the view.
        if (Math.abs(target[axis]) < 1) {
          assert.ok(Math.abs(plane[axis] - exact[axis]) < pixelSize / 20, `axis ${axis} at ${pixel} looking at ${target}`);
        }
        // The lines: the place from the nearest major line, wherever one runs through the view.
        const exactFromMajor = exact[axis] - Math.round(exact[axis] / 5000) * 5000;
        if (Math.abs(exactFromMajor) < 1) {
          assert.ok(Math.abs(fromMajor[axis] - exactFromMajor) < pixelSize / 20, `line ${axis} at ${pixel} looking at ${target}`);
        }
      }
    }
  }
});

test("the grid's floor map holds in perspective, off-centre viewports and on a raised floor", () => {
  const viewport = new THREE.Vector4(40, 25, 1280, 720);
  const camera = new THREE.PerspectiveCamera(35, 1280 / 720, 0.01, 50000);
  camera.up.set(0, 0, 1);
  camera.position.set(0.9, -1.4, 12 + 1.1);
  camera.lookAt(0.2, 0.1, 12);
  const map = gridMapFor(camera, viewport, 12);
  assert.ok(map);
  assert.deepEqual(map.viewCentre, [680, 385]);
  const pixelSize = Math.hypot(...exactFloorPoint(camera, viewport, [680, 385], 12).map((value, axis) => value - exactFloorPoint(camera, viewport, [681, 385], 12)[axis]));
  for (const pixel of [[40, 25], [680, 385], [1319, 744], [300, 600], [1100, 90]]) {
    const exact = exactFloorPoint(camera, viewport, pixel, 12);
    const { plane } = shaderFloorPoint(map, pixel);
    assert.ok(Math.hypot(plane[0] - exact[0], plane[1] - exact[1]) < pixelSize / 10, `at ${pixel}`);
  }
});

test("the grid falls back to the sheet's own position where the floor is edge-on or there is no viewport", () => {
  const side = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
  side.up.set(0, 0, 1);
  side.position.set(0, -10, 0);
  side.lookAt(0, 0, 0);
  assert.equal(gridMapFor(side, new THREE.Vector4(0, 0, 800, 600), 0), null);
  const top = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
  top.position.set(0, 0, 10);
  top.lookAt(0, 0, 0);
  assert.equal(gridMapFor(top, new THREE.Vector4(0, 0, 0, 0), 0), null);
  // A view looking away from the floor still has a map, measured from the origin.
  const away = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
  away.up.set(0, 0, 1);
  away.position.set(0, -5, 2);
  away.lookAt(0, 0, 6);
  assert.deepEqual(gridMapFor(away, new THREE.Vector4(0, 0, 800, 800), 0)?.anchor, [0, 0]);
});

// A tilted perspective view from (0, -20, 7) at (0, 0, `lookAtZ`): the eye's height is 7 whichever way it looks.
function tiltedPerspective(lookAtZ) {
  const camera = new THREE.PerspectiveCamera(35, 16 / 9, 0.1, 500);
  camera.up.set(0, 0, 1);
  camera.position.set(0, -20, 7);
  camera.lookAt(0, 0, lookAtZ);
  return camera;
}

test("a tilted perspective view with its eye in a raised floor has no map, and one above it has", () => {
  const viewport = new THREE.Vector4(0, 0, 1280, 720);
  const camera = tiltedPerspective(-3);
  assert.equal(gridMapFor(camera, viewport, 7), null, "the eye in the floor is edge-on");
  assert.ok(gridMapFor(camera, viewport, 0), "the eye 7 above a floor at 0 is not");
});

test("the eye's height is the camera's position, not the view matrix's third row applied to it", () => {
  const viewport = new THREE.Vector4(0, 0, 1280, 720);
  const camera = tiltedPerspective(5);
  camera.updateMatrixWorld(true);
  const v = camera.matrixWorldInverse.elements;
  // What the third row of the view matrix times its translation comes to: -2.9 here, not the eye's 7.
  const notTheEyeHeight = -(v[2] * v[12] + v[6] * v[13] + v[10] * v[14]);
  assert.ok(Math.abs(notTheEyeHeight - 7) > 9, `${notTheEyeHeight}`);
  assert.ok(gridMapFor(camera, viewport, notTheEyeHeight), "a floor at that height is well below the eye, not edge-on");
});

test("each draw gives the grid's shader its map for that camera and viewport", () => {
  const grid = createGridMesh(THREE, { ...buildGridConfig(3110, VIEWER_SCENE_SCALE.CAD), ...style });
  grid.updateMatrixWorld(true);
  const camera = new THREE.OrthographicCamera(-0.05, 0.05, 0.05, -0.05, 1, 40000);
  camera.position.set(250, 100, 5000);
  camera.lookAt(250, 100, 0);
  camera.updateMatrixWorld(true);
  const renderer = { getCurrentViewport: target => target.set(0, 0, 900, 900) };
  grid.onBeforeRender(renderer, null, camera);
  const { uniforms } = grid.material;
  assert.equal(uniforms.screenMapped.value, 1);
  assert.deepEqual(uniforms.viewCentre.value.toArray(), [450, 450]);
  assert.ok(Math.abs(uniforms.planeAnchor.value.x - 250) < 1e-6 && Math.abs(uniforms.planeAnchor.value.y - 100) < 1e-6);
  assert.ok(Math.abs(uniforms.anchorMinor.value.x) <= uniforms.minorStep.value / 2);
  // A renderer that cannot say its viewport leaves the shader on the sheet's own position.
  grid.onBeforeRender({}, null, camera);
  assert.equal(uniforms.screenMapped.value, 0);
});

test("the Z axis is drawn only where the camera sees it, whatever its length", () => {
  const runtime = createRuntime();
  updateOriginAxis(runtime, {}, 3000, 0, { floorSettings: { axis: { enabled: true } } });
  const axis = runtime.originAxis;
  const view = new THREE.OrthographicCamera(-0.32, 0.32, 0.2, -0.2, 0.1, 100);
  view.position.set(0.03, -9, 0.02);
  view.up.set(0, 0, 1);
  view.lookAt(0.03, 0, 0.02);
  view.updateMatrixWorld();
  axis.onBeforeRender(null, runtime.scene, view);
  assert.ok(axis.scale.z > 0.4 && axis.scale.z < 0.5, `a short stretch of an axis ${axis.userData.length * 2} long: ${axis.scale.z}`);
  assert.ok(Math.abs(axis.position.z - (0.02 - 0.22)) < 1e-9);
  assert.equal(axis.matrixWorld.elements[14], axis.position.z, "its transform is the one it is drawn with");
  view.position.set(50, -9, 0.02);
  view.lookAt(50, 0, 0.02);
  view.updateMatrixWorld();
  axis.onBeforeRender(null, runtime.scene, view);
  assert.equal(axis.scale.z, 0, "an axis out of view collapses to nothing");
});

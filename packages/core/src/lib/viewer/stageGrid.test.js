import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";

import { THEME_FLOOR_MODES } from "../themeSettings.js";
import { DEFAULT_AUTO_ZOOM_PADDING, fitDistanceForRadius } from "./autoZoom.js";
import { VIEWER_SCENE_SCALE } from "./sceneScale.js";
import { viewGridDefaults } from "../../common/viewSettings.js";
import { resolveCadGridSettings } from "../../common/cadInk.js";
import {
  buildGridConfig,
  createGridMesh,
  followGridToView,
  gridFootprint,
  GRID_FADE_END_DISTANCES,
  GRID_FADE_START_DISTANCES,
  GRID_MAX_CELLS_ACROSS,
  gridLevel,
  GRID_LINE_DEFAULTS,
  GRID_MAJOR_EVERY,
  GRID_TARGET_VISIBLE_CELLS,
  niceGridStep,
  updateGridHelper
} from "./stageGrid.js";

function createRuntime() {
  return { THREE, scene: new THREE.Scene() };
}

const style = { color: "#123456", minorColor: "#654321", originColor: "#fedcba", opacity: 0.5 };
const hex = color => `#${color.getHexString()}`;

test("grid steps are round: 1, 2 or 5 x 10^n, a major every fifth minor, as the platform's", () => {
  assert.equal(niceGridStep(0.06), 0.1);
  assert.equal(niceGridStep(6), 10);
  assert.equal(niceGridStep(1.5), 2);
  assert.equal(GRID_MAJOR_EVERY, 5);
  for (const radius of [0.3, 4, 12, 75, 260, 3000]) {
    const { cellSize, majorEvery } = buildGridConfig(radius, VIEWER_SCENE_SCALE.CAD);
    const digit = Math.round(cellSize / 10 ** Math.floor(Math.log10(cellSize) + 1e-9));
    assert.ok([1, 2, 5].includes(digit), `${cellSize} is a round step`);
    assert.equal(majorEvery, GRID_MAJOR_EVERY);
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
  // Density changes the step alone.
  assert.equal(dense.majorEvery, normal.majorEvery);
});

// Where the frame's point (`x`, `y` in -1..1) meets the floor, and the grid there: whether its quad
// covers it and the strength of its fade (the shader's smoothstep, over depth behind the target); null
// where that point looks above the horizon.
function floorUnder(grid, camera, x, y) {
  const raycaster = new THREE.Raycaster();
  raycaster.setFromCamera(new THREE.Vector2(x, y), camera);
  // An orthographic ray may meet the floor behind its near plane: the frame still shows it.
  if (camera.isOrthographicCamera) raycaster.ray.origin.addScaledVector(raycaster.ray.direction, -1e6);
  const hit = raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), new THREE.Vector3());
  if (!hit) return null;
  const { targetDepth, fadeStart, fadeEnd } = grid.material.uniforms;
  const behind = -hit.clone().applyMatrix4(camera.matrixWorldInverse).z - targetDepth.value;
  const t = Math.min(1, Math.max(0, (behind - fadeStart.value) / (fadeEnd.value - fadeStart.value)));
  const { min, max } = gridFootprint(grid);
  // The frame's own corner is on the footprint's edge: computed two ways, it may differ in the last digits.
  const slack = 1e-9 * (max[0] - min[0] + max[1] - min[1]);
  return {
    fade: 1 - t * t * (3 - 2 * t),
    covered: hit.x >= min[0] - slack && hit.x <= max[0] + slack && hit.y >= min[1] - slack && hit.y <= max[1] + slack
  };
}

// The views the next tests fit the grid to: [name, camera, target, the frame's y whose floor is far
// behind the target in a tilted view, or null].
function viewsOf(fit) {
  const aim = (camera, target, distance, elevationDegrees = 35.26, azimuthDegrees = -45) => {
    const elevation = (elevationDegrees * Math.PI) / 180, azimuth = (azimuthDegrees * Math.PI) / 180;
    camera.position.set(Math.cos(elevation) * Math.cos(azimuth), Math.cos(elevation) * Math.sin(azimuth), Math.sin(elevation))
      .multiplyScalar(distance).add(target);
    camera.up.set(0, 0, 1);
    camera.lookAt(target);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
    return camera;
  };
  const perspective = () => new THREE.PerspectiveCamera(48, 1.5, 0.1, 1e7);
  const halfHeight = fit * Math.tan((24 * Math.PI) / 180);
  const orthographic = zoom =>
    Object.assign(new THREE.OrthographicCamera(-halfHeight * 1.5, halfHeight * 1.5, halfHeight, -halfHeight, 0.1, 1e7), { zoom });
  const origin = new THREE.Vector3();
  const panned = new THREE.Vector3(900, -600, 0);
  return [
    ["the default view", aim(perspective(), origin, fit), origin, null],
    ["zoomed out twenty times", aim(perspective(), origin, fit * 20), origin, null],
    ["panned far from the origin", aim(perspective(), panned, fit), panned, null],
    ["tilted low", aim(perspective(), origin, fit, 8), origin, 0.25],
    ["the front, just above the floor", aim(perspective(), origin, fit, 5, -90), origin, 0.18],
    ["orthographic", aim(orthographic(1), origin, fit * 40), origin, null],
    ["orthographic, zoomed out twenty times", aim(orthographic(0.05), origin, fit * 800), origin, null],
    ["orthographic, tilted low", aim(orthographic(1), origin, fit * 40, 10), origin, 1],
    ["orthographic front, just above the floor", aim(orthographic(1), origin, fit * 40, 5, -90), origin, 1]
  ];
}

test("the grid covers all the floor a frame shows before its fade ends, in either projection, at any zoom, pan or tilt", () => {
  const grid = createGridMesh(THREE, { ...buildGridConfig(12, VIEWER_SCENE_SCALE.CAD), ...style });
  for (const [name, camera, target] of viewsOf(fitDistanceForRadius(null, 12))) {
    followGridToView(grid, camera, target);
    for (let x = -1; x <= 1; x += 0.25) {
      for (let y = -1; y <= 1; y += 0.25) {
        const floor = floorUnder(grid, camera, x, y);
        if (floor && floor.fade > 0) assert.ok(floor.covered, `${name}: the floor under (${x}, ${y}) is drawn, so no edge of the grid shows`);
      }
    }
  }
});

test("the floor under the frame's bottom edge is always drawn, in every view; the grid dissolves only behind what the view looks at", () => {
  const grid = createGridMesh(THREE, { ...buildGridConfig(12, VIEWER_SCENE_SCALE.CAD), ...style });
  for (const [name, camera, target, back] of viewsOf(fitDistanceForRadius(null, 12))) {
    followGridToView(grid, camera, target);
    const { fadeStart, fadeEnd } = grid.material.uniforms;
    assert.ok(Math.abs(fadeEnd.value / fadeStart.value - GRID_FADE_END_DISTANCES / GRID_FADE_START_DISTANCES) < 1e-9);
    for (const x of [-1, -0.5, 0, 0.5, 1]) {
      const floor = floorUnder(grid, camera, x, -1);
      assert.ok(floor && floor.fade === 1 && floor.covered, `${name}: the floor under the bottom edge at (${x}, -1) is drawn whole`);
    }
    if (back !== null) assert.ok((floorUnder(grid, camera, 0, back)?.fade ?? 0) < 0.05, `${name}: the floor far behind, at (0, ${back}), has dissolved`);
  }
});

test("the grid keeps the part's step at any working zoom and steps up fivefold, for the whole view at once, only zoomed far out", () => {
  const cell = buildGridConfig(12, VIEWER_SCENE_SCALE.CAD).cellSize;
  assert.deepEqual(gridLevel(cell, cell * 11), { step: cell, blend: 0 }, "the default view's ten-odd cells");
  assert.deepEqual(gridLevel(cell, cell * GRID_MAX_CELLS_ACROSS), { step: cell, blend: 0 });
  const halfway = gridLevel(cell, cell * GRID_MAX_CELLS_ACROSS * 5 ** 1.5);
  assert.ok(Math.abs(halfway.step / cell - 5) < 1e-9 && Math.abs(halfway.blend - 0.5) < 1e-9, "a level and a half up");
  // Seamless: just short of a level the minors have faded and the majors are the minors; at it, the
  // next level's minors are those same lines.
  const before = gridLevel(cell, cell * GRID_MAX_CELLS_ACROSS * 25 * (1 - 1e-9));
  const at = gridLevel(cell, cell * GRID_MAX_CELLS_ACROSS * 25);
  assert.ok(before.blend > 0.999 && Math.abs((before.step * 5) / at.step - 1) < 1e-9 && at.blend < 1e-9);
  // In a view: the default framing keeps the step; twenty times out, the whole grid has stepped up.
  const grid = createGridMesh(THREE, { ...buildGridConfig(12, VIEWER_SCENE_SCALE.CAD), ...style });
  const [[, home, homeTarget], [, far, farTarget]] = viewsOf(fitDistanceForRadius(null, 12));
  followGridToView(grid, home, homeTarget);
  assert.deepEqual([grid.material.uniforms.minorStep.value, grid.material.uniforms.levelBlend.value], [cell, 0]);
  followGridToView(grid, far, farTarget);
  assert.ok(grid.material.uniforms.minorStep.value >= cell * 5, "zoomed out twenty times");
});

test("seen from below the floor the grid's lines are gone and its origin dot alone shows, as on the platform", () => {
  const { fragmentShader } = createGridMesh(THREE, { ...buildGridConfig(12, VIEWER_SCENE_SCALE.CAD), ...style }).material;
  // The edge-on fade reads the eye's side of the floor: below it, the lines are multiplied away.
  assert.match(fragmentShader, /lines \*= smoothstep\(0\.0088, 0\.0350, toEye\.z\);/);
  // The dot is laid over the lines after every fade, so it shows from any side.
  assert.match(fragmentShader, /lines \*= smoothstep[^;]*;\s*vec4 ink = over\(lines, originColor, originDot\);/);
});

test("neutral greys the viewer and the snapshot share: majors stand out from minors, the origin's dot from both", () => {
  const channels = ink => [1, 3, 5].map(at => parseInt(ink.slice(at, at + 2), 16) / 255);
  const lightness = ink => (Math.max(...channels(ink)) + Math.min(...channels(ink))) / 2;
  for (const appearance of ["light", "dark"]) {
    const { color, minorColor, originColor, opacity } = GRID_LINE_DEFAULTS[appearance];
    for (const ink of [color, minorColor, originColor]) {
      // The platform's dark greys lean a touch cool (#a0a0b0); still a grey.
      assert.ok(Math.max(...channels(ink)) - Math.min(...channels(ink)) < 0.1, `${appearance} ${ink} is a grey, not a hue`);
    }
    // On a dark backdrop the brighter ink stands out; on a light one, the darker.
    const contrast = ink => appearance === "dark" ? lightness(ink) : 1 - lightness(ink);
    assert.ok(contrast(color) > contrast(minorColor), `${appearance} majors over minors`);
    assert.ok(contrast(originColor) > contrast(color), `${appearance} the origin's dot over the majors`);
    const viewer = viewGridDefaults(appearance);
    assert.deepEqual([viewer.color, viewer.opacity], [color, opacity], `the viewer's ${appearance} grid`);
    const snapshot = resolveCadGridSettings({ enabled: true }, { colorMode: appearance });
    assert.deepEqual([snapshot.color, snapshot.minorColor, snapshot.originColor, snapshot.opacity],
      [color, minorColor, originColor, opacity], `the snapshot's ${appearance} grid`);
  }
});

test("the grid is one shader quad on the XY plane, drawn behind what is on its plane and never picked", () => {
  const config = { ...buildGridConfig(12, VIEWER_SCENE_SCALE.CAD), ...style };
  const grid = createGridMesh(THREE, config);
  assert.equal(grid.geometry.getAttribute("position").count, 4);
  const { material } = grid;
  assert.equal(material.isShaderMaterial, true);
  assert.equal(material.transparent, true);
  assert.equal(material.depthWrite, false);
  assert.equal(material.polygonOffset, true);
  assert.ok(material.polygonOffsetFactor > 0);
  assert.equal(hex(material.uniforms.color.value), "#123456");
  assert.equal(hex(material.uniforms.minorColor.value), "#654321");
  assert.equal(hex(material.uniforms.originColor.value), "#fedcba");
  assert.equal(material.uniforms.minorStep.value, config.cellSize);
  // Anti-aliased with derivatives, its lines blending into their average where its cells shrink to
  // a few pixels, faded radially and by a grazing view.
  assert.match(material.fragmentShader, /fwidth/);
  assert.match(material.fragmentShader, /smoothstep\(vec2\(0\.25\), vec2\(0\.50\), cellsPerPixel\)/);
  // One step divides x and y alike over the whole floor, so the cells are square and one size: no
  // level is chosen per pixel.
  assert.match(material.fragmentShader, /vec2 fine = plane \/ minorStep;/);
  assert.doesNotMatch(material.fragmentShader, /lod/);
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

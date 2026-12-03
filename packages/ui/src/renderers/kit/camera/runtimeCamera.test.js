import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';

import {
  beginCameraDrag,
  cancelCameraTransition,
  captureRuntimeViewportFitScale,
  easeSettle,
  glideRuntimeViewport,
  readPerspectiveSnapshot,
  stepCameraTransition,
  syncRuntimeViewportFraming,
  transitionCameraByStep,
  transitionCameraToPerspectiveSnapshot,
  turnCameraTo,
  zoomRuntimeToBounds,
} from './runtimeCamera.js';
import { viewPlaneCameraBasis, WORLD_UP } from './viewportCameraKit.js';
import { viewDrag } from './turntable.js';

/**
 * An eased camera move turns the camera about its target: its eye goes round, never through it. A camera
 * turned over (a board's Flip: the eye over the board's left-to-right axis, `[x, -y, -z]` from its target,
 * the up kept) from straight above went on a chord through its target and jumped a half turn in a frame.
 */

const TARGET = [10, -20, 0];
function runtimeAt(direction, distance = 150, up = WORLD_UP) {
  const camera = new THREE.OrthographicCamera(-50, 50, 40, -40, 0.01, 10000);
  camera.position.set(...TARGET.map((value, axis) => value + direction[axis] * distance));
  camera.up.set(...up);
  camera.lookAt(...TARGET);
  return { THREE, camera, controls: { target: new THREE.Vector3(...TARGET), update() {}, dispatchEvent() {} } };
}
/** Every frame of a move, 60 a second, until it is done: the eye, the way it looks, the screen's up and its right. */
function framesOf(runtime, to) {
  assert.equal(transitionCameraToPerspectiveSnapshot(runtime, to), true);
  const { startTime } = runtime.cameraTransition;
  const frames = [];
  for (let at = 0; ; at += 1000 / 60) {
    const moving = stepCameraTransition(runtime, startTime + at);
    runtime.camera.updateMatrixWorld();
    frames.push({ eye: runtime.camera.position.clone(), look: runtime.camera.getWorldDirection(new THREE.Vector3()),
      up: new THREE.Vector3(0, 1, 0).applyQuaternion(runtime.camera.quaternion), right: new THREE.Vector3(1, 0, 0).applyQuaternion(runtime.camera.quaternion) });
    if (!moving) return frames;
  }
}
const turnedOver = runtime => {
  const offset = runtime.camera.position.clone().sub(runtime.controls.target);
  return { position: [offset.x, -offset.y, -offset.z].map((value, axis) => value + TARGET[axis]), target: [...TARGET], up: runtime.camera.up.toArray() };
};
const degrees = (a, b) => THREE.MathUtils.radToDeg(a.angleTo(b));
// The most a half turn eased over the move's 280 ms turns in one frame at 60 a second: the ease's steepest
// (three times its mean) is 180° × 3 / 16.8 frames, about 32°. A jump is a half turn, or a quarter, in one.
const MOST_PER_FRAME = 40;
/** The move is a turn: the eye at its distance, the view and the screen's up turning each frame, never jumping. */
function assertTurns(frames, label) {
  const target = new THREE.Vector3(...TARGET);
  for (const frame of frames) assert.ok(Math.abs(frame.eye.distanceTo(target) - 150) < 1e-6, `${label}: the eye keeps its distance`);
  for (let index = 1; index < frames.length; index += 1) {
    assert.ok(degrees(frames[index - 1].look, frames[index].look) < MOST_PER_FRAME, `${label}: the view turns, frame ${index}`);
    assert.ok(degrees(frames[index - 1].up, frames[index].up) < MOST_PER_FRAME, `${label}: the screen's up turns with it, frame ${index}`);
  }
}

// Straight above as the view cube's top face and a double-click's Look at leave it: exactly on the pole,
// +Y up the screen.
const TOP = viewPlaneCameraBasis({ direction: [0, 0, 1], up: [0, 1, 0] }, WORLD_UP);

test("Flip from straight above turns the camera over about its target, the screen's up kept, and lands on the camera turned over", () => {
  const runtime = runtimeAt(TOP.direction, 150, TOP.up);
  const start = { up: new THREE.Vector3(0, 1, 0).applyQuaternion(runtime.camera.quaternion), right: new THREE.Vector3(1, 0, 0).applyQuaternion(runtime.camera.quaternion) };
  const to = turnedOver(runtime);
  const frames = framesOf(runtime, to);
  assertTurns(frames, 'at the pole');
  // A half turn about the screen's up, the eye going the screen's right: the screen's up the same throughout,
  // the board seen from below at the end mirrored left to right, as the 2D view's back is.
  const middle = frames[Math.floor(frames.length / 2)];
  assert.ok(middle.eye.clone().sub(runtime.controls.target).dot(start.right) > 140, 'half way, the eye is at the screen\'s right');
  for (const frame of frames) assert.ok(frame.up.dot(start.up) > 0.999, 'the screen\'s up never moves');
  const end = frames.at(-1);
  assert.deepEqual(runtime.camera.position.toArray().map(value => Math.round(value * 1e6) / 1e6), to.position.map(value => Math.round(value * 1e6) / 1e6));
  assert.deepEqual(runtime.camera.up.toArray(), to.up, 'it ends on the up it was sent: the screen\'s, kept');
  assert.ok(end.right.dot(start.right) < -0.999, 'mirrored left to right');
});

test('near the pole, and from any side of it, the turn is the same: no frame jumps, and its way is the pole\'s on its side', () => {
  const top = runtimeAt(TOP.direction, 150, TOP.up);
  const pole = framesOf(top, turnedOver(top));
  for (const [x, y] of [[1e-6, -1e-4], [0.02, -0.03], [0.09, -0.07], [-0.09, 0.05], [0.3, -0.2]]) {
    const runtime = runtimeAt(new THREE.Vector3(x, y, 1).normalize().toArray());
    const frames = framesOf(runtime, turnedOver(runtime));
    assertTurns(frames, `off the pole by ${x}, ${y}`);
    // Leaning to the right of the pole, the way is the pole's own: half way the eye is where the pole's is, as near as it leans.
    if (x > 0 && Math.hypot(x, y) < 0.05) {
      const half = frames[Math.floor(frames.length / 2)].eye, poleHalf = pole[Math.floor(pole.length / 2)].eye;
      assert.ok(half.distanceTo(poleHalf) < 150 * Math.hypot(x, y) * 3, `half way, beside the pole's turn: ${half.distanceTo(poleHalf)}`);
    }
  }
});

test("a camera that comes up from under the board to Home's tilt from below stays under it all the way", () => {
  // Entered in 3D from a board's bottom: head on from below (looking up, the 2D view's up), easing to Home turned over.
  const runtime = runtimeAt([0, 0, -1], 150, [0, 1, 0]);
  const home = new THREE.Vector3(2.1, -1.65, 1.08).normalize();
  const below = [home.x, -home.y, -home.z];
  const frames = framesOf(runtime, { position: below.map((value, axis) => TARGET[axis] + value * 150), target: [...TARGET], up: [...WORLD_UP] });
  assertTurns(frames, 'from below');
  for (const frame of frames) assert.ok(frame.look.z > 0, 'the camera looks up at the board the whole way');
});

test('a turn cut short leaves the camera where it is, level, as the orbit keeps it: upside down still, where it was nearest that', () => {
  // From upside down at the front, turning to an upright corner, grabbed early.
  const runtime = runtimeAt([0, -1, 0], 150, [0, 0, -1]);
  assert.equal(transitionCameraToPerspectiveSnapshot(runtime, { position: [TARGET[0] + 150, TARGET[1], TARGET[2] + 150], target: [...TARGET], up: [...WORLD_UP] }), true);
  stepCameraTransition(runtime, runtime.cameraTransition.startTime + 100);
  const axis = (x, y, z) => new THREE.Vector3(x, y, z).applyQuaternion(runtime.camera.quaternion);
  assert.ok(Math.abs(axis(1, 0, 0).z) > 0.01, 'the turn leans on its way');
  const eye = runtime.camera.position.clone();
  cancelCameraTransition(runtime, { scheduleIdle: false });
  runtime.camera.lookAt(...TARGET);
  assert.ok(runtime.camera.position.equals(eye), 'where it is');
  assert.ok(Math.abs(axis(1, 0, 0).z) < 1e-9, 'level');
  assert.ok(axis(0, 1, 0).z < 0, 'upside down, as it was nearest: not snapped to the world\'s up');
});

test("the cube's arrows turn the view about its target, eased, and a press while one eases goes on from where it is headed", () => {
  const runtime = runtimeAt([0, -1, 0]);
  const target = new THREE.Vector3(...TARGET);
  const way = position => position.clone().sub(target).normalize();
  assert.equal(transitionCameraByStep(runtime, 'right'), true);
  const first = runtime.cameraTransition;
  assert.ok(way(first.endPosition).distanceTo(new THREE.Vector3(1, 0, 0)) < 1e-9, 'the right comes round');
  stepCameraTransition(runtime, first.startTime + 100);
  assert.equal(transitionCameraByStep(runtime, 'right'), true, 'pressed again before the first has landed');
  assert.ok(way(runtime.cameraTransition.endPosition).distanceTo(new THREE.Vector3(0, 1, 0)) < 1e-9, 'a half turn in all: the back');
  const frames = [];
  for (let at = 0, moving = true; moving; at += 1000 / 60) {
    moving = stepCameraTransition(runtime, runtime.cameraTransition.startTime + at);
    runtime.camera.updateMatrixWorld();
    frames.push({ eye: runtime.camera.position.clone(), look: runtime.camera.getWorldDirection(new THREE.Vector3()),
      up: new THREE.Vector3(0, 1, 0).applyQuaternion(runtime.camera.quaternion) });
  }
  assertTurns(frames, 'two quick presses');
  assert.ok(way(runtime.camera.position).distanceTo(new THREE.Vector3(0, 1, 0)) < 1e-9, 'it lands on the back');
  assert.ok(runtime.camera.up.distanceTo(new THREE.Vector3(...WORLD_UP)) < 1e-9, 'upright');

  const locked = runtimeAt([0, -1, 0]);
  locked.controls.enableRotate = false;
  assert.equal(transitionCameraByStep(locked, 'up'), false, 'a view locked against rotation does not step');
  assert.equal(locked.cameraTransition ?? null, null);
});

test("an arrow dragged turns the view at once about its target, on from a press still easing, at the distance it stands", () => {
  const runtime = runtimeAt([0, -1, 0]);
  const target = new THREE.Vector3(...TARGET);
  assert.equal(transitionCameraByStep(runtime, 'clockwise'), true);
  stepCameraTransition(runtime, runtime.cameraTransition.startTime + 100);
  const from = beginCameraDrag(runtime);
  assert.equal(runtime.cameraTransition, null, 'the quarter roll has landed');
  assert.ok(new THREE.Vector3(...from.up).distanceTo(new THREE.Vector3(-1, 0, 0)) < 1e-9, `on from where it was headed, not levelled: ${from.up}`);
  // Rolled clockwise, the screen's right is the world's up: the right arrow dragged a sixth of a turn takes the eye up.
  assert.equal(turnCameraTo(runtime, viewDrag(from, 'right', Math.PI / 6)), true);
  const way = runtime.camera.position.clone().sub(target);
  assert.ok(Math.abs(way.length() - 150) < 1e-9, 'at the distance it stood');
  assert.ok(way.normalize().distanceTo(new THREE.Vector3(0, -Math.cos(Math.PI / 6), 0.5)) < 1e-9, `${way.toArray()}`);
  assert.ok(runtime.controls.target.equals(target), 'its target kept');
  assert.equal(turnCameraTo(runtime, viewDrag(from, 'right', 0.01)), true);
  assert.ok(runtime.camera.position.clone().sub(target).normalize().distanceTo(new THREE.Vector3(0, -1, 0)) < 1e-12, 'back where it began, exactly');

  const locked = runtimeAt([0, -1, 0]);
  locked.controls.enableRotate = false;
  assert.equal(beginCameraDrag(locked), null, 'a view locked against rotation does not turn');
  assert.equal(turnCameraTo(locked, from), false);
});

// readStripClearance reads the strip's reach off the frame's computed style.
globalThis.getComputedStyle ??= element => ({ getPropertyValue: () => `${element.toolsBottom}px` });

/**
 * A fit stands the model in the room under the view's strip, and that room is the viewport's. Fitted while
 * the box was short (a pane opening) or not laid out at all, then grown past the open fit's settle, the model
 * must come out where a fit at the new size puts it: it stayed low and ran off the bottom edge (Studio 0.1.7).
 */
function stripRuntime(width, height, orthographic) {
  const frame = { toolsBottom: 52 };
  const canvas = { clientWidth: width, clientHeight: height, closest: selector => (selector.includes('preview') ? null : frame) };
  const perspectiveCamera = new THREE.PerspectiveCamera(48, 1, 0.1, 1e5);
  const orthographicCamera = new THREE.OrthographicCamera(-120, 120, 120, -120, 0.1, 1e5);
  orthographicCamera.userData.cadHalfHeight = 120;
  for (const camera of [perspectiveCamera, orthographicCamera]) {
    camera.up.set(...WORLD_UP);
    camera.position.set(180, -180, 120);
  }
  return {
    THREE,
    perspectiveCamera,
    orthographicCamera,
    camera: orthographic ? orthographicCamera : perspectiveCamera,
    renderer: { domElement: canvas },
    controls: { target: new THREE.Vector3(), update() {}, dispatchEvent() {}, minDistance: 0.01, maxDistance: 1e6 },
    requestRender() {},
    syncCameraViewport(camera, w, h) {
      const aspect = Math.max(w, 1) / Math.max(h, 1);
      if (camera.isPerspectiveCamera) camera.aspect = aspect;
      else {
        const half = camera.userData.cadHalfHeight;
        Object.assign(camera, { left: -half * aspect, right: half * aspect, top: half, bottom: -half });
      }
      camera.updateProjectionMatrix();
    },
  };
}

function framedBox(runtime, bounds) {
  const { camera } = runtime;
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();
  const points = [];
  for (const x of [bounds.min[0], bounds.max[0]]) {
    for (const y of [bounds.min[1], bounds.max[1]]) {
      for (const z of [bounds.min[2], bounds.max[2]]) points.push(new THREE.Vector3(x, y, z).project(camera));
    }
  }
  return { low: Math.min(...points.map(point => point.y)), high: Math.max(...points.map(point => point.y)) };
}

for (const orthographic of [true, false]) {
  test(`a ${orthographic ? 'orthographic' : 'perspective'} fit taken in a short or unmeasured box keeps the model in the room once the box grows`, () => {
    const bounds = { min: [-55, -28, -48], max: [55, 28, 20] };
    const fitIn = (width, height) => {
      const runtime = stripRuntime(width, height, orthographic);
      zoomRuntimeToBounds(runtime, bounds, 'auto', { animate: false, viewDirection: [2.1, -1.65, 1.08], viewUp: WORLD_UP });
      captureRuntimeViewportFitScale(runtime);
      return runtime;
    };
    const fresh = framedBox(fitIn(900, 700), bounds);
    for (const [width, height] of [[900, 200], [0, 0]]) {
      const runtime = fitIn(width, height);
      Object.assign(runtime.renderer.domElement, { clientWidth: 900, clientHeight: 700 });
      for (const camera of [runtime.perspectiveCamera, runtime.orthographicCamera]) runtime.syncCameraViewport(camera, 900, 700);
      syncRuntimeViewportFraming(runtime);
      const grown = framedBox(runtime, bounds);
      assert.ok(grown.low > -1 && grown.high < 1, `${width}x${height}: on screen, ${grown.low}..${grown.high}`);
      assert.ok(Math.abs(grown.low - fresh.low) < 1e-6 && Math.abs(grown.high - fresh.high) < 1e-6,
        `${width}x${height}: where a fit at the new size puts it, ${grown.low}..${grown.high} for ${fresh.low}..${fresh.high}`);
    }
  });
}

/**
 * A dock that comes or goes (the CAD tools, the design tree) moves the canvas and resizes it; the model glides to its
 * new framing from where it stood on the page (`glideRuntimeViewport`), never jumping there.
 */
function gliding(orthographic) {
  const canvas = { clientWidth: 800, clientHeight: 600 };
  const camera = orthographic ? new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 10000) : new THREE.PerspectiveCamera(48, 800 / 600, 0.01, 10000);
  const syncCameraViewport = (each, width, height) => {
    if (each.isOrthographicCamera) {
      const half = each.userData.cadHalfHeight;
      Object.assign(each, { top: half, bottom: -half, left: -half * width / height, right: half * width / height });
    } else each.aspect = width / height;
    each.updateProjectionMatrix();
  };
  const runtime = { THREE, camera, renderer: { domElement: canvas }, syncCameraViewport, controls: { target: new THREE.Vector3(10, -20, 0), update() {}, dispatchEvent() {} },
    ...(orthographic ? { orthographicCamera: camera } : { perspectiveCamera: camera }) };
  camera.position.set(110, -120, 80);
  camera.up.set(0, 0, 1);
  camera.lookAt(runtime.controls.target);
  if (orthographic) camera.userData.cadHalfHeight = 40;
  syncCameraViewport(camera, canvas.clientWidth, canvas.clientHeight);
  return runtime;
}
/** Where a point of the model is drawn on the page, in a canvas box. */
function onPage(runtime, point, box) {
  runtime.camera.updateMatrixWorld();
  const ndc = new THREE.Vector3(...point).project(runtime.camera);
  return [box.left + (ndc.x + 1) / 2 * box.width, box.top + (1 - ndc.y) / 2 * box.height];
}

for (const orthographic of [true, false]) {
  test(`a dock coming or going glides the model from where it stood on the page to its new framing (${orthographic ? 'orthographic' : 'perspective'})`, () => {
    const runtime = gliding(orthographic);
    // The design tree and the toolbar going: the canvas from past them to the whole view.
    const from = { left: 256, top: 120, width: 800, height: 600 };
    const to = { left: 230, top: 0, width: 826, height: 720 };
    // Points of the model in the target's plane, square to the view, where a perspective picture holds too.
    const forward = runtime.controls.target.clone().sub(runtime.camera.position).normalize();
    const across = new THREE.Vector3().crossVectors(forward, runtime.camera.up).normalize();
    const points = [runtime.controls.target.clone(), runtime.controls.target.clone().addScaledVector(across, 12),
      runtime.controls.target.clone().addScaledVector(across.clone().cross(forward), -7)].map(point => point.toArray());
    const stood = points.map(point => onPage(runtime, point, from));
    const pose = readPerspectiveSnapshot(runtime);
    // The resize: the canvas at its new size, the camera reframed as a resize reframes it (moved and rescaled).
    runtime.renderer.domElement.clientWidth = to.width;
    runtime.renderer.domElement.clientHeight = to.height;
    runtime.syncCameraViewport(runtime.camera, to.width, to.height);
    const framed = { target: new THREE.Vector3(10, -14, 3), half: 44 };
    runtime.camera.position.add(framed.target.clone().sub(runtime.controls.target));
    runtime.controls.target.copy(framed.target);
    if (orthographic) { runtime.camera.userData.cadHalfHeight = framed.half; runtime.syncCameraViewport(runtime.camera, to.width, to.height); }
    runtime.camera.lookAt(framed.target);
    const end = runtime.camera.position.clone();
    assert.equal(glideRuntimeViewport(runtime, pose, from, to), true);
    // The first frame at the new size draws the model where it stood.
    points.forEach((point, index) => onPage(runtime, point, to).forEach((value, axis) =>
      assert.ok(Math.abs(value - stood[index][axis]) < 1e-6, `point ${index} stays on the page (${value} against ${stood[index][axis]})`)));
    // Then it eases on the reservoir's curve, and lands on the framing the resize gave it.
    const { startTime, durationMs } = runtime.cameraTransition;
    assert.equal(durationMs, 200);
    assert.equal(stepCameraTransition(runtime, startTime + durationMs / 2), true);
    const halfway = runtime.controls.target.distanceTo(framed.target) / runtime.cameraTransition.startTarget.distanceTo(framed.target);
    assert.ok(Math.abs(halfway - (1 - easeSettle(0.5))) < 1e-9, 'half the time in, the settle has done most of the way');
    assert.equal(stepCameraTransition(runtime, startTime + durationMs), false);
    assert.ok(runtime.camera.position.distanceTo(end) < 1e-9 && runtime.controls.target.distanceTo(framed.target) < 1e-9);
    if (orthographic) assert.ok(Math.abs(runtime.camera.userData.cadHalfHeight - framed.half) < 1e-9);
  });
}

test("the reservoir's curve, cubic-bezier(0.2, 0, 0, 1): from 0 to 1, always on, quick away and a long settle", () => {
  assert.deepEqual([easeSettle(0), easeSettle(1)], [0, 1]);
  const samples = Array.from({ length: 101 }, (_, index) => easeSettle(index / 100));
  for (let index = 1; index < samples.length; index += 1) assert.ok(samples[index] >= samples[index - 1]);
  // CSS's own curve at its half way and a quarter, to three places (the curve's y at the x solved for).
  assert.ok(Math.abs(easeSettle(0.5) - 0.8778) < 1e-3, `half way: ${easeSettle(0.5)}`);
  assert.ok(easeSettle(0.25) > 0.5);
});

import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";

import { ARM_PX, originTriadOnScreen } from "./OriginTriad.jsx";

const WIDTH = 800, HEIGHT = 500;
// A camera looking at `target` from `direction`, Z up as the viewer's is (`WORLD_UP`).
function aim(camera, direction, target = [0, 0, 0], distance = 400) {
  const at = new THREE.Vector3(...target);
  camera.up.set(0, 0, 1);
  camera.position.copy(at).add(new THREE.Vector3(...direction).normalize().multiplyScalar(distance));
  camera.lookAt(at);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  return camera;
}
const orthographic = (zoom = 1) => Object.assign(new THREE.OrthographicCamera(-160, 160, 100, -100, 0.1, 5000), { zoom });
const screen = (camera, point) => {
  const ndc = new THREE.Vector3(...point).project(camera);
  return [(ndc.x + 1) * WIDTH / 2, (1 - ndc.y) * HEIGHT / 2];
};
const arm = (triad, axis) => triad.arms.find(entry => entry.axis === axis);
const length = (triad, axis) => Math.hypot(arm(triad, axis).x - triad.at[0], arm(triad, axis).y - triad.at[1]);

test("the triad stands at the origin's point on screen, X, Y and Z, with Z straight up in the default isometric view", () => {
  const camera = aim(orthographic(), [1, -1, 1], [20, 10, 5]);
  const triad = originTriadOnScreen(THREE, camera, WIDTH, HEIGHT);
  const origin = screen(camera, [0, 0, 0]);
  assert.ok(Math.hypot(triad.at[0] - origin[0], triad.at[1] - origin[1]) < 0.1, "at the origin, not the view's centre");
  assert.deepEqual(triad.arms.map(entry => entry.axis).sort(), ["x", "y", "z"]);
  const z = arm(triad, "z");
  assert.ok(Math.abs(z.x - triad.at[0]) < 0.1 && z.y < triad.at[1], "Z points up the screen");
  // Each letter past its arm's end, on the arm's line.
  for (const { axis, x, y, lx, ly } of triad.arms) {
    const along = [x - triad.at[0], y - triad.at[1]], past = [lx - x, ly - y];
    assert.ok(Math.abs(along[0] * past[1] - along[1] * past[0]) < 0.5 && along[0] * past[0] + along[1] * past[1] > 0, `${axis}'s letter`);
  }
});

test("the triad is a fixed size on screen: zooming leaves its arms as long", () => {
  const near = originTriadOnScreen(THREE, aim(orthographic(1), [1, -1, 1]), WIDTH, HEIGHT);
  const far = originTriadOnScreen(THREE, aim(orthographic(12), [1, -1, 1]), WIDTH, HEIGHT);
  const sizes = triad => ["x", "y", "z"].map(axis => Math.round(length(triad, axis)));
  assert.deepEqual(sizes(near), sizes(far));
  // Square to the view an arm is its whole length; seen at a slant it is shorter, as on the cube.
  const front = originTriadOnScreen(THREE, aim(orthographic(), [0, -1, 0]), WIDTH, HEIGHT);
  assert.equal(Math.round(length(front, "x")), ARM_PX);
  assert.equal(Math.round(length(front, "z")), ARM_PX);
  assert.ok(sizes(near).every(size => size < ARM_PX));
});

test("an axis seen end-on is left out with its letter: from the top, X and Y alone", () => {
  const top = aim(orthographic(), [0, -1e-4, 1]);
  const triad = originTriadOnScreen(THREE, top, WIDTH, HEIGHT);
  assert.deepEqual(triad.arms.map(entry => entry.axis).sort(), ["x", "y"]);
  assert.ok(arm(triad, "x").x > triad.at[0], "X to the right");
  assert.ok(arm(triad, "y").y < triad.at[1], "Y up the screen");
});

test("in perspective each arm lies on its axis's own line through the origin, wherever the origin is in the view", () => {
  const camera = aim(new THREE.PerspectiveCamera(30, WIDTH / HEIGHT, 0.1, 5000), [1, -1.4, 0.8], [90, 60, 20]);
  const triad = originTriadOnScreen(THREE, camera, WIDTH, HEIGHT);
  for (const [axis, direction] of [["x", [1, 0, 0]], ["y", [0, 1, 0]], ["z", [0, 0, 1]]]) {
    // A point a little along the axis, as the camera draws the grid's line or the Z line there.
    const along = screen(camera, direction.map(value => value * 3));
    const tip = arm(triad, axis);
    const [ax, ay] = [along[0] - triad.at[0], along[1] - triad.at[1]], [tx, ty] = [tip.x - triad.at[0], tip.y - triad.at[1]];
    const sine = (ax * ty - ay * tx) / (Math.hypot(ax, ay) * Math.hypot(tx, ty));
    assert.ok(Math.abs(sine) < 0.01 && ax * tx + ay * ty > 0, `${axis} along its line (sine ${sine})`);
  }
});

test("nothing is drawn for an origin behind the eye", () => {
  // At y = -900, looking further down -Y: the origin is 900 behind it.
  const camera = aim(new THREE.PerspectiveCamera(30, WIDTH / HEIGHT, 0.1, 5000), [0, 1, 0], [0, -1000, 0], 100);
  assert.equal(originTriadOnScreen(THREE, camera, WIDTH, HEIGHT), null);
});

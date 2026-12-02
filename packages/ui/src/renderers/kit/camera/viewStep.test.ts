import { expect, it } from 'vitest';
import { Vector3 } from 'three';
import { viewStep } from './turntable.js';

// The view cube's arrows (`ViewPlaneControl.js`): where each quarter turn takes the camera, for a camera at `eye`
// looking at the origin with `up` its screen's up.
const ORIGIN = new Vector3();
const camera = (eye: number[], up: number[]) => ({ position: new Vector3(...eye), up: new Vector3(...up) });
const step = (eye: number[], up: number[], name: string) => viewStep(camera(eye, up), ORIGIN, name);
const near = (got: number[] | undefined, want: number[]) => {
  expect(got).toBeTruthy();
  got!.forEach((value, index) => expect(value).toBeCloseTo(want[index], 9));
};
const FRONT = { eye: [0, -5, 0], up: [0, 0, 1] };
const TOP = { eye: [0, 0, 5], up: [0, 1, 0] };

it('from a face view each straight arrow brings the face it points at round, upright', () => {
  const cases: [string, number[], number[]][] = [
    ['right', [1, 0, 0], [0, 0, 1]],
    ['left', [-1, 0, 0], [0, 0, 1]],
    ['up', [0, 0, 1], [0, 1, 0]],
    ['down', [0, 0, -1], [0, -1, 0]],
  ];
  for (const [name, back, up] of cases) {
    const next = step(FRONT.eye, FRONT.up, name);
    near(next?.back, back);
    near(next?.up, up);
  }
});

it('four presses of one arrow come back to the view they started from', () => {
  const ISO = { eye: [1, -1, 1].map((value) => value / Math.sqrt(3)), up: [-1, 1, 2].map((value) => value / Math.sqrt(6)) };
  const starts: Record<string, { eye: number[], up: number[] }> = { up: FRONT, down: FRONT, left: ISO, right: ISO, clockwise: ISO, anticlockwise: ISO };
  for (const [name, start] of Object.entries(starts)) {
    let { eye, up } = start;
    for (let press = 0; press < 4; press += 1) ({ back: eye, up } = step(eye, up, name)!);
    near(eye, start.eye.map((value) => value / Math.hypot(...start.eye)));
    near(up, start.up);
  }
});

it('up and down from a corner view stop at the next level: the top, or the edge view below it, never over a pole', () => {
  const iso = [1, -1, 1].map((value) => value / Math.sqrt(3)), isoUp = [-1, 1, 2].map((value) => value / Math.sqrt(6));
  near(step(iso, isoUp, 'up')?.back, [0, 0, 1]);
  near(step(iso, isoUp, 'up')?.up, [-1, 1, 0].map((value) => value / Math.SQRT2));
  near(step(iso, isoUp, 'down')?.back, [1, -1, 0].map((value) => value / Math.SQRT2));
  near(step(iso, isoUp, 'down')?.up, [0, 0, 1]);
});

it('from the top, up brings the back round upright, as the cube\'s back face does', () => {
  near(step(TOP.eye, TOP.up, 'up')?.back, [0, 1, 0]);
  near(step(TOP.eye, TOP.up, 'up')?.up, [0, 0, 1]);
});

it('left and right turn a corner view about the vertical to the next corner, as the turntable turns', () => {
  const iso = [1, -1, 1].map((value) => value / Math.sqrt(3));
  const next = step(iso, [-1, 1, 2].map((value) => value / Math.sqrt(6)), 'right');
  near(next?.back, [1, 1, 1].map((value) => value / Math.sqrt(3)));
  expect(Math.abs(new Vector3(...next!.up).cross(new Vector3(...next!.back)).z)).toBeLessThan(1e-9);
});

it('looking straight down, left and right tip the view to the side it points at and land upright, never spin it', () => {
  near(step(TOP.eye, TOP.up, 'right')?.back, [1, 0, 0]);
  near(step(TOP.eye, TOP.up, 'right')?.up, [0, 0, 1]);
  near(step(TOP.eye, TOP.up, 'left')?.back, [-1, 0, 0]);
  near(step(TOP.eye, TOP.up, 'left')?.up, [0, 0, 1]);
  near(step(TOP.eye, TOP.up, 'down')?.back, [0, -1, 0]);
  near(step(TOP.eye, TOP.up, 'down')?.up, [0, 0, 1]);
});

it('upside down, right still takes the eye toward the screen\'s right', () => {
  const next = step([0, -5, 0], [0, 0, -1], 'right');
  // The screen's right of a front view held upside down is the world's -X.
  near(next?.back, [-1, 0, 0]);
  near(next?.up, [0, 0, -1]);
});

it('the curved arrows turn the model that way on screen about the line of sight', () => {
  // Clockwise, what stood at the screen's left comes to its top: the camera's up becomes its old left.
  near(step(FRONT.eye, FRONT.up, 'clockwise')?.up, [-1, 0, 0]);
  near(step(FRONT.eye, FRONT.up, 'anticlockwise')?.up, [1, 0, 0]);
  near(step(FRONT.eye, FRONT.up, 'clockwise')?.back, [0, -1, 0]);
  // Looking straight down, a roll is the turntable's own turn about the vertical.
  near(step(TOP.eye, TOP.up, 'clockwise')?.up, [-1, 0, 0]);
});

it('a rolled view keeps its roll: the arrows turn about the screen as it is', () => {
  const rolled = step(FRONT.eye, FRONT.up, 'clockwise')!;
  // Rolled clockwise, the screen's up is the world's -X: up takes the eye there.
  const next = step(rolled.back.map((value) => value * 5), rolled.up, 'up');
  near(next?.back, [-1, 0, 0]);
  near(next?.up, [0, 1, 0]);
});

it('knows no other step, and nothing turns a camera on its target', () => {
  expect(step(FRONT.eye, FRONT.up, 'sideways')).toBeNull();
  expect(step([0, 0, 0], FRONT.up, 'up')).toBeNull();
});

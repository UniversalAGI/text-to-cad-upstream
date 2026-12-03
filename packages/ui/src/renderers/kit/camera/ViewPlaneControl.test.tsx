import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ViewPlaneControl from '../../../../dist/renderers/kit/camera/ViewPlaneControl.js';
import { VIEW_PLANE_FACES, createViewPlaneOrientationStore } from './viewportCameraKit.js';
import { ControlUsageProvider } from '../../../../dist/usage/controls.js';

beforeEach(() => vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} }));
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });
const ISO = { x: [0.8, -0.3, 0.52], y: [0.6, 0.4, -0.69], z: [0, 0.87, 0.5] };
const TOP = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
function cube(extra = {}) {
  const activate = vi.fn(), reset = vi.fn(), parentPointer = vi.fn();
  const props = { showViewPlane: true, meshData: {}, viewPlaneFaces: VIEW_PLANE_FACES, orientation: createViewPlaneOrientationStore(ISO),
    viewPlaneOffsetRight: 16, activateViewPlaneFace: activate, activateDefaultViewPlane: reset, ...extra };
  const view = render(<div onPointerDown={parentPointer}><ViewPlaneControl {...props} /></div>);
  return { ...view, activate, reset, parentPointer, props };
}
it('shows cube faces and isometric corners with keyboard snapping', () => {
  const { activate, parentPointer } = cube();
  expect(screen.getByLabelText('View cube')).toBeTruthy();
  for (const axis of ['X', 'Y', 'Z']) expect(screen.getByText(axis)).toBeTruthy();
  const top = screen.getByRole('button', { name: 'Jump to top view' });
  fireEvent.pointerDown(top); fireEvent.click(top);
  expect(activate).toHaveBeenLastCalledWith('z');
  expect(parentPointer).not.toHaveBeenCalled();
  fireEvent.keyDown(top, { key: 'Enter' });
  expect(activate).toHaveBeenLastCalledWith('z');
  expect(screen.getByLabelText('View cube').querySelectorAll('polygon').length).toBe(3);
});
it('hides the selector when asked and preserves an explicit header slot', () => {
  cube({ showViewPlane: false, viewPlaneHeader: <div>Camera header</div> });
  expect(screen.getByText('Camera header')).toBeTruthy();
  expect(screen.queryByLabelText('View cube')).toBeNull();
});
it('retains drag orbit without snapping after a drag, then permits the next click', () => {
  const orbit = vi.fn();
  const { activate } = cube({ orbitViewCube: orbit });
  const face = screen.getByRole('button', { name: 'Jump to top view' });
  fireEvent.pointerDown(face, { button: 0, clientX: 10, clientY: 10 });
  fireEvent.pointerMove(window, { clientX: 11, clientY: 10 });
  expect(orbit).not.toHaveBeenCalled();
  fireEvent.pointerMove(window, { clientX: 30, clientY: 14 });
  // The drag's first turn says it starts one (its orbit holds its sideways sense from there), the rest do not.
  expect(orbit).toHaveBeenLastCalledWith(20, 4, true);
  fireEvent.pointerMove(window, { clientX: 35, clientY: 14 });
  expect(orbit).toHaveBeenLastCalledWith(5, 0, false);
  fireEvent.pointerUp(window); fireEvent.click(face);
  expect(activate).not.toHaveBeenCalled();
  fireEvent.pointerDown(face, { button: 0, clientX: 10, clientY: 10 });
  fireEvent.pointerUp(window); fireEvent.click(face);
  expect(activate).toHaveBeenLastCalledWith('z');
});

it('keeps a disabled cube visible without allowing snapping or orbit', () => {
  const orbit = vi.fn();
  const { activate, parentPointer } = cube({ disabled: true, orbitViewCube: orbit });
  expect(screen.getByLabelText('View cube')).toBeTruthy();
  for (const face of screen.getAllByRole('button')) {
    expect(face.getAttribute('aria-disabled')).toBe('true');
    expect(face.getAttribute('tabindex')).toBe('-1');
    fireEvent.pointerDown(face, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(window, { clientX: 30, clientY: 14 });
    fireEvent.pointerUp(window);
    fireEvent.click(face);
    fireEvent.keyDown(face, { key: 'Enter' });
  }
  expect(activate).not.toHaveBeenCalled();
  expect(orbit).not.toHaveBeenCalled();
  expect(parentPointer).not.toHaveBeenCalled();
});


it('offers edge snapping between faces while keeping the corner targets above it', () => {
  const { activate } = cube();
  const edges = screen.getAllByRole('button', { name: /edge view$/ });
  expect(edges.length).toBeGreaterThan(0);
  fireEvent.click(edges[0]);
  expect(activate.mock.calls[0][0]).toMatch(/^edge/);
  expect(screen.queryByRole('button', { name: /Reset to default/ })).toBeNull();
});

it('uses the enlarged cube itself for navigation without surrounding arrow buttons', () => {
  const { container } = cube({ orbitViewCube: vi.fn() });
  expect(screen.queryByRole('button', { name: /^Orbit / })).toBeNull();
  expect(screen.getByLabelText('View cube').parentElement?.style.width).toBe('7rem');
  // Each corner's hit area is invisible; the dot drawn on it is what shows.
  const corners = [...container.querySelectorAll('g[role="button"]')].filter(g => /isometric view$/.test(g.getAttribute('aria-label') ?? ''));
  expect(corners.length).toBeGreaterThan(0);
  for (const corner of corners) {
    const [hit, dot] = corner.querySelectorAll('circle');
    expect(hit.getAttribute('fill')).toBe('transparent');
    expect(dot.getAttribute('fill')).not.toBe('transparent');
  }
  // The right-front-top corner, the usual isometric view, has the largest dot.
  const home = screen.getByRole('button', { name: 'Jump to front right top isometric view' }).querySelectorAll('circle')[1];
  expect(Number(home.getAttribute('r'))).toBeGreaterThan(2);
});
it('follows its orientation store alone: an equal orientation is no change, a new one redraws only the cube', () => {
  const orientation = createViewPlaneOrientationStore(ISO);
  let renders = 0;
  function Parent() { renders += 1; return <ViewPlaneControl showViewPlane meshData={{}} viewPlaneFaces={VIEW_PLANE_FACES} orientation={orientation} viewPlaneOffsetRight={16} activateViewPlaneFace={() => {}} />; }
  render(<Parent />);
  const drawn = () => [...screen.getByLabelText('View cube').querySelectorAll('polygon')].map(face => face.getAttribute('points')).join('|');
  const iso = drawn();
  const notified = vi.fn();
  orientation.subscribe(notified);
  act(() => orientation.set({ x: [...ISO.x], y: [...ISO.y], z: [...ISO.z] }));
  expect(notified).not.toHaveBeenCalled();
  act(() => orientation.set(TOP));
  expect(notified).toHaveBeenCalledTimes(1);
  expect(drawn()).not.toBe(iso);
  expect(screen.getByLabelText('View cube').querySelectorAll('polygon').length).toBe(1);
  expect(renders).toBe(1);
});
it('keeps every axis label inside its own box, however the cube is turned, so a corner of the view never cuts one off', () => {
  // Seen from below at 45°, the Z axis points straight down: its label would sit past the box's edge.
  const DOWN = { x: [0.707, 0.5, 0.5], y: [-0.707, 0.5, 0.5], z: [0, -0.707, 0.707] };
  for (const orientation of [ISO, DOWN]) {
    cleanup();
    cube({ orientation: createViewPlaneOrientationStore(orientation) });
    for (const axis of ['X', 'Y', 'Z']) {
      const label = screen.getByText(axis);
      for (const value of [Number(label.getAttribute('x')), Number(label.getAttribute('y'))]) expect(value >= 6 && value <= 94, `${axis}: ${value}`).toBe(true);
    }
  }
});
it('rings the cube with six arrows that each turn the view one step, named in words and counted as the cube\'s use', () => {
  const stepView = vi.fn();
  const { parentPointer } = cube({ stepView });
  const names = {
    up: 'Turn the view up', down: 'Turn the view down', left: 'Turn the view left', right: 'Turn the view right',
    clockwise: 'Roll the view clockwise', anticlockwise: 'Roll the view anticlockwise',
  };
  for (const [step, name] of Object.entries(names)) {
    const arrow = screen.getByRole('button', { name });
    fireEvent.pointerDown(arrow, { button: 0 });
    fireEvent.click(arrow);
    expect(stepView).toHaveBeenLastCalledWith(step);
  }
  expect(stepView).toHaveBeenCalledTimes(6);
  // A press on an arrow is the arrow's, never an orbit or a pick of the view under it.
  expect(parentPointer).not.toHaveBeenCalled();
  // The cube itself is unchanged inside the ring: its faces still jump.
  expect(screen.getByRole('button', { name: 'Jump to top view' })).toBeTruthy();
});
it('draws no arrows without a step to take, nor in a compact cube, and disables them with the cube', () => {
  cube();
  expect(screen.queryByRole('button', { name: /^(Turn|Roll) the view/ })).toBeNull();
  cleanup();
  cube({ stepView: vi.fn(), compact: true });
  expect(screen.queryByRole('button', { name: /^(Turn|Roll) the view/ })).toBeNull();
  cleanup();
  const stepView = vi.fn();
  cube({ stepView, disabled: true });
  const arrows = screen.getAllByRole('button', { name: /^(Turn|Roll) the view/ });
  expect(arrows).toHaveLength(6);
  for (const arrow of arrows) {
    expect((arrow as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(arrow);
  }
  expect(stepView).not.toHaveBeenCalled();
});
it('turns the view as an arrow is dragged its own way, from the press, and swallows the click a drag ends in', () => {
  const stepView = vi.fn(), dragView = vi.fn();
  const { parentPointer } = cube({ stepView, dragView });
  const clockwise = screen.getByRole('button', { name: 'Roll the view clockwise' });
  // Down on the right-hand roll arrow is clockwise; the first move past the slop starts the drag, the rest go on from the press.
  fireEvent.pointerDown(clockwise, { button: 0, clientX: 100, clientY: 50 });
  fireEvent.pointerMove(window, { clientX: 100, clientY: 52 });
  expect(dragView).not.toHaveBeenCalled();
  fireEvent.pointerMove(window, { clientX: 101, clientY: 60 });
  fireEvent.pointerMove(window, { clientX: 101, clientY: 30 });
  expect(dragView.mock.calls).toEqual([['clockwise', 10, true], ['clockwise', -20, false]]);
  fireEvent.pointerUp(window);
  fireEvent.click(clockwise, { detail: 1 });
  expect(stepView).not.toHaveBeenCalled();
  // Down on the left-hand roll arrow is anticlockwise.
  const anticlockwise = screen.getByRole('button', { name: 'Roll the view anticlockwise' });
  fireEvent.pointerDown(anticlockwise, { button: 0, clientX: 20, clientY: 50 });
  fireEvent.pointerMove(window, { clientX: 20, clientY: 62 });
  expect(dragView).toHaveBeenLastCalledWith('anticlockwise', 12, true);
  fireEvent.pointerUp(window);
  // Each straight arrow drags the way it points, and only that way: the up arrow up, the right arrow right.
  const drags = { up: [0, -12, 12], down: [5, 12, 12], left: [-12, 30, 12], right: [12, -30, 12] };
  for (const [step, [dx, dy, along]] of Object.entries(drags)) {
    const arrow = screen.getByRole('button', { name: `Turn the view ${step}` });
    fireEvent.pointerDown(arrow, { button: 0, clientX: 60, clientY: 60 });
    fireEvent.pointerMove(window, { clientX: 60 + dx, clientY: 60 + dy });
    expect(dragView).toHaveBeenLastCalledWith(step, along, true);
    fireEvent.pointerUp(window);
    fireEvent.click(arrow, { detail: 1 });
  }
  expect(stepView).not.toHaveBeenCalled();
  // A press that does not move is a click, a quarter turn; and a key is always one, even after a drag.
  fireEvent.pointerDown(clockwise, { button: 0, clientX: 100, clientY: 50 });
  fireEvent.pointerUp(window);
  fireEvent.click(clockwise, { detail: 1 });
  expect(stepView).toHaveBeenLastCalledWith('clockwise');
  const right = screen.getByRole('button', { name: 'Turn the view right' });
  fireEvent.pointerDown(right, { button: 0, clientX: 60, clientY: 60 });
  fireEvent.pointerMove(window, { clientX: 80, clientY: 60 });
  fireEvent.pointerUp(window);
  fireEvent.click(right, { detail: 0 });
  expect(stepView).toHaveBeenLastCalledWith('right');
  expect(dragView).toHaveBeenCalledTimes(8);
  expect(parentPointer).not.toHaveBeenCalled();
});
it('stands Home in the ring\'s bottom-right corner: a press goes home, counted as Home, and is disabled with the cube', () => {
  const goHome = vi.fn(), reports: { control: string; count: number }[][] = [];
  const props = { showViewPlane: true, meshData: {}, viewPlaneFaces: VIEW_PLANE_FACES, orientation: createViewPlaneOrientationStore(ISO),
    viewPlaneOffsetRight: 16, activateViewPlaneFace: vi.fn(), stepView: vi.fn(), goHome };
  const parentPointer = vi.fn();
  const view = render(<ControlUsageProvider report={(counts: { control: string; count: number }[]) => reports.push(counts)}>
    <div onPointerDown={parentPointer}><ViewPlaneControl {...props} /></div></ControlUsageProvider>);
  const home = screen.getByRole('button', { name: 'Jump to home view' });
  expect(home.style.gridArea).toMatch(/^3 \/ 3/);
  fireEvent.pointerDown(home, { button: 0 });
  fireEvent.click(home);
  // Home goes to its own default view: the click event is never read as a direction.
  expect(goHome.mock.calls).toEqual([[]]);
  expect(props.stepView).not.toHaveBeenCalled();
  expect(parentPointer).not.toHaveBeenCalled();
  view.unmount();
  expect(reports.flat().map(({ control, count }) => [control, count])).toEqual([['view_home', 1]]);
  // No Home without a way home, nor outside the ring; disabled with the cube.
  cube({ stepView: vi.fn() });
  expect(screen.queryByRole('button', { name: 'Jump to home view' })).toBeNull();
  cleanup();
  cube({ goHome, stepView: vi.fn(), compact: true });
  expect(screen.queryByRole('button', { name: 'Jump to home view' })).toBeNull();
  cleanup();
  cube({ goHome, stepView: vi.fn(), disabled: true });
  const off = screen.getByRole('button', { name: 'Jump to home view' }) as HTMLButtonElement;
  expect(off.disabled).toBe(true);
  fireEvent.click(off);
  expect(goHome).toHaveBeenCalledTimes(1);
});

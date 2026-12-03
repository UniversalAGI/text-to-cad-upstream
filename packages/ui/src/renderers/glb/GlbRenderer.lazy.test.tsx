import React, { forwardRef, useEffect, useImperativeHandle } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { BufferAttribute, BufferGeometry, Group, Mesh } from 'three';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// The FEA result viewer is a chunk of its own (`feaView.jsx`): a plain GLB never fetches it, and a result loads
// it before it is drawn, then shows Study. Only what loads the file and the WebGL viewport are replaced.
const loaded = vi.hoisted(() => ({ scene: null as any, requested: 0 }));
vi.mock('../../../dist/renderers/kit/shell/ShellViewport.js', () => ({
  default: forwardRef(function StandInViewport(props: any, ref) {
    useImperativeHandle(ref, () => ({ requestRender() {} }));
    const update = props.viewUpdate;
    useEffect(() => { if (update?.revision) update.binding.complete(update.revision); }, [update?.revision, update?.binding]);
    return <div data-stand-in-viewport="">{typeof props.children === 'function' ? props.children({ hostRef: { current: null }, runtimeRef: { current: null }, mountRef: { current: null }, viewerReadyTick: 1, commitScene: () => true }) : props.children}</div>;
  })
}));
vi.mock('../../../dist/renderers/glb/useGlbScene.js', () => ({
  useGlbScene: () => ({ scene: loaded.scene, revision: 'one', busy: false, error: null, progress: null })
}));
vi.mock('../../../dist/renderers/glb/feaView.js', async (importOriginal) => { loaded.requested += 1; return importOriginal(); });
import GlbRenderer from '../../../dist/renderers/glb/GlbRenderer.js';
import { ViewerHostContext } from '../../../dist/host/context.js';
import { testHost } from '../../../dist/host/testing/host.js';
import { writeFileView } from '../../../dist/renderers/kit/shell/fileView.js';

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function mount(extras: Record<string, unknown> | null, attributes: Record<string, number[]> = {}, { state = undefined as unknown, save = () => {} } = {}) {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3));
  geometry.setIndex([0, 1, 2]);
  geometry.setAttribute('color', new BufferAttribute(new Uint8Array(12), 4, true));
  geometry.setAttribute('_von_mises', new BufferAttribute(new Float32Array([0, 50, 100]), 1));
  geometry.setAttribute('_displacement', new BufferAttribute(new Float32Array(9), 3));
  geometry.setAttribute('_face', new BufferAttribute(new Float32Array(3), 1));
  for (const [name, values] of Object.entries(attributes)) geometry.setAttribute(name, new BufferAttribute(new Float32Array(values), 1));
  const mesh = new Mesh(geometry);
  if (extras) Object.assign(mesh.userData, extras);
  const root = new Group();
  root.add(mesh);
  const bounds = { min: [0, 0, 0], max: [1, 1, 0] };
  // As `createGlbScene` hands it over: `bounds` a getter reading `restBounds` at rest, which the view frames.
  loaded.scene = { document: { scene: root }, object3D: root, get bounds() { return this.restBounds; }, restBounds: bounds, revision: 'one', restyle() {} };
  const settings = { toolStack: { panels: {}, collapsed: {} } };
  const catalog = { entries: [], error: null };
  const preferences = { getSnapshot: () => settings, subscribe: () => () => {}, update() {} };
  const client = { resources: {}, subscribe: () => () => {}, getSnapshot: () => catalog };
  const props = { source: { id: 'one' }, file: { path: '/models/part.glb', name: 'part.glb', kind: 'file' }, document: null, navbarSlot: null,
    onReady() {}, onOpenFile() {}, appearance: { colorScheme: 'light' }, state, onStateChange: save, onNavigationActionsChange() {}, reload() {},
    data: { client, entry: { path: '/models/part.glb', hash: 'h' }, services: { preferences } } };
  return render(<ViewerHostContext.Provider value={testHost()}><GlbRenderer {...(props as any)} /></ViewerHostContext.Provider>);
}

it('a plain GLB never requests the FEA viewer', async () => {
  const { container } = mount(null);
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(loaded.requested).toBe(0);
  expect(screen.queryByRole('tabpanel', { name: 'Study' })).toBeNull();
  expect(container.querySelector('[data-fea-field]')).toBeNull();
});

it('an FEA result loads the FEA viewer, then shows Study', async () => {
  mount({ generator: 'cadgen fea', name: 'part von Mises', document: 'part.step', occurrence: 'part', deformation_scale: 1, safety_factor: 2.76, faces: [], findings: [],
    ramp: [[0, [0, 0, 1]], [1, [1, 0, 0]]],
    fields: [{ attribute: '_VON_MISES', name: 'von Mises stress', units: 'MPa', min: 0, max: 100, attribute_scale: 1 },
      { attribute: '_DISPLACEMENT', name: 'displacement', units: 'mm', min: 0, max: 0, attribute_scale: 1000 }],
    checks: [{ kind: 'stress', label: 'Strength', value: 100, limit: 276, unit: 'MPa', ratio: 0.362319, close_at: 0.5, margin: 2, status: 'passes', where: { ref: null, at: [0, 0, 0] } }],
    study: { material: { name: '6061-T6', yield_MPa: 276 }, fixtures: [], loads: [], mesh: { size_mm: 1, refined_from_mm: null }, margin: 2 } });
  // The model waits as the file loading while the chunk comes in (in a test, its whole module graph is transformed).
  expect(screen.queryByRole('tabpanel', { name: 'Study' })).toBeNull();
  expect(await screen.findByRole('tabpanel', { name: 'Study' }, { timeout: 30000 })).toBeTruthy();
  expect(loaded.requested).toBe(1);
});

it('a result that does not read is the load\'s alert, never drawn as a plain GLB', async () => {
  // The generator says it is a result; without the fields cadgen always writes it does not read.
  mount({ generator: 'cadgen fea', name: 'part von Mises', document: 'part.step', occurrence: 'part' });
  expect((await screen.findByRole('alert', {}, { timeout: 30000 })).textContent).toContain('no fields');
  expect(screen.queryByRole('tabpanel', { name: 'Study' })).toBeNull();
});

// A field result (`fieldResult.js`): its fields and ramp in the mesh's extras, no FEA generator.
const FIELD_RESULT = { generator: 'CADx simulation result', ramp: [[0, [0, 0, 1]], [1, [1, 0, 0]]],
  fields: [{ attribute: '_PRESSURE', name: 'Pressure', units: 'Pa', min: -270.5, max: 388.1, attribute_scale: 1 },
    { attribute: '_CP', name: 'Cp', units: '', min: -1.2, max: 1, attribute_scale: 1 }],
  shown: { attribute: '_PRESSURE', component: null, range: [-270.5, 388.1] } };
const FIELDS = { _pressure: [-270.5, 0, 388.1], _cp: [-1.2, 0, 1] };

it('a field result loads the results viewer, then shows its colour bar and the field dock at the foot, its Model tab alone, and no Study', async () => {
  const { container } = mount(FIELD_RESULT, FIELDS);
  const bar = await screen.findByRole('group', { name: 'Pressure colour bar' }, { timeout: 30000 });
  expect([bar.querySelector('[data-fea-field]')!.textContent, bar.querySelector('[data-fea-units]')!.textContent,
    ...[...bar.querySelectorAll('input')].map((end) => end.value)]).toEqual(['Pressure', 'Pa', '\u2212271', '388']);
  // The dock: Geometry and each field by the name the file gives it, Pressure chosen.
  const dock = screen.getByRole('region', { name: 'Result field' });
  expect([...dock.querySelectorAll('[data-field-chip]')].map((chip) => [chip.textContent, chip.getAttribute('aria-pressed')]))
    .toEqual([['Geometry', 'false'], ['Pressure', 'true'], ['Cp', 'false']]);
  // One tab, the Model, a plain title: no Result tab.
  expect(screen.queryAllByRole('tab')).toEqual([]);
  expect(screen.queryByText('Result')).toBeNull();
  // A file of one layer has no Scene: its layers' list would be one row. The bar is drawn in one place, over the view.
  expect(container.querySelector('[data-flat-panel-section="scene"]')).toBeNull();
  expect(container.querySelectorAll('[data-colour-bar]').length).toBe(1);
  expect(bar.closest('[data-flat-panel]')).toBeNull();
  expect(screen.queryByRole('tabpanel', { name: 'Study' })).toBeNull();
});

it('a field result reads a vector held as an array to an axis as one field, its parts in its chip; a view saved naming one of its arrays opens on that part', async () => {
  const fields = [FIELD_RESULT.fields[0], ...['WallShearStress', 'WallShearStress_x', 'WallShearStress_y'].map((name) =>
    ({ attribute: `_${name.toUpperCase()}`, name, units: 'Pa', min: 0, max: 2, attribute_scale: 1 }))];
  // Saved while each array was a field of its own: the X array chosen.
  const stored = writeFileView({ renderer: { field: { field: '_wallshearstress_x', part: null } },
    signatures: { field: '_pressure,_wallshearstress,_wallshearstress_x,_wallshearstress_y' } });
  const save = vi.fn();
  mount({ ...FIELD_RESULT, fields }, { _pressure: FIELDS._pressure, _wallshearstress: [0, 1, 2], _wallshearstress_x: [0, 1, 0],
    _wallshearstress_y: [0, 0, 2] }, { state: stored, save });
  await screen.findByRole('group', { name: 'WallShearStress X colour bar' }, { timeout: 30000 });
  const dock = screen.getByRole('region', { name: 'Result field' });
  expect([...dock.querySelectorAll('[data-field-chip]')].map((chip) => chip.textContent)).toEqual(['Geometry', 'Pressure', 'WallShearStress']);
  const parts = screen.getByRole('group', { name: 'WallShearStress components' });
  expect([...parts.querySelectorAll('[data-field-part]')].map((part) => [part.textContent, part.getAttribute('aria-pressed')]))
    .toEqual([['Magnitude', 'false'], ['X', 'true'], ['Y', 'false']]);
  vi.useFakeTimers();
  act(() => { fireEvent.click(parts.querySelector('[data-field-part="1"]')!); });
  act(() => { vi.advanceTimersByTime(500); });
  vi.useRealTimers();
  expect(screen.getByRole('group', { name: 'WallShearStress Y colour bar' })).toBeTruthy();
  // Saved again as the field and its part's axis.
  expect(save.mock.calls.at(-1)![0].renderer.field.value).toMatchObject({ field: '_wallshearstress', part: 1 });
});

it('a field result that does not read is the load\'s alert, never drawn as a plain GLB', async () => {
  mount({ ...FIELD_RESULT, shown: { attribute: '_P', component: null, range: [0, 1] } }, FIELDS);
  expect((await screen.findByRole('alert', {}, { timeout: 30000 })).textContent).toContain('shows a field it does not hold');
  expect(screen.queryByRole('group', { name: 'Pressure colour bar' })).toBeNull();
});

it('a field result keeps the range typed for each field with the file, beside its field and colour scheme, and opens on them', async () => {
  const stored = writeFileView({ renderer: { field: { field: '_cp', map: 'seismic', reversed: true, position: 'left',
    ranges: { _pressure: [-100, 100], _cp: [0, 0.5] } } }, signatures: { field: '_pressure,_cp' } });
  const save = vi.fn();
  mount(FIELD_RESULT, FIELDS, { state: stored, save });
  const ends = (name: string) => [...screen.getByRole('group', { name }).querySelectorAll('input')].map((end) => end.value);
  const bar = await screen.findByRole('group', { name: 'Cp colour bar' }, { timeout: 30000 });
  expect(ends('Cp colour bar')).toEqual(['0.000', '0.500']);
  expect(bar.getAttribute('data-colour-bar')).toBe('left');
  // Seismic reversed: its dark red at the low end.
  expect((bar.querySelector('[data-fea-ramp]') as HTMLElement).style.background).toMatch(/^linear-gradient\(to top, rgb\(77, 0, 0\) 0%/);
  // Inside Cp's own -1.2 to 1, the range typed stands between the two handles.
  expect(bar.querySelectorAll('[data-fea-handle]').length).toBe(2);
  vi.useFakeTimers();
  const low = screen.getByRole('textbox', { name: 'Cp low end' });
  act(() => { fireEvent.focus(low); fireEvent.change(low, { target: { value: '-0.25' } }); fireEvent.keyDown(low, { key: 'Enter' }); });
  expect(ends('Cp colour bar')).toEqual(['\u22120.250', '0.500']);
  act(() => { vi.advanceTimersByTime(500); });
  vi.useRealTimers();
  expect(save.mock.calls.at(-1)![0].renderer.field.value).toEqual({ field: '_cp', part: null, map: 'seismic', reversed: true, scale: 'linear',
    view: 'smooth', position: 'left', bar: true, ranges: { _pressure: [-100, 100], _cp: [-0.25, 0.5] } });
});

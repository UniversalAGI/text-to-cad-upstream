import React, { forwardRef } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// Studio (studio-base): a 3D view says it is drawn whole (`onReady`) once its file's first frame is, or once it says why
// it cannot be, and never takes it back: what FileViewer tells a host that holds the view out of sight until then
// (`tab-store/shownHost.ts`). Under the shell harness, its WebGL viewport an empty box that never presents a frame.
vi.mock('../../../../dist/renderers/kit/shell/ShellViewport.js', () => ({
  default: forwardRef(function MockViewport(props: any) {
    return <div data-mock-viewport="">{typeof props.children === 'function'
      ? props.children({ runtimeRef: { current: null }, hostRef: { current: null }, mountRef: { current: null }, viewerReadyTick: 0, commitScene: () => true })
      : null}</div>;
  }),
}));
import HarnessRenderer from '../../../../dist/renderers/shell-harness/HarnessRenderer.js';
import { ViewerHostContext } from '../../../../dist/host/context.js';
import { testHost } from '../../../../dist/host/testing/host.js';
import { ViewerMobileContext } from '../../../../dist/file-viewer/responsive.js';

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function harness() {
  const said: boolean[] = [];
  let settings: any = { toolStack: { panels: {}, collapsed: {} } };
  const preferences = { getSnapshot: () => settings, subscribe: () => () => {}, update(patch: object) { settings = { ...settings, ...patch }; } };
  render(<ViewerHostContext.Provider value={testHost()}><ViewerMobileContext.Provider value={false}>
    <HarnessRenderer {...({ source: { id: 'one' }, file: { path: '/models/panel.harness', name: 'panel.harness', kind: 'file' }, document: null,
      notice: null, onReady: (ready: boolean) => said.push(ready), onOpenFile() {}, appearance: { colorScheme: 'light' }, state: undefined,
      onStateChange() {}, reload() {}, data: { services: { preferences } } } as any)} />
  </ViewerMobileContext.Provider></ViewerHostContext.Provider>);
  return said;
}
const stage = (name: string) => act(() => { fireEvent.click(document.querySelector(`[data-harness-stage="${name}"]`)!); });

it('is not whole while its first frame is not drawn', () => {
  const said = harness();
  expect(said.length).toBeGreaterThan(0);
  expect(said.every(ready => ready === false)).toBe(true);
});

it('is whole once it says why the file cannot be drawn, and stays so when the next load starts', () => {
  const said = harness();
  stage('broken');
  expect(said.at(-1)).toBe(true);
  stage('finding');
  stage('unready');
  expect(said.at(-1)).toBe(true);
});

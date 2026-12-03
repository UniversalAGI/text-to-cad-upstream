import React from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { unavailablePromptContext } from '@cad/core/prompt';
import { FileViewer, defineFileRenderer } from '../../dist/file-viewer/index.js';
import { shownHost } from '../../dist/tab-store/shownHost.js';

// Studio (studio-base): the page says it shows the whole of what it opened (`shownHost`), which a host that holds the
// view out of sight until then hears: the home, a file's view once its renderer says it is drawn whole, or why the file
// will not open; never a view whose renderer has not said.
beforeEach(() => vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); shownHost.set(false); });

const FILE = '/models/parts/a.step';
let say: (ready: boolean) => void = () => {};
const renderer = defineFileRenderer({
  id: 'drawn', priority: 1, matches: () => true,
  load: async () => ({ default: ({ onReady }: { onReady: (ready: boolean) => void }) => { say = onReady; return <p>shown</p>; } }),
  prepare: async () => ({ data: null }),
});
const stat = async (path: string) => ({ path, name: path.split('/').pop()!, kind: 'file' as const, extension: 'step', size: 1 });
const host = (files: object = { id: 'one', stat }) => ({
  files, clipboard: { writeText: async () => {}, writeImage: async () => {} },
  promptContext: unavailablePromptContext, environment: { colorScheme: 'light' as const }, navigation: { openFile(_path: string) {} },
});
const open = (file: string | null, files?: object) =>
  render(<FileViewer file={file} host={host(files) as any} renderers={[renderer]} state={{}} onStateChange={() => {}}
    presentation={{ home: <p>home</p>, error: () => <p>failed</p> } as any} />);

it('says the home is whole at once', async () => {
  open(null);
  await screen.findByText('home');
  expect(shownHost.get()).toBe(true);
});

it("says a file's view is whole only once its renderer has said so", async () => {
  open(FILE);
  await screen.findByText('shown');
  expect(shownHost.get()).toBe(false);
  act(() => say(false));
  expect(shownHost.get()).toBe(false);
  act(() => say(true));
  expect(shownHost.get()).toBe(true);
});

it('says a file that will not open is whole: why is what it shows', async () => {
  open('/models/gone.step', { id: 'gone', stat: async () => { throw new Error('The disk is gone'); } });
  await screen.findByText('failed');
  await waitFor(() => expect(shownHost.get()).toBe(true));
});

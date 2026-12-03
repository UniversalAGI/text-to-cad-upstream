import React from 'react';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { ViewerHostContext } from '../../../dist/host/context.js';
import { useCfdResults } from '../../../dist/renderers/glb/useCfdResults.js';

afterEach(cleanup);

// A result's numbers as CADx writes them, run at `velocity`.
const numbers = (velocity: number) => ({ generator: 'CADx simulation result', document: 'assemblies/wing.step',
  measurements: { conditions: [{ name: 'Velocity', value: velocity, units: 'm/s' }] } });

// A workspace's client over `files` (each numbers file by its path: its JSON, or none), its folders' listings as the
// spec gives them (`list`), each read answered when `answer` lets it: at once, or held.
function workspace(files: Record<string, unknown>, { held = false } = {}) {
  const listeners = new Set<() => void>();
  let snapshot = { folders: {} as Record<string, unknown> };
  const waiting: (() => void)[] = [];
  const reads: string[] = [];
  const client = {
    subscribe: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); },
    getSnapshot: () => snapshot,
    watchFolder: () => () => {},
    resources: {
      resolveDependency: (url: string, name: string) => `${url.slice(0, url.lastIndexOf('/') + 1)}${name}`,
      readJson: (target: string) => new Promise((resolve, reject) => {
        const path = target.split('?')[0];
        reads.push(path);
        const answer = () => (path in files ? resolve(files[path]) : reject(Object.assign(new Error('not found'), { status: 404 })));
        if (held) waiting.push(answer); else answer();
      }),
    },
  };
  const list = (folder: string, names: string[]) => {
    snapshot = { folders: { ...snapshot.folders, [folder]: { path: folder, revision: String(names.length), truncated: false,
      entries: names.map((name, at) => ({ name, kind: 'file', mtime: at + 1, beside: at + 1 })) } } };
    for (const listener of listeners) listener();
  };
  return { client, list, reads, answerAll: () => { for (const answer of waiting.splice(0)) answer(); } };
}
const host = { navigation: { openFile: () => {} } };
const wrapper = ({ children }: { children: React.ReactNode }) => <ViewerHostContext.Provider value={host as any}>{children}</ViewerHostContext.Provider>;
const results = (client: unknown, path: string) => renderHook(() => useCfdResults({ path, client: client as any, url: path }) as any, { wrapper });
const rows = (state: any): [string, number | null][] | null =>
  state.results?.groups.flatMap((group: any) => group.results.map((result: any) => [result.path, result.numbers?.conditions[0]?.value ?? null])) ?? null;

it('reads a result\'s numbers from its own folder: two runs of one name in two folders never answer for each other', async () => {
  // Run A has numbers; run B, of the same name in another folder, has none: B is no result, never A's numbers.
  const both = workspace({ '/runA/run-0.cfd.json': numbers(30) });
  const a = results(both.client, '/runA/run-0.cfd.glb');
  await waitFor(() => expect(rows(a.result.current)).toEqual([['/runA/run-0.cfd.glb', 30]]));
  // Its own numbers, for Results.
  expect(a.result.current.results.numbers.conditions).toEqual([{ name: 'Velocity', value: 30, units: 'm/s' }]);
  const b = results(both.client, '/runB/run-0.cfd.glb');
  await waitFor(() => expect(b.result.current.pending).toBe(false));
  expect(b.result.current.results).toBeNull();
  expect(both.reads).toEqual(['/runA/run-0.cfd.json', '/runB/run-0.cfd.json']);
  // And the other way: A has none, B has its own, which B shows.
  const other = workspace({ '/runB/run-0.cfd.json': numbers(40) });
  const none = results(other.client, '/runA/run-0.cfd.glb');
  await waitFor(() => expect(none.result.current.pending).toBe(false));
  expect(none.result.current.results).toBeNull();
  const own = results(other.client, '/runB/run-0.cfd.glb');
  await waitFor(() => expect(rows(own.result.current)).toEqual([['/runB/run-0.cfd.glb', 40]]));
});

it('lists every result of a folder as full as a folder lists (2000), the open one among them, every read answered however late', async () => {
  const names = Array.from({ length: 2000 }, (_, at) => `run-${at}.cfd.glb`);
  const files = Object.fromEntries(names.map((name, at) => [`/runs/${name.replace('.glb', '.json')}`, numbers(at)]));
  const all = workspace(files, { held: true });
  // The open one is the first the folder lists: its own read is the oldest of the 2000 in flight.
  const open = '/runs/run-0.cfd.glb';
  const view = results(all.client, open);
  expect(view.result.current.pending).toBe(true);
  all.list('/runs', names);
  await waitFor(() => expect(all.reads.length).toBeGreaterThanOrEqual(2000));
  all.answerAll();
  await waitFor(() => expect(rows(view.result.current)?.length).toBe(2000));
  expect(view.result.current.results.current).toBe(open);
  expect(new Set(rows(view.result.current)!.map(([path]) => path))).toEqual(new Set(names.map((name) => `/runs/${name}`)));
});

import { useEffect, useMemo, useReducer, useRef, useSyncExternalStore } from "react";
import { useViewerHost } from "../../host/context.js";
import { readBesideJson } from "./besideJson.js";
import { cfdNumbersName, cfdResultGroups, cfdStem, isCfdResult, readCfdNumbers } from "./cfdResults.js";
import { handResultCarry } from "./resultCarry.js";

// Each result's numbers once read (null: not a result's, or not there), by the workspace that read them, then by the
// file and when it was written (`beside`): the rows of a folder are read once each, and again only once rewritten,
// whichever result of the folder is open. A few hundred at most are kept.
const READS = new WeakMap();
const READ_LIMIT = 512;
const readKey = (entry) => `${cfdNumbersName(entry.name)}\u0000${entry.beside ?? ""}`;
const peekNumbers = (resources, entry) => READS.get(resources)?.get(readKey(entry));

function readNumbers(resources, url, entry) {
  let reads = READS.get(resources);
  if (!reads) READS.set(resources, reads = new Map());
  const key = readKey(entry);
  if (!reads.has(key)) {
    if (reads.size >= READ_LIMIT) reads.delete(reads.keys().next().value);
    reads.set(key, readBesideJson(resources, url, cfdNumbersName(entry.name), { version: entry.beside ?? null }).then(readCfdNumbers, () => null)
      .then((numbers) => { if (reads.get(key) instanceof Promise) reads.set(key, numbers); return numbers; }));
  }
  return reads.get(key);
}

const NONE = Object.freeze({ pending: false, results: null });
const PENDING = Object.freeze({ pending: true, results: null });
const EMPTY = Object.freeze([]);
const emptySubscribe = () => () => {};
const noSnapshot = () => null;

/**
 * The results beside a simulation result (`<name>.cfd.glb` with its `<name>.cfd.json`, `cfdResults.js`), for its
 * Model tab: every result in its folder, listed by the workspace's client for as long as the result is open
 * (`watchFolder`: the web viewer's client reads the folder as it reads the files on screen, the CAD app's is told by
 * its sync, one shape either way), and each one's numbers, the small JSON beside its picture, read through the one
 * reader of them (`besideJson.js`), never its picture. A result's picture whose numbers are missing or do not read is
 * not a row. A result whose own numbers do not read has no Model tab, and its folder is not listed; nor has one in a
 * view that cannot open another file in place (`navigation.openFile`).
 *
 * Returns `pending` while the open result's own numbers are read (the view waits for them as for its picture, so the
 * tab is there from the first frame), and `results`, null for any other file: `groups` (`cfdResultGroups`), `current`
 * (its path) and `open(path, carry)`, which hands the next view `carry` (`resultCarry.js`) and opens `path` in this
 * view, replacing it.
 *
 * @param {{ path: string, client: import("@cad/core/client").CadClient | null, url: string }} options
 *   `url`: the open result's picture's asset URL, beside which every numbers file is read.
 */
export function useCfdResults({ path, client, url }) {
  const openFile = useViewerHost()?.navigation?.openFile;
  const file = String(path || "").replace(/\\/g, "/");
  const resources = client?.resources || null;
  const wanted = isCfdResult(file) && Boolean(openFile && resources && url);
  const folder = file.replace(/\/[^/]*$/, "");
  const name = file.slice(folder.length + 1);
  const snapshot = useSyncExternalStore(wanted ? client.subscribe : emptySubscribe, wanted ? client.getSnapshot : noSnapshot, wanted ? client.getSnapshot : noSnapshot);
  const listing = snapshot?.folders?.[folder] || null;
  // The results the folder lists, the open one among them even before the folder has been read.
  const listed = useMemo(() => {
    if (!wanted) return EMPTY;
    // A picture the folder says has no numbers beside it (`beside`) is not read: it is no row until they are written.
    const entries = (listing?.entries || EMPTY).filter((entry) => entry.kind === "file" && isCfdResult(entry.name)
      && (entry.beside !== undefined || entry.mtime === undefined || entry.name === name));
    return entries.some((entry) => entry.name === name) ? entries : [...entries, { name, kind: "file" }];
  }, [wanted, listing, name]);
  const [read, settled] = useReducer((count) => count + 1, 0);
  useEffect(() => {
    if (!wanted) return undefined;
    let live = true;
    for (const entry of listed) {
      const numbers = readNumbers(resources, url, entry);
      if (numbers instanceof Promise) numbers.then(() => { if (live) settled(); });
    }
    return () => { live = false; };
  }, [wanted, resources, url, listed]);

  // Each listed result's numbers, as read. A result read again (its numbers rewritten) keeps its row, and the open one
  // its tab, until the new numbers are in.
  const last = useRef(new Map());
  const shown = useMemo(() => {
    const now = new Map();
    for (const entry of listed) {
      const numbers = peekNumbers(resources, entry);
      const kept = numbers === undefined || numbers instanceof Promise ? last.current.get(entry.name) : numbers;
      if (kept !== undefined) now.set(entry.name, kept);
    }
    return (last.current = now);
  }, [resources, listed, read]);
  const own = wanted ? shown.get(name) : null;
  // The folder is listed once the open file is a result: its own numbers read.
  const result = Boolean(own);
  useEffect(() => (result && client.watchFolder ? client.watchFolder(folder) : undefined), [result, client, folder]);

  return useMemo(() => {
    if (!wanted) return NONE;
    if (own === undefined) return PENDING;
    if (!own) return NONE;
    const results = [...shown].filter(([, numbers]) => numbers).map(([entry, numbers]) => ({ path: `${folder}/${entry}`, name: entry, stem: cfdStem(entry), numbers }));
    return { pending: false, results: {
      groups: cfdResultGroups(results), current: file,
      open: (next, carry) => { handResultCarry(next, carry); openFile(next, { replace: true }); },
    } };
  }, [wanted, own, shown, folder, file, openFile]);
}

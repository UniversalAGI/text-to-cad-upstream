import { useEffect, useMemo, useReducer, useRef, useSyncExternalStore } from "react";
import { useViewerHost } from "../../host/context.js";
import { readBesideJson } from "./besideJson.js";
import { parentFolder } from "../../file-viewer/navigation/FolderExplorer.jsx";
import { cfdNumbersName, cfdResultGroups, cfdStem, isCfdResult, readCfdNumbers } from "./cfdResults.js";

// Each result's numbers once read (null: the file is not there, or not a result's), by the workspace that read them,
// then by its folder, then by the file and when it was written (`beside`): the rows of a folder are read once each, and
// again only once rewritten, whichever result of the folder is open. A folder's reads are kept while a view lists it
// (`holdFolder`), each one its listing names (however many: as many as a folder lists), and a read in flight until it
// is answered; a folder no view lists is let go. A read the way to the file failed (the host, the connection: anything
// but an answer about the file) is `UNREAD`, never kept as an answer: the next read of the folder's rows asks again.
const READS = new WeakMap();
const UNREAD = Symbol("unread");
const readKey = (entry) => `${cfdNumbersName(entry.name)}\u0000${entry.beside ?? ""}`;
const folderReads = (resources, folder) => READS.get(resources)?.get(folder)?.reads;
// An answer about the file itself: it is not there, or it is not JSON.
const answered = (error) => error?.status === 404 || error instanceof SyntaxError;

/** Keeps `folder`'s reads for as long as a view lists it: returns the release. */
function holdFolder(resources, folder) {
  let folders = READS.get(resources);
  if (!folders) READS.set(resources, folders = new Map());
  const held = folders.get(folder) ?? { views: 0, reads: new Map() };
  folders.set(folder, held);
  held.views += 1;
  return () => {
    held.views -= 1;
    if (!held.views && folders.get(folder) === held) folders.delete(folder);
  };
}

function readNumbers(reads, resources, url, entry) {
  const key = readKey(entry);
  if (!reads.has(key) || reads.get(key) === UNREAD) {
    const read = readBesideJson(resources, url, cfdNumbersName(entry.name), { version: entry.beside ?? null })
      .then(readCfdNumbers, (error) => (answered(error) ? null : UNREAD))
      .then((numbers) => { if (reads.get(key) === read) reads.set(key, numbers); return numbers; });
    reads.set(key, read);
  }
  return reads.get(key);
}

// The answers to what a listing no longer names (a result removed, or its numbers written again) let go.
function forgetUnlisted(reads, listed) {
  const named = new Set(listed.map(readKey));
  for (const [key, numbers] of reads) if (!named.has(key) && !(numbers instanceof Promise)) reads.delete(key);
}

const NONE = Object.freeze({ pending: false, results: null });
const PENDING = Object.freeze({ pending: true, results: null });
const EMPTY = Object.freeze([]);
const emptySubscribe = () => () => {};
const noSnapshot = () => null;

/**
 * The results beside a simulation result (`<name>.cfd.glb` with its `<name>.cfd.json`, `cfdResults.js`), for its
 * Runs: every result in its folder, listed by the workspace's client for as long as the result is open
 * (`watchFolder`: the web viewer's client reads the folder as it reads the files on screen, the CAD app's is told by
 * its sync, one shape either way), and each one's numbers, the small JSON beside its picture, read through the one
 * reader of them (`besideJson.js`), never its picture: every one, as the rows' order and parts are their numbers'
 * (a host's limit on requests in flight is the host bridge's to keep). A result's picture whose numbers are missing or
 * are not a result's is not a row; one whose numbers could not be read (the way to them failed) is a row by its name,
 * read again with the folder's next listing. A result whose own numbers are not a result's has no Runs, and its
 * folder is not listed; nor has one in a view that cannot open another file in place (`navigation.openFile`).
 *
 * Returns `pending` while the open result's own numbers are read (the view waits for them as for its picture, so
 * Runs is there with it), and `results`, null for any other file: `groups` (`cfdResultGroups`), `current` (its path),
 * `numbers` (its own, `readCfdNumbers`'s; null while they could not be read) and `open(path)`, which opens `path` in
 * this view, replacing it: the view takes it in place (the GLB renderer's `continues`), its picture swapped for the
 * next one's once it is loaded.
 *
 * @param {{ path: string, client: import("@cad/core/client").CadClient | null, url: string }} options
 *   `url`: the open result's picture's asset URL, beside which every numbers file is read.
 */
export function useCfdResults({ path, client, url }) {
  const openFile = useViewerHost()?.navigation?.openFile;
  const file = String(path || "").replace(/\\/g, "/");
  const resources = client?.resources || null;
  const wanted = isCfdResult(file) && Boolean(openFile && resources && url);
  const folder = parentFolder(file);
  const name = file.slice(file.lastIndexOf("/") + 1);
  const snapshot = useSyncExternalStore(wanted ? client.subscribe : emptySubscribe, wanted ? client.getSnapshot : noSnapshot, wanted ? client.getSnapshot : noSnapshot);
  const listing = snapshot?.folders[folder] || null;
  // The results the folder lists, the open one among them even before the folder has been read.
  const listed = useMemo(() => {
    if (!wanted) return EMPTY;
    // A picture the folder says has no numbers beside it (`beside`) is not read: it is no row until they are written.
    const entries = (listing?.entries || EMPTY).filter((entry) => entry.kind === "file" && isCfdResult(entry.name)
      && (entry.beside !== undefined || entry.mtime === undefined || entry.name === name));
    return entries.some((entry) => entry.name === name) ? entries : [...entries, { name, kind: "file" }];
  }, [wanted, listing, name]);
  const [read, settled] = useReducer((count) => count + 1, 0);
  useEffect(() => (wanted ? holdFolder(resources, folder) : undefined), [wanted, resources, folder]);
  useEffect(() => {
    if (!wanted) return undefined;
    let live = true;
    const reads = folderReads(resources, folder);
    for (const entry of listed) {
      const numbers = readNumbers(reads, resources, url, entry);
      if (numbers instanceof Promise) numbers.then(() => { if (live) settled(); });
    }
    forgetUnlisted(reads, listed);
    return () => { live = false; };
  }, [wanted, resources, folder, url, listed]);

  // Each listed result's numbers, as read. A result read again (its numbers rewritten, or a read that failed asked
  // again) keeps its row, and the open one its Runs, until the new numbers are in; one never read is `UNREAD`.
  const last = useRef(new Map());
  const shown = useMemo(() => {
    const now = new Map();
    const reads = folderReads(resources, folder);
    for (const entry of listed) {
      const numbers = reads?.get(readKey(entry));
      const kept = numbers === undefined || numbers instanceof Promise || numbers === UNREAD ? last.current.get(entry.name) ?? (numbers === UNREAD ? UNREAD : undefined) : numbers;
      if (kept !== undefined) now.set(entry.name, kept);
    }
    return (last.current = now);
  }, [resources, folder, listed, read]);
  const own = wanted ? shown.get(name) : null;
  // The folder is listed once the open file is a result: its own numbers read.
  const result = Boolean(own);
  useEffect(() => (result ? client.watchFolder(folder) : undefined), [result, client, folder]);

  return useMemo(() => {
    if (!wanted) return NONE;
    if (own === undefined) return PENDING;
    if (!own) return NONE;
    const results = [...shown].filter(([, numbers]) => numbers).map(([entry, numbers]) => ({ path: `${folder.replace(/\/$/, "")}/${entry}`, name: entry, stem: cfdStem(entry),
      numbers: numbers === UNREAD ? null : numbers }));
    return { pending: false, results: {
      groups: cfdResultGroups(results), current: file, numbers: own === UNREAD ? null : own,
      open: (next) => openFile(next, { replace: true }),
    } };
  }, [wanted, own, shown, folder, file, openFile]);
}

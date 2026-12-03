/**
 * Studio's CAD mode as the XBF view (`XbfRenderer.jsx`) wears it. A document whose part has a script CAD mode edits is
 * CAD mode's too (`useXbfCadMode.jsx`): laid out for modeling it by hand, a CAD tool's toolbar and design tree over the
 * same view and picks. The view holds what must be read before CAD mode is (`useXbfCadState`: the rollback bar's body,
 * the part's units, CAD mode's own Escape) and calls CAD mode once it has its picks (`useXbfCadSurface`); the rest are
 * its pieces here, each called from one line of the view.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { goneFromEngine } from "../useXbfScene.js";
import { WORKSPACE_SELECTION_COLOR } from "./editLayout.js";
import { rollbackExport } from "./rollbackExport.js";
import { useXbfCadMode } from "./useXbfCadMode.jsx";

const EMPTY = Object.freeze([]);

/**
 * What the view reads of CAD mode before it reads CAD mode (set by `useXbfCadSurface`): the rollback bar's body while
 * the bar is up (`rollback`: a document of its own the edit service handed the engine, opened by its id and drawn and
 * picked in the part's place), the units the part reads in (`units`: Measure reads in them, as SolidWorks' does), CAD
 * mode's own layers under Escape (`held`: a command's dialog open, the bar beside a feature chosen), whether the view
 * still waits on the server to say if the part has a script, and to read its features (`asking`: CAD's layout chosen,
 * the view's cover kept up until the answers, so the part first shows in the layout it keeps, its tree whole), and CAD
 * mode as last read (`ref`: what a press means to its open command first, its double-clicks, its Escape).
 */
export function useXbfCadState() {
  const [rollback, setRollback] = useState("");
  const [units, setUnits] = useState("");
  const [held, setHeld] = useState(false);
  const [asking, setAsking] = useState(false);
  const ref = useRef(null);
  return { rollback, units, held, asking, ref, setRollback, setUnits, setHeld, setAsking };
}

/** The longest the view's cover waits on the server's answers before the part shows as it stands meanwhile. */
const ASKING_HOLD_MS = 2000;

/**
 * CAD mode on the view (`useXbfCadMode`'s options, with the isolated rows and what the view read, `error`), what it reads
 * back into `state`, and the view's chips (`ownChips`) with a face picked named by the feature that made it. Returns
 * CAD mode, with those chips (`chips`) and the colour a pick is drawn in (`highlightColor`: the workspace's own while it
 * is up, else the viewer's).
 */
export function useXbfCadSurface(state, { tree, isolatedIds, error, setChosen, ownChips, ...options }) {
  // The isolated rows by name, which CAD mode reads to say which part of an assembly to open to change it.
  const isolatedLabels = useMemo(() => isolatedIds.map(id => tree.nodes.get(id)?.label).filter(Boolean), [tree, isolatedIds]);
  const cad = useXbfCadMode({ ...options, tree, setChosen, isolated: isolatedIds.length > 0, isolatedLabels });
  state.ref.current = cad;
  const { rollback, setUnits, setRollback, setHeld, setAsking, ref } = state;
  useEffect(() => { setUnits(cad.units); }, [cad.units]);
  useEffect(() => { setRollback(cad.rollback); }, [cad.rollback]);
  // The bar's body gone from the engine: the bar is rolled to the end, and CAD mode says why.
  useEffect(() => { if (rollback && goneFromEngine(error)) ref.current?.rollbackGone(); }, [rollback, error]);
  // What was picked on one body names nothing on the other: the bar's body and the part number their faces apart.
  useEffect(() => { setChosen(now => (now.length ? EMPTY : now)); }, [rollback]);
  useEffect(() => { setHeld(cad.escapeActive); }, [cad.escapeActive]);
  // CAD's layout chosen and the part loaded, but the server has not yet said whether it has a script (asked as the
  // model loads, so mostly it has), or has and its features are still being read: the part would show in the AI's
  // layout, then turn to CAD's, then fill its tree as the answers came. The cover waits for them instead (`asking`), set
  // before the frame is painted.
  const asking = Boolean(cad.onScreen && cad.cad && (cad.edit.status === "probing" || cad.edit.status === "reading") && !options.loading);
  useLayoutEffect(() => {
    setAsking(asking);
    if (!asking) return undefined;
    const done = setTimeout(() => setAsking(false), ASKING_HOLD_MS);
    return () => clearTimeout(done);
  }, [asking]);
  // A face picked names the feature that made it, in CAD mode (`nameChips`).
  const nameChips = cad.nameChips;
  const chips = useMemo(() => nameChips(ownChips), [nameChips, ownChips]);
  return { ...cad, chips, highlightColor: cad.editing ? WORKSPACE_SELECTION_COLOR : null };
}

/**
 * What Export writes while CAD mode's rollback bar may be up: the body on screen is then not the document, so Export
 * keeps writing the part as it last stood on screen (`rollbackExport`). `current`: the export of what is on screen.
 */
export function useRollbackExport(current, rollback) {
  const exported = useRef({ kept: null, bars: new Set() });
  if (rollback) exported.current.bars.add(rollback);
  const exportView = rollbackExport({ current, kept: exported.current.kept, rollback, bars: exported.current.bars });
  exported.current.kept = exportView;
  return exportView;
}

import { useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { FilePanelContext, readFilePanel } from "../../file-viewer/filePanel.js";
import { plainShellCamera, readFileView, readFileViewSlices, writeFileView } from "../kit/shell/fileView.js";
import { sceneNodeName } from "../kit/inspector/studioSceneNames.js";
import { studioNames } from "../../tab-store/studioNames.js";
import { colourMap } from "./colourMaps.js";

// The file's view of a field result: the field chosen (null: the one it was painted with; "" none, Geometry), the
// colour map it is drawn in (null: Jet), the surface view (null: the one a result opens in, `fieldSurface.js`) and, by
// attribute, the range set on the colour bar for each field that has one (`shownRange`).
const NO_CHOICE = Object.freeze({ field: null, map: null, view: null, ranges: null });
const NONE_HIDDEN = Object.freeze(new Set());

/**
 * What GlbRenderer needs to show a field result (`fieldResult.js`: a GLB whose meshes carry fields, as a converter of
 * simulation results writes one) with every GLB's tools, as UniversalAGI's platform shows one: every mesh of the file
 * recoloured in the field chosen and the colour map chosen (the platform's, `colourMaps.js`; the file's own texture is
 * only its first paint), and **Scene**, the file sidebar's first section (`FieldResultSection`): the field's dropdown,
 * the colour bar a stress result has (`ColourBar`), the colour scheme, the surface view and, where the file has more than
 * one, its layers (each mesh's node: its surface, each slice), named as a node is, each picked or hidden from its row.
 * The bar is drawn in one place at a time: in Scene while the panel is on screen; wherever it is not (closed,
 * collapsed under its width, Preview), the same bar over the view in a stress result's place (`FeaColourBar`), with no
 * settings, so the colours never show without their scale. The camera frames the model right of the sidebar and above
 * a floating bar. Geometry, no field, draws the part plain with no bar. `fv` is the results viewer's chunk
 * (`feaView.jsx`) for a scene that carries a field result, null for any other GLB, which gets nulls throughout.
 *
 * Returns, before the shell: `error` (a field result that does not read: the load's alert, never a plain GLB) and
 * `rendererState` (the field, the map, the surface view and each field's range set on the bar, the renderer's one slice
 * of the file's view, written against the file's fields, so a new result opens on its own); what Probe reads (`probe`,
 * the field chosen on every mesh at the range the bar shows, for the scene's tools; none for Geometry); and what is
 * drawn: `panel({ selection, onPick })`, the sidebar's section (a layer's row picks through the scene's `selection`,
 * `onPick` first), `overlay(viewport)`, the camera's framing, `floatingBar(raised)`, the bar over the view (one playbar
 * up while Preview plays a routine), null while Scene shows it, which the renderer draws over one view at a time, and
 * `showLayers(root)`, which hides the layers hidden in another copy of the scene (Preview's). `shellRef` is the
 * renderer's, filled once the shell exists: its frames and its view saves.
 *
 * A simulation result (`results`: `useCfdResults.js`'s, null for any other file) has **Model** after Scene, the
 * results beside it (`CfdResultsSection`). A press on one of its rows shows that result in this view, the view going
 * on as it was: it hands the next view (`resultCarry.js`) this one's record (the camera, the display, and the field, the
 * colours, the surface view and the bar's range as drawn, pinned so the next result is drawn over the same range: Reset
 * gives it its own) and its panel, on Model. A view so opened (`carried`) takes that field slice whatever fields the
 * result has (a field it lacks falls back as a fresh open does).
 */
export function useFieldResult({ fv, scene, view, shellRef, results = null, carried = null }) {
  const read = useMemo(() => {
    try { return { result: fv ? fv.readFieldResult(scene?.document?.scene) : null, error: null }; }
    catch (error) { return { result: null, error }; }
  }, [fv, scene]);
  const { result } = read;
  const signature = result ? result.fields.map((field) => field.attribute).join(",") : "";
  const [stored] = useState(() => view.state);
  const restored = useMemo(() => ({ ...NO_CHOICE, ...(!result ? null : carried ? readFileViewSlices(stored).values.field
    : readFileView(stored, { field: signature }).renderer.field) }), [result, stored, signature, carried]);
  const [edited, setEdited] = useState({ signature: "", ...NO_CHOICE });
  const choice = edited.signature === signature ? edited : restored;
  const groups = useMemo(() => (result ? fv.fieldGroups(result.fields) : null), [fv, result]);
  const opening = result ? (result.fields.find((entry) => entry.shown) || result.fields[0]).attribute : "";
  const value = !result ? "" : choice.field === fv.NO_FIELD || result.fields.some((entry) => entry.attribute === choice.field) ? choice.field : opening;
  const field = result ? result.fields.find((entry) => entry.attribute === value) || null : null;
  const map = colourMap(choice.map);
  const surface = fv ? fv.surfaceView(choice.view) : null;
  // The range the field is drawn over and its bar reads: one set on the bar for it, else the one it opens over, the
  // platform's (`openingRange`).
  const rest = useMemo(() => (field ? fv.openingRange(result.meshes, field) : null), [fv, result, field]);
  const shown = field ? fv.shownRange(field, choice.ranges, 1, rest) : null;
  const [low, high] = shown?.range || [];
  const [from, to] = shown?.extent || [];
  const [dataLow, dataHigh] = shown?.data || [];
  const choiceRef = useRef(null);
  // Whether Scene, and the bar in it, is on screen (`FieldResultSection`'s `onShown`).
  const [docked, setDocked] = useState(false);
  choiceRef.current = { field: value, map: map.id, view: surface, ranges: choice.ranges };
  const rangeRef = useRef(null);
  rangeRef.current = field ? [low, high] : null;
  const rendererState = useMemo(() => (result ? { signatures: { field: signature }, read: () => ({ field: choiceRef.current }) } : null),
    [result, signature]);

  // The colour scheme's ramp texture, which every mesh samples at each pixel (`fieldSurface.js`); let go when another
  // scheme takes its place.
  const texture = useMemo(() => (result ? fv.rampTexture(map.ramp) : null), [fv, result, map]);
  useEffect(() => () => texture?.dispose(), [texture]);
  // Every mesh of the file (the surface, each slice) in the field, the surface view, its range and the map chosen, or
  // plain, in place on the loaded geometry, which Preview's scene shares. Moving an end of the bar moves the texture's
  // transform alone.
  useEffect(() => {
    if (!result) return;
    const wasData = result.meshes[0].userData.cadDataColors;
    let dress = false;
    if (field) dress = fv.drawField(result.meshes, field, surface, [low, high], texture);
    else {
      fv.releaseField(result.meshes);
      for (const mesh of result.meshes) fv.paintPlain(mesh);
    }
    // A field's colours are drawn unlit through the ramp, the plain part lit: the scene dresses its meshes again when
    // that changed.
    if (dress || result.meshes[0].userData.cadDataColors !== wasData) scene.restyle();
    shellRef.current?.requestRender();
    shellRef.current?.frame.previewViewRef.current?.requestRender?.();
  }, [fv, scene, result, field, surface, texture, low, high, shellRef]);
  const choose = useCallback((patch) => {
    setEdited({ signature, ...choiceRef.current, ...patch });
    shellRef.current?.scheduleStateSave();
  }, [signature, shellRef]);
  const probe = useMemo(() => (field ? fv.probedField(result.meshes, field, { valueScale: 1, rest: fv.ownPositions, range: [low, high] }) : null),
    [fv, result, field, low, high]);

  // The bar, its ends dragged or typed (each field's range its own), in Scene or, while Scene is not on screen, over
  // the view: one condition decides where.
  const bar = useMemo(() => (field ? { ramp: map.ramp, field, range: [low, high], extent: [from, to], data: [dataLow, dataHigh],
    onRange: (range) => choose({ ranges: fv.withRange(choiceRef.current.ranges, field, range) }) } : null),
  [fv, map, field, low, high, from, to, dataLow, dataHigh, choose]);
  const floatingBar = useMemo(() => (bar && !docked ? (raised) => <fv.FeaColourBar {...bar} raised={raised} /> : null), [fv, bar, docked]);

  // The file's layers, a mesh's node each, named as the file's node tree names them (as an engineer reads them in Studio).
  const studio = useSyncExternalStore(studioNames.subscribe, studioNames.get, studioNames.get);
  const layers = useMemo(() => {
    if (!result) return [];
    const names = new Map();
    const visit = (nodes) => { for (const node of nodes) { if (node.part) names.set(node.part, node.label); visit(node.children); } };
    visit(scene?.nodeTree || []);
    return [...new Set(result.meshes.map((mesh) => mesh.userData.partId).filter(Boolean))].map((part) => {
      const label = names.get(part) || part;
      return { part, label: studio ? sceneNodeName(label).name : label };
    });
  }, [result, scene, studio]);
  const [hidden, setHidden] = useState(NONE_HIDDEN);
  const toggleLayer = useCallback((part) => setHidden((was) => {
    const next = new Set(was);
    if (!next.delete(part)) next.add(part);
    return next;
  }), []);
  const showLayers = useCallback((root) => {
    root?.traverse((object) => { if (object.isMesh && object.userData.partId) object.visible = !hidden.has(object.userData.partId); });
  }, [hidden]);
  useEffect(() => {
    if (!result) return;
    showLayers(scene.object3D);
    shellRef.current?.requestRender();
  }, [result, scene, showLayers, shellRef]);

  // A row of Model pressed: the next result in this view, handed this view as it stands.
  const filePanel = useContext(FilePanelContext);
  const openResult = useCallback((path, { focus }) => {
    const shell = shellRef.current;
    if (!shell || !results) return;
    const { display, preview } = shell.viewSettings.store.getSnapshot();
    const now = choiceRef.current;
    const ranges = field && rangeRef.current ? fv.withRange(now.ranges, field, rangeRef.current) : now.ranges;
    const record = writeFileView({ camera: plainShellCamera(shell.frame.activePerspectiveRef.current), display, preview, playback: shell.playback,
      renderer: { field: { ...now, ranges } }, signatures: { field: signature } });
    results.open(path, { record, panel: { ...readFilePanel(filePanel?.panel), tab: fv.CFD_RESULTS_PANEL_ID }, focus });
  }, [shellRef, results, field, fv, signature, filePanel]);

  if (!result) return { error: read.error, rendererState: null, probe: null, panel: null, overlay: null, floatingBar: null, showLayers: null };
  return {
    error: null, rendererState, probe, floatingBar, showLayers,
    panel: ({ selection, onPick }) => <>
      <fv.FieldResultSection groups={groups} value={value} onField={(attribute) => choose({ field: attribute })}
        bar={bar} map={map.id} onMap={(id) => choose({ map: id })} view={surface} onView={(id) => choose({ view: id })} onShown={setDocked}
        layers={layers.length > 1 ? { layers, hidden, onToggle: toggleLayer, picked: new Set(selection.selected),
          onPick: (part, event) => { onPick(); selection.select(part, { multiSelect: event.ctrlKey || event.metaKey || event.shiftKey }); } } : null} />
      {results ? <fv.CfdResultsSection groups={results.groups} current={results.current} focus={Boolean(carried?.focus)} onOpen={openResult} /> : null}
    </>,
    overlay: (viewport) => <fv.FeaFraming runtimeRef={viewport.runtimeRef} hostRef={viewport.hostRef} />,
  };
}

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useI18n } from "@cad/ui/i18n";
import { readFileView } from "../kit/shell/fileView.js";
import { cadLeftDock } from "../kit/shell/studioWorkspace.jsx";
import { sceneNodeName } from "../kit/inspector/studioSceneNames.js";
import { studioNames } from "../../tab-store/studioNames.js";
import { COLOUR_MAPS, colourMap } from "./colourMaps.js";

// The file's view of a field result: the field chosen (null: the one it was painted with; "" none, Geometry) and the
// part of it (undefined: the one painted, for the field painted, else its magnitude, null), the colour map, reversed or
// not, and its scale, the surface view (null: the one a result opens in, `fieldSurface.js`), where the colour bar
// stands and whether it is shown, and by `rangeKey` the range set on the bar for each field, or part of one, that has
// one (`shownRange`).
const NO_CHOICE = Object.freeze({ field: null, part: undefined, map: null, reversed: false, scale: "linear", view: null, position: null,
  bar: true, ranges: null });
const NONE_HIDDEN = Object.freeze(new Set());

/**
 * What GlbRenderer needs to show a field result (`fieldResult.js`: a GLB whose meshes carry fields, as a converter of
 * simulation results writes one) with every GLB's tools, as UniversalAGI's reservoir viewer shows its fields: every mesh
 * of the file drawn in the field chosen, the colour map chosen (`colourMaps.js`; the file's own texture is only its
 * first paint) and the surface view (`fieldSurface.js`); the colour bar (`FeaColourBar.jsx`), under the view cube until
 * moved, its range, map, scale, surface view and place set on it, and shown or hidden by Display's **Colour bar**; and
 * at the view's foot the field dock (`FieldDock.jsx`): the file's fields by the names it gives them and a vector's
 * parts; in Preview the bar alone; the camera framing the model clear of them. Geometry, no field, draws the part plain
 * with the dock alone, and no Colour bar in Display. Everything named or measured is the file's: its fields, their
 * names and units, how many parts a vector has, the ranges. Where the file has more than one layer (each mesh's node: its surface, each slice), **Scene**, the file
 * sidebar's section (`FieldResultSection`; a simulation result's docked under Runs), lists them, named as a node is,
 * each picked or hidden from its row.
 * `fv` is the results viewer's chunk (`feaView.jsx`) for a scene that carries a field result, null for any other GLB,
 * which gets nulls throughout.
 *
 * Returns, before the shell: `error` (a field result that does not read: the load's alert, never a plain GLB) and
 * `rendererState` (the choice above, the renderer's one slice of the file's view, written against the file's fields,
 * so a new result opens on its own); what Probe reads (`probe`, the field chosen on every mesh at the range the bar
 * shows, for the scene's tools; none for Geometry); Display's Colour bar (`displaySections`, the shell's switches of
 * the renderer's own, after Show grid; none for Geometry); and what is drawn: `panel({ selection, onPick })`, the
 * sidebar's sections, null where there are none (a layer's row picks through the scene's `selection`, `onPick` first),
 * and for a simulation result `leftDock({ selection, onPick })` in its place, the dock below,
 * `overlay(viewport)`, the camera's framing and the dock, `floatingBar(raised, preview)`, the bar over one view at a
 * time (in Preview, one playbar up while a routine plays, and with no Hide, Display being shut there), and
 * `showLayers(root)`, which hides the layers hidden in another copy of the scene (Preview's). `shellRef` is the
 * renderer's, filled once the shell exists: its frames and its view saves.
 *
 * A simulation result (`results`: `useCfdResults.js`'s, null for any other file, handed only with `fv`) has Studio's
 * docked column in place of the sidebar, as CAD mode's design tree with its PMI (`cadLeftDock`): **Runs**, the results
 * beside it (`CfdRuns`), and under it Scene and **Results**, the open run's numbers (`CfdResultsSection`), there even
 * while no picture is (one that failed to load). A press on one of its rows shows that result in this view, which takes it in place, going on
 * as it was: the camera, the field and its part, the colours, the scale, the surface view, where the bar stands, and a
 * range the person set on the bar (dragged or typed: `choice.ranges`), until Reset; a range never set, or one at the
 * result's own data range, is the result's, and the next one opens on its own. A field the next result lacks falls back
 * as a fresh open does.
 */
export function useFieldResult({ fv, scene, view, shellRef, results = null }) {
  const read = useMemo(() => {
    try { return { result: fv && scene ? fv.readFieldResult(scene.document?.scene) : null, error: null }; }
    catch (error) { return { result: null, error }; }
  }, [fv, scene]);
  const { result } = read;
  const signature = result ? result.fields.map((field) => field.attribute).join(",") : "";
  const [stored] = useState(() => view.state);
  const restored = useMemo(() => ({ ...NO_CHOICE, ...(result ? readFileView(stored, { field: signature }).renderer.field : null) }),
    [result, stored, signature]);
  // The choice made in this view, kept whatever result it shows next (a field that one lacks falls back, below).
  const [edited, setEdited] = useState(null);
  const choice = edited ?? restored;
  const opening = result ? (result.fields.find((entry) => entry.shown) || result.fields[0]).attribute : "";
  const value = !result ? "" : choice.field === fv.NO_FIELD || result.fields.some((entry) => entry.attribute === choice.field) ? choice.field : opening;
  const whole = result ? result.fields.find((entry) => entry.attribute === value) || null : null;
  // A vector's parts, as many as the file's attribute holds; the part chosen, else the one painted, else its magnitude.
  const parts = useMemo(() => (whole ? fv.fieldParts(result.meshes, whole) : []), [fv, result, whole]);
  const wanted = choice.part !== undefined ? choice.part : whole?.shown ? whole.shown.component : null;
  const field = whole ? parts.find((each) => each.component === wanted) || parts[0] || whole : null;
  const part = parts.length && field ? field.component : null;
  const { map, reversed, ramp } = colourMap(choice.map, choice.reversed);
  const surface = fv ? fv.surfaceView(choice.view) : null;
  const position = fv ? fv.barPosition(choice.position) : "right";
  const barShown = choice.bar !== false;
  // The range the field is drawn over and its bar reads: one set on the bar for it, else the one it opens over, the
  // platform's (`openingRange`), which Reset puts back.
  const rest = useMemo(() => (field ? fv.openingRange(result.meshes, field) : null), [fv, result, field]);
  const shown = field ? fv.shownRange(field, choice.ranges, 1, rest) : null;
  const [low, high] = shown?.range || [];
  const [from, to] = shown?.extent || [];
  const [dataLow, dataHigh] = shown?.data || [];
  const scale = choice.scale === "log" && shown && fv.logScaleFits(shown.extent) ? "log" : "linear";
  const choiceRef = useRef(null);
  choiceRef.current = { field: value, part, map: map.id, reversed, scale: choice.scale === "log" ? "log" : "linear", view: surface, position,
    bar: barShown, ranges: choice.ranges };
  const rendererState = useMemo(() => (result ? { signatures: { field: signature }, read: () => ({ field: choiceRef.current }) } : null),
    [result, signature]);

  // The colour scheme's ramp texture, which every mesh samples at each pixel (`fieldSurface.js`); let go when another
  // scheme, or the same reversed, takes its place.
  const texture = useMemo(() => (result ? fv.rampTexture(ramp) : null), [fv, result, ramp]);
  useEffect(() => () => texture?.dispose(), [texture]);
  // Every mesh of the file (the surface, each slice) in the field, the surface view, its range, the map and the scale
  // chosen, or plain, in place on the loaded geometry, which Preview's scene shares. Moving an end of the bar moves the
  // texture's transform alone.
  useEffect(() => {
    if (!result) return;
    const wasData = result.meshes[0].userData.cadDataColors;
    let dress = false;
    if (field) dress = fv.drawField(result.meshes, field, surface, [low, high], texture, scale);
    else {
      fv.releaseField(result.meshes);
      for (const mesh of result.meshes) fv.paintPlain(mesh);
    }
    // A field's colours are drawn unlit through the ramp, the plain part lit: the scene dresses its meshes again when
    // that changed.
    if (dress || result.meshes[0].userData.cadDataColors !== wasData) scene.restyle();
    shellRef.current?.requestRender();
    shellRef.current?.frame.previewViewRef.current?.requestRender?.();
  }, [fv, scene, result, field, surface, texture, scale, low, high, shellRef]);
  const choose = useCallback((patch) => {
    setEdited({ ...choiceRef.current, ...patch });
    shellRef.current?.scheduleStateSave();
  }, [shellRef]);
  // The bar, in the view and in Preview, its ends dragged or typed: each field's range, and each part's, its own. It hides
  // only in the view, beside the dock, where Display's Colour bar brings it back.
  const bar = useMemo(() => (field && barShown ? ({ raised = false, inView = false } = {}) => <fv.FeaColourBar ramp={ramp} field={field}
    range={[low, high]} extent={[from, to]} data={[dataLow, dataHigh]} rest={rest} raised={raised} dock={inView}
    onRange={(range) => choose({ ranges: fv.withRange(choiceRef.current.ranges, field, range) })}
    maps={COLOUR_MAPS} map={map.id} onMap={(id) => choose({ map: id })} reversed={reversed} onReversed={(on) => choose({ reversed: on })}
    scale={scale} onScale={(next) => choose({ scale: next })} view={surface} onView={(next) => choose({ view: next })}
    position={position} onPosition={(next) => choose({ position: next })} onHide={inView ? () => choose({ bar: false }) : null} /> : null),
  [fv, ramp, map, reversed, scale, surface, position, field, barShown, low, high, from, to, dataLow, dataHigh, rest, choose]);
  const floatingBar = useMemo(() => (bar ? (raised, preview = false) => bar({ raised, inView: !preview }) : null), [bar]);
  // Display's switch for the bar, after Show grid, while a field is drawn.
  const { t } = useI18n();
  const displaySections = useMemo(() => (field ? [{ id: "colour-bar", title: t("fea.colourBarSwitch"), enabled: barShown,
    onEnabledChange: (on) => choose({ bar: on }) }] : null), [field, barShown, choose, t]);
  const probe = useMemo(() => (field ? fv.probedField(result.meshes, field, { valueScale: 1, rest: fv.ownPositions, range: [low, high] }) : null),
    [fv, result, field, low, high]);

  // The file's layers, a mesh's node each, named as the file's node tree names them (as an engineer reads them in Studio).
  const studio = useSyncExternalStore(studioNames.subscribe, studioNames.get, studioNames.get);
  const layers = useMemo(() => {
    if (!result) return [];
    const names = new Map();
    const visit = (nodes) => { for (const node of nodes) { if (node.part) names.set(node.part, node.label); visit(node.children); } };
    visit(scene?.nodeTree || []);
    return [...new Set(result.meshes.map((mesh) => mesh.userData.partId).filter(Boolean))].map((layer) => {
      const label = names.get(layer) || layer;
      return { part: layer, label: studio ? sceneNodeName(label).name : label };
    });
  }, [result, scene, studio]);
  const [hidden, setHidden] = useState(NONE_HIDDEN);
  const toggleLayer = useCallback((layer) => setHidden((was) => {
    const next = new Set(was);
    if (!next.delete(layer)) next.add(layer);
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

  // A row of Runs pressed: the next result in this view, with the ranges the person set; one at this result's own
  // (its data's, Fit All's, or the one it opened over, Reset's) is let go, so the next result opens on its own.
  const openResult = useCallback((path) => {
    const ranges = choiceRef.current?.ranges;
    const drawn = new Map(result ? result.fields.flatMap((entry) => [entry, ...fv.fieldParts(result.meshes, entry)])
      .map((each) => [fv.rangeKey(each), each]) : []);
    const own = ([key, range]) => {
      const each = drawn.get(key);
      const at = (ends) => range?.[0] === ends[0] && range?.[1] === ends[1];
      return Boolean(each) && (at([each.min, each.max]) || at(fv.openingRange(result.meshes, each)));
    };
    if (ranges && Object.entries(ranges).some(own)) choose({ ranges: Object.fromEntries(Object.entries(ranges).filter((entry) => !own(entry))) });
    results.open(path);
  }, [fv, results, result, choose]);
  // A simulation result's dock: Runs, and docked under it Scene where the file has layers and Results where the open
  // run's file lists any numbers.
  const runs = results ? <fv.CfdRuns groups={results.groups} current={results.current} onOpen={openResult} /> : null;
  const numbers = results?.numbers;
  const numbered = numbers && (numbers.outputs.length || numbers.conditions.length || numbers.notes.length) ? <fv.CfdResultsSection numbers={numbers} /> : null;
  const dock = (scened) => cadLeftDock(runs, scened || numbered ? <>{scened}{numbered}</> : null);

  if (!result) return { error: read.error, rendererState: null, probe: null, displaySections: null, panel: null, leftDock: runs ? () => dock(null) : null, overlay: null, floatingBar: null, showLayers: null };
  const layered = ({ selection, onPick }) => (layers.length > 1 ? <fv.FieldResultSection layers={{ layers, hidden, onToggle: toggleLayer,
    picked: new Set(selection.selected), onPick: (layer, event) => { onPick(); selection.select(layer, { multiSelect: event.ctrlKey || event.metaKey || event.shiftKey }); } }} /> : null);
  return {
    error: null, rendererState, probe, displaySections, floatingBar, showLayers,
    panel: layers.length > 1 ? layered : null,
    leftDock: runs ? (picks) => dock(layered(picks)) : null,
    overlay: (viewport) => <>
      <fv.FeaFraming runtimeRef={viewport.runtimeRef} hostRef={viewport.hostRef} />
      <fv.FieldDock fields={result.fields} value={value} parts={parts} part={part} onField={(attribute) => choose({ field: attribute, part: undefined })}
        onPart={(component) => choose({ part: component })} />
    </>,
  };
}

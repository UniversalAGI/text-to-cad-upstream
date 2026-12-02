import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { readFileView } from "../kit/shell/fileView.js";
import { DEFAULT_COLOUR_MAP, colourMap } from "./colourMaps.js";

// The file's view of a field result: the field chosen (null: the one it was painted with; "" none, Geometry), the
// colour map it is drawn in (null: Jet), the surface view (null: the one a result opens in, `fieldSurface.js`) and, by
// attribute, the range set on the colour bar for each field that has one (`shownRange`).
const NO_CHOICE = Object.freeze({ field: null, map: null, view: null, ranges: null });

/**
 * What GlbRenderer needs to show a field result (`fieldResult.js`: a GLB whose meshes carry fields, as a converter of
 * simulation results writes one) with every GLB's tools, as UniversalAGI's platform shows one: every mesh of the file
 * recoloured in the field chosen and the colour map chosen (the platform's, `colourMaps.js`; the file's own texture is
 * only its first paint), and at the view's foot the colour bar a stress result has (`FeaColourBar.jsx`), the colour
 * map's swatch at its right, and the field's dropdown under it (`FieldPicker.jsx`); in Preview the bar alone; the camera
 * framing the model above them. Geometry, no field, draws the part plain with the dropdown alone. `fv` is the results
 * viewer's chunk (`feaView.jsx`) for a scene that carries a field result, null for any other GLB, which gets nulls
 * throughout.
 *
 * Returns, before the shell: `error` (a field result that does not read: the load's alert, never a plain GLB) and
 * `rendererState` (the field, the map and each field's range set on the bar, the renderer's one slice of the file's view,
 * written against the file's fields, so a new result opens on its own); what Probe reads (`probe`, the field chosen on
 * every mesh at the range the bar shows, for the scene's tools; none for Geometry); and what is drawn:
 * `overlay(viewport)` and `previewOverlay(raised)` (the bar one playbar up while a routine plays in Preview).
 * `shellRef` is the renderer's, filled once the shell exists: its frames and its view saves.
 */
export function useFieldResult({ fv, scene, view, shellRef }) {
  const read = useMemo(() => {
    try { return { result: fv ? fv.readFieldResult(scene?.document?.scene) : null, error: null }; }
    catch (error) { return { result: null, error }; }
  }, [fv, scene]);
  const { result } = read;
  const signature = result ? result.fields.map((field) => field.attribute).join(",") : "";
  const [stored] = useState(() => view.state);
  const restored = useMemo(() => ({ ...NO_CHOICE, ...(result ? readFileView(stored, { field: signature }).renderer.field : null) }),
    [result, stored, signature]);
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
  choiceRef.current = { field: value, map: map.id, view: surface, ranges: choice.ranges };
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
  // The bar, in the view and in Preview, its ends dragged or typed: each field's range its own.
  const bar = useMemo(() => (field ? ({ raised = false, scheme = null, picker = null } = {}) => <fv.FeaColourBar ramp={map.ramp} field={field}
    range={[low, high]} extent={[from, to]} data={[dataLow, dataHigh]} raised={raised} scheme={scheme} picker={picker}
    onRange={(range) => choose({ ranges: fv.withRange(choiceRef.current.ranges, field, range) })} /> : null),
  [fv, map, field, low, high, from, to, dataLow, dataHigh, choose]);
  const previewOverlay = useMemo(() => (bar ? (raised) => bar({ raised }) : null), [bar]);
  const probe = useMemo(() => (field ? fv.probedField(result.meshes, field, { valueScale: 1, rest: fv.ownPositions, range: [low, high] }) : null),
    [fv, result, field, low, high]);

  if (!result) return { error: read.error, rendererState: null, probe: null, overlay: null, previewOverlay: null };
  const scheme = <>
    <fv.SurfaceViewPicker value={surface} onChange={(id) => choose({ view: id })} />
    <fv.ColourMapPicker value={map.id} onChange={(id) => choose({ map: id })} />
  </>;
  const picker = <fv.FieldPicker groups={groups} value={value} onChange={(attribute) => choose({ field: attribute })} />;
  return {
    error: null, rendererState, probe,
    overlay: (viewport) => <>
      <fv.FeaFraming runtimeRef={viewport.runtimeRef} hostRef={viewport.hostRef} />
      {bar ? bar({ scheme, picker }) : <fv.FeaColourBar field={null} picker={picker} />}
    </>,
    previewOverlay,
  };
}

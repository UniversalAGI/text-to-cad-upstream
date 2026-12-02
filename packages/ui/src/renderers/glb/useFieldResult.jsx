import { useEffect, useMemo, useRef, useState } from "react";
import { readFileView } from "../kit/shell/fileView.js";
import { DEFAULT_COLOUR_MAP, colourMap } from "./colourMaps.js";

// The file's view of a field result: the field chosen (null: the one it was painted with; "" none, Geometry) and the
// colour map it is drawn in (null: Jet).
const NO_CHOICE = Object.freeze({ field: null, map: null });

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
 * `rendererState` (the field and the map chosen, the renderer's one slice of the file's view, written against the file's
 * fields, so a new result opens on its own); and what is drawn: `overlay(viewport)` and `previewOverlay(raised)` (the
 * bar one playbar up while a routine plays in Preview). `shellRef` is the renderer's, filled once the shell exists: its
 * frames and its view saves.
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
  const choiceRef = useRef(null);
  choiceRef.current = { field: value, map: map.id };
  const rendererState = useMemo(() => (result ? { signatures: { field: signature }, read: () => ({ field: choiceRef.current }) } : null),
    [result, signature]);

  // Every mesh of the file (the surface, each slice) in the field and the map chosen, or plain, in place on the loaded
  // geometry, which Preview's scene shares.
  useEffect(() => {
    if (!result) return;
    let changed = false;
    for (const mesh of result.meshes) changed = (field ? fv.recolorByField(mesh, field, map.ramp) : fv.paintPlain(mesh)) || changed;
    if (!changed) return;
    shellRef.current?.requestRender();
    shellRef.current?.frame.previewViewRef.current?.requestRender?.();
  }, [fv, result, field, map, shellRef]);
  const range = useMemo(() => (field ? [field.min, field.max] : null), [field]);
  const previewOverlay = useMemo(() => (field ? (raised) => <fv.FeaColourBar ramp={map.ramp} field={field} range={range} raised={raised} /> : null),
    [fv, map, field, range]);

  if (!result) return { error: read.error, rendererState: null, overlay: null, previewOverlay: null };
  const choose = (patch) => {
    setEdited({ signature, ...choiceRef.current, ...patch });
    shellRef.current?.scheduleStateSave();
  };
  return {
    error: null, rendererState,
    overlay: (viewport) => <>
      <fv.FeaFraming runtimeRef={viewport.runtimeRef} hostRef={viewport.hostRef} />
      <fv.FeaColourBar ramp={map.ramp} field={field} range={range}
        scheme={<fv.ColourMapPicker value={map.id} onChange={(id) => choose({ map: id })} />}
        picker={<fv.FieldPicker groups={groups} value={value} onChange={(attribute) => choose({ field: attribute })} />} />
    </>,
    previewOverlay,
  };
}

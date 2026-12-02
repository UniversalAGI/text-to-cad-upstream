import { useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "@cad/ui/i18n";
import { readFileView } from "../kit/shell/fileView.js";
import { DEFAULT_COLOUR_MAP, colourMap } from "./colourMaps.js";

/**
 * What GlbRenderer needs to show a field result (`fieldResult.js`: a GLB whose meshes carry fields and their ramp, as a
 * converter of simulation results writes one) with every GLB's tools: the field it is coloured by, chosen in **Result**
 * (`FieldPanel.jsx`), recolouring every mesh of the file, and the colour bar a stress result has (`FeaColourBar.jsx`)
 * under the model and in Preview, the camera framing the model above it. `fv` is the results viewer's chunk
 * (`feaView.jsx`) for a scene that carries a field result, null for any other GLB, which gets nulls throughout.
 *
 * Returns, before the shell: `error` (a field result that does not read: the load's alert, never a plain GLB) and
 * `rendererState` (the field chosen, the renderer's one slice of the file's view, written against the file's fields,
 * so a new result opens on its own); and what is drawn: `panel`, `overlay(viewport)` and `previewOverlay(raised)`
 * (the bar one playbar up while a routine plays in Preview). `shellRef` is the renderer's, filled once the shell
 * exists: its frames and its view saves.
 */
export function useFieldResult({ fv, scene, view, shellRef }) {
  const { t } = useI18n();
  const read = useMemo(() => {
    try { return { result: fv ? fv.readFieldResult(scene?.document?.scene) : null, error: null }; }
    catch (error) { return { result: null, error }; }
  }, [fv, scene]);
  const { result } = read;
  const signature = result ? result.fields.map((field) => field.attribute).join(",") : "";
  const [stored] = useState(() => view.state);
  const restored = useMemo(() => (result ? readFileView(stored, { field: signature }).renderer.field?.field : undefined),
    [result, stored, signature]);
  const [edited, setEdited] = useState({ signature: "", field: undefined });
  const control = useMemo(() => (result ? fv.fieldControl(result.fields, t) : null), [fv, result, t]);
  const value = control ? fv.controlValue(control, edited.signature === signature ? edited.field : restored) : "";
  const field = result ? result.fields.find((entry) => entry.attribute === value) : null;
  const valueRef = useRef(value);
  valueRef.current = value;
  const rendererState = useMemo(() => (result ? { signatures: { field: signature }, read: () => ({ field: { field: valueRef.current } }) } : null),
    [result, signature]);

  // Every mesh of the file (the surface, each slice) in the field chosen, in the platform's colour map (its first paint,
  // the file's texture, only until then), in place on the loaded geometry, which Preview's scene shares.
  const { ramp } = colourMap(DEFAULT_COLOUR_MAP);
  useEffect(() => {
    if (!field) return;
    let changed = false;
    for (const mesh of result.meshes) changed = fv.recolorByField(mesh, field, ramp) || changed;
    if (!changed) return;
    shellRef.current?.requestRender();
    shellRef.current?.frame.previewViewRef.current?.requestRender?.();
  }, [fv, result, field, ramp, shellRef]);
  const previewOverlay = useMemo(() => (field ? (raised) => <fv.FeaColourBar result={{ ramp }} field={field} raised={raised} /> : null),
    [fv, ramp, field]);

  if (!field) return { error: read.error, rendererState: null, panel: null, overlay: null, previewOverlay: null };
  const choose = (next) => {
    setEdited({ signature, field: next });
    shellRef.current?.scheduleStateSave();
  };
  return {
    error: null, rendererState,
    panel: <fv.FieldPanel control={control} value={value} onChange={choose} />,
    overlay: (viewport) => <>
      <fv.FeaFraming runtimeRef={viewport.runtimeRef} hostRef={viewport.hostRef} />
      <fv.FeaColourBar result={{ ramp }} field={field} />
    </>,
    previewOverlay,
  };
}

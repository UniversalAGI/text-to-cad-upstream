import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "@cad/ui/i18n";
import { readFileView } from "../kit/shell/fileView.js";
import { DEFAULT_COLOUR_MAP, colourMap } from "./colourMaps.js";

// The file's view of a field result: the field chosen (null: the one it was painted with) and, by attribute, the range
// typed on the colour bar for each field that has one (`shownRange`).
const NO_CHOICE = Object.freeze({ field: null, ranges: null });

/**
 * What GlbRenderer needs to show a field result (`fieldResult.js`: a GLB whose meshes carry fields and their ramp, as a
 * converter of simulation results writes one) with every GLB's tools: the field it is coloured by, chosen in **Result**
 * (`FieldPanel.jsx`), recolouring every mesh of the file, and the colour bar a stress result has (`FeaColourBar.jsx`)
 * under the model and in Preview, the camera framing the model above it. `fv` is the results viewer's chunk
 * (`feaView.jsx`) for a scene that carries a field result, null for any other GLB, which gets nulls throughout.
 *
 * Returns, before the shell: `error` (a field result that does not read: the load's alert, never a plain GLB) and
 * `rendererState` (the field chosen and the range typed on the bar for each field, the renderer's one slice of the
 * file's view, written against the file's fields, so a new result opens on its own); what Probe reads (`probe`, the
 * field chosen on every mesh, for the scene's tools); and what is drawn: `panel`, `overlay(viewport)` and
 * `previewOverlay(raised)` (the bar one playbar up while a routine plays in Preview). `shellRef` is the renderer's,
 * filled once the shell exists: its frames and its view saves.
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
  const restored = useMemo(() => ({ ...NO_CHOICE, ...(result ? readFileView(stored, { field: signature }).renderer.field : null) }),
    [result, stored, signature]);
  const [edited, setEdited] = useState({ signature: "", ...NO_CHOICE });
  const choice = edited.signature === signature ? edited : restored;
  const control = useMemo(() => (result ? fv.fieldControl(result.fields, t) : null), [fv, result, t]);
  const value = control ? fv.controlValue(control, choice.field) : "";
  const field = result ? result.fields.find((entry) => entry.attribute === value) : null;
  const shown = field ? fv.shownRange(field, choice.ranges) : null;
  const choiceRef = useRef(choice);
  choiceRef.current = { field: value, ranges: choice.ranges };
  const rendererState = useMemo(() => (result ? { signatures: { field: signature }, read: () => ({ field: choiceRef.current }) } : null),
    [result, signature]);

  // Every mesh of the file (the surface, each slice) in the field chosen over its range, in the platform's colour map
  // (its first paint, the file's texture, only until then), in place on the loaded geometry, which Preview's scene shares.
  const { ramp } = colourMap(DEFAULT_COLOUR_MAP);
  const [low, high] = shown?.range || [];
  useEffect(() => {
    if (!field) return;
    let changed = false;
    for (const mesh of result.meshes) changed = fv.recolorByField(mesh, field, ramp, null, null, null, { range: [low, high] }) || changed;
    if (!changed) return;
    shellRef.current?.requestRender();
    shellRef.current?.frame.previewViewRef.current?.requestRender?.();
  }, [fv, result, field, ramp, low, high, shellRef]);
  const choose = useCallback((patch) => {
    setEdited({ ...choiceRef.current, ...patch, signature });
    shellRef.current?.scheduleStateSave();
  }, [signature, shellRef]);
  const typed = Boolean(shown?.typed);
  const bar = useMemo(() => (field ? (raised) => <fv.FeaColourBar result={{ ramp }} field={field} range={[low, high]} typed={typed} raised={raised}
    onRange={(range) => choose({ ranges: fv.withRange(choiceRef.current.ranges, field, range) })} /> : null),
  [fv, ramp, field, low, high, typed, choose]);
  const probe = useMemo(() => (field ? fv.probedField(result.meshes, field, { valueScale: 1, rest: fv.ownPositions, range: [low, high] }) : null),
    [fv, result, field, low, high]);

  if (!field) return { error: read.error, rendererState: null, probe: null, panel: null, overlay: null, previewOverlay: null };
  return {
    error: null, rendererState, probe,
    panel: <fv.FieldPanel control={control} value={value} onChange={(next) => choose({ field: next })} />,
    overlay: (viewport) => <>
      <fv.FeaFraming runtimeRef={viewport.runtimeRef} hostRef={viewport.hostRef} />
      {bar(false)}
    </>,
    previewOverlay: bar,
  };
}

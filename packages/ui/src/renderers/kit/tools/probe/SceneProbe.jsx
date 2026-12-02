import { useMemo, useRef } from "react";
import { Crosshair } from "lucide-react";
import { useI18n } from "@cad/ui/i18n";
import { usePointerPick } from "../select/usePointerPick.js";
import { useMeasureOverlay } from "../measure/useMeasureOverlay.js";
import { ProbeReadingsBar } from "./probeChips.jsx";
import { positionText, probeAt, valueAt, valueText } from "./probeReading.js";
import { useProbeSession } from "./useProbeSession.js";

// Probe on a scene drawn in colour by a field (`probeReading.js`): with the tool in hand, the pointer resting on the
// model reads the field there, with its units and where the point is, beside the pointer; a press pins that place, a
// chip in the tool's row and a numbered mark on the model. The marks and their row are the tool's: they show while it is
// in hand and come back with it, as they were. It picks with Select's and Measure's pointer (`usePointerPick`) and draws
// with Measure's overlay (`useMeasureOverlay`): the marker under the pointer and its caption, and each pin's marker and
// number (its whole reading while the pointer rests on its chip).

/** The tool id Probe takes on the strip. */
export const SCENE_PROBE_TOOL = "probe";

/** Probe's strip icon: a crosshair. */
export function ProbeIcon(props) {
  return <Crosshair strokeWidth={2} {...props} />;
}

/**
 * Probe's layer over the viewport while the tool is in hand: the pins drawn, a reading under the resting pointer and a
 * pin per press. The reading under the pointer is also said in words to a screen reader (`data-probe-reading`), as the
 * caption beside the pointer shows it.
 *
 * @param {{ viewport: object, field: import("./probeReading.js").ProbedField,
 *   units: import("@cad/core/lib/viewer/sceneUnits.js").SceneUnits, session: ReturnType<typeof useProbeSession> }} props
 */
function SceneProbeOverlay({ viewport, field, units, session }) {
  const { t } = useI18n();
  const canvasRef = useRef(null);
  const hoverRef = useRef(null);
  const saidRef = useRef(null);
  const { runtimeRef } = viewport;
  // The scene contract's pick (`kit/scene.js`), over the field's meshes: what is under the pointer is a reading.
  const scene = useMemo(() => ({ pick: ray => probeAt(field, ray, runtimeRef.current?.activeClipPlanes || [], units) }),
    [field, units, runtimeRef]);
  const noValue = t("probe.noValue");
  usePointerPick({
    viewport, scene, enabled: true,
    // Every pointer move reads anew: it is where the pointer is, not what it is over.
    sameHit: () => false,
    onPick(reading) { if (reading) session.pin(reading); },
    onHover(reading) {
      const text = reading ? `${valueText(field, reading.value, noValue)}  ${positionText(reading, units)}` : "";
      hoverRef.current = reading ? { point: reading.point, snapKind: "surface", text } : null;
      if (saidRef.current) saidRef.current.textContent = text;
    }
  });
  // A pin's mark says its number; the one whose chip the pointer rests on, its whole reading in the field shown.
  const pins = useMemo(() => session.pins.map(item => ({ point: item.point,
    text: item.number === session.lit ? `${item.number}  ${valueText(field, valueAt(field, item.place), noValue)}` : String(item.number) })),
  [session.pins, session.lit, field, noValue]);
  useMeasureOverlay({
    measureCanvasRef: canvasRef, measureState: null, measureHoverRef: hoverRef, measureModeActive: true, pins,
    runtimeRef, mountRef: viewport.mountRef, preview: false, viewerReadyTick: viewport.viewerReadyTick
  });
  return <>
    <canvas ref={canvasRef} className="absolute inset-0 z-10 h-full w-full touch-none" style={{ pointerEvents: "none" }} aria-hidden="true" data-scene-probe="" />
    <p ref={saidRef} className="sr-only" aria-live="polite" data-probe-reading="" />
  </>;
}

/**
 * Probe, for a scene a field colours: its tool on the strip, and while it is in hand its row under the strip (the pins)
 * and its layer over the view. No tool for a scene without a field (`field` null); its pins go with the scene.
 *
 * @param {{ shell: ReturnType<typeof import("../../shell/useRendererShell.js").useRendererShell>, scene: object | null,
 *   field: import("./probeReading.js").ProbedField | null }} options
 */
export function useSceneProbe({ shell, scene, field }) {
  const { t } = useI18n();
  const session = useProbeSession({ scene });
  const units = scene?.units;
  const probing = Boolean(field && units) && !shell.previewing && shell.toolMode === SCENE_PROBE_TOOL;
  const tool = field && units ? shell.tools.own({ id: SCENE_PROBE_TOOL, label: t("tool.probe"), icon: <ProbeIcon className="size-3.5" aria-hidden="true" />,
    onSelect: () => { if (shell.toolMode !== SCENE_PROBE_TOOL) shell.selectTool(SCENE_PROBE_TOOL); } }) : null;
  return {
    tool,
    subToolbar: probing ? <ProbeReadingsBar session={session} field={field} units={units} /> : null,
    overlay: viewport => (probing ? <SceneProbeOverlay viewport={viewport} field={field} units={units} session={session} /> : null)
  };
}

import { useMemo } from "react";
import { Trash2 } from "lucide-react";
import { measureLabelText, measureSeriesColor } from "@cad/core/lib/viewer/measureDimension.js";
import { ToolbarButton } from "@cad/ui/primitives/toolbar-button";
import ReferenceChips from "../quick-edit/ReferenceChips.jsx";
import SubToolbar, { SubToolbarSeparator } from "../SubToolbar.jsx";
import { measurementFacts } from "./MeasurementCard.jsx";
import { useControlUsage } from "../../../../usage/controls.js";
import { useI18n } from "@cad/ui/i18n";

/**
 * Measure's results as chips, Quick Edit's own (`ReferenceChips.jsx`), in any view: each its
 * colour's ruler and its reading — a mesh's said to be approximate — its X deleting it, resting on
 * it lighting it, its card the full reading. They are the person's alone: nothing of them goes to
 * the agent. None while nothing is measured.
 *
 * @param {ReturnType<typeof import("./useMeasureSession.js").useMeasureSession>} measure
 */
export function useMeasurementChips(measure) {
  const items = measure.measurements;
  const { onDelete, hover } = measure;
  const { t } = useI18n();
  return useMemo(() => items.map((item, index) => {
    const reading = measureLabelText(item.measurement);
    return { key: `measure-${item.id}`, label: t(item.measurement?.approximate ? "measure.chipApproximate" : "measure.chip", { n: index + 1, reading }), text: reading,
      glyph: "ruler", glyphColor: measureSeriesColor(item.colorIndex),
      detail: { id: `measure-${item.id}`, pick: "", kind: "ruler", title: t(item.measurement?.approximate ? "measure.chipApproximate" : "measure.chip", { n: index + 1, reading }),
        facts: measurementFacts(item, t) },
      onRemove: () => onDelete(item.id), onHover: on => hover(on ? item.id : "") };
  }), [items, onDelete, hover, t]);
}

/**
 * Measure's row under the strip while it is the tool: the measurements taken, as chips, then Clear
 * measurements. No row while nothing is measured.
 *
 * @param {{ measure: ReturnType<typeof import("./useMeasureSession.js").useMeasureSession> }} props
 */
export function MeasurementsBar({ measure }) {
  const chips = useMeasurementChips(measure);
  const controls = useControlUsage();
  const { t } = useI18n();
  return <TakenChipsBar chips={chips} label={t("measure.measurements")} clearLabel={t("measure.clear")} data-measurements=""
    onClear={() => { controls.used("measure_clear"); measure.clear(); }} />;
}

/**
 * A tool's row under the strip for what it has taken (Measure's measurements, Probe's readings): the chips, then the
 * button that clears them. No row while there are none.
 *
 * @param {{ chips: readonly import("../quick-edit/ReferenceChips.jsx").ReferenceChip[], label: string, clearLabel: string,
 *   onClear: () => void }} props  Anything else (a `data-` attribute) goes on the row.
 */
export function TakenChipsBar({ chips, label, clearLabel, onClear, ...rest }) {
  if (!chips.length) return null;
  // As wide as the column under the strip lets it be (`ViewFrame.jsx`, clear of the cube): the chips take two rows at
  // most, the rest under "+N more", and Clear stays at the end, beside them, never wrapped under.
  return <SubToolbar label={label} className="w-max flex-nowrap" {...rest}>
    <ReferenceChips chips={chips} label={label} below rows={2} className="min-w-0 px-0.5" />
    <SubToolbarSeparator />
    <ToolbarButton tooltip={false} label={clearLabel} onClick={onClear}>
      <Trash2 className="size-3" strokeWidth={2} aria-hidden="true" />
    </ToolbarButton>
  </SubToolbar>;
}

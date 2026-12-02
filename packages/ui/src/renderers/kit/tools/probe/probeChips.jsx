import { useMemo } from "react";
import { MEASURE_DIMENSION_COMMITTED_COLOR, MEASURE_DIMENSION_LABEL_BACKGROUND } from "@cad/core/lib/viewer/measureDimension.js";
import { entityDigits } from "@cad/core/lib/viewer/measurement.js";
import { useI18n } from "@cad/ui/i18n";
import { CoordValue } from "../../inspector/referenceRows.jsx";
import { TakenChipsBar } from "../measure/measurementChips.jsx";
import { amountText, valueAt, valueText } from "./probeReading.js";

// A pin's number as its mark on the part draws it (`useMeasureOverlay`'s pins): the same colours, so a chip and its mark
// read as one.
const NUMBER_STYLE = Object.freeze({ borderColor: MEASURE_DIMENSION_COMMITTED_COLOR, background: MEASURE_DIMENSION_LABEL_BACKGROUND });

function PinNumber({ number }) {
  return <span className="shrink-0 rounded-sm border px-1 font-semibold text-white tabular-nums" style={NUMBER_STYLE}
    aria-hidden="true" data-probe-number="">{number}</span>;
}

/**
 * Probe's pins as chips, Quick Edit's own (`ReferenceChips.jsx`), as Measure lists its measurements: each its number
 * (as its mark shows it) and the field shown read there, with its units; the pointer on it or its card open draws its
 * whole reading beside its mark; its X unpins it; its card the value and where it is, to the places the caption beside
 * the pointer gives. They are the person's alone, as measurements are: nothing of them goes to the agent.
 *
 * @param {ReturnType<typeof import("./useProbeSession.js").useProbeSession>} session
 * @param {import("./probeReading.js").ProbedField} field  The field shown, which every pin reads.
 * @param {import("@cad/core/lib/viewer/sceneUnits.js").SceneUnits} units
 */
export function useProbeChips(session, field, units) {
  const { t } = useI18n();
  const { pins, remove, light } = session;
  return useMemo(() => pins.map(item => {
    const noValue = t("probe.noValue");
    const value = valueAt(field, item.place);
    const reading = valueText(field, value, noValue);
    const label = t("probe.chip", { n: item.number, reading });
    return { key: `probe-${item.number}`, label, text: reading, icon: <PinNumber number={item.number} />,
      detail: { id: `probe-${item.number}`, pick: "", kind: "vertex", title: label, facts: [
        { label: field.name, value: amountText(field, value, noValue) },
        { label: t("probe.position", { unit: units.unit }), value: <CoordValue vector={item.at} digits={entityDigits(units.unit)} /> }
      ] },
      onRemove: () => remove(item.number), onHover: on => light(item.number, on) };
  }), [pins, field, remove, light, units, t]);
}

/**
 * Probe's row under the strip while it is the tool: the pins, as chips, then Clear readings. No row while nothing is
 * pinned.
 *
 * @param {{ session: ReturnType<typeof import("./useProbeSession.js").useProbeSession>,
 *   field: import("./probeReading.js").ProbedField, units: import("@cad/core/lib/viewer/sceneUnits.js").SceneUnits }} props
 */
export function ProbeReadingsBar({ session, field, units }) {
  const chips = useProbeChips(session, field, units);
  const { t } = useI18n();
  return <TakenChipsBar chips={chips} label={t("probe.readings")} clearLabel={t("probe.clear")} onClear={session.clear} data-probe-readings="" />;
}

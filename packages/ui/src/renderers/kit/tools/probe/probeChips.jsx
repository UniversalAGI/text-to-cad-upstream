import { useMemo } from "react";
import { useI18n } from "@cad/ui/i18n";
import { CoordValue } from "../../inspector/referenceRows.jsx";
import { TakenChipsBar } from "../measure/measurementChips.jsx";
import { amountText, valueText } from "./probeReading.js";

/**
 * Probe's pinned readings as chips, Quick Edit's own (`ReferenceChips.jsx`), as Measure lists its measurements: each
 * its number and its value with its units, its X unpinning it, its card the value and where it was read, in the file's
 * coordinates and unit. They are the person's alone, as measurements are: nothing of them goes to the agent.
 *
 * @param {ReturnType<typeof import("./useProbeSession.js").useProbeSession>} session
 * @param {import("@cad/core/lib/viewer/sceneUnits.js").SceneUnits} units
 */
export function useProbeChips(session, units) {
  const { t } = useI18n();
  const { pins, remove } = session;
  return useMemo(() => pins.map((item, index) => {
    const noValue = t("probe.noValue");
    const reading = valueText(item, item.value, noValue);
    const label = t("probe.chip", { n: index + 1, reading });
    return { key: `probe-${item.key}`, label, text: reading, glyph: "vertex",
      detail: { id: `probe-${item.key}`, pick: "", kind: "vertex", title: label, facts: [
        { label: item.name, value: <>{amountText(item, item.value, noValue)}</> },
        { label: t("probe.position", { unit: units.unit }), value: <CoordValue vector={item.at} digits={6} /> }
      ] },
      onRemove: () => remove(item.key) };
  }), [pins, remove, units, t]);
}

/**
 * Probe's row under the strip while it is the tool: the readings pinned, as chips, then Clear readings. No row while
 * nothing is pinned.
 *
 * @param {{ session: ReturnType<typeof import("./useProbeSession.js").useProbeSession>,
 *   units: import("@cad/core/lib/viewer/sceneUnits.js").SceneUnits }} props
 */
export function ProbeReadingsBar({ session, units }) {
  const chips = useProbeChips(session, units);
  const { t } = useI18n();
  return <TakenChipsBar chips={chips} label={t("probe.readings")} clearLabel={t("probe.clear")} onClear={session.clear} data-probe-readings="" />;
}

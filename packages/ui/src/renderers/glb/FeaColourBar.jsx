import { useState } from "react";
import { RotateCcw } from "lucide-react";
import { cn } from "@cad/ui/utils";
import { useI18n } from "@cad/ui/i18n";
import { ToolbarButton } from "@cad/ui/primitives/toolbar-button";
import { FLOATING_CHROME_SURFACE_CLASS } from "../../lib/floatingSurface.js";
import { SliderValueField } from "../kit/inspector/SliderValueField.jsx";
import { numberValue, splitValueText } from "../kit/inspector/numberText.js";
import { FEA_BOTTOM_LINE } from "./feaChrome.js";
import { fieldWord } from "./fea/fields.js";
import { feaRampGradient, formatValue, rangeWithEnd } from "./fieldResult.js";

/**
 * The bar's two ends and its word for a field drawn over `range` (`[low, high]`), each end as every number of the range
 * is written (`formatValue`), the high one with the field's units.
 */
export function colourBarText(field, range) {
  const units = String(field.units || "");
  const [low, high] = range;
  return { word: fieldWord(field), min: formatValue(low, low, high), max: `${formatValue(high, low, high)}${units ? ` ${units}` : ""}` };
}

// A result that is also animated has a playbar on that line in preview: the bar steps up above it.
const PLAYBAR_CLEARANCE = "3rem";
// An end is the slider control's typed number (`SliderValueField.jsx`) in the bar's type size; it alone of the card
// takes the pointer, with Reset, so orbiting past the rest of the bar still works.
const END_CLASS = "pointer-events-auto text-tiny";

/**
 * What the colours of a GLB with an FEA result or a field result mean, over the bottom of its viewport: the field in
 * plain words ("Stress", as Show names it: `fea/fields.js`), then the range it is drawn over (`range`, `shownRange`)
 * and its units along the ramp. It is only the scale: what the numbers mean for the part is the verdict's, at the top
 * of Study, and the field and the deformation are chosen there (a field result's field in Result).
 *
 * Each end is typed: a click selects its number, Enter or leaving it applies it (`onRange([low, high])`, the number
 * as typed, however the end rounds it), Escape puts it back. An entry not applied says why where the end's hints are,
 * the bar as it was, until an end is edited again: no number, an empty end, a decimal comma or another unit (the
 * number field's own reasons), or an end that would not leave the low end below the high one. Reset
 * (`onRange(null)`) goes back to the field's own range; it is off while that is the range shown (`typed` false).
 *
 * Bottom-centre, on the line the playbar uses, or one playbar's height above it while the playbar
 * is there (`raised`: in preview, where the Load ramp plays). `field` arrives resolved.
 */
export default function FeaColourBar({ result, field, range, typed, onRange, raised = false }) {
  const { t } = useI18n();
  const shown = colourBarText(field, range);
  // Why an end's entry was not applied, said at that end until an end is edited again, an end is applied, Reset, or
  // another field is shown.
  const [refused, setRefused] = useState(null);
  const refuse = (end) => (reason) => setRefused({ attribute: field.attribute, end, reason });
  const apply = (end) => (text) => {
    const next = rangeWithEnd(range, end, numberValue(splitValueText(text).number));
    if (!next) { refuse(end)(t("fea.rangeOrder")); return; }
    setRefused(null);
    onRange(next);
  };
  const reset = () => { setRefused(null); onRange(null); };
  const reason = (end) => (refused?.attribute === field.attribute && refused.end === end ? refused.reason : "");
  return (
    <div className="pointer-events-none absolute inset-x-0 z-20 flex justify-center px-3" style={{ bottom: raised ? `calc(${FEA_BOTTOM_LINE} + ${PLAYBAR_CLEARANCE})` : FEA_BOTTOM_LINE }}>
      <div
        className={cn("flex w-80 max-w-full flex-col gap-0.5 rounded-md px-2.5 py-1 text-tiny tabular-nums text-muted-foreground", FLOATING_CHROME_SURFACE_CLASS)}
        role="group"
        aria-label={t("fea.colourBar", { field: field.name })}
      >
        <div className="flex items-center gap-1.5">
          <span className="text-tiny text-foreground" data-fea-field="">{shown.word}</span>
          <SliderValueField text={shown.min} value={range[0]} onTextCommit={apply(0)} onRefuse={refuse(0)} message={reason(0)}
            ariaLabel={t("fea.rangeLow", { field: field.name })} className={END_CLASS} onFocus={() => setRefused(null)} data-fea-min="" />
          <div
            className="h-2 min-w-0 flex-1 rounded-sm border border-border"
            style={{ background: feaRampGradient(result.ramp) }}
            aria-hidden="true"
          />
          <SliderValueField text={shown.max} value={range[1]} onTextCommit={apply(1)} onRefuse={refuse(1)} message={reason(1)}
            ariaLabel={t("fea.rangeHigh", { field: field.name })} className={END_CLASS} onFocus={() => setRefused(null)} data-fea-max="" />
          <ToolbarButton label={t("fea.rangeReset")} disabled={!typed} onClick={reset} className="pointer-events-auto" data-fea-range-reset="">
            <RotateCcw className="size-3" strokeWidth={2} aria-hidden="true" />
          </ToolbarButton>
        </div>
      </div>
    </div>
  );
}

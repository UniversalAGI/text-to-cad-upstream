import { useState } from "react";
import { RotateCcw } from "lucide-react";
import { cn } from "@cad/ui/utils";
import { useI18n } from "@cad/ui/i18n";
import { FLOATING_CHROME_SURFACE_CLASS } from "../../lib/floatingSurface.js";
import { SliderValueField } from "../kit/inspector/SliderValueField.jsx";
import { numberValue } from "../kit/inspector/numberText.js";
import { FEA_BOTTOM_LINE } from "./feaChrome.js";
import { fieldWord } from "./fea/fields.js";
import { feaRamp, feaRampGradient, formatValue, rangeWithEnd } from "./fieldResult.js";

/**
 * The bar's words for a field drawn over `range` (`[low, high]`): its title, the field in plain words with its units in
 * brackets ("Pressure [Pa]", "Stress [MPa]"), and its two ends (`formatValue`).
 */
export function colourBarText(field, range) {
  const units = String(field.units || "");
  return { title: `${fieldWord(field)}${units ? ` [${units}]` : ""}`, min: formatValue(range[0], ...range), max: formatValue(range[1], ...range) };
}

/** Where `value` stands along `[from, to]`, 0 to 1. */
const along = (value, [from, to]) => (to > from ? Math.min(Math.max((value - from) / (to - from), 0), 1) : 0);

const css = ([r, g, b]) => `rgb(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)})`;

// A result that is also animated has a playbar on that line in preview: the bar steps up above it.
const PLAYBAR_CLEARANCE = "3rem";
// An end is the slider control's typed number (`SliderValueField.jsx`) in the bar's type and line, and the one thing of
// its row that takes the pointer.
const END_CLASS = "pointer-events-auto h-5 text-xs";
// The share of the bar two marks must stand apart for their ends to stand under them without meeting.
const ENDS_APART = 0.3;

/**
 * What the colours of a GLB with an FEA result or a field result mean, at the foot of its viewport, as UniversalAGI's
 * platform draws its colour bar: the title (`colourBarText`), then the ramp from the low end of `extent` to its high
 * end (the data's range, and a range drawn past it), the range drawn (`range`) between two marks, the low end's colour
 * below it and the high end's above it, as the part is drawn; under it the range's two ends, the low one left and the
 * high one right. `ramp` is the colour map the part is drawn in.
 *
 * The two ends are typed: a click selects its number, Enter or leaving it applies it (`onRange([low, high])`, the number
 * as typed, however the end rounds it), Escape puts it back. What is wrong with an entry, as it is typed and after
 * Enter where it is not applied, is said in the row of ends between them, toward its end: no number, an empty end, a
 * decimal comma or another unit (the number field's own reasons), or an end that would not leave the low end below the
 * high one ("Must be below 200", "Must be above −100"). The bar keeps its place and covers nothing: a tooltip at an end would cover the other end, the field's
 * dropdown or Quick Edit. Reset, beside the title, goes back to the field's own range
 * (`onRange(null)`); it is off while that is the range shown (`typed` false).
 *
 * `scheme` and `picker`, each what goes there or null: the colour scheme's swatch at the title's right, and the field's
 * dropdown under the bar (a field result's; a stress result's field is Study's). The bar takes no pointer, so orbiting
 * past it still works; only its controls do.
 *
 * Bottom-centre, just above Quick Edit's bar, or one playbar's height higher while the playbar is there (`raised`: in
 * Preview, where the Load ramp plays). With no field (`field` null: a field result drawn as Geometry) there is no bar,
 * only the picker, where the bar would stand.
 */
export default function FeaColourBar({ ramp, field, range, extent = range, typed, onRange, scheme = null, picker = null, raised = false }) {
  const { t } = useI18n();
  return (
    <div className="pointer-events-none absolute inset-x-0 z-20 flex flex-col items-center gap-1 px-3" style={{ bottom: raised ? `calc(${FEA_BOTTOM_LINE} + ${PLAYBAR_CLEARANCE})` : FEA_BOTTOM_LINE }}
      role="group" aria-label={field ? t("fea.colourBar", { field: field.name }) : t("fea.resultField")}>
      {field ? <Bar ramp={ramp} field={field} range={range} extent={extent} typed={typed} onRange={onRange} scheme={scheme} /> : null}
      {picker}
    </div>
  );
}

function Bar({ ramp, field, range, extent, typed, onRange, scheme }) {
  const { t } = useI18n();
  const shown = colourBarText(field, range);
  // What is wrong with an end's entry: as it is typed (`typing`), and after Enter where it was not applied, while the
  // field, the range and the map are as they were then (`refused`).
  const [typing, setTyping] = useState({ end: 0, hint: "" });
  const [refused, setRefused] = useState(null);
  const now = `${field.attribute}|${range.join()}|${feaRampGradient(ramp)}`;
  const refuse = (end) => (reason) => setRefused({ now, end, reason });
  const said = typing.hint ? typing : refused?.now === now ? { end: refused.end, hint: refused.reason } : null;
  const apply = (end) => (text) => {
    const next = rangeWithEnd(range, end, numberValue(text));
    if (next) onRange(next);
    else refuse(end)(end ? t("fea.rangeAboveLow", { value: shown.min }) : t("fea.rangeBelowHigh", { value: shown.max }));
  };
  const [low, high] = [along(range[0], extent), along(range[1], extent)];
  // Each end under its mark, as the platform's bar has them: its box anchored at its own share of its width (left-aligned
  // at the bar's low end, centred at the middle, right-aligned at its high end), so it moves with its mark and never
  // leaves the bar. Two marks too close to hold both ends apart put them at the bar's two ends.
  const apart = high - low >= ENDS_APART;
  const end = (index) => {
    const at = apart ? [low, high][index] : index;
    return <SliderValueField text={index ? shown.max : shown.min} value={range[index]} onTextCommit={apply(index)}
      onRefuse={refuse(index)} onHint={(hint) => setTyping((was) => (hint || was.end === index ? { end: index, hint } : was))}
      onFocus={() => setRefused(null)} className={cn(END_CLASS, "absolute top-0")} style={{ left: `${at * 100}%`, transform: `translateX(-${at * 100}%)` }}
      ariaLabel={t(index ? "fea.rangeHigh" : "fea.rangeLow", { field: field.name })} {...{ [index ? "data-fea-max" : "data-fea-min"]: "" }} />;
  };
  return (
      <div className={cn("relative flex w-72 max-w-full flex-col gap-1.5 rounded-lg px-3 pt-2 pb-1.5 text-xs", FLOATING_CHROME_SURFACE_CLASS)}>
        <div className="flex min-h-5 items-center gap-1">
          <span className="min-w-0 flex-1 truncate font-medium text-foreground/80" title={shown.title} data-fea-field="">{shown.title}</span>
          <button type="button" disabled={!typed} onClick={() => onRange(null)} aria-label={t("fea.rangeResetName", { field: field.name })}
            className="pointer-events-auto flex h-5 shrink-0 items-center gap-1 rounded-sm px-1 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/45 disabled:pointer-events-none disabled:opacity-40"
            data-fea-range-reset="">
            <RotateCcw className="size-3" strokeWidth={2} aria-hidden="true" />{t("fea.rangeReset")}
          </button>
          {scheme}
        </div>
        <div className="relative h-4 overflow-hidden rounded-sm" aria-hidden="true" data-fea-ramp="">
          <div className="absolute inset-y-0 left-0" style={{ width: `${low * 100}%`, background: css(feaRamp(0, ramp)) }} />
          <div className="absolute inset-y-0" style={{ left: `${low * 100}%`, width: `${(high - low) * 100}%`, background: feaRampGradient(ramp) }} />
          <div className="absolute inset-y-0 right-0" style={{ width: `${(1 - high) * 100}%`, background: css(feaRamp(1, ramp)) }} />
          {/* A mark where the range ends inside the bar: at the bar's own end there is nothing past it to mark. */}
          {[low, high].map((at, end) => (at > 0 && at < 1 ? <div key={end} className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-foreground shadow-[0_0_0_1px_var(--background)]"
            style={{ left: `${at * 100}%` }} data-fea-mark="" /> : null))}
        </div>
        <div className="relative h-5 tabular-nums text-foreground">
          {end(0)}
          {end(1)}
        </div>
        {/* Why an entry was not applied: just over the bar's card, toward its end, on the view: it covers none of the bar's
            controls, the dropdown or Quick Edit, and moves nothing. */}
        <span role="status" className={cn("absolute bottom-full mb-1 max-w-full truncate rounded-sm px-1.5 py-0.5", FLOATING_CHROME_SURFACE_CLASS,
          "text-destructive", said?.end ? "right-0" : "left-0", !said?.hint && "hidden")}
          title={said?.hint || undefined} data-fea-range-hint="">{said?.hint || ""}</span>
      </div>
  );
}

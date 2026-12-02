import { useRef, useState } from "react";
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
// The share of the bar two handles must stand apart for their ends to stand under them without meeting; closer, the
// two ends stand together between them, "low – high", as the platform merges its labels.
const ENDS_APART = 0.3;
// A handle as the platform's: a line the width of two pixels, taken by the pointer 24px wide; the two handles kept a
// hundredth of the bar apart, a key moving one by a hundredth of it, Page Up and Page Down by a tenth.
const HANDLE_HIT = "1.5rem";
const HANDLE_GAP = 0.01;
const KEY_STEPS = Object.freeze({ ArrowRight: 0.01, ArrowUp: 0.01, PageUp: 0.1, ArrowLeft: -0.01, ArrowDown: -0.01, PageDown: -0.1 });

/**
 * What the colours of a GLB with an FEA result or a field result mean, at the foot of its viewport, as UniversalAGI's
 * platform draws its colour bar: the title (`colourBarText`), then the ramp from the low end of `extent` to its high
 * end (the data's range, `data`, and a range drawn past it), the range drawn (`range`) between two handles, the low
 * end's colour below it and the high end's above it, as the part is drawn; under the handles the range's two ends.
 * `ramp` is the colour map the part is drawn in.
 *
 * The range is set three ways, each calling `onRange([low, high])`, the one range there is: a handle dragged along the
 * bar or moved by its keys (a slider: the arrows by a hundredth of the bar, Page Up and Page Down by a tenth, Home and
 * End to the bar's end or the other handle), the two handles kept a hundredth of the bar apart; an end typed (a click
 * selects its number, Enter or leaving it applies it, the number as typed, however the end rounds it, Escape puts it
 * back); and Reset, beside the title, to the data's own range (`data`), off while that is the range drawn. What is wrong
 * with an entry, as it is typed and after Enter where it is not applied, is said just over the bar, toward its end: no
 * number, an empty end, a decimal comma or another unit (the number field's own reasons), or an end that would not leave
 * the low end below the high one ("Must be below 200", "Must be above −100"). It covers none of the bar's controls, the
 * field's dropdown or Quick Edit, and moves nothing.
 *
 * `scheme` and `picker`, each what goes there or null: the colour scheme's swatch at the title's right, and the field's
 * dropdown under the bar (a field result's; a stress result's field is Study's). The bar takes no pointer, so orbiting
 * past it still works; only its controls do.
 *
 * Bottom-centre, just above Quick Edit's bar, or one playbar's height higher while the playbar is there (`raised`: in
 * Preview, where the Load ramp plays). With no field (`field` null: a field result drawn as Geometry) there is no bar,
 * only the picker, where the bar would stand.
 */
export default function FeaColourBar({ ramp, field, range, extent = range, data = range, onRange, scheme = null, picker = null, raised = false }) {
  const { t } = useI18n();
  return (
    <div className="pointer-events-none absolute inset-x-0 z-20 flex flex-col items-center gap-1 px-3" style={{ bottom: raised ? `calc(${FEA_BOTTOM_LINE} + ${PLAYBAR_CLEARANCE})` : FEA_BOTTOM_LINE }}
      role="group" aria-label={field ? t("fea.colourBar", { field: field.name }) : t("fea.resultField")}>
      {field ? <Bar ramp={ramp} field={field} range={range} extent={extent} data={data} onRange={onRange} scheme={scheme} /> : null}
      {picker}
    </div>
  );
}

function Bar({ ramp, field, range, extent, data, onRange, scheme }) {
  const { t } = useI18n();
  const shown = colourBarText(field, range);
  const rampRef = useRef(null);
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
  const span = extent[1] - extent[0];
  // One end moved to `value`, held on the bar and a hundredth of it from the other end.
  const move = (end, value) => {
    const gap = span * HANDLE_GAP;
    onRange(end ? [range[0], Math.min(extent[1], Math.max(value, range[0] + gap))] : [Math.max(extent[0], Math.min(value, range[1] - gap)), range[1]]);
  };
  const grab = (event) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const drag = (end) => (event) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const box = rampRef.current.getBoundingClientRect();
    move(end, extent[0] + (Math.min(Math.max(event.clientX - box.left, 0), box.width) / (box.width || 1)) * span);
  };
  const key = (end) => (event) => {
    const step = KEY_STEPS[event.key];
    const to = event.key === "Home" ? (end ? -Infinity : extent[0]) : event.key === "End" ? (end ? extent[1] : Infinity)
      : step === undefined ? null : range[end] + step * span;
    if (to === null || !(span > 0)) return;
    event.preventDefault();
    move(end, to);
  };
  const handle = (end) => (
    <div key={end} role="slider" tabIndex={0} aria-label={t(end ? "fea.rangeHigh" : "fea.rangeLow", { field: fieldWord(field) })}
      aria-valuemin={extent[0]} aria-valuemax={extent[1]} aria-valuenow={range[end]} aria-valuetext={end ? shown.max : shown.min}
      className="pointer-events-auto absolute inset-y-0 flex -translate-x-1/2 cursor-ew-resize touch-none justify-center rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/45"
      style={{ left: `${[low, high][end] * 100}%`, width: HANDLE_HIT }} onPointerDown={grab} onPointerMove={drag(end)} onKeyDown={key(end)}
      data-fea-handle={end ? "high" : "low"}>
      <div className="h-full w-0.5 bg-foreground shadow-[0_0_0_1px_var(--background)]" data-fea-mark="" />
    </div>
  );
  // Each end under its handle, as the platform's bar has them: its box anchored at its own share of its width
  // (left-aligned at the bar's low end, centred at the middle, right-aligned at its high end), so it moves with its handle
  // and never leaves the bar. Two handles too close to hold both ends apart have them together between them.
  const end = (index, at) => <SliderValueField text={index ? shown.max : shown.min} value={range[index]} onTextCommit={apply(index)}
    onRefuse={refuse(index)} onHint={(hint) => setTyping((was) => (hint || was.end === index ? { end: index, hint } : was))}
    onFocus={() => setRefused(null)} className={cn(END_CLASS, at !== null && "absolute top-0")}
    style={at === null ? undefined : { left: `${at * 100}%`, transform: `translateX(-${at * 100}%)` }}
    ariaLabel={t(index ? "fea.rangeHigh" : "fea.rangeLow", { field: fieldWord(field) })} {...{ [index ? "data-fea-max" : "data-fea-min"]: "" }} />;
  const middle = (low + high) / 2;
  const atData = range[0] === data[0] && range[1] === data[1];
  return (
      <div className={cn("relative flex w-72 max-w-full flex-col gap-1.5 rounded-lg px-3 pt-2 pb-1.5 text-xs", FLOATING_CHROME_SURFACE_CLASS)}>
        <div className="flex min-h-5 items-center gap-1">
          <span className="min-w-0 flex-1 truncate font-medium text-foreground/80" title={shown.title} data-fea-field="">{shown.title}</span>
          <button type="button" disabled={atData} onClick={() => onRange(data)} aria-label={t("fea.rangeResetName", { field: field.name })}
            className="pointer-events-auto flex h-5 shrink-0 items-center gap-1 rounded-sm px-1 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/45 disabled:pointer-events-none disabled:opacity-40"
            data-fea-range-reset="">
            <RotateCcw className="size-3" strokeWidth={2} aria-hidden="true" />{t("fea.rangeReset")}
          </button>
          {scheme}
        </div>
        <div className="relative h-4">
          <div ref={rampRef} className="absolute inset-0 overflow-hidden rounded-sm" aria-hidden="true" data-fea-ramp="">
            <div className="absolute inset-y-0 left-0" style={{ width: `${low * 100}%`, background: css(feaRamp(0, ramp)) }} />
            <div className="absolute inset-y-0" style={{ left: `${low * 100}%`, width: `${(high - low) * 100}%`, background: feaRampGradient(ramp) }} />
            <div className="absolute inset-y-0 right-0" style={{ width: `${(1 - high) * 100}%`, background: css(feaRamp(1, ramp)) }} />
          </div>
          {handle(0)}
          {handle(1)}
        </div>
        <div className="relative h-5 tabular-nums text-foreground">
          {high - low >= ENDS_APART ? <>{end(0, low)}{end(1, high)}</> : (
            <div className="absolute top-0 flex items-center" style={{ left: `${middle * 100}%`, transform: `translateX(-${middle * 100}%)` }} data-fea-ends-together="">
              {end(0, null)}<span className="text-muted-foreground" aria-hidden="true">{"\u2013"}</span>{end(1, null)}
            </div>
          )}
        </div>
        <span role="status" className={cn("absolute bottom-full mb-1 max-w-full truncate rounded-sm px-1.5 py-0.5", FLOATING_CHROME_SURFACE_CLASS,
          "text-destructive", said?.end ? "right-0" : "left-0", !said?.hint && "hidden")}
          title={said?.hint || undefined} data-fea-range-hint="">{said?.hint || ""}</span>
      </div>
  );
}

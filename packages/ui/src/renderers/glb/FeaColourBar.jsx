import { useLayoutEffect, useRef, useState } from "react";
import { RotateCcw, Settings, X } from "lucide-react";
import { cn } from "@cad/ui/utils";
import { useI18n } from "@cad/ui/i18n";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@cad/ui/primitives/popover";
import { Switch } from "@cad/ui/primitives/switch";
import { FLOATING_CHROME_SURFACE_CLASS, FLOATING_SURFACE_CLASS } from "../../lib/floatingSurface.js";
import { SliderValueField } from "../kit/inspector/SliderValueField.jsx";
import { numberValue } from "../kit/inspector/numberText.js";
import { DOCK_DIVIDER, DOCK_FADE, chipClass, iconChipClass, settingClass } from "./dockChrome.js";
import { BAR_POSITIONS, barPlace, footCentre, panelInset, quickEditRow, toolGroups } from "./feaChrome.js";
import { fieldTitle } from "./fea/fields.js";
import { alongRange, feaRamp, formatValue, logScaleFits, rangeWithEnd, valueAlong } from "./fieldResult.js";
import { SURFACE_VIEWS } from "./fieldSurface.js";

/**
 * The bar's words for a field drawn over `range` (`[low, high]`) on a bar spanning `extent`: its title (`fieldTitle`),
 * its units, the range's two ends and the bar's (`formatValue`).
 */
export function colourBarText(field, range, extent = range) {
  return { title: fieldTitle(field), units: String(field.units || ""), min: formatValue(range[0], ...range), max: formatValue(range[1], ...range),
    from: formatValue(extent[0], ...extent), to: formatValue(extent[1], ...extent) };
}

// Text's width on the bar, a character at a time (its numbers, 12px; its ends, 11px), and the gap kept round a value.
const VALUE_CHAR_PX = 7;
const END_CHAR_PX = 7;
const LABEL_PAD_PX = 6;
// An upright bar's values stand this far apart at least: each is a typed number, 22px tall.
const UPRIGHT_GAP_PX = 22;
const FLAT_FIELD_PX = 40;

/**
 * Where the range's two values stand along a bar `railPx` long, in percent of it, as the reservoir viewer places its
 * limits: each beside its handle (`low`, `high`, 0 to 100), spread round their middle where they would meet, and kept on
 * the bar; and whether the bar's own ends fit beside them (`showFrom`, `showTo`). Pure.
 */
export function valuePlaces({ low, high, horizontal, railPx, minText, maxText, fromText, toText }) {
  const pct = (px) => (railPx > 0 ? (px / railPx) * 100 : 100);
  const valuePx = Math.max(minText.length, maxText.length) * VALUE_CHAR_PX + LABEL_PAD_PX * 2;
  const gap = Math.min(50, pct(horizontal ? Math.max(valuePx + LABEL_PAD_PX, FLAT_FIELD_PX) : UPRIGHT_GAP_PX));
  const edge = horizontal ? gap / 2 : 0;
  let lo = Math.max(low, edge);
  let hi = Math.min(high, 100 - edge);
  if (hi - lo < gap) {
    const middle = Math.max(edge + gap / 2, Math.min(100 - edge - gap / 2, (lo + hi) / 2));
    [lo, hi] = [middle - gap / 2, middle + gap / 2];
  }
  const clearance = (text) => (horizontal ? pct(text.length * END_CHAR_PX + valuePx / 2 + LABEL_PAD_PX) : gap);
  return { low: lo, high: hi, showFrom: lo >= clearance(fromText), showTo: 100 - hi >= clearance(toText) };
}

// An upright bar's values column: as wide as its longest number typed (`SliderValueField`: a character a `ch`, its
// padding and border), so the card fits them.
const uprightWidth = ({ min, max, from, to }) => `calc(${Math.max(min.length, max.length, from.length, to.length)}ch + 14px)`;

const css = ([r, g, b]) => `rgb(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)})`;

/** The ramp between two points of the bar (0 to 1), its end colours held past them, as the part is drawn past the range. */
function railGradient(ramp, low, high, direction) {
  const stops = ramp.map(([t]) => `${css(feaRamp(t, ramp))} ${((low + t * (high - low)) * 100).toFixed(2)}%`);
  return `linear-gradient(${direction}, ${css(feaRamp(0, ramp))} 0%, ${stops.join(", ")}, ${css(feaRamp(1, ramp))} 100%)`;
}

// The two handles kept a hundredth of the bar apart; a key moves one by a hundredth of it, Shift or Page Up and Page Down
// by a tenth.
const HANDLE_GAP = 0.01;
const KEY_STEPS = Object.freeze({ ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 10, PageDown: -10 });
// Where the settings open, beside the card, away from the view's edge it stands at.
const SETTINGS_SIDE = Object.freeze({ left: "right", right: "left", top: "bottom", bottom: "top" });
const POSITION_WORDS = Object.freeze({ left: "fea.positionLeft", right: "fea.positionRight", top: "fea.positionTop", bottom: "fea.positionBottom" });
const SURFACE_VIEW_WORDS = Object.freeze({ smooth: ["fea.surfaceSmooth", "fea.surfaceSmoothHint"], computed: ["fea.surfaceComputed", "fea.surfaceComputedHint"] });

/**
 * What the colours of a GLB with an FEA result or a field result mean, as UniversalAGI's reservoir viewer draws its
 * colour bar (its `color-bar.tsx`): a card with the field's title in capitals and its units under it, then a slim bar
 * from the low end of `extent` to its high end (the data's range, `data`, and a range drawn past it), coloured in the
 * map between the two handles that hold the range drawn (`range`), the low end's colour below it and the high end's
 * above it, as the part is drawn; each handle's value beside it, typed over; the bar's own ends, muted, where they fit.
 * Upright on the right (under the view cube) or the left, flat at the top or the foot (`position`, `barPlace`).
 *
 * The range is set four ways, each calling `onRange([low, high])`: a handle dragged, or the bar pressed (the nearer
 * handle comes), or moved by its keys (a hundredth of the bar, a tenth with Shift or Page Up and Page Down, Home and
 * End to its ends), the two kept a hundredth apart; a value typed (a click selects it, Enter or leaving applies it,
 * Escape puts it back; what is wrong with an entry is said beside the card); Fit All, the data's own range (`data`);
 * and Reset, the range the field opens over (`rest`, where it has one). The last two are on a strip of controls over
 * the card that comes in while the pointer is on it, with the colour settings and, where `onHide` is given, Hide.
 *
 * The settings, each shown where the caller can change it: the colour map (`maps`, `map`, `onMap`) and its reverse
 * (`reversed`, `onReversed`), the scale (`scale`, `onScale`: linear or log, log only for a bar above zero), the
 * surface view (`view`, `onView`: Smooth or As computed, `fieldSurface.js`) and the position (`onPosition`). `ramp` is the colour map the part is drawn in. `dock`: a field dock stands at the foot,
 * which a bar there stands over; `raised`: a playbar is there (Preview, while the Load ramp plays). The card takes the
 * pointer; around it orbiting still works.
 */
export default function FeaColourBar({ ramp, field, range, extent = range, data = range, rest = null, onRange, position = "right",
  onPosition = null, scale = "linear", onScale = null, maps = null, map = null, onMap = null, reversed = false, onReversed = null,
  view = null, onView = null, onHide = null, dock = false, raised = false }) {
  const { t } = useI18n();
  const shown = colourBarText(field, range, extent);
  const horizontal = position === "top" || position === "bottom";
  const drawn = scale === "log" && logScaleFits(extent) ? "log" : "linear";
  const at = (value) => alongRange(value, extent, drawn);
  const [low, high] = [at(range[0]), at(range[1])];
  const [settingsOpen, setSettingsOpen] = useState(false);
  const rootRef = useRef(null);
  const trackRef = useRef(null);
  const valuesRef = useRef(null);
  const dragRef = useRef(null);
  const [railPx, setRailPx] = useState(horizontal ? 200 : 240);
  const [leftInset, setLeftInset] = useState(0);
  const [centre, setCentre] = useState(null);
  // Measures the page: the bar's length, which spaces its values, the panels a bar on the left stands right of, and
  // the line a flat one centres on.
  useLayoutEffect(() => {
    const values = valuesRef.current;
    const host = rootRef.current?.parentElement;
    if (!values || typeof ResizeObserver === "undefined") return undefined;
    const measure = () => {
      setRailPx((was) => (horizontal ? values.clientWidth : values.clientHeight) || was);
      if (position === "left") setLeftInset(panelInset(host));
      if (horizontal) setCentre(footCentre(host));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(values);
    const panels = position === "left" ? toolGroups(host) : null;
    if (panels) observer.observe(panels);
    const quickEdit = quickEditRow(host);
    if (horizontal && host) observer.observe(host);
    if (horizontal && quickEdit) observer.observe(quickEdit);
    return () => observer.disconnect();
  }, [horizontal, position]);

  // What is wrong with a value's entry: as it is typed (`typing`), and after Enter where it was not applied, while the
  // field, the range and the map are as they were then (`refused`).
  const [typing, setTyping] = useState({ end: 0, hint: "" });
  const [refused, setRefused] = useState(null);
  const now = `${field.attribute}:${field.component}|${range.join()}|${ramp.length}`;
  const refuse = (end) => (reason) => setRefused({ now, end, reason });
  const said = typing.hint ? typing : refused?.now === now ? { end: refused.end, hint: refused.reason } : null;
  const apply = (end) => (text) => {
    const next = rangeWithEnd(range, end, numberValue(text));
    if (next) onRange(next);
    else refuse(end)(end ? t("fea.rangeAboveLow", { value: shown.min }) : t("fea.rangeBelowHigh", { value: shown.max }));
  };

  // One end moved to `share` of the bar, held on it and a hundredth of it from the other end.
  const move = (end, share) => {
    const held = Math.min(Math.max(end ? Math.max(share, low + HANDLE_GAP) : Math.min(share, high - HANDLE_GAP), 0), 1);
    const value = valueAlong(held, extent, drawn);
    onRange(end ? [range[0], value] : [value, range[1]]);
  };
  const shareAt = (event) => {
    const box = trackRef.current.getBoundingClientRect();
    const share = horizontal ? (event.clientX - box.left) / (box.width || 1) : 1 - (event.clientY - box.top) / (box.height || 1);
    return Math.min(Math.max(share, 0), 1);
  };
  const press = (event) => {
    if (event.button !== 0 || !(extent[1] > extent[0])) return;
    event.preventDefault();
    const handle = event.target.closest?.("[data-fea-handle]");
    const share = shareAt(event);
    const end = handle ? (handle.getAttribute("data-fea-handle") === "high" ? 1 : 0) : Math.abs(share - high) < Math.abs(share - low) ? 1 : 0;
    if (!handle) move(end, share);
    dragRef.current = { end, pointerId: event.pointerId };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.querySelector(`[data-fea-handle="${end ? "high" : "low"}"]`)?.focus({ preventScroll: true });
  };
  const drag = (event) => {
    if (dragRef.current?.pointerId === event.pointerId) move(dragRef.current.end, shareAt(event));
  };
  const release = (event) => {
    if (dragRef.current?.pointerId === event.pointerId) dragRef.current = null;
  };
  const key = (end) => (event) => {
    const step = KEY_STEPS[event.key];
    const share = event.key === "Home" ? 0 : event.key === "End" ? 1 : step === undefined ? null
      : (end ? high : low) + step * (event.shiftKey && Math.abs(step) === 1 ? 10 : 1) * HANDLE_GAP;
    if (share === null || !(extent[1] > extent[0])) return;
    event.preventDefault();
    move(end, share);
  };

  const places = valuePlaces({ low: low * 100, high: high * 100, horizontal, railPx, minText: shown.min, maxText: shown.max,
    fromText: shown.from, toText: shown.to });
  const along = (pct) => (horizontal ? { left: `${pct}%` } : { bottom: `${pct}%` });
  const handle = (end) => (
    <div key={end} role="slider" tabIndex={0} aria-orientation={horizontal ? "horizontal" : "vertical"}
      aria-label={t(end ? "fea.rangeHigh" : "fea.rangeLow", { field: shown.title })}
      aria-valuemin={extent[0]} aria-valuemax={extent[1]} aria-valuenow={range[end]} aria-valuetext={end ? shown.max : shown.min}
      onKeyDown={key(end)} data-fea-handle={end ? "high" : "low"}
      className={cn("absolute size-3 cursor-grab touch-none rounded-full bg-foreground shadow-md outline-none motion-safe:transition-[width,height]",
        "hover:size-3.5 hover:ring-4 hover:ring-foreground/15 focus-visible:ring-4 focus-visible:ring-ring/45 active:cursor-grabbing",
        horizontal ? "top-1/2 -translate-x-1/2 -translate-y-1/2" : "left-1/2 -translate-x-1/2 translate-y-1/2")}
      style={along([low, high][end] * 100)} />
  );
  const value = (end) => (
    <SliderValueField key={end} text={end ? shown.max : shown.min} value={range[end]} onTextCommit={apply(end)}
      onRefuse={refuse(end)} onHint={(hint) => setTyping((was) => (hint || was.end === end ? { end, hint } : was))}
      onFocus={() => setRefused(null)} ariaLabel={t(end ? "fea.rangeHigh" : "fea.rangeLow", { field: shown.title })}
      className={cn("absolute z-[1] focus-within:z-10", horizontal ? "top-0 -translate-x-1/2" : "left-0 translate-y-1/2")}
      style={along(end ? places.high : places.low)} {...{ [end ? "data-fea-max" : "data-fea-min"]: "" }} />
  );
  const barEnd = (end) => (
    <span aria-hidden="true" className={cn("pointer-events-none absolute whitespace-nowrap text-tiny leading-none tabular-nums text-muted-foreground",
      horizontal ? (end ? "right-0 top-1.5" : "left-0 top-1.5") : (end ? "left-1.5 top-0 -translate-y-1/2" : "bottom-0 left-1.5 translate-y-1/2"))}
      {...{ [end ? "data-fea-bar-to" : "data-fea-bar-from"]: "" }}>{end ? shown.to : shown.from}</span>
  );
  const atData = range[0] === data[0] && range[1] === data[1];
  const atRest = !rest || (range[0] === rest[0] && range[1] === rest[1]);
  const settings = [maps && onMap, onReversed, onScale, onView, onPosition].some(Boolean);

  return (
    <Popover open={settingsOpen} onOpenChange={setSettingsOpen}>
      <div ref={rootRef} role="group" aria-label={t("fea.colourBar", { field: shown.title })} data-colour-bar={position}
        data-colour-map={map ?? undefined} data-surface-view={view ?? undefined} data-open={settingsOpen ? "" : undefined} className="group/dock pointer-events-auto absolute z-20 flex flex-col"
        style={barPlace(position, { dock, raised, leftInset, centre: horizontal ? centre : null })}>
        <div className={cn("absolute z-10 whitespace-nowrap", position === "top" ? "top-full pt-1" : "bottom-full pb-1",
          position === "left" ? "left-0" : horizontal ? "left-1/2 -translate-x-1/2" : "right-0", DOCK_FADE)} data-colour-bar-strip="">
          <div className={cn("flex h-8 items-center rounded-full px-1", FLOATING_CHROME_SURFACE_CLASS)}>
            <div role="group" aria-label={t("fea.fit")} className="flex items-center">
              <span aria-hidden="true" className="pl-2 pr-0.5 text-xs text-muted-foreground">{t("fea.fit")}</span>
              <button type="button" disabled={atData} onClick={() => onRange(data)} className={chipClass(false)}
                aria-label={t("fea.fitAllName", { field: shown.title })} title={t("fea.fitAllName", { field: shown.title })} data-fea-fit-all="">
                {t("fea.fitAll")}
              </button>
              {rest ? <button type="button" disabled={atRest} onClick={() => onRange(rest)} className={iconChipClass(false)}
                aria-label={t("fea.rangeResetName", { field: shown.title })} title={t("fea.rangeResetName", { field: shown.title })} data-fea-range-reset="">
                <RotateCcw className="size-3.5" strokeWidth={2} aria-hidden="true" />
              </button> : null}
            </div>
            {settings || onHide ? <span aria-hidden="true" className={DOCK_DIVIDER} /> : null}
            {settings ? <PopoverTrigger asChild>
              <button type="button" className={iconChipClass(settingsOpen)} aria-label={t("fea.colourSettings")} title={t("fea.colourSettings")}
                data-fea-settings="">
                <Settings className="size-3.5" strokeWidth={2} aria-hidden="true" />
              </button>
            </PopoverTrigger> : null}
            {onHide ? <button type="button" onClick={onHide} className={iconChipClass(false)} aria-label={t("fea.hideColourBar")}
              title={t("fea.hideColourBar")} data-fea-hide="">
              <X className="size-3.5" strokeWidth={2} aria-hidden="true" />
            </button> : null}
          </div>
        </div>
        <PopoverAnchor asChild>
          <div className={cn("relative flex min-h-0 rounded-xl text-xs", FLOATING_CHROME_SURFACE_CLASS,
            horizontal ? "w-[21.5rem] max-w-[calc(100vw-2rem)] items-center gap-0 px-3 py-1.5" : "w-max min-w-[4.625rem] max-w-40 flex-col px-2 pt-2.5 pb-1.5")}
            data-colour-bar-card="">
            <div className={cn("leading-[14px]", horizontal ? "flex min-w-0 max-w-28 shrink-0 flex-col justify-center" : "text-center")}>
              <div className="truncate text-tiny uppercase text-foreground" title={shown.title} data-fea-field="">{shown.title}</div>
              {shown.units ? <div className="truncate text-tiny text-muted-foreground" data-fea-units="">{shown.units}</div> : null}
            </div>
            <span aria-hidden="true" className={horizontal ? DOCK_DIVIDER : "mx-auto mt-1.5 mb-1 block h-px w-4 shrink-0 bg-border"} />
            <div className={horizontal ? "flex min-w-0 flex-1 flex-col gap-1" : "flex h-60 min-h-16 shrink"}>
              <div className={horizontal ? "px-1.5" : "h-full py-1.5"}>
                <div ref={trackRef} onPointerDown={press} onPointerMove={drag} onPointerUp={release} onPointerCancel={release}
                  onLostPointerCapture={release} className={cn("relative cursor-pointer touch-none", horizontal ? "h-4" : "h-full w-4")} data-fea-track="">
                  <div aria-hidden="true" className={cn("pointer-events-none absolute rounded-full", horizontal ? "inset-x-0 top-1/2 h-1.5 -translate-y-1/2"
                    : "inset-y-0 left-1/2 w-1.5 -translate-x-1/2")} style={{ background: railGradient(ramp, low, high, horizontal ? "to right" : "to top") }}
                    data-fea-ramp="" />
                  {handle(0)}
                  {handle(1)}
                </div>
              </div>
              <div ref={valuesRef} className={cn("relative tabular-nums text-foreground", horizontal ? "mx-1.5 h-[22px]" : "my-1.5 flex-1")}
                style={horizontal ? undefined : { minWidth: uprightWidth(shown) }}>
                {places.showTo ? barEnd(1) : null}
                {value(0)}
                {value(1)}
                {places.showFrom ? barEnd(0) : null}
              </div>
            </div>
          </div>
        </PopoverAnchor>
        <span role="status" className={cn("absolute max-w-60 truncate rounded-sm px-1.5 py-0.5 text-xs text-destructive", FLOATING_CHROME_SURFACE_CLASS,
          position === "right" ? "top-0 right-full mr-2" : position === "left" ? "top-0 left-full ml-2" : position === "top" ? "top-full mt-1"
            : "bottom-full mb-1", !said?.hint && "hidden")} title={said?.hint || undefined} data-fea-range-hint="">{said?.hint || ""}</span>
      </div>
      {settings ? <PopoverContent side={SETTINGS_SIDE[position]} align="start" sideOffset={8} collisionPadding={8}
        aria-label={t("fea.colourSettings")} className={cn(FLOATING_SURFACE_CLASS, "flex w-56 flex-col gap-3 rounded-xl p-3")}
        data-colour-settings="">
        {maps && onMap ? <Choices label={t("fea.colourMap")} value={map} onChange={onMap} stacked
          options={maps.map((each) => ({ value: each.id, label: each.label, swatch: railGradient(reversed ? each.reversedRamp : each.ramp, 0, 1, "to right") }))} /> : null}
        {onReversed ? <label className="flex items-center gap-2.5 px-1 text-xs text-muted-foreground">
          <span className="min-w-0 flex-1 truncate">{t("fea.reverseColours")}</span>
          <Switch checked={reversed} onCheckedChange={onReversed} data-fea-reverse="" />
        </label> : null}
        {onScale ? <Choices label={t("fea.scale")} value={drawn} onChange={onScale} options={[
          { value: "linear", label: t("fea.scaleLinear") },
          { value: "log", label: t("fea.scaleLog"), disabled: !logScaleFits(extent), title: logScaleFits(extent) ? undefined : t("fea.scaleLogNeedsPositive") }]} /> : null}
        {onView ? <Choices label={t("fea.surfaceView")} value={view} onChange={onView} data-surface-view={view}
          options={SURFACE_VIEWS.map((each) => ({ value: each, label: t(SURFACE_VIEW_WORDS[each][0]), title: t(SURFACE_VIEW_WORDS[each][1]) }))} /> : null}
        {onPosition ? <Choices label={t("fea.position")} value={position} onChange={onPosition}
          options={BAR_POSITIONS.map((each) => ({ value: each, label: t(POSITION_WORDS[each]) }))} /> : null}
      </PopoverContent> : null}
    </Popover>
  );
}

/** A titled group of chips to pick one of, as the reservoir viewer's settings have them: a row, or a stack where each draws a `swatch`. */
function Choices({ label, value, onChange, options, stacked = false, ...rest }) {
  return (
    <div className="flex flex-col gap-1.5" {...rest}>
      <span className="text-tiny font-medium uppercase tracking-wide text-muted-foreground">{label}</span>
      <div role="radiogroup" aria-label={label} className={cn("flex gap-0.5", stacked && "flex-col")}>
        {options.map((option) => <button key={option.value} type="button" role="radio" aria-checked={option.value === value}
          disabled={option.disabled} title={option.title} onClick={() => onChange(option.value)} data-choice={option.value}
          className={cn(settingClass(option.value === value), stacked ? "h-7 gap-2 px-2.5" : "min-w-0 flex-1 justify-center")}>
          {option.swatch ? <>
            <span className="w-16 shrink-0 text-left">{option.label}</span>
            <span aria-hidden="true" className="h-1.5 min-w-0 flex-1 rounded-full" style={{ background: option.swatch }} />
          </> : option.label}
        </button>)}
      </div>
    </div>
  );
}

import { useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, Settings } from "lucide-react";
import { cn } from "@cad/ui/utils";
import { useI18n } from "@cad/ui/i18n";
import { Button } from "@cad/ui/primitives/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuInlineSub, DropdownMenuInlineSubContent, DropdownMenuInlineSubTrigger,
  DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@cad/ui/primitives/dropdown-menu";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@cad/ui/primitives/popover";
import { FLOATING_CHROME_SURFACE_CLASS } from "../../lib/floatingSurface.js";
import { SliderValueField } from "../kit/inspector/SliderValueField.jsx";
import { numberValue } from "../kit/inspector/numberText.js";
import { SettingsCard } from "../kit/view-settings/SettingsCard.jsx";
import { BAR_POSITIONS, barPlace, footCentre, panelInset, quickEditRow, toolGroups } from "./feaChrome.js";
import { fieldTitle, partAxis } from "./fea/fields.js";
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

// Text's width on the bar, a character at a time (its numbers, typed or its ends, 12px), and the gap kept round a value.
const CHAR_PX = 7;
const LABEL_PAD_PX = 6;
// An upright bar's values stand this far apart at least: each is a typed number, 22px tall.
const UPRIGHT_GAP_PX = 22;
const FLAT_FIELD_PX = 40;
// The values read between the range's two ends: on an upright bar one to this much of it, five at most.
const UPRIGHT_TICK_PX = 36;
const MOST_TICKS = 5;

/**
 * Where the range's two values stand along a bar `railPx` long, in percent of it, as the reservoir viewer places its
 * limits: each at its handle (`low`, `high`, 0 to 100), spread round their middle where they would meet (kept on an
 * upright bar; a flat one's are centred on their handles, the card keeping room past its ends); whether the bar's own
 * ends fit beside them (`showFrom`, `showTo`); and how many values fit between the two, evenly spaced, as a
 * simulation's legend reads (`ticks`). Pure.
 */
export function valuePlaces({ low, high, horizontal, railPx, minText, maxText, fromText, toText }) {
  const pct = (px) => (railPx > 0 ? (px / railPx) * 100 : 100);
  const valuePx = Math.max(minText.length, maxText.length) * CHAR_PX + LABEL_PAD_PX * 2;
  const gap = Math.min(50, pct(horizontal ? Math.max(valuePx + LABEL_PAD_PX, FLAT_FIELD_PX) : UPRIGHT_GAP_PX));
  let [lo, hi] = [low, high];
  if (hi - lo < gap) {
    const middle = horizontal ? (lo + hi) / 2 : Math.max(gap / 2, Math.min(100 - gap / 2, (lo + hi) / 2));
    [lo, hi] = [middle - gap / 2, middle + gap / 2];
  }
  const clearance = (text) => (horizontal ? pct(text.length * CHAR_PX + valuePx / 2 + LABEL_PAD_PX) : gap);
  const pitch = pct(horizontal ? valuePx + LABEL_PAD_PX : UPRIGHT_TICK_PX);
  return { low: lo, high: hi, showFrom: lo >= clearance(fromText), showTo: 100 - hi >= clearance(toText),
    ticks: Math.max(0, Math.min(MOST_TICKS, Math.floor((high - low) / pitch) - 1)) };
}

const css = ([r, g, b]) => `rgb(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)})`;

/** The ramp between two points of the bar (0 to 1), its end colours held past them, as the part is drawn past the range. */
function railGradient(ramp, low, high, direction) {
  const stops = ramp.map(([t]) => `${css(feaRamp(t, ramp))} ${((low + t * (high - low)) * 100).toFixed(2)}%`);
  return `linear-gradient(${direction}, ${css(feaRamp(0, ramp))} 0%, ${stops.join(", ")}, ${css(feaRamp(1, ramp))} 100%)`;
}

// A colour scheme's swatch, where its option in the settings' dropdown draws an icon: its ramp left to right, one
// component a ramp (the maps are constants), so a dropdown keeps it from one paint to the next.
const swatches = new WeakMap();
function swatchOf(ramp) {
  if (!swatches.has(ramp)) {
    swatches.set(ramp, () => <span aria-hidden="true" className="h-2 w-8 shrink-0 rounded-xs" style={{ background: railGradient(ramp, 0, 1, "to right") }} />);
  }
  return swatches.get(ramp);
}
// An option's word with what it means, or why it cannot be had, under the pointer (where an option is off, its word
// still takes the pointer for it).
const hinted = (label, hint) => <span title={hint} className="pointer-events-auto">{label}</span>;

// The two handles kept a hundredth of the bar apart; a key moves one by a hundredth of it, Shift or Page Up and Page Down
// by a tenth.
const HANDLE_GAP = 0.01;
const KEY_STEPS = Object.freeze({ ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 10, PageDown: -10 });
// Where the settings and the field menu open, beside the card, away from the view's edge it stands at.
const SETTINGS_SIDE = Object.freeze({ left: "right", right: "left", top: "bottom", bottom: "top" });
const POSITION_WORDS = Object.freeze({ left: "fea.positionLeft", right: "fea.positionRight", top: "fea.positionTop", bottom: "fea.positionBottom" });
const SURFACE_VIEW_WORDS = Object.freeze({ smooth: ["fea.surfaceSmooth", "fea.surfaceSmoothHint"], computed: ["fea.surfaceComputed", "fea.surfaceComputedHint"] });
// The settings button's 14px glyph ends on the card's content edge at the right, its 24px box hanging past it.
const GEAR_MARGIN = Object.freeze({ marginRight: "calc((14px - var(--cad-icon-button)) / 2)" });
// The field's name where it is the bar's field menu: the name's own size, a quiet button the name's height across
// the header, 4px past its text either side, its chevron over the settings button.
const TITLE_CLASS = "min-w-0 text-xs leading-(--cad-leading-xs) font-medium text-foreground";
const PICKER_CLASS = cn("-mx-1 flex h-5 w-[calc(100%+0.5rem)] items-center justify-between gap-1 rounded-control px-1 outline-none motion-safe:transition-colors",
  "hover:bg-foreground/10 focus-visible:ring-2 focus-visible:ring-ring/45 aria-expanded:bg-foreground/10");
// The field menu opens beside the card as the settings do, 8px clear of it and from its corner: its button stands 6px
// inside an upright card's sides and 10px under its top, 9px inside a flat one's top and foot and 6px in from its left.
const MENU_PLACE = Object.freeze({ upright: { sideOffset: 14, alignOffset: -10 }, flat: { sideOffset: 17, alignOffset: -6 } });
// A number the bar reads but does not take: a value between the range's ends, an end of the bar itself.
const NUMBER_CLASS = "pointer-events-none absolute whitespace-nowrap text-xs leading-(--cad-leading-xs) tabular-nums text-muted-foreground";
// An upright bar's numbers stand beside it: past each one's mark (3px of it in their column) and a 6px gap.
const UPRIGHT_NUMBER_INSET_PX = 9;
// A field and its part as one choice of the field menu, and back.
const picked = (attribute, axis) => `${attribute}|${axis ?? ""}`;
const pickOf = (choice) => {
  const cut = choice.lastIndexOf("|");
  return [choice.slice(0, cut), choice.slice(cut + 1) === "" ? null : Number(choice.slice(cut + 1))];
};

/**
 * What the colours of a GLB with an FEA result or a field result mean: a card on the view's chrome glass, one size
 * whatever it reads (a field's name, its numbers and its range change nothing of its width or height: upright 8.5rem,
 * flat as wide as Quick Edit's bar under it, `ViewFrame.jsx`'s `--cad-quick-edit-width`, 25rem without one). Its header is
 * the field's name, which is the bar's field menu where the caller offers the file's fields (`fields`, `value` the
 * chosen one's attribute, `onPick(attribute, axis)`: the dock's choice, made here too; the menu opens beside the card,
 * a field of parts opening to them in it, indented); under it the part drawn and the units, and the settings button at the right. Then the
 * colours: a ramp from the low end of `extent` to its high end (the data's range and a range drawn past it), coloured
 * in the map between the two handles that hold the range drawn (`range`), the low end's colour below it and the high
 * end's above it, as the part is drawn. Its numbers stand in one column beside the bar, ending on one edge: each
 * handle's value, typed over; between the two the values the colours pass, evenly spaced and muted, a mark at the
 * ramp for each; the bar's own ends, muted, where they fit. Upright on the right (under the view cube)
 * or the left; flat at the top or the foot, the name at the left, then the ramp with its numbers under it, then the
 * settings button (`position`, `barPlace`). One text size throughout.
 *
 * The range is set three ways, each calling `onRange([low, high])`: a handle dragged, or the bar pressed (the nearer
 * handle comes), or moved by its keys (a hundredth of the bar, a tenth with Shift or Page Up and Page Down, Home and
 * End to its ends), the two kept a hundredth apart; a value typed (a click selects it, Enter or leaving applies it,
 * Escape puts it back; what is wrong with an entry is said beside the card); and the settings' Reset, the range the
 * field opens over (`rest`, where it has one).
 *
 * The settings are the kit's settings card (`SettingsCard.jsx`, as Display's), in a popover beside the card: the colour
 * scheme (`maps`, `map`, `onMap`, each with its swatch) and its reverse (`reversed`, `onReversed`), then the scale
 * (`scale`, `onScale`: linear or log, log only for a bar above zero), the surface view (`view`, `onView`: Smooth or
 * As computed, `fieldSurface.js`) and the position (`onPosition`), each where the caller can change it; Reset at its
 * foot. `ramp` is the colour map the part is drawn in. `dock`: a field dock stands at the foot, which a bar there
 * stands over; `raised`: a playbar is there (Preview, while the Load ramp plays). The card takes the pointer; around it
 * orbiting still works.
 */
export default function FeaColourBar({ ramp, field, range, extent = range, rest = null, onRange, fields = null, value = null, onPick = null,
  position = "right", onPosition = null, scale = "linear", onScale = null, maps = null, map = null, onMap = null, reversed = false,
  onReversed = null, view = null, onView = null, dock = false, raised = false }) {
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
  // The values the colours pass between the range's two ends, evenly spaced along the scale drawn.
  const ticks = Array.from({ length: places.ticks }, (_, each) => valueAlong((each + 1) / (places.ticks + 1), range, drawn));
  // A handle, a bar across the ramp so the colour at each end shows; its hit box the track's width, 20px along it.
  const handle = (end) => (
    <div key={end} role="slider" tabIndex={0} aria-orientation={horizontal ? "horizontal" : "vertical"}
      aria-label={t(end ? "fea.rangeHigh" : "fea.rangeLow", { field: shown.title })}
      aria-valuemin={extent[0]} aria-valuemax={extent[1]} aria-valuenow={range[end]} aria-valuetext={end ? shown.max : shown.min}
      onKeyDown={key(end)} data-fea-handle={end ? "high" : "low"}
      className={cn("absolute cursor-grab touch-none rounded-full bg-foreground shadow-md ring-1 ring-background/70 outline-none before:absolute before:content-['']",
        "hover:ring-4 hover:ring-foreground/15 focus-visible:ring-4 focus-visible:ring-ring/45 active:cursor-grabbing",
        horizontal ? "top-1/2 h-4 w-1 -translate-x-1/2 -translate-y-1/2 before:-inset-x-2 before:inset-y-0"
          : "left-1/2 h-1 w-4 -translate-x-1/2 translate-y-1/2 before:inset-x-0 before:-inset-y-2")}
      style={along([low, high][end] * 100)} />
  );
  // The numbers' column. Upright, it stands beside the bar, as wide as its longest number, every number ending on its
  // right edge (a typed one's text 7px inside its field, its 1px border and 6px padding, so the field hangs that far
  // past it): each number reads against its colour. Flat, each is centred on its place.
  const tickTexts = ticks.map((each) => formatValue(each, ...range));
  const columnWidth = `calc(${Math.max(...[shown.min, shown.max, shown.from, shown.to, ...tickTexts].map((text) => text.length))}ch + ${UPRIGHT_NUMBER_INSET_PX}px)`;
  const typed = (end) => (
    <SliderValueField key={end} text={end ? shown.max : shown.min} value={range[end]} onTextCommit={apply(end)}
      onRefuse={refuse(end)} onHint={(hint) => setTyping((was) => (hint || was.end === end ? { end, hint } : was))}
      onFocus={() => setRefused(null)} ariaLabel={t(end ? "fea.rangeHigh" : "fea.rangeLow", { field: shown.title })}
      className={cn("absolute z-[1] focus-within:z-10", horizontal ? "top-0 -translate-x-1/2" : "-right-[7px] translate-y-1/2")}
      style={along(end ? places.high : places.low)} {...{ [end ? "data-fea-max" : "data-fea-min"]: "" }} />
  );
  const barEnd = (end) => (
    <span aria-hidden="true" className={cn(NUMBER_CLASS, horizontal ? cn("top-1/2 -translate-y-1/2", end ? "right-0" : "left-0")
      : cn("right-0", end ? "top-0 -translate-y-1/2" : "bottom-0 translate-y-1/2"))}
      {...{ [end ? "data-fea-bar-to" : "data-fea-bar-from"]: "" }}>{end ? shown.to : shown.from}</span>
  );
  // A value between the ends: its mark from the ramp's edge (3px back, 7px up, past the track's own room) and its number.
  const tick = (each, index) => {
    const place = along(at(each) * 100);
    return <span key={each} aria-hidden="true" data-fea-tick="">
      <span className={cn("absolute bg-foreground/35", horizontal ? "-top-[7px] h-[5px] w-px -translate-x-1/2" : "-left-[3px] h-px w-1.5 translate-y-1/2")} style={place} />
      <span className={cn(NUMBER_CLASS, horizontal ? "top-1/2 -translate-x-1/2 -translate-y-1/2" : "right-0 translate-y-1/2")} style={place}>
        {tickTexts[index]}</span>
    </span>;
  };

  // The settings card's rows, each where the caller can change it: the colours, then how the bar draws them.
  const fits = logScaleFits(extent);
  const sections = [[
    maps && onMap ? { kind: "select", id: "colour-map", label: t("fea.colourMap"), value: map, onChange: onMap, data: "data-colour-map-option",
      options: maps.map((each) => ({ value: each.id, label: each.label, Icon: swatchOf(reversed ? each.reversedRamp : each.ramp) })) } : null,
    onReversed ? { kind: "switch", id: "reverse", label: t("fea.reverseColours"), value: reversed, onChange: onReversed,
      controlProps: { "data-fea-reverse": "" } } : null,
  ], [
    onScale ? { kind: "select", id: "scale", label: t("fea.scale"), value: drawn, onChange: onScale, data: "data-colour-scale-option",
      options: [{ value: "linear", label: t("fea.scaleLinear") },
        { value: "log", label: fits ? t("fea.scaleLog") : hinted(t("fea.scaleLog"), t("fea.scaleLogNeedsPositive")), disabled: !fits }] } : null,
    onView ? { kind: "select", id: "surface", label: t("fea.surfaceView"), value: view, onChange: onView, data: "data-surface-view-option",
      options: SURFACE_VIEWS.map((each) => ({ value: each, label: hinted(t(SURFACE_VIEW_WORDS[each][0]), t(SURFACE_VIEW_WORDS[each][1])) })) } : null,
    onPosition ? { kind: "select", id: "position", label: t("fea.position"), value: position, onChange: onPosition, data: "data-bar-position-option",
      options: BAR_POSITIONS.map((each) => ({ value: each, label: t(POSITION_WORDS[each]) })) } : null,
  ]];
  const settings = Boolean(rest) || sections.flat().some(Boolean);
  const atRest = !rest || (range[0] === rest[0] && range[1] === rest[1]);

  const gear = settings ? <PopoverTrigger asChild>
    <Button type="button" variant="ghost" size="icon-xs" aria-label={t("fea.colourSettings")} title={t("fea.colourSettings")} style={GEAR_MARGIN}
      className="shrink-0 text-muted-foreground hover:text-foreground aria-expanded:bg-accent aria-expanded:text-foreground" data-fea-settings="">
      <Settings className="size-3.5" aria-hidden="true" />
    </Button>
  </PopoverTrigger> : null;

  // The header's name: the field's, without its part; the bar's field menu where the caller offers the file's fields,
  // a field of parts a row that opens to them (the chosen field's open as the menu opens), each indented under it
  // (`data-inset`: the menu's own left edge is for its top rows).
  const whole = fields?.find((each) => each.attribute === value) ?? null;
  const name = whole ? fieldTitle(whole) : shown.title;
  const partWord = whole && whole.parts.length > 1 ? partAxis(field.axis) ?? t("fea.magnitude") : "";
  const [unfolded, setUnfolded] = useState(null);
  const title = whole && onPick ? <DropdownMenu onOpenChange={(open) => { if (open) setUnfolded(value); }}>
    <DropdownMenuTrigger asChild>
      <button type="button" className={cn(TITLE_CLASS, PICKER_CLASS)} data-fea-field-menu="">
        <span className="truncate" data-fea-field="">{name}</span>
        <ChevronDown className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
      </button>
    </DropdownMenuTrigger>
    <DropdownMenuContent side={SETTINGS_SIDE[position]} align="start" {...MENU_PLACE[horizontal ? "flat" : "upright"]}
      collisionPadding={8} aria-label={t("fea.resultField")} data-field-menu="">
      <DropdownMenuRadioGroup value={picked(value, field.axis)} onValueChange={(choice) => onPick(...pickOf(choice))}>
        {fields.map((each) => (each.parts.length > 1
          ? <DropdownMenuInlineSub key={each.attribute} open={unfolded === each.attribute}
            onOpenChange={(open) => setUnfolded(open ? each.attribute : null)}>
            <DropdownMenuInlineSubTrigger data-field-option={each.attribute}>{fieldTitle(each)}</DropdownMenuInlineSubTrigger>
            <DropdownMenuInlineSubContent>
              {each.parts.map((part) => <DropdownMenuRadioItem key={part.axis ?? "magnitude"} value={picked(each.attribute, part.axis)}
                data-inset="" data-field-option={each.attribute} data-field-part-option={part.axis ?? "magnitude"}>{partAxis(part.axis) ?? t("fea.magnitude")}</DropdownMenuRadioItem>)}
            </DropdownMenuInlineSubContent>
          </DropdownMenuInlineSub>
          : <DropdownMenuRadioItem key={each.attribute} value={picked(each.attribute, each.parts[0].axis)} data-field-option={each.attribute}>
            {fieldTitle(each)}</DropdownMenuRadioItem>))}
      </DropdownMenuRadioGroup>
    </DropdownMenuContent>
  </DropdownMenu> : <div className={cn(TITLE_CLASS, "flex h-5 items-center")}><span className="truncate" data-fea-field="">{name}</span></div>;
  // Under the name, the part drawn and the units, a dot between the two (an "X Pa" reads as a quantity): a line kept
  // whether or not the field has either, so the card is one height.
  const under = <div className="flex min-w-0 flex-1 items-baseline gap-1.5 truncate text-xs leading-(--cad-leading-xs) text-muted-foreground">
    {partWord ? <span className="text-foreground" data-fea-part="">{partWord}</span> : null}
    {partWord && shown.units ? <span aria-hidden="true">·</span> : null}
    {shown.units ? <span className="truncate" data-fea-units="">{shown.units}</span> : null}
  </div>;

  return (
    <Popover open={settingsOpen} onOpenChange={setSettingsOpen}>
      <div ref={rootRef} role="group" aria-label={t("fea.colourBar", { field: shown.title })} data-colour-bar={position}
        data-colour-map={map ?? undefined} data-surface-view={view ?? undefined} className="pointer-events-auto absolute z-20 flex flex-col"
        style={barPlace(position, { dock, raised, leftInset, centre: horizontal ? centre : null })}>
        <PopoverAnchor asChild>
          <div className={cn("relative flex min-h-0 rounded-xl px-2.5", FLOATING_CHROME_SURFACE_CLASS,
            horizontal ? "w-[var(--cad-quick-edit-width,25rem)] max-w-[calc(100vw-2rem)] items-center gap-3 py-1.5" : "w-[8.5rem] flex-col gap-1.5 py-2.5")}
            data-colour-bar-card="">
            {/* Upright: the name, then its part and units with the settings button at the right. Flat: the two at the left. */}
            <div className={cn("flex min-w-0 flex-col", horizontal && "w-28 shrink-0")}>
              {title}
              <div className={cn("flex min-w-0 items-center", horizontal ? "h-4" : "h-6")}>{under}{horizontal ? null : gear}</div>
            </div>
            <div className={horizontal ? "flex min-w-0 flex-1 flex-col gap-1" : "flex h-60 min-h-16 shrink"}>
              {/* Upright, the 16px track pulled left by the 3px either side of its 10px ramp: the ramp on the name's edge. */}
              <div className={horizontal ? "px-6" : "-ml-[3px] h-full py-2.5"}>
                <div ref={trackRef} onPointerDown={press} onPointerMove={drag} onPointerUp={release} onPointerCancel={release}
                  onLostPointerCapture={release} className={cn("relative cursor-pointer touch-none", horizontal ? "h-4" : "h-full w-4")} data-fea-track="">
                  <div aria-hidden="true" className={cn("pointer-events-none absolute rounded-[3px]", horizontal ? "inset-x-0 top-1/2 h-2.5 -translate-y-1/2"
                    : "inset-y-0 left-1/2 w-2.5 -translate-x-1/2")} style={{ background: railGradient(ramp, low, high, horizontal ? "to right" : "to top") }}
                    data-fea-ramp="" />
                  {handle(0)}
                  {handle(1)}
                </div>
              </div>
              <div ref={valuesRef} className={cn("relative text-foreground", horizontal ? "mx-6 h-[22px]" : "my-2.5 shrink-0 text-xs")}
                style={horizontal ? undefined : { width: columnWidth }}>
                {places.showTo ? barEnd(1) : null}
                {ticks.map(tick)}
                {typed(0)}
                {typed(1)}
                {places.showFrom ? barEnd(0) : null}
              </div>
            </div>
            {horizontal ? gear : null}
          </div>
        </PopoverAnchor>
        <span role="status" className={cn("absolute max-w-60 truncate rounded-sm px-1.5 py-0.5 text-xs text-destructive", FLOATING_CHROME_SURFACE_CLASS,
          position === "right" ? "top-0 right-full mr-2" : position === "left" ? "top-0 left-full ml-2" : position === "top" ? "top-full mt-1"
            : "bottom-full mb-1", !said?.hint && "hidden")} title={said?.hint || undefined} data-fea-range-hint="">{said?.hint || ""}</span>
      </div>
      {settings ? <PopoverContent side={SETTINGS_SIDE[position]} align="start" sideOffset={8} collisionPadding={8}
        aria-label={t("fea.colourSettings")} className="w-auto rounded-none border-0 bg-transparent p-0 shadow-none" data-colour-settings="">
        <SettingsCard title={t("fea.colourBarSwitch")} closeLabel={t("panel.close", { name: t("fea.colourBarSwitch") })}
          onClose={() => setSettingsOpen(false)} sections={sections}
          {...(rest ? { onReset: () => onRange(rest), resetLabel: t("fea.resetRange"), resetDisabled: atRest, resetProps: { "data-fea-range-reset": "" } } : {})} />
      </PopoverContent> : null}
    </Popover>
  );
}

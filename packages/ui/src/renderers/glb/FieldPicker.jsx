import { useId, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@cad/ui/utils";
import { useI18n } from "@cad/ui/i18n";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator,
  DropdownMenuTrigger } from "@cad/ui/primitives/dropdown-menu";
import { VALUE_DROPDOWN_TRIGGER_CLASS } from "@cad/ui/primitives/value-dropdown";
import { FLOATING_SURFACE_CLASS } from "../../lib/floatingSurface.js";
import { feaRampGradient } from "./fieldResult.js";
import { fieldWord } from "./fea/fields.js";
import { COLOUR_MAPS } from "./colourMaps.js";

// No field: the part as it is shaped, uncoloured (the platform's Geometry).
// The row chosen is tinted and marked at its left edge, as the platform marks it, besides the menu's own check.
const CHOSEN = "data-[state=checked]:bg-accent/60 data-[state=checked]:before:absolute data-[state=checked]:before:inset-y-1.5 data-[state=checked]:before:left-0 data-[state=checked]:before:w-0.5 data-[state=checked]:before:rounded-full data-[state=checked]:before:bg-primary";
export const NO_FIELD = "";

/**
 * A field result's field, picked from under its colour bar as on UniversalAGI's platform: a small dropdown centred under
 * the bar reading the field shown (each field in plain words, `fieldWord`), whose list opens upward over the view: Geometry (no field) first, then each group of fields (`fieldGroups`),
 * a group's own field and, under it, its parts (x, y, z) and coefficients, open where the field shown is the group's
 * (its own or one of them), or as its chevron last left it. The list stands above the bar, so the bar it explains stays
 * in sight. `value` is the field's attribute, `NO_FIELD` for none; `onChange(attribute)`.
 */
export function FieldPicker({ groups, value, onChange }) {
  const { t } = useI18n();
  // Each group a chevron opened or shut, by its field: the platform's own override of a group's being open.
  const [opened, setOpened] = useState(() => ({}));
  // The list opens upward from above the bar, never over it: as far up from the dropdown as the bar's top.
  const [lift, setLift] = useState(6);
  const triggerRef = useRef(null);
  const measure = (open) => {
    if (!open) return;
    const trigger = triggerRef.current;
    const stack = trigger?.closest("[role=group]");
    if (trigger && stack) setLift(trigger.getBoundingClientRect().top - stack.getBoundingClientRect().top + 6);
  };
  const shown = groups.flatMap((group) => [group.field, ...group.members.map((member) => member.field)]).find((field) => field.attribute === value);
  const toggle = (attribute, open) => setOpened((now) => ({ ...now, [attribute]: !open }));
  return <DropdownMenu modal={false} onOpenChange={measure}>
    <DropdownMenuTrigger asChild>
      <button ref={triggerRef} type="button" aria-label={`${t("fea.resultField")}: ${shown ? fieldWord(shown) : t("fea.geometry")}`}
        className={cn(VALUE_DROPDOWN_TRIGGER_CLASS, "group pointer-events-auto max-w-64 bg-popover text-foreground shadow-md dark:bg-popover dark:hover:bg-accent")} data-field-picker="">
        <span className="min-w-0 truncate text-foreground">{shown ? fieldWord(shown) : t("fea.geometry")}</span>
        {/* Down while shut, up while its list stands open above it, as the platform's turns. */}
        <ChevronDown className="size-3 shrink-0 opacity-60 transition-transform group-data-[state=open]:rotate-180" aria-hidden="true" />
      </button>
    </DropdownMenuTrigger>
    <DropdownMenuContent side="top" align="center" sideOffset={lift} collisionPadding={8} aria-label={t("fea.resultField")}
      className={cn(FLOATING_SURFACE_CLASS, "w-72 max-w-[calc(100vw-1.5rem)] data-[state=closed]:animate-none!")}>
      <DropdownMenuRadioGroup value={value} onValueChange={onChange}>
        <DropdownMenuRadioItem value={NO_FIELD} className={CHOSEN}>{t("fea.geometry")}</DropdownMenuRadioItem>
        <DropdownMenuSeparator />
        {groups.map(({ field, members }) => {
          const chosen = field.attribute === value || members.some((member) => member.field.attribute === value);
          const open = members.length > 0 && (opened[field.attribute] ?? chosen);
          return <div key={field.attribute} role="none">
            <div className="flex items-center" role="none">
              <DropdownMenuRadioItem value={field.attribute} className={cn(CHOSEN, "min-w-0 flex-1")}><span className="truncate">{fieldWord(field)}</span></DropdownMenuRadioItem>
              {members.length ? <DropdownMenuItem aria-expanded={open} aria-label={t(open ? "tree.collapse" : "tree.expand", { name: fieldWord(field) })}
                className="w-7 shrink-0 justify-center px-0 focus:bg-transparent focus:text-foreground" onSelect={(event) => { event.preventDefault(); toggle(field.attribute, open); }}>
                <ChevronDown className={cn("size-3.5 transition-transform", open && "rotate-180")} aria-hidden="true" />
              </DropdownMenuItem> : null}
            </div>
            {open ? <div role="group" aria-label={fieldWord(field)} className="ml-3 border-l border-border pl-1" data-field-members={field.attribute}>
              {members.map((member) => <DropdownMenuRadioItem key={member.field.attribute} value={member.field.attribute} className={CHOSEN}>
                <span className="truncate">{member.label}</span>
              </DropdownMenuRadioItem>)}
            </div> : null}
          </div>;
        })}
      </DropdownMenuRadioGroup>
    </DropdownMenuContent>
  </DropdownMenu>;
}

/**
 * The colour scheme a field result is drawn in, from a swatch of it as on UniversalAGI's platform: its list opens
 * upward, each map's swatch and name (`COLOUR_MAPS`). `value` is the map's id; `onChange(id)`.
 */
export function ColourMapPicker({ value, onChange }) {
  const { t } = useI18n();
  const swatch = (map, className) => <span aria-hidden="true" className={cn("h-3 w-9 shrink-0 rounded-sm", className)}
    style={{ background: feaRampGradient(map.ramp) }} />;
  const shown = COLOUR_MAPS.find((map) => map.id === value);
  return <DropdownMenu modal={false}>
    <DropdownMenuTrigger asChild>
      <button type="button" aria-label={`${t("fea.colourMap")}: ${shown.label}`} data-colour-map-picker=""
        className="pointer-events-auto flex shrink-0 items-center rounded-sm p-0.5 outline-none hover:opacity-80 focus-visible:ring-2 focus-visible:ring-ring/45">
        {swatch(shown)}
      </button>
    </DropdownMenuTrigger>
    <DropdownMenuContent side="top" align="end" alignOffset={-12} sideOffset={8} collisionPadding={8} aria-label={t("fea.colourMap")}
      className={cn(FLOATING_SURFACE_CLASS, "w-40 data-[state=closed]:animate-none!")}>
      <DropdownMenuRadioGroup value={value} onValueChange={onChange}>
        {COLOUR_MAPS.map((map) => <DropdownMenuRadioItem key={map.id} value={map.id}>{swatch(map)}<span>{map.label}</span></DropdownMenuRadioItem>)}
      </DropdownMenuRadioGroup>
    </DropdownMenuContent>
  </DropdownMenu>;
}

// The two surface views' glyphs: one rounded square, the same ramp left to right in both, as the bar runs. Smooth
// carries it without a step; As computed steps it over four flat triangles, as the mesh's facets lay a field. Only the fill
// differs, so the pair reads as one diagram at 12px.
const GLYPH_SQUARE = { x: 0.5, y: 0.5, width: 11, height: 11, rx: 2.5 };

function SmoothGlyph() {
  const id = useId();
  return <svg viewBox="0 0 12 12" className="size-3" aria-hidden="true">
    <defs><linearGradient id={id}><stop offset="0" stopColor="currentColor" stopOpacity="0.15" />
      <stop offset="1" stopColor="currentColor" stopOpacity="1" /></linearGradient></defs>
    <rect {...GLYPH_SQUARE} fill={`url(#${id})`} stroke="currentColor" strokeWidth="1" />
  </svg>;
}

function ComputedGlyph() {
  const id = useId();
  return <svg viewBox="0 0 12 12" className="size-3" aria-hidden="true">
    <defs><clipPath id={id}><rect {...GLYPH_SQUARE} /></clipPath></defs>
    <g clipPath={`url(#${id})`} fill="currentColor">
      <path d="M0 0V12H6Z" fillOpacity="0.15" />
      <path d="M0 0H6V12Z" fillOpacity="0.4" />
      <path d="M6 0V12H12Z" fillOpacity="0.7" />
      <path d="M6 0H12V12Z" fillOpacity="1" />
    </g>
    <rect {...GLYPH_SQUARE} fill="none" stroke="currentColor" strokeWidth="1" />
  </svg>;
}

const SURFACE_VIEW_GLYPHS = Object.freeze({ smooth: SmoothGlyph, computed: ComputedGlyph });

/**
 * How the field is laid on the surface, beside the colour scheme's swatch: Smooth (the values averaged where the mesh's
 * triangles meet, and carried across each) or As computed (each triangle the value the file stores, the solver's own
 * cells), `fieldSurface.js`. Two pressed-or-not buttons, each named and titled. `value` is the view's id; `onChange(id)`.
 */
export function SurfaceViewPicker({ value, onChange }) {
  const { t } = useI18n();
  // The row's height (20px, Reset's), its pieces a coarse pointer's size where one is all there is.
  return <div role="group" aria-label={t("fea.surfaceView")} data-surface-view={value}
    className="pointer-events-auto mr-0.5 flex shrink-0 items-center rounded-[6px] bg-foreground/6 p-0.5">
    {Object.entries(SURFACE_VIEW_GLYPHS).map(([id, Glyph]) => {
      const chosen = value === id;
      return <button key={id} type="button" aria-pressed={chosen} aria-label={t(id === "smooth" ? "fea.surfaceSmooth" : "fea.surfaceComputed")}
        title={t(id === "smooth" ? "fea.surfaceSmoothHint" : "fea.surfaceComputedHint")} onClick={() => onChange(id)}
        data-surface-view-option={id}
        className={cn("flex size-4 items-center justify-center rounded-[4px] outline-none transition-colors pointer-coarse:size-7",
          "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background",
          chosen ? "bg-background text-foreground/80 shadow-[0_0_0_1px_var(--border)] dark:bg-foreground/16 dark:shadow-[inset_0_1px_0_rgb(255_255_255/0.08)]"
            : "text-foreground/45 hover:bg-foreground/8 hover:text-foreground/80")}>
        <Glyph />
      </button>;
    })}
  </div>;
}

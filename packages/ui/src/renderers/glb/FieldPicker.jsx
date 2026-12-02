import { useLayoutEffect, useState } from "react";
import { Box, ChevronDown } from "lucide-react";
import { cn } from "@cad/ui/utils";
import { useI18n } from "@cad/ui/i18n";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator,
  DropdownMenuTrigger } from "@cad/ui/primitives/dropdown-menu";
import { FieldLabel } from "@cad/ui/primitives/field-label";
import { ROW_NAME_UNDER_ACTIONS, TREE_GLYPH_STROKE, TREE_ROW_DENSE_ICON_CLASS, TREE_ROW_NAME_CLASS, TreeRowGlyph, TreeRowHeading, TreeRowLabel,
  TreeRowSurface } from "@cad/ui/primitives/tree-row";
import { FLOATING_SURFACE_CLASS } from "../../lib/floatingSurface.js";
import ToolPanel from "../kit/tools/ToolPanel.jsx";
import { useFlatPanel, useFlatPanelSection } from "../kit/shell/FlatPanel.jsx";
import { PANEL_DROPDOWN_CLASS, PanelSelectRow } from "../kit/inspector/panelRows.jsx";
import { ColourBar } from "./FeaColourBar.jsx";
import { RowEye } from "./RowEye.jsx";
import { feaRampGradient } from "./fieldResult.js";
import { SURFACE_VIEWS } from "./fieldSurface.js";
import { fieldWord } from "./fea/fields.js";
import { COLOUR_MAPS } from "./colourMaps.js";

// No field: the part as it is shaped, uncoloured (the platform's Geometry).
// The row chosen is tinted and marked at its left edge, as the platform marks it, besides the menu's own check.
const CHOSEN = "data-[state=checked]:bg-accent/60 data-[state=checked]:before:absolute data-[state=checked]:before:inset-y-1.5 data-[state=checked]:before:left-0 data-[state=checked]:before:w-0.5 data-[state=checked]:before:rounded-full data-[state=checked]:before:bg-primary";
export const NO_FIELD = "";
/** The section's id in the file sidebar, the only one a field result's panel has. */
export const FIELD_RESULT_PANEL_ID = "results";
// The panel's settings row (`PanelSelectRow`'s): the label and its dropdown each half the row, the label never cut (its
// words fit the panel's narrowest), the dropdown's value cut first where it is long.
const ROW_COLUMNS = "grid-cols-[minmax(max-content,1fr)_minmax(0,1fr)]";
const SETTINGS_ROW_CLASS = `grid h-control min-w-0 ${ROW_COLUMNS} items-center gap-2`;

/**
 * A field result's field, as on UniversalAGI's platform: a settings row of the file sidebar, "Field" and its dropdown
 * (the panel's settings row, `PanelSelectRow`'s look) reading the field shown (each field in plain words,
 * `fieldWord`), whose list holds Geometry (no field) first, then each group of fields (`fieldGroups`), a group's own
 * field and, under it, its parts (x, y, z) and coefficients, open where the field shown is the group's (its own or one
 * of them), or as its chevron last left it. `value` is the field's attribute, `NO_FIELD` for none; `onChange(attribute)`.
 */
function FieldPicker({ groups, value, onChange }) {
  const { t } = useI18n();
  // Each group a chevron opened or shut, by its field: the platform's own override of a group's being open.
  const [opened, setOpened] = useState(() => ({}));
  const shown = groups.flatMap((group) => [group.field, ...group.members.map((member) => member.field)]).find((field) => field.attribute === value);
  const toggle = (attribute, open) => setOpened((now) => ({ ...now, [attribute]: !open }));
  return <div className={SETTINGS_ROW_CLASS}>
    <FieldLabel className="leading-(--cad-leading-xs)">{t("fea.field")}</FieldLabel>
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={`${t("fea.resultField")}: ${shown ? fieldWord(shown) : t("fea.geometry")}`}
          className={cn(PANEL_DROPDOWN_CLASS, "w-full justify-self-stretch")} data-field-picker="">
          <span className="min-w-0 flex-1 truncate text-foreground">{shown ? fieldWord(shown) : t("fea.geometry")}</span>
          <ChevronDown className="size-3 shrink-0 opacity-60" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={4} collisionPadding={8} aria-label={t("fea.resultField")}
        className={cn(FLOATING_SURFACE_CLASS, "w-64 max-w-[calc(100vw-1.5rem)] data-[state=closed]:animate-none!")}>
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
    </DropdownMenu>
  </div>;
}

// A colour map's swatch, the glyph its row and its trigger show (`PanelSelectRow`'s option icon), as the bar draws it.
const SWATCHES = Object.freeze(Object.fromEntries(COLOUR_MAPS.map((map) => [map.id, function Swatch() {
  return <span aria-hidden="true" className="h-2.5 w-6 shrink-0 rounded-[2px]" style={{ background: feaRampGradient(map.ramp) }} />;
}])));
const SURFACE_VIEW_WORDS = Object.freeze({ smooth: ["fea.surfaceSmooth", "fea.surfaceSmoothHint"], computed: ["fea.surfaceComputed", "fea.surfaceComputedHint"] });

/**
 * A field result's layers (its surface and each slice, a mesh each), under Results' settings, where the file has more
 * than one: each the tree's row (`primitives/tree-row.jsx`), its name picking the layer as a press on the model does
 * (Shift, Ctrl or Cmd adds), its eye hiding it in the view and Preview, kept while it is hidden.
 *
 * @param {{ layers: { part: string, label: string }[], hidden: ReadonlySet<string>, onToggle(part: string): void,
 *   picked: ReadonlySet<string>, onPick(part: string, event: MouseEvent): void }} props
 */
function FieldLayers({ layers, hidden, onToggle, picked, onPick }) {
  const { t } = useI18n();
  return <section aria-label={t("layers.title")} className="flex min-w-0 flex-col" data-field-layers="">
    <TreeRowHeading>{t("layers.title")}</TreeRowHeading>
    <ul>
      {layers.map(({ part, label }) => {
        const away = hidden.has(part);
        return <li key={part} className="min-w-0">
          <TreeRowSurface dense depth={0} actions={1} active={picked.has(part)} className="group/row" data-field-layer={part}
            data-field-layer-hidden={away ? "" : undefined}>
            <TreeRowGlyph><Box className={TREE_ROW_DENSE_ICON_CLASS} strokeWidth={TREE_GLYPH_STROKE} /></TreeRowGlyph>
            <button type="button" aria-label={t("tree.select", { name: label })} aria-pressed={picked.has(part)} onClick={(event) => onPick(part, event)}
              className={cn(TREE_ROW_NAME_CLASS, away ? ROW_NAME_UNDER_ACTIONS.shown : ROW_NAME_UNDER_ACTIONS.hover, away && "text-muted-foreground")}>
              <TreeRowLabel>{label}</TreeRowLabel>
            </button>
            <RowEye name={label} away={away} onToggle={() => onToggle(part)} />
          </TreeRowSurface>
        </li>;
      })}
    </ul>
  </section>;
}

/**
 * A field result's section of the file sidebar, **Results**, the panel's one section (no tabs, its name the panel's
 * heading): the field (`FieldPicker`), then the colour bar (`ColourBar`: its title, the ramp between its two handles,
 * the typed ends and Reset), then the colour scheme the part and the bar are drawn in (each map's swatch and name,
 * `COLOUR_MAPS`) and the surface view (Smooth: the values averaged where the mesh's triangles meet; As computed: each
 * triangle the value the file stores, `fieldSurface.js`), each the panel's settings row (`PanelSelectRow`), then the
 * file's layers where it has more than one (`FieldLayers`). Geometry, no field, has the field's row and the layers.
 *
 * It says whether it is on screen (`onShown`: the panel open and not put away for Preview, `useFlatPanelSection`), so
 * the bar is drawn in one place at a time: here while it is, over the view while it is not (`useFieldResult.jsx`).
 *
 * @param {{ groups: object[], value: string, onField(attribute: string): void, bar: object | null, map: string,
 *   onMap(id: string): void, view: string, onView(id: string): void, onShown(shown: boolean): void,
 *   layers: Parameters<typeof FieldLayers>[0] | null }} props
 *   `bar`: `ColourBar`'s props, null for Geometry; `layers`: null for a file of one layer.
 */
export function FieldResultSection({ groups, value, onField, bar, map, onMap, view, onView, onShown, layers }) {
  const { t } = useI18n();
  const inPanel = useFlatPanel() !== null;
  const shown = useFlatPanelSection(FIELD_RESULT_PANEL_ID) && inPanel;
  // Before the frame is painted, so the bar never shows in both places, nor in neither.
  useLayoutEffect(() => { onShown(shown); }, [onShown, shown]);
  useLayoutEffect(() => () => onShown(false), [onShown]);
  return <ToolPanel id={FIELD_RESULT_PANEL_ID} title={t("fea.results")} label={t("fea.results")} fit="fixed" collapsible={false}>
    <div className="flex min-w-0 flex-col gap-2 pb-2" data-field-result="">
      <FieldPicker groups={groups} value={value} onChange={onField} />
      {bar && shown ? <ColourBar {...bar} inline /> : null}
      {bar ? <>
        <PanelSelectRow label={t("fea.colourMap")} value={map} onChange={onMap} className={ROW_COLUMNS}
          options={COLOUR_MAPS.map((entry) => ({ value: entry.id, label: entry.label, Icon: SWATCHES[entry.id] }))}
          triggerProps={{ "data-colour-map-picker": "" }} />
        <PanelSelectRow label={t("fea.surfaceView")} value={view} onChange={onView} className={ROW_COLUMNS} rowProps={{ "data-surface-view": view }}
          options={SURFACE_VIEWS.map((id) => ({ value: id, label: t(SURFACE_VIEW_WORDS[id][0]) }))}
          optionProps={(option) => ({ title: t(SURFACE_VIEW_WORDS[option.value][1]), "data-surface-view-option": option.value })} />
      </> : null}
      {layers ? <FieldLayers {...layers} /> : null}
    </div>
  </ToolPanel>;
}

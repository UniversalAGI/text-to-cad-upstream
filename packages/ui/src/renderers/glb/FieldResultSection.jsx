import { Box } from "lucide-react";
import { cn } from "@cad/ui/utils";
import { useI18n } from "@cad/ui/i18n";
import { ROW_NAME_UNDER_ACTIONS, TREE_GLYPH_STROKE, TREE_ROW_DENSE_ICON_CLASS, TREE_ROW_NAME_CLASS, TreeRowGlyph, TreeRowHeading, TreeRowLabel,
  TreeRowSurface } from "@cad/ui/primitives/tree-row";
import ToolPanel from "../kit/tools/ToolPanel.jsx";
import { RowEye } from "./RowEye.jsx";

/** The section's id in the file sidebar: a field result's first, and its only one but for a simulation result's Model. */
const FIELD_SCENE_PANEL_ID = "scene";

/**
 * A field result's layers (its surface and each slice, a mesh each), where the file has more than one: each the tree's
 * row (`primitives/tree-row.jsx`), its name picking the layer as a press on the model does (Shift, Ctrl or Cmd adds),
 * its eye hiding it in the view and Preview, kept while it is hidden.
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
 * A field result's section of the file sidebar, **Scene**, where the file has more than one layer: the panel's first
 * section (its one, with no tabs and its name the panel's heading, but for a simulation result, whose Model, the results
 * beside it, follows it), its layers (`FieldLayers`). The field, the colour bar and its settings are over the view
 * (`FieldDock.jsx`, `FeaColourBar.jsx`), as the reservoir viewer has them.
 *
 * @param {{ layers: Parameters<typeof FieldLayers>[0] }} props
 */
export function FieldResultSection({ layers }) {
  const { t } = useI18n();
  return <ToolPanel id={FIELD_SCENE_PANEL_ID} title={t("fea.scene")} label={t("fea.scene")} fit="fixed" collapsible={false}>
    <div className="flex min-w-0 flex-col gap-2 pb-2" data-field-result="">
      <FieldLayers {...layers} />
    </div>
  </ToolPanel>;
}

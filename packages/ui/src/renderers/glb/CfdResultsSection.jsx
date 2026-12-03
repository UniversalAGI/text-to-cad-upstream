import { useEffect, useRef, useState } from "react";
import { Wind } from "lucide-react";
import { cn } from "@cad/ui/utils";
import { useI18n } from "@cad/ui/i18n";
import { ScrollArea } from "@cad/ui/primitives/scroll-area";
import { treeKey } from "@cad/ui/primitives/tree-keys";
import { TREE_GLYPH_STROKE, TREE_ROW_DENSE_ICON_CLASS, TREE_ROW_NAME_CLASS, TreeRowGlyph, TreeRowHeading, TreeRowLabel, TreeRowSurface, treeRowPadding,
  useTreeRowHeight } from "@cad/ui/primitives/tree-row";
import { FileSheetSettingsSection } from "../kit/inspector/FileSheet.js";
import ToolPanel from "../kit/tools/ToolPanel.jsx";
import { revealRow } from "../kit/inspector/VirtualRows.jsx";
import { cfdMeasureText, cfdRowTitle } from "./cfdResults.js";

// A part's heading, its count beside it, its words on the rows' glyph line, held at the list's top while its runs
// scroll under it, so a row deep in the list still says which part it was run on; ruled under, as the dock's held
// heads are (`DockedToolPanel.jsx`), so a row passing under it is cut by a line.
const PART_HEADING_CLASS = "sticky top-0 z-10 border-b border-border bg-cad-ws-panel";
const PART_HEADING = Object.freeze({ paddingLeft: treeRowPadding(0) });
const glyph = <TreeRowGlyph><Wind className={TREE_ROW_DENSE_ICON_CLASS} strokeWidth={TREE_GLYPH_STROKE} /></TreeRowGlyph>;
// PMI's rows (`xbf/pmi/PmiSection.jsx`): an annotation's value in its own column at the right, in tabular figures; a
// note over as many lines as it takes, one line as tall as any row, its glyph slot on its first line.
const VALUE_CLASS = "max-w-3/4 shrink-0 text-right tabular-nums";
const WRAPPED_ROW_NAME = "items-start py-1 leading-4";
const WRAPPED_ROW_GLYPH = "h-6 self-start";

/**
 * A simulation result's runs, the dock's tree (`studioWorkspace.jsx`'s `leftDock`, headed Runs): every result in the
 * open one's folder (`cfdResults.js` says what one is, reads its numbers and orders them), a row each, drawn with the
 * one row every tree draws: its conditions ("30 m/s · 4 deg"; its name where it has none); under a heading per part
 * they were run on (its count beside it, held in sight as its rows scroll), where there is more than one. The open one
 * is the row marked current, the pressed one at once: the view takes it in place, the list staying as it is while its
 * picture loads. A press on another opens it in this view (`onOpen(path)`); the rows walk by the kit's tree keys
 * (`primitives/tree-keys.js`: Down and Up, Home and End; Enter and Space press).
 *
 * @param {{ groups: ReturnType<typeof import("./cfdResults.js").cfdResultGroups>, current: string,
 *   onOpen(path: string): void }} props  `current`: the open result's path.
 */
export function CfdRuns({ groups, current, onOpen }) {
  const { t } = useI18n();
  const grouped = groups.length > 1;
  const listRef = useRef(null);
  // The open result's row in view as the dock opens.
  useEffect(() => {
    const row = listRef.current?.querySelector("[data-cfd-result-current]");
    if (row) revealRow(row);
  }, []);
  // The row pressed, marked from the press until the view says which result it shows (`current`).
  const [pressed, setPressed] = useState(null);
  const marked = pressed?.from === current ? pressed.path : current;
  const open = (path) => { setPressed({ path, from: current }); onOpen(path); };

  // The rows' keys, every tree's that walks its rows (`treeKey`): the rows are one level, no branch to open.
  const walk = (event) => {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    const all = [...(listRef.current?.querySelectorAll("[data-cfd-result-row]") ?? [])];
    const action = treeKey(event.key, all.map(() => ({ depth: 0, branch: false, open: false })), all.indexOf(event.target));
    if (!action) return;
    event.preventDefault();
    all[action.focus]?.focus();
  };

  // Under a held heading, a row the keys walk to stops below it, not under it.
  const rowsOf = (results) => <ul className={grouped ? "[&_button]:scroll-mt-control" : undefined}>{results.map((result) => {
    const shown = result.path === marked;
    return <li key={result.path} className="min-w-0">
      <TreeRowSurface dense depth={0} active={shown} className="group/row" data-cfd-result={result.name} data-cfd-result-current={shown ? "" : undefined}>
        {glyph}
        <button type="button" aria-pressed={shown} aria-current={shown ? "true" : undefined} title={result.name}
          onClick={() => { if (!shown) open(result.path); }} className={TREE_ROW_NAME_CLASS} data-cfd-result-row="">
          <TreeRowLabel className="tabular-nums">{cfdRowTitle(result.numbers, result.stem)}</TreeRowLabel>
        </button>
      </TreeRowSurface>
    </li>;
  })}</ul>;
  return <ScrollArea className="min-h-0 flex-1">
    <div ref={listRef} className="flex flex-col px-1 py-1" data-cfd-results="" onKeyDown={walk}>
      {grouped ? groups.map((group) => {
        const part = group.part || t("fea.otherResults");
        return <section key={group.document} aria-label={part} data-cfd-results-part={part}>
          <TreeRowHeading className={PART_HEADING_CLASS} style={PART_HEADING}>{part}<span className="ml-1 tabular-nums">{group.results.length}</span></TreeRowHeading>
          {rowsOf(group.results)}
        </section>;
      }) : rowsOf(groups[0]?.results || [])}
    </div>
  </ScrollArea>;
}

/** A section of Results: each entry a row, its name muted at the left and its value at the right; none, no section. */
function MeasuredRows({ title, sectionId, entries }) {
  return entries.length ? <FileSheetSettingsSection title={title} sectionId={sectionId}>
    <ul className="text-xs" aria-label={title}>
      {entries.map((entry, at) => <li key={at} className="min-w-0">
        <TreeRowSurface depth={0} className="text-foreground" data-cfd-measure={entry.name}>
          <TreeRowGlyph />
          <span className={TREE_ROW_NAME_CLASS}>
            <TreeRowLabel className="flex-1 text-muted-foreground">{entry.name}</TreeRowLabel>
            <TreeRowLabel className={VALUE_CLASS}>{cfdMeasureText(entry)}</TreeRowLabel>
          </span>
        </TreeRowSurface>
      </li>)}
    </ul>
  </FileSheetSettingsSection> : null;
}

/**
 * The open run's numbers, **Results**, docked under Runs as CAD mode's PMI is under its design tree (a `ToolPanel`
 * the dock draws as its section) and built as PMI is: its sections in tracked caps, each only where the file lists
 * any, every word in them the file's. What it measured (`outputs`), under the file's own word for its analysis
 * ("Aerodynamics"), else Outputs; the **Conditions** it was run at; each a row as PMI's annotations are, the name at the
 * left, muted, the value and its units at the right. Then its **Notes** (its findings), each a row as PMI's notes are,
 * wrapped. Only for a run whose file lists any of the three.
 *
 * @param {{ numbers: NonNullable<ReturnType<typeof import("./cfdResults.js").readCfdNumbers>> }} props
 */
export function CfdResultsSection({ numbers }) {
  const { t } = useI18n();
  const rowHeight = useTreeRowHeight();
  return <ToolPanel id="results" name={t("fea.results")} label={t("fea.results")}>
    <MeasuredRows title={numbers.analysis || t("fea.outputs")} sectionId="cfd-outputs" entries={numbers.outputs} />
    <MeasuredRows title={t("fea.conditions")} sectionId="cfd-conditions" entries={numbers.conditions} />
    {numbers.notes.length ? <FileSheetSettingsSection title={t("fea.notes")} sectionId="cfd-notes">
      <ul className="text-xs" aria-label={t("fea.notes")}>
        {numbers.notes.map((note, at) => <li key={at} className="min-w-0">
          <TreeRowSurface depth={0} className="text-foreground" style={{ height: "auto", minHeight: rowHeight }} data-cfd-note="">
            <TreeRowGlyph className={WRAPPED_ROW_GLYPH} />
            <span className={cn(TREE_ROW_NAME_CLASS, WRAPPED_ROW_NAME)}><span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{note}</span></span>
          </TreeRowSurface>
        </li>)}
      </ul>
    </FileSheetSettingsSection> : null}
  </ToolPanel>;
}

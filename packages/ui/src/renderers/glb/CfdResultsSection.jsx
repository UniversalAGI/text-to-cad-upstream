import { useEffect, useMemo, useRef } from "react";
import { Wind } from "lucide-react";
import { useI18n } from "@cad/ui/i18n";
import { treeKey } from "@cad/ui/primitives/tree-keys";
import { TREE_GLYPH_STROKE, TREE_ROW_DENSE_ICON_CLASS, TREE_ROW_NAME_CLASS, TreeRowGlyph, TreeRowHeading, TreeRowLabel, TreeRowSurface } from "@cad/ui/primitives/tree-row";
import { TreeFilterHighlight, TreeSearchStatus } from "@cad/ui/primitives/tree-filter";
import ToolPanel from "../kit/tools/ToolPanel.jsx";
import { useFlatPanel } from "../kit/shell/FlatPanel.jsx";
import { useTreeSearch } from "../kit/inspector/modelTreeSearch.js";
import { revealRow } from "../kit/inspector/VirtualRows.jsx";
import { cfdRowTitle } from "./cfdResults.js";

/** The Model tab's id in the file sidebar: the kit's (`SceneTreeSection.jsx`'s), the tab a row's press opens the next view on. */
export const CFD_RESULTS_PANEL_ID = "tree";
// A row two lines high, the panel's row and half a line more: the conditions, then the verdict's headline, muted.
const TWO_LINES = Object.freeze({ height: "calc(var(--cad-row) + 0.5rem)" });
// A part's heading, its count beside it as the panel's group headings have theirs (`FlatPanel.jsx`), held at the
// list's top while its results scroll under it, so a row deep in the list still says which part it was run on; ruled
// under, as the panel's other held heading is (`DockedToolPanel.jsx`), so a row passing under it is cut by a line.
// Its fill as wide as the rows' (their hang past the list, `--tree-row-hang`), its words where they were.
const PART_HEADING_CLASS = "sticky top-0 z-10 border-b border-border bg-sidebar";
const PART_HEADING = Object.freeze({ marginInline: "calc(var(--tree-row-hang, 0px) * -1)", paddingInline: "var(--tree-row-hang, 0px)" });
const glyph = <TreeRowGlyph><Wind className={TREE_ROW_DENSE_ICON_CLASS} strokeWidth={TREE_GLYPH_STROKE} /></TreeRowGlyph>;

function ResultRow({ node, current, cursor = false, indices = null, onOpen }) {
  const { result, label } = node;
  const headline = result.numbers.headline;
  return <li className="min-w-0" data-search-row={indices ? node.id : undefined}>
    <TreeRowSurface dense depth={0} active={current} cursor={cursor} className="group/row" style={TWO_LINES} data-cfd-result={result.name}
      data-cfd-result-current={current ? "" : undefined}>
      {glyph}
      <button type="button" aria-pressed={current} aria-current={current ? "true" : undefined} title={result.name}
        onClick={(event) => { if (!current) onOpen(result.path, { focus: event.detail === 0 }); }} className={TREE_ROW_NAME_CLASS} data-cfd-result-row="">
        <span className="flex min-w-0 flex-1 flex-col justify-center tabular-nums">
          <TreeRowLabel>{indices ? <TreeFilterHighlight indices={indices} text={label} /> : label}</TreeRowLabel>
          {headline ? <TreeRowLabel className="text-xs text-muted-foreground">{headline}</TreeRowLabel> : null}
        </span>
      </button>
    </TreeRowSurface>
  </li>;
}

/**
 * A simulation result's Model tab, the kit's (`tree`, "Model"): every result in the open one's folder (`cfdResults.js`
 * says what one is, reads its numbers and orders them), a row each, drawn with the one row every list of the panel
 * draws, two lines high: its conditions ("30 m/s · 4 deg"; its name where it has none) over the verdict's headline,
 * muted; under a heading per part they were run on (its count beside it, held in sight as its rows scroll), where
 * there is more than one. The open one is the row marked
 * current. A press on another opens it in this view (`onOpen(path, { focus })`: `focus`, whether the keyboard pressed
 * it, so the next view gives it back to that row); the rows walk by the kit's tree keys (`primitives/tree-keys.js`:
 * Down and Up, Home and End; Enter and Space press). The panel's search finds a result by its conditions, its headline or
 * its name.
 *
 * @param {{ groups: ReturnType<typeof import("./cfdResults.js").cfdResultGroups>, current: string, focus: boolean,
 *   onOpen(path: string, options: { focus: boolean }): void }} props
 *   `current`: the open result's path; `focus`: whether its row takes the keyboard as it mounts (the press that opened it did).
 */
export function CfdResultsSection({ groups, current, focus, onOpen }) {
  const { t } = useI18n();
  const grouped = groups.length > 1;
  // The rows as a tree, for the panel's search: a group a branch where there are several, its results its rows.
  const roots = useMemo(() => {
    const rows = (results) => results.map((result) => ({ id: result.path, label: cfdRowTitle(result.numbers, result.stem), result, children: [],
      searchAliases: [result.numbers.headline, result.stem].filter(Boolean) }));
    return grouped ? groups.map((group) => ({ id: `part:${group.document}`, label: group.part || t("fea.otherResults"), children: rows(group.results) }))
      : rows(groups[0]?.results || []);
  }, [groups, grouped, t]);
  const flatPanel = useFlatPanel();
  const external = useMemo(() => (flatPanel ? { query: flatPanel.query } : null), [flatPanel?.query]);
  const { searching, found, cursorId, listRef, onKeyDown } = useTreeSearch(roots, external);
  const keys = useRef(onKeyDown);
  keys.current = onKeyDown;
  const registerKeys = flatPanel?.registerKeys;
  useEffect(() => registerKeys?.((event) => keys.current(event)), [registerKeys]);

  // The open result's row in view as the tab opens, and the keyboard back on it where a key opened it.
  useEffect(() => {
    const row = listRef.current?.querySelector("[data-cfd-result-current] button");
    if (!row) return;
    revealRow(row.closest("[data-tree-row]"));
    if (focus) row.focus({ preventScroll: true });
  }, []);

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
  const rowsOf = (nodes) => <ul className={grouped ? "[&_button]:scroll-mt-control" : undefined}>{nodes.map((node) => <ResultRow key={node.id} node={node} current={node.id === current} onOpen={onOpen} />)}</ul>;
  return <ToolPanel id={CFD_RESULTS_PANEL_ID} label={t("tree.modelTree")} fit="tree" resizable collapsible={false}>
    <div className="flex flex-col" aria-label={t("tree.model")} data-cfd-results="">
      <div ref={listRef} onKeyDown={searching ? undefined : walk}>
        {searching && found.matches.length ? <TreeSearchStatus shown={found.matches.length} total={found.total} hit /> : null}
        {searching ? found.matches.length
          ? <ul aria-label={t("tree.model")}>{found.matches.filter((match) => match.entry.node.result).map((match) => <ResultRow key={match.entry.node.id}
            node={match.entry.node} current={match.entry.node.id === current} cursor={match.entry.node.id === cursorId} indices={match.indices} onOpen={onOpen} />)}</ul>
          : null
          : grouped ? roots.map((group) => <section key={group.id} aria-label={group.label} data-cfd-results-part={group.label}>
            <TreeRowHeading className={PART_HEADING_CLASS} style={PART_HEADING}>{group.label}<span className="ml-1 tabular-nums">{group.children.length}</span></TreeRowHeading>
            {rowsOf(group.children)}
          </section>)
            : rowsOf(roots)}
      </div>
    </div>
  </ToolPanel>;
}

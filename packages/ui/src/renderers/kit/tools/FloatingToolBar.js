import { Fragment, useLayoutEffect, useRef, useState } from "react";
import { Ellipsis } from "lucide-react";
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuInlineSub, DropdownMenuInlineSubContent,
  DropdownMenuInlineSubTrigger, DropdownMenuItem, DropdownMenuTrigger
} from "@cad/ui/primitives/dropdown-menu";
import { ToolbarButton } from "@cad/ui/primitives/toolbar-button";
import { cn } from "@cad/ui/utils";
import { PHONE_SCALE, scaleFor } from "../../../lib/scale.js";
import { FLOATING_CHROME_SURFACE_CLASS, FLOATING_SURFACE_CLASS } from "../../../lib/floatingSurface.js";
import { StripTouchProvider, TOP_STRIP_BUTTON_CLASS, TOP_STRIP_SHAPE_CLASS } from "./stripTouch.js";
import { VIEWPORT_CORNER_SIZE, VIEWPORT_CUBE_SIZE, VIEWPORT_INSET_PX } from "../shell/viewportLayout.js";
import { ChangedDot } from "./ChangedDot.jsx";
import { useI18n } from "@cad/ui/i18n";

export { STRIP_BUTTON_CLASS, StripTouchProvider, TOP_STRIP_BUTTON_CLASS, TOUCH_STRIP_BUTTON_CLASS, useStripButtonClass, useStripTouch } from "./stripTouch.js";

/**
 * One tool of the strip. The strip draws it; whoever hands it over decides what
 * it is, when it exists and what pressing it does. A tool with settings (Select's filter,
 * Measure's) has a small chevron right after its button that opens them (`menu`, a
 * `ToolSettingsMenu` with its "chevron" trigger), as a design tool's toolbar has it.
 *
 * @typedef {object} ViewportTool
 * @property {string} id
 * @property {string} label  The button's accessible name and tooltip.
 * @property {string} [tooltip]  Its tooltip where it says more than its name (a drawing tool's, what it draws with now).
 * @property {string} [shortcut]  Its key (`toolShortcuts.js`), shown after the name in its tooltip.
 * @property {import("react").ReactNode} icon
 * @property {boolean} [active]
 * @property {boolean} [disabled]
 * @property {() => void} [onSelect]  Every press of the button.
 * @property {string} [description]  `aria-description`.
 * @property {import("react").ReactNode} [menu]  Its modes: the chevron after its button, and the menu it opens.
 * @property {boolean} [changed]  What it sets is off its default (an effect on the model, its tool not in hand): a dot in
 *   its tile's corner.
 * @property {string} [group]  The strip's group it is in (the tools that pick or draw — Select, Draw, Measure — then
 *   the model's effects, "model"): their order, never a rule, since the strip draws none.
 */

/**
 * One of the view's controls at the strip's end, where no navbar holds them (Display, Preview; a phone's zoom, in More):
 * its tile as drawn on the
 * strip (`tile`), and what it is as a row of the touch strip's More menu, when there is no room for
 * it: `onSelect` for a press, or `popover` for a control whose tile opens a popover, which then
 * opens from More itself (`anchor`, the More button's ref).
 *
 * @typedef {object} ViewportViewControl
 * @property {string} id
 * @property {string} label
 * @property {import("react").ReactNode} icon
 * @property {boolean} [disabled]
 * @property {boolean} [active]  A control that stays on (a phone's view control): a ticked row in More.
 * @property {import("react").ReactNode} tile
 * @property {() => void} [onSelect]
 * @property {(props: { anchor: import("react").RefObject<HTMLElement>, open: boolean, onOpenChange(open: boolean): void }) => import("react").ReactNode} [popover]
 * @property {(props: { openPopover(): void }) => import("react").ReactNode} [submenu]  In More, its choices (the zoom's),
 *   opened under its row in More itself, as a phone's menus open a submenu (`DropdownMenuInlineSub`: there is no room
 *   beside More for one); `openPopover` opens its `popover` from More.
 */

// A tool with a menu is ONE control (Select, Measure): its button, then its menu's small chevron
// (`ToolSettingsMenu`'s "chevron" trigger), touching, under one rounded fill. The fill lights the pair
// on hover, while the tool is in hand and while its menu is open; the chevron's half only brightens,
// on its own hover and while its menu is open (`CHEVRON_CLASS`), with no line between them, so the two never
// read as two buttons side by side.
// A tool with a menu is one fill round its button and chevron: the wrapper's, in the toolbar's fills (the dark's the
// foreground over the surface, as `TOOLBAR_ICON_BUTTON_CLASS`'s), its button's own put away in both themes.
const SPLIT_CLASS = ["group/split inline-flex items-center rounded-control transition hover:bg-sidebar-accent data-[active]:bg-sidebar-accent has-[[aria-expanded=true]]:bg-sidebar-accent",
  "dark:hover:bg-foreground/10 dark:data-[active]:bg-foreground/16 dark:has-[[aria-expanded=true]]:bg-foreground/16"].join(" ");
const SPLIT_BUTTON_CLASS = ["rounded-r-none hover:bg-transparent data-[variant=secondary]:bg-transparent data-[variant=secondary]:hover:bg-transparent group-hover/split:text-sidebar-accent-foreground",
  "dark:hover:bg-transparent dark:data-[variant=secondary]:bg-transparent dark:data-[variant=secondary]:hover:bg-transparent"].join(" ");

// A plain function, not a component: the strip's own output is the buttons.
function toolButton(tool, className = TOP_STRIP_BUTTON_CLASS, touch = false) {
  const active = tool.active === true;
  const button = <ToolbarButton tooltipSide="top" label={tool.label} tooltip={tool.tooltip ?? true} shortcut={tool.shortcut} active={active} disabled={tool.disabled}
    className={cn(className, tool.changed && "relative", tool.menu && SPLIT_BUTTON_CLASS)} aria-pressed={active} aria-description={tool.description} onClick={() => tool.onSelect()}
    data-changed={tool.changed ? "" : undefined}>
    {tool.icon}
    {tool.changed ? <ChangedDot /> : null}
  </ToolbarButton>;
  if (!tool.menu) return button;
  return <span className={SPLIT_CLASS} data-tool-split="" data-active={active ? "" : undefined}>{button}{tool.menu}</span>;
}

// The strip: Figma's toolbar's proportions on a desktop (40px, `TOP_STRIP_SHAPE_CLASS`), the touch strip's on a phone.
const GROUP_CLASS = `pointer-events-auto inline-flex max-w-full ${FLOATING_CHROME_SURFACE_CLASS}`;
// A More row's icon at a menu item's standard size (16px) and one line weight, whatever drew it
// (a tool's own glyph, a view control's), so the rows read as one list.
const MORE_ICON_CLASS = "flex size-4 shrink-0 items-center justify-center [&_svg]:size-4! [&_:is(svg,path,circle,line,polyline,polygon,rect,ellipse)]:[stroke-width:2px]";
// The rule between the strip's groups (its tools, the model's effects, the view's controls, More), as UniversalAGI's
// platform viewer parts its toolbar's: a hairline half the tile's height.
const RULE_CLASS = "h-4 w-px shrink-0 bg-border";

// With a mouse, the strip keeps a desktop's tiles whatever the view's layout (a narrow view takes a phone's scale, its
// 36px targets for a finger): its tokens are set again on it, so its bar stays 40px as the view narrows.
const STRIP_TOKENS_CLASS = ["pointer-fine:[--cad-control:28px] pointer-fine:[--cad-icon-button:24px] pointer-fine:[--cad-glyph:16px]",
  "pointer-fine:[--cad-glyph-sm:14px] pointer-fine:[--cad-radius-control:4px] pointer-fine:[--cad-step:4px]"].join(" ");

// The strip's frame round its tiles (`TOP_STRIP_SHAPE_CLASS`): 8px in at each end inside a 1px border.
const FRAME_PX = 18;
const RULE_PX = 1;

/**
 * The strip's width with `shown` on it (each entry its tiles' width), and More after them where `more`: a rule stands
 * where the group changes (`group`), and before More. `scale` is the view's (`lib/scale.js`).
 * @param {{ width: number, group?: string }[]} shown
 */
export function stripWidth(shown, more, scale = PHONE_SCALE) {
  let rules = 0;
  for (let index = 1; index < shown.length; index++) if (shown[index].group !== shown[index - 1].group) rules += 1;
  if (more && shown.length) rules += 1;
  const items = shown.length + rules + (more ? 1 : 0);
  return FRAME_PX + shown.reduce((sum, entry) => sum + entry.width, 0) + (more ? scale.control : 0)
    + rules * RULE_PX + Math.max(0, items - 1) * scale.step;
}

/**
 * How many of the strip's entries (its tools, then its view controls) fit, in order, in `room` pixels: all of them, or as
 * many as leave room for the More button that holds the rest (`stripWidth`).
 * @param {{ width: number, group?: string }[]} entries
 */
export function stripFit(entries, room, { more = false, scale = PHONE_SCALE } = {}) {
  if (stripWidth(entries, more, scale) <= room) return entries.length;
  let count = entries.length - 1;
  while (count > 0 && stripWidth(entries.slice(0, count), true, scale) > room) count -= 1;
  return count;
}

/**
 * The interaction tools: a dumb strip positioned by the viewport shell. It renders the tools it is handed, left to right,
 * then the view's own controls where no navbar holds them (`views`: Display, then Preview where the view has it), which
 * are no tools: pressing one leaves the tool in hand as it is. It is always one row, a 40px bar of 28px tiles on a
 * desktop and 36px touch tiles on a phone (`touch`), its groups parted by a hairline (the tools that pick or draw, the
 * model's effects, the view's controls), as UniversalAGI's platform viewer's toolbar. It stands centred, between the
 * view's corners, and its height never changes with the view's width: with a mouse its tiles are a desktop's in every
 * layout (`STRIP_TOKENS_CLASS`), and only a touch screen's are touch-sized. Where it has no room beside the cube's arrows,
 * the arrows fold away (`data-cad-corner-compact` on the frame, `ViewPlaneControl.js`) and the corner keeps the cube
 * alone. What does not fit even so leaves it from its end for a More menu, as a Mac toolbar's overflow does: the view's
 * controls first, then the model's effects, then the tools, Select last of all. A phone has no corner, and keeps the
 * view's controls in More always.
 * It holds no state and knows no tool by name.
 *
 * @param {{ tools: ViewportTool[], views?: ViewportViewControl[], touch?: boolean }} props
 */
export default function FloatingToolBar({ tools = [], views = [], touch = false }) {
  const { t } = useI18n();
  const root = useRef(null);
  const corner = useRef(null);
  const cube = useRef(null);
  const more = useRef(null);
  // The column's width, what each side keeps clear for the corner (none on a phone, which has no cube), with the cube's
  // arrows or for the cube alone, and the tile and gap the strip is drawn at, read off its own tokens.
  const [column, setColumn] = useState({ width: Infinity, corner: 0, cube: 0, control: 0, step: 0 });
  const [openView, setOpenView] = useState(null);
  const pending = useRef(null);
  useLayoutEffect(() => {
    // The column the strip is centred in, which spans the view within its inset, right of any pinned panel.
    const holder = root.current?.closest("[data-cad-tool-groups]") || root.current?.parentElement;
    if (!holder) return undefined;
    const measure = () => {
      const tokens = getComputedStyle(root.current);
      setColumn({
        width: holder.clientWidth || Infinity,
        corner: touch || !corner.current ? 0 : corner.current.offsetWidth + VIEWPORT_INSET_PX,
        cube: touch || !cube.current ? 0 : cube.current.offsetWidth + VIEWPORT_INSET_PX,
        control: parseFloat(tokens.getPropertyValue("--cad-control")) || 0,
        step: parseFloat(tokens.getPropertyValue("--cad-step")) || 0,
      });
    };
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(holder);
    return () => observer.disconnect();
  }, [touch]);
  const scale = column.control ? { control: column.control, step: column.step } : scaleFor(touch);
  const groupOf = tool => tool.group ?? "tools";
  const toolEntries = tools.map(tool => ({ tool, view: false, group: groupOf(tool), width: scale.control + (tool.menu ? scale.control / 2 : 0) }));
  const viewEntries = views.map(view => ({ control: view, view: true, group: "view", width: scale.control }));
  // A desktop's view controls are tiles after the tools while they fit; a phone's are always More's rows.
  const entries = touch ? toolEntries : [...toolEntries, ...viewEntries];
  const always = touch ? viewEntries : [];
  // No room beside the arrows for the whole strip: the arrows fold away, and the corner keeps the cube alone.
  const compactCorner = column.cube > 0 && stripWidth(entries, always.length > 0, scale) > column.width - 2 * column.corner;
  const count = stripFit(entries, column.width - 2 * (compactCorner ? column.cube : column.corner), { more: always.length > 0, scale });
  const shown = entries.slice(0, count), hidden = [...entries.slice(count), ...always];
  // What opens a popover from More: a view control's.
  const overflowPopovers = hidden.filter(entry => entry.view).map(entry => entry.control).filter(item => item.popover);
  const popoverView = overflowPopovers.find(item => item.id === openView);
  // A tool in hand that lives in More: More's button is drawn selected while it is (its row checked).
  const heldInMore = hidden.some(entry => !entry.view && entry.tool.active === true);
  // Says to the frame's corner, a sibling layer the strip does not render, whether its arrows fold for the strip.
  useLayoutEffect(() => {
    const frame = root.current?.closest("[data-view-top-layer]")?.parentElement;
    if (!frame) return undefined;
    frame.toggleAttribute("data-cad-corner-compact", compactCorner);
    return () => frame.removeAttribute("data-cad-corner-compact");
  }, [compactCorner]);
  // Nothing to hold, no strip: an empty bar is never drawn.
  if (!tools.length && !views.length) return null;
  return <StripTouchProvider value={touch}>
    {/* Its width is its own fit's (above), which the room it measures already bounds: it is never capped by the rows
        under it, whose cap keeps the cube's arrows clear even where they fold. */}
    <div ref={root} className={cn("relative z-20 flex shrink-0 flex-col items-end gap-1", STRIP_TOKENS_CLASS)} data-cad-toolbar="tools"
      data-touch-strip={touch ? "" : undefined}>
      {/* The corner's width (`VIEWPORT_CORNER_SIZE`: the cube and its arrows), for the room above. */}
      {touch ? null : <span ref={corner} aria-hidden="true" className="pointer-events-none invisible absolute h-0" style={{ width: VIEWPORT_CORNER_SIZE }} />}
      {touch ? null : <span ref={cube} aria-hidden="true" className="pointer-events-none invisible absolute h-0" style={{ width: VIEWPORT_CUBE_SIZE }} />}
      <div role="group" aria-label={t("toolbar.tools")} className={cn(GROUP_CLASS, TOP_STRIP_SHAPE_CLASS, "flex-nowrap")}>
        {shown.map((entry, index) => <Fragment key={entry.view ? entry.control.id : entry.tool.id}>
          {index > 0 && shown[index - 1].group !== entry.group ? <span className={RULE_CLASS} aria-hidden="true" data-strip-rule="" /> : null}
          {entry.view ? <span className="inline-flex items-center" data-view-controls="">{entry.control.tile}</span>
            : toolButton(entry.tool, TOP_STRIP_BUTTON_CLASS, touch)}
        </Fragment>)}
        {hidden.length ? <>
          {shown.length ? <span className={RULE_CLASS} aria-hidden="true" data-strip-rule="" /> : null}
          <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <ToolbarButton ref={more} tooltipSide="top" label={t("toolbar.more")} active={heldInMore} className={TOP_STRIP_BUTTON_CLASS} data-strip-more="">
              <Ellipsis aria-hidden="true" />
            </ToolbarButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" sideOffset={6} collisionPadding={8} aria-label={t("toolbar.more")}
            className={cn(FLOATING_SURFACE_CLASS, "data-[state=closed]:animate-none!")}
            onCloseAutoFocus={event => {
              // A popover chosen here opens from More once the menu is gone, keeping the focus.
              if (!pending.current) return;
              event.preventDefault();
              setOpenView(pending.current);
              pending.current = null;
            }}>
            {hidden.map(entry => entry.view
              ? entry.control.submenu
                // There is no room beside More for a submenu: its choices open under its row, in More itself.
                ? <DropdownMenuInlineSub key={entry.control.id}>
                  <DropdownMenuInlineSubTrigger disabled={entry.control.disabled}>
                    <span className={MORE_ICON_CLASS} aria-hidden="true">{entry.control.icon}</span>{entry.control.label}
                  </DropdownMenuInlineSubTrigger>
                  <DropdownMenuInlineSubContent aria-label={entry.control.label}>
                    {entry.control.submenu({ openPopover: () => { pending.current = entry.control.id; } })}
                  </DropdownMenuInlineSubContent>
                </DropdownMenuInlineSub>
              : entry.control.active !== undefined
                ? <DropdownMenuCheckboxItem key={entry.control.id} checked={entry.control.active === true} disabled={entry.control.disabled}
                  onSelect={() => entry.control.onSelect?.()}>
                  <span className={MORE_ICON_CLASS} aria-hidden="true">{entry.control.icon}</span>{entry.control.label}
                </DropdownMenuCheckboxItem>
                : <DropdownMenuItem key={entry.control.id} disabled={entry.control.disabled}
                onSelect={() => { if (entry.control.popover) pending.current = entry.control.id; else entry.control.onSelect?.(); }}>
                <span className={MORE_ICON_CLASS} aria-hidden="true">{entry.control.icon}</span>{entry.control.label}
              </DropdownMenuItem>
              : <DropdownMenuCheckboxItem key={entry.tool.id} checked={entry.tool.active === true} disabled={entry.tool.disabled}
                onSelect={() => entry.tool.onSelect()}>
                <span className={MORE_ICON_CLASS} aria-hidden="true">{entry.tool.icon}</span>{entry.tool.label}
              </DropdownMenuCheckboxItem>)}
          </DropdownMenuContent>
          </DropdownMenu>
        </> : null}
        {popoverView ? popoverView.popover({ anchor: more, open: true, onOpenChange: open => { if (!open) setOpenView(null); } }) : null}
      </div>
    </div>
  </StripTouchProvider>;
}

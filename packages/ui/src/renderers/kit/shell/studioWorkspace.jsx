// Studio (studio-base): edit mode's workspace (`renderers/xbf/edit/`) as the frame lays it out over the view, a CAD
// tool's window: the toolbar across the top, the design tree docked at the left, the open command's dialog beside it,
// and the timeline along the bottom. `RendererShell` calls `useStudioWorkspace` and places what it answers; its props
// (`ribbon`, `leftDock`, `leftDockName`, `bottomDock`, `dialogPlace`, `dialogOpen`) are handed here.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@cad/ui/utils";
import { ScrollArea } from "@cad/ui/primitives/scroll-area";
import { WORKSPACE_DOCK_CLASS } from "../../../lib/workspaceSurface.js";
import { DOCK_PANEL_HEAD_CLASS } from "../tools/DockedToolPanel.jsx";
import { ToolStackContext } from "../tools/ToolStack.jsx";
import { modelUpdateStatus, ViewUpdateStatus } from "../status/ViewUpdateStatus.jsx";
import { VIEWPORT_INSET_PX, VIEWPORT_STACK_BOTTOM } from "./viewportLayout.js";

const INSET = `${VIEWPORT_INSET_PX}px`;
// The workspace (edit mode's frame) stands over the view. Its toolbar's height, measured onto the stage
// (`--cad-workspace-top`), is what the rest at the top keeps below.
const WORKSPACE_TOP = "var(--cad-workspace-top, 0px)";
const UNDER_TOOLBAR = `calc(${WORKSPACE_TOP} + ${INSET})`;
// The design tree is a column docked at the view's left, 16rem wide, from under the toolbar to the view's foot.
// The canvas and what lines up with it start at the column's hairline, so the model is framed in the room it really
// has; a view too narrow for the column hides it, and they have the whole view back (`PAST_NAVIGATOR_CLASS`).
const NAVIGATOR_POSITION = Object.freeze({ top: WORKSPACE_TOP });
const PAST_NAVIGATOR_CLASS = "left-[16rem] @max-xl/cad-viewport:left-0";
// So too under the toolbar: every fit and every view is centred in the canvas, which under the toolbar put the model's
// top behind it.
const CANVAS_UNDER_TOOLBAR = Object.freeze({ top: WORKSPACE_TOP });
// An active feature's box shows only on its hovered or focused row and keeps its place when hidden,
// so names never shift; a suppressed feature keeps its box. EditTree's Row is held: it moves there after.
const NAVIGATOR_QUIET_CHECKS_CLASS = "[&_[data-cad-edit-tree-row]:not(:hover,:focus-within)_span:has(>input:checked)]:opacity-0";
// The dialog stops an inset above the cube's line, as the tool stack does, whichever bottom corner the cube is in.
const DIALOG_PLACE_POSITION = Object.freeze({ top: UNDER_TOOLBAR, bottom: VIEWPORT_STACK_BOTTOM });
// While a dialog is open there, the top column (a tool's own row and its panels) is the room past it, so none of
// it hides under the dialog: past the navigator (16rem) and the dialog (18rem, an inset past it), or past the
// dialog alone where the navigator gives way to a narrow view. With none open, the column spans the room past the
// navigator's column, so it centres on the canvas; with the navigator folded to its title it spans the view, and
// moves right only as far as clears the title (`usePastNavigator`). The frame places the column
// (`ViewFrame.jsx`'s `data-cad-tool-groups`, its left an inline style): these set its left over that, from the
// frame's root, for the view's width decides it (written out whole, so the stylesheet's scan finds them).
const BESIDE_DIALOG_CLASS = Object.freeze({
  navigator: "[&_[data-cad-tool-groups]]:left-[calc(31.75rem+16px)]! @max-xl/cad-viewport:[&_[data-cad-tool-groups]]:left-[calc(18rem+16px)]!",
  alone: "[&_[data-cad-tool-groups]]:left-[calc(18rem+16px)]!" });
const PAST_NAVIGATOR_COLUMN_CLASS = "[&_[data-cad-tool-groups]]:left-[calc(16rem+8px)]! @max-xl/cad-viewport:[&_[data-cad-tool-groups]]:left-2!";
// The strip's column and the Display card stand in the frame's top layer (`data-view-top-layer`), over the stage, so
// they start an inset under the toolbar by its height, written on the frame's root, never over the ribbon.
const UNDER_TOOLBAR_CLASS = "[&_[data-cad-tool-groups]]:top-[calc(var(--cad-workspace-top,0px)+8px)]! [&_[data-display-settings-dock]]:top-[calc(var(--cad-workspace-top,0px)+8px)]!";
// The cube stands in the canvas's top-right corner, and the canvas already starts under the toolbar
// (`CANVAS_UNDER_TOOLBAR`), so the corner needs no lowering of its own (`--cad-viewport-corner-top` stays unset).
// The workspace comes and goes as UniversalAGI's reservoir moves its panes (CADx's `universalagi/motion.ts`): as the
// layout turns to it, in over 200ms on the reservoir's curve, the toolbar down from 0.5rem above and the design tree in
// from 0.75rem to its left as they fade up; as Simple view takes its place, out the way they came, a little quicker
// (`duration-150`, this long). Only opacity and transforms move, and nothing does for a person who asks for less motion.
const WORKSPACE_FADE_MS = 150;
const WORKSPACE_ENTER = "transition-[opacity,translate] duration-200 ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:transition-none";
const WORKSPACE_LEAVE = "transition-[opacity,translate] duration-150 ease-[cubic-bezier(0.4,0,1,1)] motion-reduce:transition-none";
// What stands over the view and moves as the workspace gives or takes its room (the strip's column, the corner's cube,
// Display's card, Quick Edit's bar) glides to its new place in step with the model (`glideRuntimeViewport`), and the
// view's panel fades up where the design tree goes: on the reservoir's curve, by transforms and opacity alone.
const MOVES_WITH_ROOM = "[data-cad-tool-groups], [data-view-cube], [data-zoom-pill], [data-display-settings-dock], [data-quick-edit-row]";
const SETTLE = Object.freeze({ duration: 200, easing: "cubic-bezier(0.2,0,0,1)" });

const lessMotion = () => Boolean(globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

/** Each of `elements`' place on the page, by the element. */
function placesOf(elements) {
  return new Map(elements.map(element => [element, element.getBoundingClientRect()]));
}

/**
 * The layout turned under what moves with the room (`MOVES_WITH_ROOM`): each is drawn where it stood (`before`) and
 * eases to where it stands now, by a transform added over its own, so nothing is laid out again on the way.
 */
function settleMoved(root, before) {
  for (const element of root.querySelectorAll(MOVES_WITH_ROOM)) {
    const was = before.get(element);
    const now = element.getBoundingClientRect();
    if (!was || !now.width) continue;
    const dx = was.left - now.left;
    const dy = was.top - now.top;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
    element.animate?.([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "translate(0, 0)" }], { ...SETTLE, composite: "add" });
  }
}
// The sections docked under the design tree (CAD mode's PMI), always open: nothing sits on the model.
// `panelHead` draws each as the column's section (`ToolPanel`'s docked mode): no box, the dock's head pinned over it.
const SECTIONS_DOCKED = Object.freeze({ panelHead: true });

// The column's two parts (`dock`: the tree; `sections`: what is docked under it), their row heights (`rows`) and the rule
// between them (`rule`); the sections alone are drawn as the column's own (`SECTIONS_DOCKED`), and none where there are
// none leave the tree alone.
function dockWithSections(dock, sections, rows, rule) {
  return dock && sections ? <div className={cn("grid min-h-0 flex-1", rows)}>
    <div className="flex min-h-0 flex-col overflow-hidden">{dock}</div>
    <ScrollArea barShown className={rule} data-cad-dock="sections">
      <ToolStackContext.Provider value={SECTIONS_DOCKED}>{sections}</ToolStackContext.Provider>
    </ScrollArea>
  </div> : dock;
}

/**
 * The design tree (`dock`, a renderer's `leftDock`) with the sections docked under it (`sections`: CAD mode's PMI;
 * none where there are none): the tree as tall as its rows, up to 75% of the column, past which it scrolls; the
 * sections directly under it, filling the rest and scrolling inside themselves.
 */
export function cadLeftDock(dock, sections) {
  return dockWithSections(dock, sections, "grid-rows-[fit-content(75%)_minmax(0,1fr)]", "border-t border-border");
}

/**
 * A simulation result's column: the runs (`dock`) filling the column from its top and scrolling inside themselves, the
 * sections (the open run's numbers) at its foot, as tall as their rows up to 60% of the column, past which they scroll,
 * set off from the runs by a heavier rule than the column's other lines, so the two read as two blocks.
 */
export function resultsLeftDock(dock, sections) {
  return dockWithSections(dock, sections, "grid-rows-[minmax(0,1fr)_fit-content(60%)]", "border-t-2 border-border");
}

/**
 * The workspace's chrome as the frame draws it. While `up` (the tools are), what the renderer hands over
 * (`chrome`); once the layout takes it away (Simple view: the tools still up, nothing handed over), what it
 * was, kept `leaving` for its fade, then gone. Put away with the rest of the tools (a load, Preview, a compact
 * view), it is gone at once, and comes back with them at once: `fadeIn` only as the layout turns to it.
 */
function useWorkspaceChrome(chrome, up) {
  const live = Boolean(chrome) && up;
  const layout = up && !chrome;
  const kept = useRef(null);
  const [phase, setPhase] = useState({ live, layout, fadeIn: false, leaving: null });
  if (phase.live !== live || phase.layout !== layout) {
    setPhase({
      live, layout,
      fadeIn: live && (phase.live ? phase.fadeIn : phase.layout || Boolean(phase.leaving)),
      leaving: live || !layout ? null : phase.live ? kept.current : phase.leaving
    });
  }
  if (live) kept.current = chrome;
  useEffect(() => {
    if (!phase.leaving) return undefined;
    const done = setTimeout(() => setPhase(current => (current.leaving ? { ...current, leaving: null } : current)), WORKSPACE_FADE_MS);
    return () => clearTimeout(done);
  }, [phase.leaving]);
  if (live) return { chrome, leaving: false, fadeIn: phase.fadeIn };
  return phase.leaving ? { chrome: phase.leaving, leaving: true, fadeIn: false } : null;
}

/**
 * The top column kept clear of the design tree folded to its title: centred across the view, it moves right
 * only as far as what it holds (its rows, and the tool stack's panels under them) runs under the title, and an
 * inset past it, and only as far as it has room: one measure, one shift, by its margins, which the frame's style
 * leaves alone. What clears the navigator already stays put. A view too narrow for the navigator hides it, and
 * nothing moves. The frame's measure of the column (`ViewFrame.jsx`'s, `remeasure`) runs again after a shift,
 * so the top-right column (Quick Edit) starts past where the rows now end.
 */
function usePastNavigator(rootRef, up, deps, remeasure) {
  useLayoutEffect(() => {
    const root = rootRef.current;
    const column = root?.querySelector("[data-cad-tool-groups]");
    if (!up || !column) return undefined;
    const shiftFor = () => {
      const edge = root.querySelector('[data-cad-dock="navigator"]')?.getBoundingClientRect();
      if (!edge?.width) return 0;
      const controls = column.querySelector("[data-cad-top-controls]");
      const rows = controls ? [...controls.children].map(row => row.getBoundingClientRect()) : [];
      const panels = [...column.querySelectorAll("[data-cad-tool-stack] [data-tool-panel]")].map(panel => panel.getBoundingClientRect());
      const held = [...rows, ...panels].filter(box => box.width > 0 && box.height > 0);
      if (!held.length) return 0;
      const overlap = edge.right + VIEWPORT_INSET_PX - Math.min(...held.map(box => box.left));
      return Math.max(0, Math.min(overlap, column.getBoundingClientRect().right - Math.max(...held.map(box => box.right))));
    };
    const place = () => {
      const before = column.style.marginLeft;
      column.style.removeProperty("margin-left");
      column.style.removeProperty("margin-right");
      const shift = shiftFor();
      if (shift > 0) {
        column.style.marginLeft = `${shift}px`;
        column.style.marginRight = `${-shift}px`;
      }
      if (column.style.marginLeft !== before) remeasure?.current?.();
    };
    place();
    const resized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    resized?.observe(column);
    const navigator = root.querySelector('[data-cad-dock="navigator"]');
    if (navigator) resized?.observe(navigator);
    const stack = column.querySelector("[data-cad-tool-stack]");
    if (stack) resized?.observe(stack);
    return () => { resized?.disconnect(); column.style.removeProperty("margin-left"); column.style.removeProperty("margin-right"); };
  }, [rootRef, up, ...deps]);
}

/**
 * The workspace, laid out as a CAD tool lays out its window: the toolbar across the top (`ribbon`, given the strip's
 * tools for its command search; the strip keeps them, less the view's own controls, under the toolbar with its
 * panels and Quick Edit); the design tree, a column docked at the left under it, holding `leftDock`, which folds to
 * its title (`leftDockName`, else the FeatureManager's) and stands in for the view's panel. The column takes its width from the canvas, so the model is never
 * under it and the canvas resizes as the layout turns to the workspace and Simple view's ai layout, or as the column
 * folds: a plain resize, the camera left as it is. Beside it the place the open command's dialog mounts in
 * (`dialogPlace`, a ref callback); and the timeline along the bottom up to the cube (`bottomDock`, drawing its own
 * surface, as the toolbar does). It fades in as the layout turns to it and out as Simple view takes its place, in
 * one transition; it is put away at once with the rest of the tools (`toolsHidden`: loading, a compact view;
 * `previewing`), and the design tree in a view too narrow for it and the model, which then has the whole view. While
 * the toolbar is up the view catching up is its, not the strip's: `ribbon(tools, view)` is handed it
 * (`view.status`; null while it fades). `dialogOpen`: the dialog's place holds something, and the top column, a
 * tool's own row and its panels, keeps to the room past it.
 *
 * What it answers, for the frame to place: `toolbarUp` (the strip's update status gives way to the toolbar's),
 * `holdsPanel` (the design tree stands in for the view's panel), `top` (Preview's chrome starts below the toolbar),
 * `frameClass` and `measureRef` (the top column's place, for `ViewFrame`), `layer` (the workspace, over the view),
 * and `canvasClass`/`canvasStyle` (the canvas past the design tree's column and under the toolbar, so a fit centres
 * in the room the model really has).
 */
export function useStudioWorkspace({ ribbon, leftDock, leftDockName, bottomDock, dialogPlace, dialogOpen, frame, tools, toolsHidden, previewing, compact, failed, mobile, references }) {
  const editFrame = !toolsHidden && !previewing;
  // The workspace, over the canvas while the tools are up, and for its fade as Simple view takes its place.
  const workspace = useWorkspaceChrome(ribbon || leftDock || bottomDock || dialogPlace ? { ribbon, leftDock, leftDockName, bottomDock, dialogPlace } : null, editFrame);
  // The design tree folded to its title, as long as the frame is up.
  const [navigatorFolded, setNavigatorFolded] = useState(false);
  // The canvas starts past the design tree's column. Through a load the tools are away and the room is kept, so
  // the model is framed as it will stay; Simple view, Preview and a compact view have the whole view.
  const pastNavigator = Boolean(leftDock) && !navigatorFolded && !previewing && !compact && !failed;
  // The toolbar's height, which the strip, its panels and Quick Edit keep below, and a renderer's own
  // layers over the top of the view (`--cad-workspace-top` on the stage, `data-cad-canvas`).
  const workspaceToolbar = useRef(null);
  const toolbarUp = Boolean(workspace && !workspace.leaving && workspace.chrome.ribbon);
  // A dialog open beside the design tree: the top column keeps to the room past it. No dialog, and the
  // navigator up: the column keeps clear of it, by its place or, folded, by its margins (`usePastNavigator`).
  const besideDialog = Boolean(dialogOpen && workspace && !workspace.leaving && workspace.chrome.dialogPlace);
  const navigatorUp = Boolean(!besideDialog && workspace && !workspace.leaving && workspace.chrome.leftDock);
  useLayoutEffect(() => {
    const toolbar = workspaceToolbar.current;
    const stage = toolbar?.closest("[data-cad-canvas]");
    const root = frame.hostRef.current;
    if (!toolbarUp || !toolbar || !stage) return undefined;
    // What stands at the top keeps under the toolbar; the frame's top layer (the strip, the Display card) reads the
    // height from the root.
    const measure = () => {
      const top = `${Math.round(toolbar.getBoundingClientRect().height)}px`;
      stage.style.setProperty("--cad-workspace-top", top);
      root?.style.setProperty("--cad-workspace-top", top);
    };
    measure();
    const resized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    resized?.observe(toolbar);
    return () => {
      resized?.disconnect();
      stage.style.removeProperty("--cad-workspace-top");
      root?.style.removeProperty("--cad-workspace-top");
    };
  }, [toolbarUp, frame.hostRef]);
  const measureColumn = useRef(null);
  usePastNavigator(frame.hostRef, navigatorUp && !mobile, [toolbarUp, navigatorFolded, pastNavigator, Boolean(references)], measureColumn);
  // Quick Edit's bar centres on the room past the design tree docked full height (`data-cad-dock-full`, which the
  // frame's measure keeps it clear of, `ViewFrame.jsx`): measured again as the tree comes, goes or folds.
  useLayoutEffect(() => { measureColumn.current?.(); }, [navigatorUp, navigatorFolded, toolbarUp]);
  // The room turning as a person asked (the layout to the workspace or from it, the design tree folded or unfolded),
  // not as a load or Preview puts the tools away: what moves with it is where it stood, read before the turn is drawn.
  const room = `${toolbarUp}:${pastNavigator}:${navigatorFolded}`;
  const drawnRoom = useRef(room);
  const drawnFolded = useRef(navigatorFolded);
  const placesBefore = useRef(null);
  const turning = room !== drawnRoom.current && Boolean(workspace?.fadeIn || workspace?.leaving || navigatorFolded !== drawnFolded.current);
  if (turning && frame.hostRef.current) placesBefore.current = placesOf([...frame.hostRef.current.querySelectorAll(MOVES_WITH_ROOM)]);
  useLayoutEffect(() => {
    const before = placesBefore.current;
    const root = frame.hostRef.current;
    placesBefore.current = null;
    drawnRoom.current = room;
    drawnFolded.current = navigatorFolded;
    if (!before || !root || lessMotion()) return;
    // The model glides with them, from where it stood, as the canvas takes its new room (`glideNextResize`).
    frame.viewerRef?.current?.glideNextResize?.();
    settleMoved(root, before);
  }, [room]);
  // Going, the workspace stays where it stood over the frame: the view's panel comes back beside the stage, which would
  // carry the leaving design tree and toolbar along, so the layer is drawn back by as much, and the panel fades up
  // under the tree as it goes.
  const layerRef = useRef(null);
  const leaving = Boolean(workspace?.leaving);
  useLayoutEffect(() => {
    const layer = layerRef.current;
    const root = frame.hostRef.current;
    if (!leaving || !layer || !root) return undefined;
    const offset = layer.parentElement.getBoundingClientRect().left - root.getBoundingClientRect().left;
    if (Math.abs(offset) >= 0.5) layer.style.left = `${-offset}px`;
    if (!lessMotion()) root.querySelector(":scope > aside[data-flat-panel]")?.animate?.([{ opacity: 0 }, { opacity: 1 }], SETTLE);
    return () => layer.style.removeProperty("left");
  }, [leaving]);
  // What the toolbar is handed of the view while it is up: the view catching up, said beside the part's build status.
  const viewUpdateStatus = frame.loading.updating && !frame.viewUpdate.status.error ? modelUpdateStatus(frame.loading.progress) : frame.viewUpdate.status;
  const toolbarView = toolbarUp ? {
    status: failed ? null : <ViewUpdateStatus status={viewUpdateStatus} onRetry={frame.viewUpdate.retry} className="text-tiny" />
  } : null;
  // The top column's left while the workspace is up: past an open dialog, or past the design tree's column.
  const columnClass = besideDialog ? BESIDE_DIALOG_CLASS[workspace.chrome.leftDock ? "navigator" : "alone"] : pastNavigator && PAST_NAVIGATOR_COLUMN_CLASS;
  // The workspace, over the view: the toolbar across the top, the design tree's column at the left under it
  // (folded, its title alone over the canvas, what it holds kept), the open command's dialog beside it, and the
  // timeline along the bottom to the cube. The top-right stays Quick Edit's and the bottom corner the cube's.
  // Inert while it fades.
  const motion = workspace?.leaving ? WORKSPACE_LEAVE : WORKSPACE_ENTER;
  const layer = workspace ? <div ref={layerRef} data-cad-workspace="" inert={workspace.leaving} aria-hidden={workspace.leaving || undefined}
    className={cn("pointer-events-none absolute inset-0 z-20", motion, workspace.fadeIn && "starting:opacity-0", workspace.leaving && "opacity-0")}>
    {workspace.chrome.ribbon ? <div ref={workspaceToolbar} data-cad-dock="toolbar"
      className={cn("pointer-events-auto absolute inset-x-0 top-0", motion, workspace.fadeIn && "starting:-translate-y-2", workspace.leaving && "-translate-y-2")}>
      {workspace.chrome.ribbon(tools, toolbarView)}
    </div> : null}
    {workspace.chrome.leftDock ? <aside aria-label={workspace.chrome.leftDockName || "FeatureManager design tree"} data-cad-dock="navigator" style={NAVIGATOR_POSITION}
      data-cad-dock-full={navigatorFolded ? undefined : ""}
      className={cn(WORKSPACE_DOCK_CLASS, NAVIGATOR_QUIET_CHECKS_CLASS, "pointer-events-auto absolute left-0 flex w-[16rem] flex-col overflow-hidden @max-xl/cad-viewport:hidden",
        navigatorFolded ? "border-b" : "bottom-0", motion, workspace.fadeIn && "starting:-translate-x-3", workspace.leaving && "-translate-x-3")}>
      <button type="button" aria-expanded={!navigatorFolded} onClick={() => setNavigatorFolded(folded => !folded)}
        className={cn(DOCK_PANEL_HEAD_CLASS, "pr-2 hover:bg-cad-ws-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/45")}>
        <span className="min-w-0 flex-1 truncate">{workspace.chrome.leftDockName || "FeatureManager"}</span>
        <ChevronDown className={cn("size-3 shrink-0 text-muted-foreground", navigatorFolded && "-rotate-90")} aria-hidden="true" />
      </button>
      <div hidden={navigatorFolded} className="flex min-h-0 flex-1 flex-col border-t border-border">{workspace.chrome.leftDock}</div>
    </aside> : null}
    {workspace.chrome.dialogPlace ? <div ref={workspace.chrome.dialogPlace} data-cad-command-card-place="" style={DIALOG_PLACE_POSITION}
      className={cn("pointer-events-none absolute flex w-72 max-w-[calc(100%-1rem)] flex-col items-stretch",
        workspace.chrome.leftDock ? "left-[calc(16rem+0.5rem)] @max-xl/cad-viewport:left-2" : "left-2")} /> : null}
    {workspace.chrome.bottomDock ? <div className={cn("pointer-events-auto absolute inset-x-0 bottom-0", pastNavigator && PAST_NAVIGATOR_CLASS)} data-cad-dock="timeline" >
      {workspace.chrome.bottomDock}
    </div> : null}
  </div> : null;
  return {
    toolbarUp,
    // While the workspace's design tree is docked it stands in for the view's panel.
    holdsPanel: Boolean(leftDock && editFrame),
    // Under the workspace's toolbar, the strip, the top-right and Preview's bar start below it.
    top: toolbarUp ? WORKSPACE_TOP : undefined,
    frameClass: cn(columnClass, toolbarUp && UNDER_TOOLBAR_CLASS),
    measureRef: measureColumn,
    layer,
    canvasClass: pastNavigator && PAST_NAVIGATOR_CLASS,
    canvasStyle: toolbarUp ? CANVAS_UNDER_TOOLBAR : undefined
  };
}

/**
 * A test harness's workspace (`shell-harness/HarnessRenderer.jsx`): what its `data` hands the frame, as a renderer
 * hands its own (`data.iconSprite`, `data.ribbon`, `data.leftDock`, `data.bottomDock`, `data.dialogPlace`,
 * `data.dialogOpen` and `data.quickEditAsked`).
 */
export const harnessWorkspaceProps = data => ({
  iconSprite: data.iconSprite ?? null, ribbon: data.ribbon ?? null, leftDock: data.leftDock ?? null, bottomDock: data.bottomDock ?? null,
  dialogPlace: data.dialogPlace ?? null, dialogOpen: data.dialogOpen ?? false, quickEditAsked: data.quickEditAsked ?? null
});

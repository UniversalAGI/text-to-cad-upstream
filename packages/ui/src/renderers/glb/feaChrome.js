/**
 * Where a result's view meets the chrome over it: the tool strip and Select's panels (Study, an
 * assembly's Parts, the Reference, Clip) at the viewport's left, the colour bar where its settings put it
 * (`barPlace`) and a field result's field dock at the foot. The camera frames the model into the width the panels
 * leave and above what stands at the foot (`framingInset`, `runtime.framingInset`), and a load's label sits
 * at the outer end of its own arrows where that is in sight (`besideEnd`), never under that chrome, past the
 * view's edge nor on another label (`settleLabels`). Pure but for what reads the page (`chromeCovers`,
 * `colourBarCover`, `panelInset`, `framingInset`).
 */
import { CHROME_INSET_PX } from "../../lib/chromeInset.js";
import { STRIP_BAR_PX, VIEWPORT_CORNER_INSET_PX, VIEWPORT_CORNER_SIZE, VIEWPORT_CUBE_TOP } from "../kit/shell/viewportLayout.js";

// The line the colour bar stands on over the view's bottom edge: just above Quick Edit's bar where it stands (its
// measured top, `--cad-quick-edit-reserve`, `ViewFrame.jsx`), else Preview's playbar's (`PreviewPlaybar.jsx`, `bottom-4`).
export const FEA_BOTTOM_LINE = "var(--cad-quick-edit-reserve, 1rem)";

/** Where the colour bar can stand, its settings' Position, as the reservoir viewer offers them; on the right first. */
export const BAR_POSITIONS = Object.freeze(["left", "right", "top", "bottom"]);
export const DEFAULT_BAR_POSITION = "right";
/** A position a saved view names, else the right. */
export const barPosition = (saved) => (BAR_POSITIONS.includes(saved) ? saved : DEFAULT_BAR_POSITION);

// The field dock's row at the foot (`FieldDock.jsx`: 32px) and the gap over it.
export const DOCK_ROOM = "2.5rem";
// The room the bar's strip of controls takes over or under it (32px and its 4px gap), so it covers nothing.
const STRIP_ROOM = "2.5rem";
// A playbar's height, which the bar steps over at the foot while one plays in Preview.
const PLAYBAR_CLEARANCE = "3rem";
// The line under the tool strip (8px down, 40px tall, 8px under it).
const UNDER_STRIP = `${CHROME_INSET_PX + STRIP_BAR_PX + CHROME_INSET_PX}px`;

/**
 * Where the colour bar's card stands, a style for it in the viewport host: on the right under the view cube's corner,
 * its right edge on the cube's arrows'; on the left under the tool strip and right of the panels there (`leftInset`,
 * `panelInset`, their right edge); at the top under the tool strip; at the foot over the field dock (`dock`) or just
 * above Quick Edit, a playbar higher while one plays in Preview (`raised`). Flat, it is centred on Quick Edit's bar and
 * the tool strip (`centre`, `footCentre`), else on the view. Each upright one leaves room over it for its strip of
 * controls, and stops above the foot's row, so it is never taller than the view leaves it.
 */
export function barPlace(position, { dock = false, raised = false, leftInset = 0, centre = null } = {}) {
  const foot = `calc(${FEA_BOTTOM_LINE}${dock ? ` + ${DOCK_ROOM}` : ""}${raised ? ` + ${PLAYBAR_CLEARANCE}` : ""})`;
  const upright = (top) => ({ top, maxHeight: `calc(100% - ${top} - ${foot} - 0.5rem)` });
  if (position === "left") return { left: `${leftInset + CHROME_INSET_PX + 4}px`, ...upright(`calc(${UNDER_STRIP} + ${STRIP_ROOM})`) };
  const across = { left: centre === null ? "50%" : `${centre}px`, transform: "translateX(-50%)" };
  if (position === "top") return { ...across, top: UNDER_STRIP };
  if (position === "bottom") return { ...across, bottom: foot };
  return { right: `calc(var(--cad-viewport-corner-right, ${VIEWPORT_CORNER_INSET_PX}px) + 0.5rem)`,
    ...upright(`calc(${VIEWPORT_CUBE_TOP} + ${VIEWPORT_CORNER_SIZE} + ${STRIP_ROOM})`) };
}

/**
 * The viewer a viewport host is in: its whole frame (`ViewFrame.jsx`'s `data-cad-surface`), whose top layer holds the
 * tool strip, its panels and Quick Edit beside the stage (`data-cad-canvas`) the host is in; the stage where there is
 * no frame round it.
 */
const viewerOf = (host) => host?.closest?.("[data-cad-surface]") ?? host?.closest?.("[data-cad-canvas]") ?? null;

/** The tool strip and its stack of panels (`data-cad-tool-groups`), where the viewer has them. */
export const toolGroups = (host) => viewerOf(host)?.querySelector?.("[data-cad-tool-groups]") ?? null;

/**
 * What the tool strip and its open panels cover, in the viewport host's own pixels: one `{ left, top, right,
 * bottom }` box each, from the page as it is laid out now (the strip, every panel of the stack that is shown,
 * the file sidebar's tiles and open section), so a label is kept off each and not off the room between them:
 * the strip stands at the top of the view and the panels at its left. Empty where nothing is shown (Preview
 * puts the tools away), or outside a viewer. `strip: false` leaves the strip out.
 * @param {HTMLElement | null | undefined} host
 * @param {{ strip?: boolean }} [options]
 */
export function chromeCovers(host, { strip = true } = {}) {
  const viewer = viewerOf(host);
  const groups = toolGroups(host);
  if (!groups) return [];
  const base = host.getBoundingClientRect();
  const sidebar = viewer.querySelector("[data-file-sidebar-room]");
  return [strip ? groups.firstElementChild : null, ...groups.querySelectorAll("[data-tool-panel]"), ...(sidebar ? sidebar.children : [])]
    .filter((element) => element && !element.closest("[hidden]"))
    .map((element) => element.getBoundingClientRect())
    .filter((box) => box.width > 0 && box.height > 0)
    .map((box) => ({ left: box.left - base.left, top: box.top - base.top, right: box.right - base.left, bottom: box.bottom - base.top }));
}

/** The box `selector`'s element covers, in the viewport host's own pixels; null with none shown. */
function coverOf(host, selector) {
  const viewer = viewerOf(host);
  const element = viewer?.querySelector?.(selector);
  if (!element || element.closest("[hidden]")) return null;
  const box = element.getBoundingClientRect();
  if (!(box.width > 0 && box.height > 0)) return null;
  const base = host.getBoundingClientRect();
  return { left: box.left - base.left, top: box.top - base.top, right: box.right - base.left, bottom: box.bottom - base.top };
}

/**
 * The box the colour bar's card covers wherever it stands (`data-colour-bar`, its position), in the viewport host's
 * own pixels, with `position`; null with none shown.
 * @param {HTMLElement | null | undefined} host
 */
export function colourBarCover(host) {
  const box = coverOf(host, "[data-colour-bar] [data-colour-bar-card]");
  if (!box) return null;
  const position = viewerOf(host).querySelector("[data-colour-bar]").getAttribute("data-colour-bar");
  return { ...box, position };
}

/** The box a field result's field dock covers at the view's foot (`FieldDock.jsx`), as `colourBarCover`; null with none. */
export const fieldDockCover = (host) => coverOf(host, "[data-field-dock]");

/** Quick Edit's row over the view (`ViewFrame.jsx`), where the viewer has one. */
export const quickEditRow = (host) => viewerOf(host)?.querySelector?.("[data-quick-edit-row]") ?? null;

/**
 * Where Quick Edit's bar is centred, in the viewport host's own pixels from its left: `ViewFrame.jsx` centres it and
 * the tool strip on the whole view, which a panel pinned at its left can leave wider than the host. Null without one
 * (Preview, a compact host), where what stands at the foot centres on the host.
 * @param {HTMLElement | null | undefined} host
 */
export function footCentre(host) {
  const row = quickEditRow(host);
  if (!row || row.closest("[hidden]")) return null;
  const box = row.getBoundingClientRect();
  if (!(box.width > 0)) return null;
  return box.left + box.width / 2 - host.getBoundingClientRect().left;
}

// The gap a camera fit leaves between the model and the colour bar.
const BAR_GAP_PX = 8;

/**
 * How much of the view's width, from its left edge, the shown panels cover (Study, Parts, the Reference,
 * Clip): what a camera fit leaves out at the left (`runtime.framingInset`). 0 with none shown, the strip alone
 * covering only its corner.
 * @param {HTMLElement | null | undefined} host
 */
export function panelInset(host) {
  return Math.max(0, ...chromeCovers(host, { strip: false }).map((box) => box.right));
}

/**
 * What a camera fit of a result leaves out of the view (`runtime.framingInset`), in pixels: at the left the shown
 * panels (`panelInset`) and the colour bar where it stands there; at the foot what stands there, the field dock and
 * the colour bar where it stands at the foot, and a gap over them, so no arrow or part is drawn under any. A bar on the
 * right or at the top is left over the view, as the view cube is.
 * @param {HTMLElement | null | undefined} host
 * @returns {{ left: number, bottom: number }}
 */
export function framingInset(host) {
  const bar = colourBarCover(host);
  const height = host?.getBoundingClientRect?.().height || 0;
  const foot = [fieldDockCover(host), bar?.position === "bottom" ? bar : null].filter(Boolean);
  return {
    left: Math.max(panelInset(host), bar?.position === "left" ? bar.right + BAR_GAP_PX : 0),
    bottom: foot.length && height > 0 ? Math.max(height - Math.min(...foot.map((box) => box.top)) + BAR_GAP_PX, 0) : 0,
  };
}

/**
 * On screen, a label at the outer end of its own arrow: `gap` pixels on from its free end (`free`) along
 * the line from where it acts (`face`), the text running on the same way: to the right of an arrow that
 * leans right, to the left of one leaning left, centred over (or under) one that stands up. `{ x, y, align }`,
 * the text's middle at `y`.
 * @param {[number, number]} free
 * @param {[number, number] | null} face
 * @param {number} gap
 * @param {number} [lineHeight] the text's height, so a centred label clears the arrow's end
 */
export function besideEnd(free, face, gap, lineHeight = 14) {
  let dx = face ? free[0] - face[0] : 0;
  let dy = face ? free[1] - face[1] : 0;
  const span = Math.hypot(dx, dy);
  // Seen end on (pointing at the eye) or with nothing to run from: beside it, to the right.
  if (!(span >= 2)) return { x: free[0] + gap, y: free[1], align: "left" };
  dx /= span;
  dy /= span;
  if (Math.abs(dx) >= 0.5) return { x: free[0] + dx * gap, y: free[1] + dy * gap, align: dx < 0 ? "right" : "left" };
  return { x: free[0] + dx * gap, y: free[1] + dy * gap + Math.sign(dy) * lineHeight / 2, align: "center" };
}

/**
 * How far past `besideEnd`'s place a label must slide along its arrow's line to lie over none of the model: 0 where it
 * is clear already; else, by halving `steps` times between there and `limit`, a distance where it turns clear (the
 * first such, unless the line crosses a gap in the part before it), or null when even `limit` is not clear. So a label whose own spot at the arrow's tail is over the part sits just
 * past the part on that arrow's line, not across the model's whole box from it.
 */
export function clearAlong(clear, limit, steps = 6) {
  if (clear(0)) return 0;
  if (!(limit > 0) || !clear(limit)) return null;
  let low = 0;
  let high = limit;
  for (let step = 0; step < steps; step += 1) {
    const middle = (low + high) / 2;
    if (clear(middle)) high = middle;
    else low = middle;
  }
  return high;
}

/** How far a label can go from (`x`, `y`) along (`dx`, `dy`) and stay `margin` inside a view `width` by `height`. */
export function roomAlong(x, y, dx, dy, width, height, margin) {
  const along = (at, d, size) => (d > 1e-9 ? (size - margin - at) / d : d < -1e-9 ? (margin - at) / d : Infinity);
  return Math.max(0, Math.min(along(x, dx, width), along(y, dy, height)));
}

/** A label's box on screen, from where it is drawn (`x`, its text's middle at `y`), how it is aligned and its `width`. */
function boxOf({ x, y, align, width }, height) {
  const left = align === "right" ? x - width : align === "center" ? x - width / 2 : x;
  return { left, right: left + width, top: y - height / 2, bottom: y + height / 2 };
}

const overlaps = (a, b, gap) => a.left < b.right + gap && b.left < a.right + gap && a.top < b.bottom + gap && b.top < a.bottom + gap;

// How many times a label is nudged off the others before it is left where it is.
const MOST_NUDGES = 12;

/** A label moved, if it must be, so its whole box is inside the view (`bounds`: its width and height) by `margin`. */
function clamped(label, height, bounds, margin) {
  if (!bounds) return label;
  const box = boxOf(label, height);
  const dx = box.left < margin ? margin - box.left : box.right > bounds.width - margin ? bounds.width - margin - box.right : 0;
  const dy = box.top < margin ? margin - box.top : box.bottom > bounds.height - margin ? bounds.height - margin - box.bottom : 0;
  return dx || dy ? { ...label, x: label.x + dx, y: label.y + dy } : label;
}

/**
 * Labels placed on screen (`{ x, y, align, width }` each, in the host's pixels), moved where they must
 * be: inside the view (`bounds`, its `width` and `height`: a label past an edge is drawn whole, against it);
 * off the chrome over the view (`covers`, boxes in the host's pixels, one or a list: the strip and the panels,
 * `chromeCovers`: the panels at the left, which a label under moves right of, reading on from there, and the
 * strip at the top, which it moves under; the colour bar at the foot,
 * `colourBarCover`, which a label over moves above); then off each other, each in turn nudged up or down, away
 * from the one it would cover, until it is clear. Returns new labels in the same order, each with `x`, `y` and `align`.
 * @param {{ x: number, y: number, align: string, width: number }[]} labels
 * @param {{ left: number, top: number, right: number, bottom: number } | Array<object> | null} covers
 * @param {{ height?: number, gap?: number, bounds?: { width: number, height: number } | null }} [options]
 */
export function settleLabels(labels, covers, { height = 14, gap = 4, bounds = null } = {}) {
  const boxes = (Array.isArray(covers) ? covers : [covers]).filter(Boolean);
  const settled = [];
  for (const label of labels) {
    let placed = clamped({ ...label }, height, bounds, gap);
    for (const cover of boxes) {
      if (!overlaps(boxOf(placed, height), cover, 0)) continue;
      // The panels (or the colour bar) at the view's left: right of them. The colour bar at its right: left of it. What
      // stands in the upper half (the toolbar strip, the colour bar at the top): under it. Anything lower (the colour
      // bar at the foot, the field dock): above it.
      const upper = bounds ? cover.top + cover.bottom < bounds.height : cover.top <= gap * 4;
      placed = cover.left <= gap * 4 ? { ...placed, x: cover.right + gap, align: "left" }
        : bounds && cover.right >= bounds.width - gap * 4 ? { ...placed, x: cover.left - gap, align: "right" }
          : upper ? { ...placed, y: cover.bottom + gap + height / 2 } : { ...placed, y: cover.top - gap - height / 2 };
    }
    for (let nudge = 0; nudge < MOST_NUDGES; nudge += 1) {
      const box = boxOf(placed, height);
      const other = settled.find((each) => overlaps(box, boxOf(each, height), gap));
      if (!other) break;
      const below = placed.y >= other.y;
      placed = { ...placed, y: below ? other.y + height + gap : other.y - height - gap };
    }
    settled.push(clamped(placed, height, bounds, gap));
  }
  return settled;
}

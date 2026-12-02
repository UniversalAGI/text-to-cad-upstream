/**
 * What a result's view hands the next one when a row of its Model tab is pressed (`CfdResultsSection.jsx`): the file's
 * view as it stands (the camera, the display, and the field slice with the bar's range pinned: `fileView.js`'s record),
 * the panel (on Model, its width) and whether the row had the keyboard. The press opens the row's file in the same view
 * (`navigation.openFile(path, { replace: true })`), so this view goes and the next one mounts in its place: in the web
 * viewer the page's address moves, in CADx its host points the same frame at the file (a show on the sync). Either
 * way the next view is drawn by the same page, so one holder above both, the module's, outlives the switch.
 *
 * The next result's view reads it as it opens (`peekResultCarry`, for its path alone) and lets it go once it is up
 * (`releaseResultCarry`); a file opened any other way, or long after (a host that opened the file elsewhere instead),
 * opens as it would.
 */

// Long enough for any host to point the view at the file (the CAD app's sync is one call a second).
const CARRY_MS = 30_000;
let held = null;
const spelled = (path) => String(path || "").replace(/\\/g, "/");

/** Hand `carry` to the view of `path`, the file a row opens. */
export function handResultCarry(path, carry) {
  held = { path: spelled(path), at: Date.now(), ...carry };
}

/** What was handed to the view of `path`, or null; it stays until `releaseResultCarry`. */
export function peekResultCarry(path) {
  return held && held.path === spelled(path) && Date.now() - held.at < CARRY_MS ? held : null;
}

/** Let go of `carry`, once the view it was handed to is up. */
export function releaseResultCarry(carry) {
  if (carry && held === carry) held = null;
}

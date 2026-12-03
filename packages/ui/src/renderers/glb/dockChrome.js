/**
 * The look of a field result's dock over the view, as UniversalAGI's reservoir viewer's dock behaves (its
 * `dock-pill.tsx`), in the shape of Quick Edit's bar under it (`DOCK_SHAPE`, its chips the kit's control radius): a
 * bar of chips on the floating chrome surface that dims to faint glass while the pointer is elsewhere, its chips
 * folding away to the one chosen.
 * Idle is a pointer that can hover (`@media (hover: hover)`) away from the dock: on a touch screen everything stays
 * shown. The dock is `group/dock`; hovering it, a key's focus inside it, or `data-open` on it (a menu of it open) wakes it.
 * Class strings only, written out whole so the stylesheet's build finds each.
 */

// Folds to no width while its dock is idle (`Fold` in `FieldDock.jsx`), unless it is the chip chosen.
export const DOCK_FOLD = "grid shrink-0 grid-cols-[1fr] motion-safe:transition-[grid-template-columns,opacity] motion-safe:duration-200 [@media(hover:hover)]:grid-cols-[0fr] [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:delay-300 group-hover/dock:grid-cols-[1fr] group-hover/dock:opacity-100 group-hover/dock:delay-0 group-has-[:focus-visible]/dock:grid-cols-[1fr] group-has-[:focus-visible]/dock:opacity-100 group-data-[open]/dock:grid-cols-[1fr] group-data-[open]/dock:opacity-100";
export const DOCK_KEPT = "grid shrink-0 grid-cols-[1fr]";

// The bar's corners: Quick Edit's bar's (`QuickEdit.jsx`), which it stands over.
export const DOCK_SHAPE = "rounded-[calc(var(--cad-radius-control)+6px)]";

// The dock's glass: the floating chrome's, dimmed to faint glass while idle.
export const DOCK_GLASS = "border border-border bg-popover/90 text-foreground shadow-md backdrop-blur-sm motion-safe:transition-[background-color,box-shadow] motion-safe:duration-200 [@media(hover:hover)]:bg-popover/55 [@media(hover:hover)]:shadow-none [@media(hover:hover)]:delay-300 group-hover/dock:bg-popover/90 group-hover/dock:shadow-md group-hover/dock:delay-0 group-has-[:focus-visible]/dock:bg-popover/90 group-data-[open]/dock:bg-popover/90";

const ACTIVE = "border-border bg-foreground/15 text-foreground [@media(hover:hover)]:border-transparent [@media(hover:hover)]:bg-transparent group-hover/dock:border-border group-hover/dock:bg-foreground/15 group-has-[:focus-visible]/dock:border-border group-has-[:focus-visible]/dock:bg-foreground/15 group-data-[open]/dock:border-border group-data-[open]/dock:bg-foreground/15";

const CHIP = "flex h-6 shrink-0 items-center gap-1.5 rounded-control border text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/45 disabled:cursor-not-allowed disabled:opacity-35 motion-safe:transition-colors";
const IDLE_CHIP = "border-transparent text-muted-foreground hover:bg-foreground/10 hover:text-foreground disabled:hover:bg-transparent disabled:hover:text-muted-foreground";

/**
 * A chip of a dock: borderless until `active`, which it is again while its dock is idle; muted until the pointer is on
 * it. Off, it is faint and takes no hover.
 */
export const chipClass = (active) => `ml-0.5 px-2.5 ${CHIP} ${active ? ACTIVE : IDLE_CHIP}`;

const AWAKE_CAPSULE = "border-border bg-foreground/6 [@media(hover:hover)]:border-transparent [@media(hover:hover)]:bg-transparent group-hover/dock:border-border group-hover/dock:bg-foreground/6 group-has-[:focus-visible]/dock:border-border group-has-[:focus-visible]/dock:bg-foreground/6 group-data-[open]/dock:border-border group-data-[open]/dock:bg-foreground/6";

/**
 * A field with parts, one capsule round its name and them: a chip's box, borderless until its field is chosen
 * (`active`), then the chosen chip's border round a faint fill; like a chosen chip, plain while its dock is idle, its
 * parts still beside its name.
 */
export const capsuleClass = (active) => `ml-0.5 flex h-6 shrink-0 items-center rounded-control border text-xs motion-safe:transition-colors ${active ? AWAKE_CAPSULE : "border-transparent"}`;

/** The capsule's name, the field's chip inside it: muted until the pointer is on it or its field is chosen. */
export const nameClass = (active) => `flex h-full shrink-0 items-center rounded-control px-2.5 outline-none focus-visible:ring-2 focus-visible:ring-ring/45 motion-safe:transition-colors ${active ? "text-foreground" : "text-muted-foreground hover:bg-foreground/10 hover:text-foreground"}`;

/**
 * The capsule's parts, which open beside its name as its field is chosen (`open`) and close as another is: the dock
 * widens and narrows, never jumps. Shut, they take no key.
 */
export const partsClass = (open) => `grid motion-safe:transition-[grid-template-columns,visibility] motion-safe:duration-200 ${open ? "visible grid-cols-[1fr]" : "invisible grid-cols-[0fr]"}`;

// The hairline between a capsule's name and its parts.
export const DOCK_HAIRLINE = "mr-1.5 h-3.5 w-px shrink-0 bg-border";

const PART = "flex h-5 min-w-5 shrink-0 items-center justify-center rounded-[3px] px-1.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/45 motion-safe:transition-colors";
const ACTIVE_PART = "bg-foreground/15 text-foreground";
const IDLE_PART = "text-muted-foreground hover:bg-foreground/10 hover:text-foreground";

/**
 * A part of the capsule's field, a segment of it: the chosen one (`active`) filled, idle too, the rest muted until
 * the pointer is on one.
 */
export const partClass = (active) => `${PART} ${active ? ACTIVE_PART : IDLE_PART}`;

/**
 * The look of a result's controls over the view, as UniversalAGI's reservoir viewer draws its dock and colour bar
 * (its `dock-pill.tsx`): pills of chips on the floating chrome surface that dim to faint glass while the pointer is
 * elsewhere, their chips folding away to the one chosen, and the colour bar's strip of controls that fades in over it.
 * Idle is a pointer that can hover (`@media (hover: hover)`) away from the pill: on a touch screen everything stays
 * shown. The pill is `group/dock`; hovering it, a key's focus inside it, or `data-open` on it (a menu of it open) wakes it.
 * Class strings only, written out whole so the stylesheet's build finds each.
 */

// Fades out while its pill is idle, a moment after the pointer leaves; takes no pointer while faded.
export const DOCK_FADE = "motion-safe:transition-opacity motion-safe:duration-200 [@media(hover:hover)]:pointer-events-none [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:delay-300 group-hover/dock:pointer-events-auto group-hover/dock:opacity-100 group-hover/dock:delay-0 group-has-[:focus-visible]/dock:pointer-events-auto group-has-[:focus-visible]/dock:opacity-100 group-data-[open]/dock:pointer-events-auto group-data-[open]/dock:opacity-100";

// Folds to no width while its pill is idle (`Fold` in `FieldDock.jsx`), unless it is the chip chosen.
export const DOCK_FOLD = "grid shrink-0 grid-cols-[1fr] motion-safe:transition-[grid-template-columns,opacity] motion-safe:duration-200 [@media(hover:hover)]:grid-cols-[0fr] [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:delay-300 group-hover/dock:grid-cols-[1fr] group-hover/dock:opacity-100 group-hover/dock:delay-0 group-has-[:focus-visible]/dock:grid-cols-[1fr] group-has-[:focus-visible]/dock:opacity-100 group-data-[open]/dock:grid-cols-[1fr] group-data-[open]/dock:opacity-100";
export const DOCK_KEPT = "grid shrink-0 grid-cols-[1fr]";

// The pill's glass: the floating chrome's, dimmed to faint glass while idle.
export const DOCK_GLASS = "border border-border bg-popover/90 text-foreground shadow-md backdrop-blur-sm motion-safe:transition-[background-color,box-shadow] motion-safe:duration-200 [@media(hover:hover)]:bg-popover/55 [@media(hover:hover)]:shadow-none [@media(hover:hover)]:delay-300 group-hover/dock:bg-popover/90 group-hover/dock:shadow-md group-hover/dock:delay-0 group-has-[:focus-visible]/dock:bg-popover/90 group-data-[open]/dock:bg-popover/90";

// The thin rule between groups of chips.
export const DOCK_DIVIDER = "ml-1.5 mr-1 h-4 w-px shrink-0 bg-border";

const ACTIVE = "border-border bg-foreground/15 text-foreground [@media(hover:hover)]:border-transparent [@media(hover:hover)]:bg-transparent group-hover/dock:border-border group-hover/dock:bg-foreground/15 group-has-[:focus-visible]/dock:border-border group-has-[:focus-visible]/dock:bg-foreground/15 group-data-[open]/dock:border-border group-data-[open]/dock:bg-foreground/15";

const CHIP = "flex h-6 shrink-0 items-center gap-1.5 rounded-full border text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/45 disabled:cursor-not-allowed disabled:opacity-35 motion-safe:transition-colors";
const IDLE_CHIP = "border-transparent text-muted-foreground hover:bg-foreground/10 hover:text-foreground disabled:hover:bg-transparent disabled:hover:text-muted-foreground";

/**
 * A chip of a pill: borderless until `active`, which it is again while its pill is idle; muted until the pointer is on
 * it. Off, it is faint and takes no hover.
 */
export const chipClass = (active) => `ml-0.5 px-2.5 ${CHIP} ${active ? ACTIVE : IDLE_CHIP}`;

/** A chip of the colour settings, which open apart from any pill: `chipClass` without the pill's idle look. */
export const settingClass = (active) => `px-2.5 ${CHIP} ${active ? "border-border bg-foreground/15 text-foreground" : IDLE_CHIP}`;

/** An icon chip of the colour bar's strip (Reset, the settings, close): a 24px round button. */
export const iconChipClass = (active) => `ml-0.5 size-6 justify-center ${CHIP} ${active ? ACTIVE : IDLE_CHIP}`;

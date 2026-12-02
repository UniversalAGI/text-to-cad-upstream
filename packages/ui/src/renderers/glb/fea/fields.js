/**
 * The words a field is called by in Show, on the colour bar and in the field dock: the name its file gives it, but for
 * the two fields `cad solve` writes under attributes of its own, which it calls in plain words. A field result's fields
 * keep their file's names: what a result holds, and what each is called, is its writer's to say. Pure data: no
 * three.js, no React.
 */

// `cad solve`'s two fields in plain words, short enough for the panel's one width, in Show and on the colour bar.
export const FIELD_WORDS = Object.freeze({
  _von_mises: "Stress",
  _displacement: "Displacement",
});

const attributeOf = (field) => String(field.attribute || "").toLowerCase();

/** A field in plain words: a stress result's ("Stress", a component shown named for it, "Displacement[1]"); else the name the file gives it. */
export function fieldWord(field) {
  const word = FIELD_WORDS[attributeOf(field)];
  if (!word) return field.name;
  return Number.isInteger(field.component) ? `${word}[${field.component}]` : word;
}

// A vector's parts by their place in it: x, y, z (and w, a fourth).
const AXES = Object.freeze(["X", "Y", "Z", "W"]);

/** A part of a vector by its component (`fieldParts`): its axis, "X" for 0; null, the magnitude, has none. */
export const partAxis = (component) => (Number.isInteger(component) ? AXES[component] ?? String(component + 1) : null);

/** What the colour bar and the field dock title a field by: its words, and a vector's part its axis after them ("U X"). */
export function fieldTitle(field) {
  const axis = partAxis(field.component);
  return axis ? `${fieldWord({ ...field, component: null })} ${axis}` : fieldWord(field);
}

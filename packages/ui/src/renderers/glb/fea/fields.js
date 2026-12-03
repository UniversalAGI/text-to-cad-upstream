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

/**
 * A part of a field by its axis (a field result's `parts`, `readFieldResult`): "X" for 0; null, the field's magnitude
 * or its one value, has none.
 */
export const partAxis = (axis) => (Number.isInteger(axis) ? AXES[axis] ?? String(axis + 1) : null);

/**
 * What the colour bar and the field dock title a field by: its words, and a part on an axis that axis after them
 * ("U X", "WallShearStress X" for a vector the file holds as an array to an axis).
 */
export function fieldTitle(field) {
  const axis = partAxis(field.axis);
  return axis ? `${fieldWord({ ...field, component: null })} ${axis}` : fieldWord(field);
}

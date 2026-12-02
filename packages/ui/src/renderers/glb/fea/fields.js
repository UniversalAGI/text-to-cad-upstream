/**
 * The fields a result carries, by the attribute that holds them (lower-cased, as GLTFLoader names it): the word Show,
 * the colour bar and the field dropdown call each by, and the field a field result's dropdown lists it under. Pure
 * data: no three.js, no React.
 */

// The fields in plain words, short enough for the panel's one width, in Show and on the colour bar.
export const FIELD_WORDS = Object.freeze({
  _von_mises: "Stress",
  _displacement: "Displacement",
});

// The fields UniversalAGI's platform's CFD models write, by the attribute a field result holds each in ("_" and the
// field's name upper-cased, "WallShearStress_x" in "_WALLSHEARSTRESS_X"), in the order its results viewer lists them,
// each with its name there and the field it is listed under: the platform's AERO_FIELDS
// (apps/server/models/scalars/aero.py), its vectors' parts and its nested_under.
const PLATFORM_FIELDS = Object.freeze([
  ["_pressure", "Pressure", null],
  ["_cp", "Pressure Coefficient", "_pressure"],
  ["_pressure_std", "Pressure Raw MC Spread (σ)", "_pressure"],
  ["_wallshearstress", "Wall Shear Stress", null],
  ["_wallshearstress_x", "Wall Shear Stress (x)", "_wallshearstress"],
  ["_wallshearstress_y", "Wall Shear Stress (y)", "_wallshearstress"],
  ["_wallshearstress_z", "Wall Shear Stress (z)", "_wallshearstress"],
  ["_cf", "Skin Friction Coefficient", "_wallshearstress"],
  ["_wallshearstress_std", "Wall Shear Stress Raw MC Spread (σ)", "_wallshearstress"],
  ["_machnumber", "Mach Number", null],
  ["_temperature", "Temperature", null],
  ["_velocitymagnitude", "Velocity Magnitude", null],
  ["_velocityx", "Velocity X", "_velocitymagnitude"],
  ["_velocityy", "Velocity Y", "_velocitymagnitude"],
  ["_velocityz", "Velocity Z", "_velocitymagnitude"],
  ["_density", "Density", null],
].map(([attribute, word, parent], order) => [attribute, Object.freeze({ word, parent, order })]));
const PLATFORM = new Map(PLATFORM_FIELDS);

const attributeOf = (field) => String(field.attribute || "").toLowerCase();

/**
 * A field in plain words: a stress result's ("Stress", "Displacement") or the platform's ("Pressure Coefficient"),
 * a component shown named for it ("Wall Shear Stress[1]"); else the name the file gives it.
 */
export function fieldWord(field) {
  const word = FIELD_WORDS[attributeOf(field)] || PLATFORM.get(attributeOf(field))?.word;
  if (!word) return field.name;
  return Number.isInteger(field.component) ? `${word}[${field.component}]` : word;
}

/**
 * The fields as a list of groups, as UniversalAGI's platform lists them: the platform's fields first, in its order,
 * then the rest in the order given; each field the platform lists under another the fields hold under that one, its
 * label what tells it apart in the group ("x" for "Wall Shear Stress (x)", else its word):
 * `[{ field, members: [{ field, label }] }]`.
 */
export function fieldGroups(fields) {
  const rank = (field) => PLATFORM.get(attributeOf(field))?.order ?? PLATFORM.size;
  const sorted = fields.map((field, at) => ({ field, at })).sort((a, b) => rank(a.field) - rank(b.field) || a.at - b.at).map(({ field }) => field);
  const groups = new Map();
  for (const field of sorted) {
    const parent = sorted.find((entry) => attributeOf(entry) === PLATFORM.get(attributeOf(field))?.parent);
    if (!parent) { groups.set(field.attribute, { field, members: [] }); continue; }
    const head = fieldWord(parent);
    const word = fieldWord(field);
    groups.get(parent.attribute).members.push({ field, label: word.startsWith(`${head} (`) && word.endsWith(")") ? word.slice(head.length + 2, -1) : word });
  }
  return [...groups.values()];
}

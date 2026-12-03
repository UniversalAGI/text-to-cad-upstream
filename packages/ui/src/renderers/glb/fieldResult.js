/**
 * Fields stored in a GLB beside its colours, as `cad solve` writes them (`feaResult.js`) and as any writer of results
 * can: each field a float vertex attribute (`_NAME`, which GLTFLoader lower-cases), and in the mesh extras a `fields`
 * list describing each one (`attribute`, `name`, `units`, `min`, `max`, `attribute_scale`, and `no_value`, the one
 * value that stands for none, where the field has a vertex without a value) and the colour `ramp` they are drawn in.
 * What the stress results viewer and the field results viewer share: reading the fields, their values and recolouring
 * by one of them.
 *
 * A field result is a GLB whose meshes carry those, and no FEA generator (`fea/generator.js`), on one mesh or several
 * (a surface, each slice), every mesh with every field; `shown` in its extras says what its colours were painted with
 * (`attribute`, `component`: null for a value or a vector's magnitude, else the component painted; `range`). Its
 * view opens on that field and part, and a person picks any other (`readFieldResult`). Each field has its parts, what
 * of it can be drawn: a vector's magnitude and components, whether the file holds it as one attribute of several
 * values or as an array to an axis (`<name>_x`, `_y`, `_z`), which are read as one field.
 *
 * Everything is in-place on the loaded geometry: recolouring rewrites the `color` bytes (a textured result trades its
 * texture for them on its first recolouring). Each field's values are kept on the mesh once read, so any field can be
 * chosen in any order, and a request for what is already shown does nothing.
 */
import { BufferAttribute, Color, SRGBColorSpace } from "three";
import { clamp } from "@cad/core/common/numbers.js";
import { isFieldResultMesh, isRamp } from "./fea/generator.js";
import { fieldTitle } from "./fea/fields.js";

/** RGB in [0, 1] for t in [0, 1], piecewise linear between the ramp's stops (the file's `ramp`). */
export function feaRamp(t, stops) {
  const x = clamp(Number(t) || 0, 0, 1);
  for (let i = 1; i < stops.length; i += 1) {
    const [t1, c1] = stops[i];
    if (x <= t1) {
      const [t0, c0] = stops[i - 1];
      const f = t1 === t0 ? 0 : (x - t0) / (t1 - t0);
      if (f >= 1) return [...c1];
      return [c0[0] + (c1[0] - c0[0]) * f, c0[1] + (c1[1] - c0[1]) * f, c0[2] + (c1[2] - c0[2]) * f];
    }
  }
  return [...stops[stops.length - 1][1]];
}

/** The CSS gradient of the ramp, low at the start, for a colour bar. */
export function feaRampGradient(stops, direction = "to right") {
  const parts = stops.map(([t, [r, g, b]]) =>
    `rgb(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}) ${Math.round(t * 100)}%`);
  return `linear-gradient(${direction}, ${parts.join(", ")})`;
}

// Each ramp's own text, once: what a field was last drawn in names its ramp, so another map redraws it.
const rampKeys = new WeakMap();
const rampKey = (ramp) => {
  if (!rampKeys.has(ramp)) rampKeys.set(ramp, JSON.stringify(ramp));
  return rampKeys.get(ramp);
};

/**
 * 256 RGB byte triples of the ramp: one lookup per vertex instead of an interpolation. Linear, as vertex colours are
 * (glTF's `COLOR_0`, three's): the ramp's stops are the colours seen (sRGB, as its texture and the colour bar draw
 * them), so the part shows the bar's colours.
 */
function rampTable(stops) {
  const table = new Uint8Array(256 * 3);
  const linear = new Color();
  for (let i = 0; i < 256; i += 1) {
    linear.setRGB(...feaRamp(i / 255, stops), SRGBColorSpace);
    table[i * 3] = Math.round(linear.r * 255);
    table[i * 3 + 1] = Math.round(linear.g * 255);
    table[i * 3 + 2] = Math.round(linear.b * 255);
  }
  return table;
}

/** The colour ramp the writer coloured the file with (`isRamp`); `what` names the file in the error for one without. */
export function readRamp(raw, what) {
  if (!isRamp(raw)) throw new Error(`${what} has no colour ramp in its extras.`);
  return raw;
}

const named = (value) => typeof value === "string" && value !== "";

/**
 * A mesh's fields as its extras describe them, each on its geometry: `{ attribute, name, units, min, max,
 * attributeScale, noValue, component }`, `attribute` lower-cased as GLTFLoader names it, `noValue` the value that
 * stands for none (null for a field that has none), `component` null (the value, or a vector's magnitude). A field
 * not as a writer gives one, or not on the geometry, does not read: `what` names the file in the error.
 */
export function readFields(mesh, what) {
  const raw = mesh.userData?.fields;
  if (!(Array.isArray(raw) && raw.length)) throw new Error(`${what} has no fields in its extras.`);
  return raw.map((field) => {
    if (!(named(field?.attribute) && named(field.name) && typeof field.units === "string" && Number.isFinite(field.min)
      && Number.isFinite(field.max) && Number.isFinite(field.attribute_scale) && field.attribute_scale > 0
      && (field.no_value === undefined || Number.isFinite(field.no_value)))) {
      throw new Error(`${what}'s field ${field?.attribute} has no name, units, range or scale.`);
    }
    if (!mesh.geometry.getAttribute(field.attribute.toLowerCase())) {
      throw new Error(`${what}'s field ${field.attribute} is not on its geometry.`);
    }
    return { attribute: field.attribute.toLowerCase(), name: field.name, units: field.units, min: field.min, max: field.max,
      attributeScale: field.attribute_scale, noValue: field.no_value ?? null, component: null };
  });
}

const FIELD_RESULT = "The field result";

/**
 * A field's parts, what of it can be drawn, each a field of its own over its own values' range: `axis` the part's (null,
 * the field's one value or its magnitude; 0, 1, …, X, Y, …) and `component` the value it reads inside its attribute
 * (`fieldValues`). A field of one value, itself; a vector (more than one value per vertex, as many as its attribute
 * holds on the first mesh), its magnitude, then each component.
 */
function ownParts(meshes, field) {
  const size = meshes[0].geometry.getAttribute(field.attribute).itemSize;
  return [{ ...field, axis: null }, ...Array.from({ length: size < 2 ? 0 : size }, (_, component) => {
    let [min, max] = [Infinity, -Infinity];
    for (const mesh of meshes) {
      for (const value of fieldValues(mesh, { ...field, component })) {
        if (value < min) min = value;
        if (value > max) max = value;
      }
    }
    return { ...field, component, axis: component, min: min <= max ? min : 0, max: min <= max ? max : 0 };
  })];
}

// What a writer that keeps a vector as an array to an axis calls each (ParaView's `_X`, `_Magnitude`; any case): an
// axis's array, and its magnitude's.
const AXIS_ARRAY = /^(.+)_(x|y|z|magnitude)$/i;
const ARRAY_AXES = Object.freeze({ x: 0, y: 1, z: 2, magnitude: null });

/**
 * The file's fields (`readFields`), each with its `parts` (`ownParts`); a vector the file holds as an array to an axis
 * read as one field: `<name>_x`, `_y` and `_z`, two of them at least, are the parts on those axes of the field `<name>`,
 * whose magnitude is the array called `<name>` where the file holds one, else `<name>_magnitude`, else it has none (it
 * opens on its first axis). The field is listed where the first of its arrays is, called `<name>`, and is otherwise its
 * first part (by that part's attribute). A lone `<name>_x` is a field of its own.
 */
function foldFields(meshes, fields) {
  const vectors = new Map();
  for (const field of fields) {
    const [, name, suffix] = AXIS_ARRAY.exec(field.name) || [];
    if (!name) continue;
    const vector = vectors.get(name) || vectors.set(name, { axes: [null, null, null], magnitude: null }).get(name);
    const axis = ARRAY_AXES[suffix.toLowerCase()];
    if (axis === null) vector.magnitude ||= field;
    else vector.axes[axis] ||= field;
  }
  // Each array folded, by the field it is a part of.
  const into = new Map();
  for (const [name, { axes, magnitude }] of vectors) {
    if (axes.filter(Boolean).length < 2) continue;
    const whole = fields.find((field) => field.name === name) || magnitude;
    const parts = [...(whole ? [{ ...whole, name, axis: null }] : []),
      ...axes.flatMap((field, axis) => (field ? [{ ...field, name, axis }] : []))];
    const folded = { ...(whole || axes.find(Boolean)), name, parts };
    for (const part of parts) into.set(part.attribute, folded);
  }
  const listed = new Set();
  return fields.flatMap((field) => {
    const folded = into.get(field.attribute);
    if (!folded) return [{ ...field, parts: ownParts(meshes, field) }];
    if (listed.has(folded)) return [];
    listed.add(folded);
    return [folded];
  });
}

/**
 * The field of a result's `fields` and its part that read `attribute`'s values (`component`, the one inside it: null,
 * its one value or a vector's magnitude), as the file's `shown` names what it was painted with and a view saved before
 * the file's arrays were read as one field names the array chosen; where the file holds a vector both as one attribute
 * and as an array to an axis, a component of the attribute is the part on that axis. Null where no part reads them.
 */
export function partHolding(fields, attribute, component = null) {
  for (const field of fields) {
    const part = field.parts.find((each) => each.attribute === attribute && each.component === component)
      ?? (field.attribute === attribute && component !== null ? field.parts.find((each) => each.axis === component) : undefined);
    if (part) return { field, part };
  }
  return null;
}

/**
 * The field it opens on, as `shown` says the file was painted: `shown: { axis }` on it, wherever it is listed, the
 * part painted (`partHolding`), which it opens on; the field keeps its own name and range, and opens over the
 * platform's (`openingRange`), as every other does. A file that says nothing of it opens on its first field
 * (`useFieldResult.jsx`).
 */
function readShown(raw, fields) {
  if (raw === undefined) return fields;
  const held = partHolding(fields, String(raw?.attribute || "").toLowerCase(), raw?.component ?? null);
  const range = raw?.range;
  if (!held || !(Array.isArray(range) && range.length === 2 && range.every(Number.isFinite) && range[0] <= range[1])) {
    throw new Error(`${FIELD_RESULT} says it shows a field it does not hold, or no range for it.`);
  }
  return fields.map((each) => (each === held.field ? { ...each, shown: { axis: held.part.axis } } : each));
}

/**
 * The field result a loaded glTF scene root carries (`isFieldResultMesh`), or null for any other GLB:
 * `{ meshes, fields, attributes }`, its meshes in the file's order, its fields as the first mesh describes them, each
 * with its parts and a vector held as an array to an axis read as one (`foldFields`), the field painted marked with the
 * part painted (`shown`), and the attribute of every field the file lists, in its order (what its saved view is
 * written against).
 * Throws for a mesh without a field the first lists, or for a field or `shown` not as a writer gives them: the viewer
 * says so rather than show less than the file holds.
 */
export function readFieldResult(root) {
  const meshes = [];
  root?.traverse?.((object) => {
    if (isFieldResultMesh(object)) meshes.push(object);
  });
  if (!meshes.length) return null;
  const [first] = meshes;
  const arrays = readFields(first, FIELD_RESULT);
  for (const mesh of meshes.slice(1)) {
    const missing = arrays.find((field) => !mesh.geometry.getAttribute(field.attribute));
    if (missing) throw new Error(`${FIELD_RESULT}'s field ${missing.attribute.toUpperCase()} is not on its mesh ${mesh.name}.`);
  }
  return { meshes, fields: readShown(first.userData.shown, foldFields(meshes, arrays)), attributes: arrays.map((field) => field.attribute) };
}

/**
 * The vertex colours a result coloured by its ramp's texture is drawn in from here on: a texture read at one ramp
 * coordinate per vertex cannot tint a chosen face nor grey a vertex without a value, so its texture gives way to
 * colours the view writes, in every look the viewer dresses it in and in Preview's copy (`userData.cadVertexColors`,
 * core's `viewer/surfaceLook.js`), the material it wears now at once.
 */
function ownColours(mesh) {
  const color = new BufferAttribute(new Uint8Array(mesh.geometry.getAttribute("position").count * 4), 4, true);
  mesh.geometry.setAttribute("color", color);
  mesh.userData.cadVertexColors = true;
  mesh.material.map = null;
  mesh.material.vertexColors = true;
  mesh.material.needsUpdate = true;
  return color;
}

/** Each field's values once read, and what is currently drawn, kept on the mesh. */
function painted(mesh) {
  let kept = mesh.userData.__field;
  if (!kept) {
    kept = { values: {}, key: null };
    mesh.userData.__field = kept;
  }
  return kept;
}

/** A field's values, read from the geometry once: a ramp playing recolours every frame. */
function keptValues(mesh, field) {
  const kept = painted(mesh);
  const key = `${field.attribute}:${field.component}`;
  if (!kept.values[key]) kept.values[key] = fieldValues(mesh, field);
  return kept.values[key];
}

/**
 * The scalar value per vertex of a field, in its units: the attribute itself, its `component`, or a vector's
 * magnitude; NaN where the vertex holds the field's `noValue` (in any component).
 */
export function fieldValues(mesh, field) {
  const { count, itemSize: size, array } = mesh.geometry.getAttribute(field.attribute);
  const out = new Float32Array(count);
  const scale = field.attributeScale;
  const none = field.noValue;
  const component = Number.isInteger(field.component) ? field.component : null;
  for (let i = 0; i < count; i += 1) {
    let sum = 0;
    let held = true;
    for (let k = 0; k < size; k += 1) {
      const v = array[i * size + k];
      if (v === none) held = false;
      sum += v * v;
    }
    out[i] = !held ? Number.NaN : component !== null ? array[i * size + component] * scale
      : size === 1 ? array[i] * scale : Math.sqrt(sum) * scale;
  }
  return out;
}

/**
 * What Probe reads of `field` on `meshes` (`kit/tools/probe/probeReading.js`'s `ProbedField`): the field in the words
 * the colour bar calls it, its units and the bar's number format (`formatValue` over `range`, the range the bar shows);
 * on each mesh its value per vertex in its units times `valueScale` (`fieldValues`: NaN where the vertex holds none,
 * which Probe reads as no value); and `rest(mesh)`, the positions a point's place is read from: where the part is,
 * which a drawn deformation does not move.
 *
 * @param {readonly import("three").Mesh[]} meshes
 * @param {{ attribute: string, name: string, units: string, attributeScale: number, noValue: number | null,
 *   component: number | null, axis?: number | null }} field
 * @param {{ valueScale: number, rest: (mesh: import("three").Mesh) => ArrayLike<number>, range: readonly [number, number] }} reading
 * @returns {import("../kit/tools/probe/probeReading.js").ProbedField}
 */
export function probedField(meshes, field, { valueScale, rest, range }) {
  const [low, high] = range;
  return { name: fieldTitle(field), units: field.units, format: (value) => formatValue(value, low, high),
    targets: meshes.map((mesh) => ({ mesh, values: keptValues(mesh, field).map((value) => value * valueScale), rest: rest(mesh) })) };
}

/** A mesh's own positions, as the file placed them: where a field result's points are (it draws no deformation). */
export const ownPositions = (mesh) => mesh.geometry.getAttribute("position").array;

// The part drawn in no field (the platform's Geometry): a light neutral grey (sRGB 186, linear), no colour of a map.
const PLAIN = Object.freeze([125, 125, 125]);

/**
 * Draw the mesh in no field: every vertex the one plain grey, in place of a field's colours, lit and shaded as any part
 * (its scene dressed again: `restyle`). Returns true when the colours changed; false when it was already so.
 */
export function paintPlain(mesh) {
  const color = mesh.geometry.getAttribute("color") ?? ownColours(mesh);
  const kept = painted(mesh);
  if (kept.key === "plain") return false;
  for (let i = 0; i < color.count; i += 1) {
    for (let k = 0; k < 3; k += 1) color.array[i * color.itemSize + k] = PLAIN[k];
    if (color.itemSize > 3) color.array[i * color.itemSize + 3] = 255;
  }
  color.needsUpdate = true;
  kept.key = "plain";
  // The plain part is shaded as any part is: no data to read against a bar.
  mesh.userData.cadDataColors = false;
  return true;
}

/** A per-vertex index a writer stores as a float attribute (`_face`, `_part`), or null where the mesh has none. */
export function vertexIndex(mesh, name) {
  return mesh.geometry.getAttribute(name)?.array ?? null;
}

// What a chosen face is tinted toward: no colour of the ramp, two thirds of the way, so a chosen face
// reads at the ramp's blue end and its red end alike while its stress still shows through.
const HIGHLIGHT = Object.freeze([255, 64, 242]);
const HIGHLIGHT_BLEND = 0.68;
// A chosen joint also tints the two parts it joins, lightly: the interface faces sit hidden between them.
const SOFT_BLEND = 0.3;
// A vertex without a value: a neutral grey (sRGB 128, linear), no colour of the ramp.
const NO_VALUE_GREY = Object.freeze([55, 55, 55]);

/**
 * Rewrite the mesh's vertex colours from one field over `range` (`[low, high]`, the field's own `[min, max]` unless
 * another is given: a load's, or one a person typed, `shownRange`; a value past an end takes that end's colour; a
 * vertex without a value is grey), with the vertices of the faces in `highlight` (indices into the result's `faces`,
 * by `_face`) and of the parts in `parts` (indices into its `parts`, by `_part`) tinted, and the parts in `softParts`
 * tinted lightly (a joint's two parts; its interface faces keep the full tint). `valueScale`, for a load other than
 * the solved one: the values are drawn at that many times their own (while a load ramp plays they climb toward the
 * range).
 * Returns true when the colours changed; false when that field, range, ramp and tint were already shown.
 */
export function recolorByField(mesh, field, ramp, highlight = null, parts = null, softParts = null,
  { valueScale = 1, range = [field.min, field.max] } = {}) {
  const color = mesh.geometry.getAttribute("color") ?? ownColours(mesh);
  const values = keptValues(mesh, field);
  const kept = painted(mesh);
  const faces = vertexIndex(mesh, "_face");
  const tinted = highlight?.length ? new Set(highlight) : null;
  const partOf = vertexIndex(mesh, "_part");
  const tintedParts = partOf && parts?.length ? new Set(parts) : null;
  const lightParts = partOf && softParts?.length ? new Set(softParts) : null;
  const sorted = (set) => (set ? [...set].sort((a, b) => a - b).join(",") : "");
  const [low, high] = range;
  const key = `${field.attribute}:${field.component}@${low}..${high}x${valueScale}|${sorted(tinted)}|${sorted(tintedParts)}|${sorted(lightParts)}|${rampKey(ramp)}`;
  if (kept.key === key) {
    return false;
  }
  const table = rampTable(ramp);
  const span = high - low;
  const stride = color.itemSize;
  const bytes = color.array;
  for (let i = 0; i < values.length; i += 1) {
    const value = values[i];
    const t = span > 0 ? clamp((value * valueScale - low) / span, 0, 1) : 0;
    const entry = Math.round(t * 255) * 3;
    const base = i * stride;
    const tint = (tinted !== null && tinted.has(Math.round(faces[i]))) || (tintedParts !== null && tintedParts.has(Math.round(partOf[i])));
    const blend = tint ? HIGHLIGHT_BLEND : lightParts !== null && lightParts.has(Math.round(partOf[i])) ? SOFT_BLEND : 0;
    for (let k = 0; k < 3; k += 1) {
      const own = Number.isNaN(value) ? NO_VALUE_GREY[k] : table[entry + k];
      bytes[base + k] = blend ? Math.round(own + (HIGHLIGHT[k] - own) * blend) : own;
    }
    if (stride > 3) bytes[base + 3] = 255;
  }
  color.needsUpdate = true;
  kept.key = key;
  // A field's colours are data read against its colour bar: drawn as written (core's `surfaceLook.js`).
  mesh.userData.cadDataColors = true;
  return true;
}

// The share of a field's values below the low end of the range it opens over, and below its high end: UniversalAGI's
// platform's defaults (`computeFieldStats` in its `lib/colormap.ts`), so the few highest and lowest values (a stagnation
// point, a sharp edge) do not wash out the rest.
export const LOW_PERCENTILE = 0.02;
export const HIGH_PERCENTILE = 0.95;
// The platform's histogram: its bins, so the ends are those it finds.
const PERCENTILE_BINS = 1024;

/**
 * The range a field opens over, by the platform's rule: from the value `low` of `values` lie below (`LOW_PERCENTILE`) to
 * the one `high` lie below (`HIGH_PERCENTILE`), read off a histogram of 1024 bins over the values' own extent, as the
 * platform reads it. A value not held (NaN) is not counted. `[min, max]` where every value is one; null where none is
 * held.
 */
export function percentileRange(values, low, high) {
  let [min, max, count] = [Infinity, -Infinity, 0];
  for (const value of values) {
    if (value !== value) continue;
    if (value < min) min = value;
    if (value > max) max = value;
    count += 1;
  }
  if (!count) return null;
  const span = max - min;
  if (span === 0) return [min, max];
  const bins = new Uint32Array(PERCENTILE_BINS);
  const scale = (PERCENTILE_BINS - 1) / span;
  for (const value of values) {
    if (value === value) bins[Math.min(Math.max(Math.floor((value - min) * scale), 0), PERCENTILE_BINS - 1)] += 1;
  }
  const [lowTarget, highTarget] = [Math.floor(count * low), Math.ceil(count * high)];
  let [seen, from, to] = [0, null, max];
  for (let bin = 0; bin < PERCENTILE_BINS; bin += 1) {
    seen += bins[bin];
    if (from === null && seen >= lowTarget) from = min + (bin / PERCENTILE_BINS) * span;
    if (seen >= highTarget) { to = min + ((bin + 1) / PERCENTILE_BINS) * span; break; }
  }
  return [from ?? min, to];
}

/** The range a field result's `field` opens over: `percentileRange` of its values on every mesh that holds it. */
export function openingRange(meshes, field) {
  const parts = meshes.map((mesh) => fieldValues(mesh, field));
  const values = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
  parts.reduce((at, part) => (values.set(part, at), at + part.length), 0);
  return percentileRange(values, LOW_PERCENTILE, HIGH_PERCENTILE);
}

/**
 * The range a field is drawn over and its colour bar reads: the one set on the bar for it (`ranges`, by attribute, as
 * the file's view keeps them: two finite numbers, the low one below; typed, dragged or Reset) where there is one, else
 * the one it opens over (`rest`: a field result's `percentileRange`; null, the field's own). `scale` times its values (a
 * load's). `{ range: [low, high], data, extent }`: `data` the field's own range, `extent` what the bar spans, the
 * field's own range and the range drawn together.
 */
export function shownRange(field, ranges, scale, rest) {
  const data = [field.min * scale, field.max * scale];
  const set = ranges?.[rangeKey(field)];
  const range = Array.isArray(set) && set.length === 2 && set.every(Number.isFinite) && set[0] < set[1] ? [set[0], set[1]]
    : rest && rest[0] < rest[1] ? [rest[0], rest[1]] : data;
  return { range, data, extent: [Math.min(data[0], range[0]), Math.max(data[1], range[1])] };
}

/** `ranges` with `range` set for `field`. */
export function withRange(ranges, field, range) {
  const next = ranges && typeof ranges === "object" && !Array.isArray(ranges) ? { ...ranges } : {};
  next[rangeKey(field)] = range;
  return next;
}

/**
 * What a field's part is kept by in a saved view's ranges: the attribute it reads, and the component where it reads one
 * of several ("_u:0"); a part the file holds as an array of its own, that array's attribute ("_wallshearstress_x").
 */
export const rangeKey = (field) => (Number.isInteger(field.component) ? `${field.attribute}:${field.component}` : field.attribute);

/** Whether a log scale can draw `[low, high]`: both ends above zero, the low one below the high one. */
export const logScaleFits = ([low, high]) => low > 0 && high > low;

/**
 * Where `value` stands along `[low, high]`, 0 to 1 and held there: by its logarithm on a "log" scale that fits the range
 * (a value at or below zero at the low end), else in proportion; a range of one value puts every value at 0.
 */
export function alongRange(value, [low, high], scale = "linear") {
  if (scale === "log" && logScaleFits([low, high])) {
    return value > 0 ? clamp((Math.log(value) - Math.log(low)) / (Math.log(high) - Math.log(low)), 0, 1) : 0;
  }
  return high > low ? clamp((value - low) / (high - low), 0, 1) : 0;
}

/** The value at `t` (0 to 1) along `[low, high]`: `alongRange` turned round. */
export function valueAlong(t, [low, high], scale = "linear") {
  const at = clamp(t, 0, 1);
  if (scale === "log" && logScaleFits([low, high])) return Math.exp(Math.log(low) + at * (Math.log(high) - Math.log(low)));
  return low + at * (high - low);
}

/**
 * `range` with one end (`end` 0, the low; 1, the high) set to `value`; null where the low end would not be below the
 * high one.
 */
export function rangeWithEnd(range, end, value) {
  const next = end === 0 ? [value, range[1]] : [range[0], value];
  return Number.isFinite(value) && next[0] < next[1] ? next : null;
}

/**
 * A value of a range `[low, high]` as the viewer writes every number of a field (the colour bar's ends, a typed end, a
 * probe's reading), by UniversalAGI's platform's rule (its colour bar's `formatTickValue`): as many decimals as tell
 * the range's ends apart, from its span (`2 - floor(log10(span))`: -270.46 to 388.12 reads "-270" and "388", -2.4 to
 * 0.341 "-2.400" and "0.341"); in exponent form where the range is past a million or under a ten-thousandth; a range
 * of one value as the value is. The minus is the real one.
 */
export function formatValue(value, low, high) {
  const v = Number(value);
  const span = high - low;
  const magnitude = Math.max(Math.abs(low), Math.abs(high));
  const text = !(span > 0) ? String(v)
    : magnitude >= 1e6 || magnitude < 1e-4
      ? v.toExponential(Math.max(2, Math.min(16, Math.ceil(Math.log10(magnitude) - Math.log10(span)) + 2)))
      : v.toFixed(Math.max(0, Math.min(20, 2 - Math.floor(Math.log10(span)))));
  return text.replaceAll("-", "\u2212");
}

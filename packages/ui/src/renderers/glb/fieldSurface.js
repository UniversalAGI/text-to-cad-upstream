/**
 * How a field result's field is drawn on its surface, in one of two views (`SURFACE_VIEWS`):
 *
 * - "As computed": each vertex the value the file stores there. A CFD export stores one value per cell, copied to the
 *   three corners of its triangle, so the part shows one colour per triangle, the solver's own cells.
 * - "Smooth": each corner the area-weighted mean of the values of the triangles that meet at its place (corners welded
 *   by position, `WELD_TOLERANCE`), counting only triangles that face within `CREASE_DEGREES` of its own, so no value
 *   crosses a sharp edge (a trailing edge, a block's corner) and none passes from one mesh (a layer, a slice) to
 *   another, or from one `_part` to another. Read once per field and kept on the mesh.
 *
 * Either way the colour is looked up from the value at each pixel, never blended between vertex colours: every vertex
 * carries its value, normalised to the field's own range, as its texture coordinate (`uv`), and the material samples a
 * small ramp texture of the colour scheme (`rampTexture`); on a log scale, its logarithm normalised to the logarithms of
 * the field's range. The bar's two ends are that texture's transform (its
 * `offset` and `repeat`, uniforms of the shader), so a handle dragged changes two numbers and rewrites no vertex; a
 * value past an end samples the texture's clamped edge, the end's colour, as the bar draws it; a vertex without a value
 * samples the texture's grey row. Core's `surfaceLook.js` draws a mesh marked `userData.cadDataRamp` unlit with that
 * texture as its map.
 */
import { BufferAttribute, ClampToEdgeWrapping, DataTexture, LinearFilter, RGBAFormat, SRGBColorSpace } from "three";
import { feaRamp, fieldValues, logScaleFits } from "./fieldResult.js";

/** The two views, the first the one a result opens in (`DEFAULT_SURFACE_VIEW`). */
export const SURFACE_VIEWS = Object.freeze(["smooth", "computed"]);
/** The view a result opens in, the one place it is set. */
export const DEFAULT_SURFACE_VIEW = "smooth";
/** `id` where it is a view, else the one a result opens in. */
export const surfaceView = (id) => (SURFACE_VIEWS.includes(id) ? id : DEFAULT_SURFACE_VIEW);

/**
 * Two triangles meeting at a place share their values in the smooth view only while their faces turn by less than this
 * (degrees). A wing's trailing edge, a block's corner and a fin's root turn by far more; the facets of a curved surface
 * on a result mesh turn by far less.
 */
export const CREASE_DEGREES = 60;
/** Corners closer than this share of the mesh's diagonal are one place (a file's copies of a point are exact). */
const WELD_TOLERANCE = 1e-6;

// The ramp texture: this many texels across, sampled linearly, so a value between two stops reads as the ramp does
// between them; a second row, grey (sRGB 128), for a vertex without a value.
const RAMP_TEXELS = 256;
const NO_VALUE_GREY = 128;

/** Each mesh's own kept values: the smooth values per field, and what its `uv` holds now. */
function kept(mesh) {
  mesh.userData.__fieldSurface ||= { smooth: {}, written: null };
  return mesh.userData.__fieldSurface;
}

/** The vertex indices of triangle `t`'s corners (an indexed mesh's, else three in a row). */
const cornerOf = (index) => (index ? (t, k) => index[t * 3 + k] : (t, k) => t * 3 + k);

/**
 * Smooth values of `values` (one per vertex of `mesh`, NaN where none): each corner the area-weighted mean of the values
 * at the corners welded to it of triangles facing within `creaseDegrees` of its own triangle, and of its own `_part`
 * where the mesh has one. A value not held (NaN) counts for nothing; a corner with no held value about it stays NaN. A
 * vertex shared by several triangles (an indexed mesh) takes the area-weighted mean of its corners. Pure: returns a new
 * Float32Array.
 */
export function smoothValues(mesh, values, { creaseDegrees = CREASE_DEGREES, tolerance = WELD_TOLERANCE } = {}) {
  const geometry = mesh.geometry;
  const position = geometry.getAttribute("position").array;
  const index = geometry.index?.array ?? null;
  const partOf = geometry.getAttribute("_part")?.array ?? null;
  const vertexCount = position.length / 3;
  const triangles = index ? index.length / 3 : vertexCount / 3;
  const corner = cornerOf(index);

  // Each triangle's unit normal and area.
  const normal = new Float32Array(triangles * 3);
  const area = new Float32Array(triangles);
  for (let t = 0; t < triangles; t += 1) {
    const [a, b, c] = [corner(t, 0) * 3, corner(t, 1) * 3, corner(t, 2) * 3];
    const ux = position[b] - position[a], uy = position[b + 1] - position[a + 1], uz = position[b + 2] - position[a + 2];
    const vx = position[c] - position[a], vy = position[c + 1] - position[a + 1], vz = position[c + 2] - position[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz);
    area[t] = length / 2;
    if (length > 0) [normal[t * 3], normal[t * 3 + 1], normal[t * 3 + 2]] = [nx / length, ny / length, nz / length];
  }

  // Weld: each vertex's place, its position rounded to the tolerance; vertices sorted by place, so the corners at one
  // place lie together.
  geometry.computeBoundingBox();
  const size = geometry.boundingBox.getSize(new (geometry.boundingBox.min.constructor)());
  const step = Math.max(Math.hypot(size.x, size.y, size.z) * tolerance, Number.MIN_VALUE);
  const place = new Float64Array(vertexCount * 3);
  for (let i = 0; i < vertexCount * 3; i += 1) place[i] = Math.round(position[i] / step);
  const order = new Uint32Array(vertexCount);
  for (let i = 0; i < vertexCount; i += 1) order[i] = i;
  order.sort((a, b) => place[a * 3] - place[b * 3] || place[a * 3 + 1] - place[b * 3 + 1] || place[a * 3 + 2] - place[b * 3 + 2]);
  const samePlace = (a, b) => place[a * 3] === place[b * 3] && place[a * 3 + 1] === place[b * 3 + 1] && place[a * 3 + 2] === place[b * 3 + 2];

  // The corners of each vertex: the triangles that use it.
  const uses = new Uint32Array(vertexCount + 1);
  for (let t = 0; t < triangles; t += 1) for (let k = 0; k < 3; k += 1) uses[corner(t, k) + 1] += 1;
  for (let i = 0; i < vertexCount; i += 1) uses[i + 1] += uses[i];
  const filled = uses.slice(0, vertexCount);
  const usedBy = new Uint32Array(triangles * 3);
  for (let t = 0; t < triangles; t += 1) for (let k = 0; k < 3; k += 1) usedBy[filled[corner(t, k)]++] = t;

  const cosine = Math.cos((creaseDegrees * Math.PI) / 180);
  const out = new Float32Array(vertexCount);
  let from = 0;
  while (from < vertexCount) {
    let to = from + 1;
    while (to < vertexCount && samePlace(order[from], order[to])) to += 1;
    // Every vertex at this place: each of its corners averages the corners about it within the crease.
    for (let a = from; a < to; a += 1) {
      const vertex = order[a];
      let [own, ownWeight] = [0, 0];
      for (let u = uses[vertex]; u < uses[vertex + 1]; u += 1) {
        const t = usedBy[u];
        let [sum, weight] = [0, 0];
        for (let b = from; b < to; b += 1) {
          const other = order[b];
          const value = values[other];
          if (value !== value) continue;
          if (partOf && Math.round(partOf[other]) !== Math.round(partOf[vertex])) continue;
          for (let w = uses[other]; w < uses[other + 1]; w += 1) {
            const s = usedBy[w];
            const facing = normal[t * 3] * normal[s * 3] + normal[t * 3 + 1] * normal[s * 3 + 1] + normal[t * 3 + 2] * normal[s * 3 + 2];
            if (s !== t && facing < cosine) continue;
            sum += area[s] * value;
            weight += area[s];
          }
        }
        // A corner of a triangle with no area still reads its own value.
        const mean = weight > 0 ? sum / weight : values[vertex];
        if (mean === mean) { own += mean * Math.max(area[t], Number.MIN_VALUE); ownWeight += Math.max(area[t], Number.MIN_VALUE); }
      }
      out[vertex] = ownWeight > 0 ? own / ownWeight : values[vertex];
    }
    from = to;
  }
  return out;
}

/** The values a mesh draws `field` with in `view`: as stored, or smooth (computed once per field and kept). */
function surfaceValues(mesh, field, view) {
  if (view !== "smooth") return fieldValues(mesh, field);
  const store = kept(mesh).smooth;
  const key = `${field.attribute}:${field.component}`;
  store[key] ||= smoothValues(mesh, fieldValues(mesh, field));
  return store[key];
}

/**
 * The ramp texture of `ramp` (the colour scheme's stops, sRGB): `RAMP_TEXELS` across, sampled linearly and clamped at
 * its edges; its second row grey, for a vertex without a value.
 */
export function rampTexture(ramp) {
  const data = new Uint8Array(RAMP_TEXELS * 2 * 4);
  for (let i = 0; i < RAMP_TEXELS; i += 1) {
    const rgb = feaRamp(i / (RAMP_TEXELS - 1), ramp);
    for (let k = 0; k < 3; k += 1) data[i * 4 + k] = Math.round(rgb[k] * 255);
    data[i * 4 + 3] = 255;
    data.set([NO_VALUE_GREY, NO_VALUE_GREY, NO_VALUE_GREY, 255], (RAMP_TEXELS + i) * 4);
  }
  const texture = new DataTexture(data, RAMP_TEXELS, 2, RGBAFormat);
  texture.colorSpace = SRGBColorSpace;
  texture.magFilter = texture.minFilter = LinearFilter;
  texture.wrapS = texture.wrapT = ClampToEdgeWrapping;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Write `values` (one per vertex, NaN where none) into the mesh's `uv`, normalised to `[min, max]` (the field's own
 * range; on a `log` scale, their logarithms): x the value's place in that range, y the ramp's row, or the grey row for
 * no value.
 */
function writeCoordinates(mesh, values, [min, max], log) {
  const count = values.length;
  let uv = mesh.geometry.getAttribute("uv");
  if (!uv || uv.itemSize !== 2 || uv.count !== count || !(uv.array instanceof Float32Array)) {
    uv = new BufferAttribute(new Float32Array(count * 2), 2);
    mesh.geometry.setAttribute("uv", uv);
  }
  const along = log ? (value) => (value > 0 ? Math.log(value) : Math.log(min)) : (value) => value;
  const [from, span] = [along(min), along(max) - along(min)];
  for (let i = 0; i < count; i += 1) {
    const value = values[i];
    const held = value === value;
    uv.array[i * 2] = held && span > 0 ? (along(value) - from) / span : 0;
    uv.array[i * 2 + 1] = held ? 0.25 : 0.75;
  }
  uv.needsUpdate = true;
}

/**
 * The texture transform that draws `[low, high]` across the ramp, for coordinates normalised to `[min, max]`: `low`
 * at the first texel's centre, `high` at the last's.
 */
export function rampTransform([min, max], [low, high]) {
  const width = high - low;
  const across = (RAMP_TEXELS - 1) / RAMP_TEXELS;
  if (!(width > 0)) return { repeat: 0, offset: 0.5 / RAMP_TEXELS };
  return { repeat: (across * (max - min)) / width, offset: (0.5 + ((RAMP_TEXELS - 1) * (min - low)) / width) / RAMP_TEXELS };
}

/**
 * Draw `field` on every mesh of `meshes` in `view`, over `range` (`[low, high]`), in `texture` (`rampTexture` of the
 * scheme), on a linear or a log `scale` (log where the field's range and `range` are both above zero,
 * `logScaleFits`; else linear): each mesh's `uv` rewritten only when the field, the view or the scale changed, the bar's
 * ends only the texture's transform. Marks each mesh `cadDataRamp` (`surfaceLook.js` draws it unlit in that texture)
 * and puts the texture on the material it wears now. Returns true when the scene must be dressed again (a mesh was not
 * yet drawn this way).
 */
export function drawField(meshes, field, view, range, texture, scale = "linear") {
  const log = scale === "log" && logScaleFits([field.min, field.max]) && logScaleFits(range);
  let dress = false;
  for (const mesh of meshes) {
    const own = kept(mesh);
    const written = `${field.attribute}:${field.component}:${view}:${log ? "log" : "linear"}`;
    if (own.written !== written) {
      writeCoordinates(mesh, surfaceValues(mesh, field, view), [field.min, field.max], log);
      own.written = written;
    }
    if (mesh.userData.cadDataRamp !== texture || mesh.userData.cadDataColors !== true) dress = true;
    mesh.userData.cadDataRamp = texture;
    mesh.userData.cadDataColors = true;
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      if (material?.isMeshBasicMaterial && material.map !== texture) { material.map = texture; material.needsUpdate = true; }
    }
  }
  const { repeat, offset } = log ? rampTransform([field.min, field.max].map(Math.log), range.map(Math.log))
    : rampTransform([field.min, field.max], range);
  texture.repeat.set(repeat, 1);
  texture.offset.set(offset, 0);
  return dress;
}

/** No field drawn on these meshes any more (Geometry): their ramp let go, so the scene dresses them lit and plain. */
export function releaseField(meshes) {
  for (const mesh of meshes) {
    delete mesh.userData.cadDataRamp;
    mesh.userData.cadDataColors = false;
    kept(mesh).written = null;
  }
}

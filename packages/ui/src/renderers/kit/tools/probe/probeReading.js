import { Raycaster, Vector3 } from "three";
import { formatEntityMeasurement } from "@cad/core/lib/viewer/measurement.js";

// Probe on a scene drawn in colour by a field: the field's value at the point under the pointer, read
// as a results viewer's probe reads one — interpolated across the triangle hit, by the point's
// barycentric weights on the triangle's three corners — and where that point is in the file's own
// coordinates and unit (the scene's `units`, as Measure reads them), not where the view draws it.

/**
 * What a surface hands the probe for the field it draws: the field's name in plain words, its units and the
 * surface's own number format (`format`, the colour bar's, so a reading and the bar's ends read alike), and each
 * mesh it is drawn on, with its value per vertex (NaN where the file holds none) and the positions a point's
 * coordinates are read from (the mesh's own, as the file placed them before any drawn deformation; three a vertex),
 * both in the mesh's own frame.
 * @typedef {{ name: string, units: string, format: (value: number) => string,
 *   targets: readonly { mesh: import("three").Mesh, values: ArrayLike<number>, rest: ArrayLike<number> }[] }} ProbedField
 */

/**
 * Where a reading was taken on the part: the mesh, its triangle's three vertex indices and the point's barycentric
 * weights on them. Any field the surface draws on that mesh reads there (`valueAt`).
 * @typedef {{ mesh: import("three").Mesh, corners: readonly number[], weights: readonly number[] }} ProbePlace
 */

/**
 * A reading: its `place` on the part, the field's `value` there (null where a corner of its triangle holds none),
 * `at` the point in the file's coordinates and unit, and `point` where the view draws it (world), where its marker
 * stands.
 * @typedef {{ place: ProbePlace, point: number[], value: number | null, at: number[] }} ProbeReading
 */

/**
 * `values` at a point of the triangle `corners`, by its barycentric `weights`: component `component` of `size` a vertex.
 * null where a corner holds no value, so a point beside a vertex without one never reads a blend of it.
 *
 * @param {ArrayLike<number>} values
 * @param {readonly number[]} corners  The triangle's three vertex indices.
 * @param {readonly number[]} weights  The point's weights on them, summing to 1.
 * @param {number} size  Components a vertex.
 * @param {number} component
 * @returns {number | null}
 */
export function interpolate(values, corners, weights, size, component) {
  let sum = 0;
  for (let corner = 0; corner < 3; corner += 1) {
    const value = values[corners[corner] * size + component];
    if (!Number.isFinite(value)) return null;
    sum += weights[corner] * value;
  }
  return sum;
}

const raycaster = new Raycaster();

/**
 * The reading under a world-space ray: on the first triangle of the field's meshes it meets that shows and that the
 * view's Clip keeps (`clipPlanes`, world-space planes whose negative side is cut away); null over nothing.
 *
 * @param {ProbedField} field
 * @param {import("three").Ray} ray
 * @param {readonly import("three").Plane[]} clipPlanes
 * @param {import("@cad/core/lib/viewer/sceneUnits.js").SceneUnits} units
 * @returns {ProbeReading | null}
 */
export function probeAt(field, ray, clipPlanes, units) {
  raycaster.ray.copy(ray);
  const hit = raycaster.intersectObjects(field.targets.map(target => target.mesh), false)
    .find(candidate => candidate.object.visible && clipPlanes.every(plane => plane.distanceToPoint(candidate.point) >= 0));
  if (!hit?.face || !hit.barycoord) return null;
  const place = { mesh: hit.object, corners: [hit.face.a, hit.face.b, hit.face.c], weights: hit.barycoord.toArray() };
  const target = field.targets.find(each => each.mesh === hit.object);
  const local = new Vector3(...[0, 1, 2].map(axis => interpolate(target.rest, place.corners, place.weights, 3, axis)));
  const at = local.applyMatrix4(hit.object.matrixWorld).toArray().map(value => value * units.perWorld);
  return { place, point: hit.point.toArray(), value: valueAt(field, place), at };
}

/**
 * The value `field` holds at `place`, interpolated as a probe reads it; null where a corner holds none or the field is
 * not drawn on that mesh. A pin taken in one field reads any other field the surface shows there.
 *
 * @param {ProbedField} field
 * @param {ProbePlace} place
 * @returns {number | null}
 */
export function valueAt(field, place) {
  const target = field.targets.find(each => each.mesh === place.mesh);
  return target ? interpolate(target.values, place.corners, place.weights, 1, 0) : null;
}

/**
 * A value with its units in the surface's format ("12.4 MPa"); `noValue` (the locale's "no value") where the file holds
 * none there.
 *
 * @param {{ units: string, format: (value: number) => string }} field
 * @param {number | null} value
 * @param {string} noValue
 */
export function amountText(field, value, noValue) {
  return value === null ? noValue : [field.format(value), field.units].filter(Boolean).join(" ");
}

/** A reading's value in words: the field, then its amount ("Stress 12.35 MPa"). */
export const valueText = (field, value, noValue) => `${field.name} ${amountText(field, value, noValue)}`;

/** A reading's place in the file's coordinates, as Measure reads a vertex's ("X 0.1000  Y -0.0050  Z 0.0050 m"). */
export const positionText = (reading, units) => formatEntityMeasurement({ point: reading.at, unit: units.unit });

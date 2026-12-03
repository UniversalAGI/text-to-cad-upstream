/**
 * The colour maps a field result can be drawn in, as UniversalAGI's reservoir viewer draws its fields (its
 * `apps/reservoir/lib/colormap.ts`): viridis, coolwarm, jet and seismic, in the order its colour settings list them, each
 * drawn either way round (`reversed`); jet, the one a result opens in. Each is a ramp as a results file gives one
 * (`[[position, [r, g, b]], ...]`, `fieldResult.js`): the viewer's stops, evenly spaced. A value below the range drawn
 * takes the first stop's colour, one above it the last's. Pure data.
 */

const evenly = (stops) => Object.freeze(stops.map((rgb, at) => Object.freeze([at / (stops.length - 1), Object.freeze(rgb)])));

const VIRIDIS = [[0.267, 0.004, 0.329], [0.282, 0.14, 0.458], [0.253, 0.265, 0.53], [0.206, 0.372, 0.553], [0.163, 0.471, 0.558],
  [0.128, 0.567, 0.551], [0.134, 0.658, 0.517], [0.267, 0.749, 0.441], [0.478, 0.821, 0.318], [0.741, 0.873, 0.15], [0.993, 0.906, 0.144]];
const COOLWARM = [[0.23, 0.299, 0.754], [0.552, 0.69, 0.996], [0.865, 0.865, 0.865], [0.957, 0.604, 0.482], [0.706, 0.016, 0.15]];
const JET = [[0, 0, 0.5], [0, 0, 1], [0, 1, 1], [1, 1, 0], [1, 0, 0], [0.5, 0, 0]];
const SEISMIC = [[0, 0, 0.3], [0, 0, 0.85], [0.6, 0.6, 1], [1, 1, 1], [1, 0.6, 0.6], [0.85, 0, 0], [0.3, 0, 0]];

/** The maps by id, in the reservoir viewer's order: `{ id, label, ramp, reversedRamp }`, the label its name as the settings write it. */
export const COLOUR_MAPS = Object.freeze([
  ["viridis", "Viridis", VIRIDIS], ["coolwarm", "Coolwarm", COOLWARM], ["jet", "Jet", JET], ["seismic", "Seismic", SEISMIC],
].map(([id, label, stops]) => Object.freeze({ id, label, ramp: evenly(stops), reversedRamp: evenly([...stops].reverse()) })));

/** The map a result opens in. */
const DEFAULT_COLOUR_MAP = "jet";

// A view saved before the maps were drawn either way round named a reversed map with "-r" ("jet-r").
const REVERSED_ID = /^(.*)-r$/;

/**
 * The map a saved view names (`id`) and whether it is drawn reversed (`reversed`, or the "-r" a view saved before named
 * it with): `{ map, reversed, ramp }`, the ramp drawn; an id it does not know is the one a result opens in.
 */
export function colourMap(id, reversed = false) {
  const old = REVERSED_ID.exec(String(id || ""));
  const map = COLOUR_MAPS.find((each) => each.id === (old ? old[1] : id)) || COLOUR_MAPS.find((each) => each.id === DEFAULT_COLOUR_MAP);
  const flipped = Boolean(reversed) || Boolean(old);
  return { map, reversed: flipped, ramp: flipped ? map.reversedRamp : map.ramp };
}

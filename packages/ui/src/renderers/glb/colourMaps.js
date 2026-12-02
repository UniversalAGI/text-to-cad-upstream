/**
 * The colour maps a field result can be drawn in, as UniversalAGI's platform draws its results (its
 * `apps/platform/lib/colormap.ts`): Jet, Seismic and Viridis, each also reversed (its stops in the other order, named
 * with a `*`), in the order its colour-scheme picker lists them; Jet first, the one a result opens in. Each is a ramp
 * as a results file gives one (`[[position, [r, g, b]], ...]`, `fieldResult.js`): the platform's stops, evenly
 * spaced. A value below the range drawn takes the first stop's colour, one above it the last's. Pure data.
 */

const evenly = (stops) => Object.freeze(stops.map((rgb, at) => Object.freeze([at / (stops.length - 1), Object.freeze(rgb)])));

const JET = [[0, 0, 0.5], [0, 0, 1], [0, 1, 1], [1, 1, 0], [1, 0, 0], [0.5, 0, 0]];
const SEISMIC = [[0, 0, 0.3], [0, 0, 1], [1, 1, 1], [1, 0, 0], [0.5, 0, 0]];
const VIRIDIS = [[0.267, 0.004, 0.329], [0.282, 0.14, 0.458], [0.253, 0.265, 0.53], [0.206, 0.372, 0.553], [0.163, 0.471, 0.558],
  [0.128, 0.567, 0.551], [0.134, 0.658, 0.517], [0.267, 0.749, 0.441], [0.478, 0.821, 0.318], [0.741, 0.873, 0.15], [0.993, 0.906, 0.144]];

/** The maps by id, in the platform's order: `{ id, label, ramp }`. */
export const COLOUR_MAPS = Object.freeze([
  ["jet", "Jet", JET], ["jet-r", "Jet*", [...JET].reverse()],
  ["seismic", "Seismic", SEISMIC], ["seismic-r", "Seismic*", [...SEISMIC].reverse()],
  ["viridis", "Viridis", VIRIDIS], ["viridis-r", "Viridis*", [...VIRIDIS].reverse()],
].map(([id, label, stops]) => Object.freeze({ id, label, ramp: evenly(stops) })));

/** The map a result opens in. */
export const DEFAULT_COLOUR_MAP = "jet";

/** The map `id` names, else the one a result opens in. */
export const colourMap = (id) => COLOUR_MAPS.find((map) => map.id === id) || COLOUR_MAPS.find((map) => map.id === DEFAULT_COLOUR_MAP);

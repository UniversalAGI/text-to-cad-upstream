import {
  CAD_EDGE_CLASS_IDS,
  normalizeDisplayEdgeSettings
} from "./displaySettings.js";
import { GRID_LINE_DEFAULTS } from "../lib/viewer/stageGrid.js";
import { SCENE_COLORS } from "../lib/viewportTheme.js";

// Full widths in drawing-buffer (device) pixels. Both the instanced CAD pass
// and LineMaterial use the same values and analytic antialiasing feather.
const WIDTHS = Object.freeze({ feature: 1, tangent: 0.65, seam: 0.8, degenerate: 0 });
// Model ink is appearance-independent; only the canvas and guides adapt. A fillet's boundary is a
// tangent edge, so tangent ink stays darker than a shaded wall on either canvas, or the outline of
// a rounded part reads as a pale line. The engine's look (`render/look.py`) says the same ink.
const PALETTE = Object.freeze({ feature: "#253443", tangent: "#3d4b59", seam: "#495b6c", degenerate: "#3d4b59" });

export function resolveCadEdgeSettings(value = null) {
  const customColor = value?.color && value.color !== PALETTE.feature ? value.color : null;
  return {
    ...normalizeDisplayEdgeSettings(value),
    color: value?.color || PALETTE.feature,
    opacity: 1,
    thickness: WIDTHS.feature,
    classes: Object.fromEntries(CAD_EDGE_CLASS_IDS.map((classId) => [classId, {
      color: value?.classes?.[classId]?.color || customColor || PALETTE[classId],
      opacity: 1,
      thickness: WIDTHS[classId]
    }])),
    highlightColor: SCENE_COLORS.hover,
    // A picked edge, and a picked face's outline: the highlight's blue, deep enough to read as a
    // line on the model's light surfaces, which the fill's pale blue barely did; at 3 pixels, a line, not a band.
    highlightEdgeColor: SCENE_COLORS.selectedEdge,
    highlightOpacity: 1,
    highlightThickness: 3,
    silhouetteScale: 0.004,
    ...(value?.visibility ? { depthTest: value.visibility !== "all" } :
      typeof value?.depthTest === "boolean" ? { depthTest: value.depthTest } : {})
  };
}

// The grid in its scheme's neutral inks. An explicit colour other than the scheme's own is every
// line's, the minors' too; the origin's dot keeps the scheme's ink.
export function resolveCadGridSettings(value = null, { colorMode = "light" } = {}) {
  const inks = GRID_LINE_DEFAULTS[colorMode === "dark" ? "dark" : "light"];
  const customColor = value?.color && value.color !== inks.color ? value.color : null;
  return {
    enabled: value?.enabled === true,
    color: customColor ?? inks.color,
    minorColor: customColor ?? inks.minorColor,
    originColor: inks.originColor,
    opacity: value?.opacity ?? inks.opacity,
    density: value?.density ?? 1
  };
}

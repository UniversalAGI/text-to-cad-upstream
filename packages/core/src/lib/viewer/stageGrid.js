import {
  clampSceneModelRadius,
  VIEWER_SCENE_SCALE,
  getSceneScaleSettings
} from "./sceneScale.js";
import { AXIS_COLORS, GRID_COLORS } from "../viewportTheme.js";
import {
  DEFAULT_FLOOR_AXIS_SETTINGS,
  DEFAULT_FLOOR_GRID_SETTINGS,
  FLOOR_AXIS_RADIUS_MULTIPLE,
  MAX_FLOOR_GRID_DENSITY,
  MIN_FLOOR_GRID_DENSITY,
  THEME_FLOOR_MODES
} from "../themeSettings.js";
import { DEFAULT_AUTO_ZOOM_PADDING } from "./autoZoom.js";

// The grid is UniversalAGI's platform viewer's floor: faint minor lines at a round step (1, 2 or
// 5 x 10^n model units), a brighter major line every fifth, and the origin's X and Y lines three
// times as heavy, all in neutral greys, with a dot at the origin; anti-aliased in one fragment
// shader on one quad. Like a CAD viewport's floor it fills the view at any zoom, pan or tilt: the
// quad is fitted to the view that draws it (`followGridToView`), whole in front of what the camera
// looks at and dissolving with depth behind it, in either projection, so the floor reads in depth
// and has no edge of its own; seen from below the floor its lines are gone and only the origin's
// dot shows, as on the platform. Wherever its lines crowd on screen (zoomed out, far off in
// perspective, or foreshortened at a grazing angle) they coarsen fivefold, the minors fading out as
// the majors become the minors, each direction of lines by its own spacing, so the grid keeps about
// the same density at any zoom or tilt, as an adaptive CAD grid does, and there is no moire.
// Zoomed in it keeps its step: the cells are the part's.
//
// About ten minor cells across the default framing at density 1, as the platform's ten per model
// span; density scales the count.
export const GRID_TARGET_VISIBLE_CELLS = 10;
export const GRID_MAJOR_EVERY = 5;
// Where the grid starts to fade, and where it has faded out, in depth behind what the camera looks
// at, in the camera's distances to it: the platform's fall-off, about two distances out, so the top
// of a default view is faint and a tilted view's back dissolves. Nothing in front of it fades.
export const GRID_FADE_START_DISTANCES = 0.25;
export const GRID_FADE_END_DISTANCES = 2.5;
// The viewer's perspective lens (`useViewerRuntime`): an orthographic camera's distance is the one at
// which this lens frames the height it shows.
const VIEW_FOV_DEGREES = 48;
// The sine of the view's angle to the floor below which the grid has faded out, edge-on.
const EDGE_ON_SINE = 0.12;
// The inks, per viewport scheme (`lib/viewportTheme.js`, the scene's colours written once).
export const GRID_LINE_DEFAULTS = GRID_COLORS;
// Widths in drawing-buffer pixels, as the platform's lines (1, 1 and 3), and how strong the minors
// and the origin's lines are beside the grid's opacity (the platform's 0.55 and 0.99 beside 0.9).
const MINOR_WIDTH = 1;
const MAJOR_WIDTH = 1;
const AXIS_WIDTH = 3;
const MINOR_STRENGTH = 0.6;
const AXIS_STRENGTH = 1.1;
// The origin's dot: its radius in drawing-buffer pixels, the same on screen at any zoom or angle.
const ORIGIN_DOT_RADIUS = 5;
// The on-screen spacing, in drawing-buffer pixels, below which a direction's finest lines start to
// fade: they are gone at a fifth of it, where that direction has coarsened a level.
const LOD_MIN_CELL_PIXELS = 12;
// The XYZ palette; the Axes setting's line is the third axis, Z, through the origin: blue, as on the view cube.
export const GRID_AXIS_COLORS = AXIS_COLORS;
const GRID_Z_AXIS_COLOR = GRID_AXIS_COLORS.light.z;

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function normalizeGridDensity(value) {
  const density = Number(value);
  return Number.isFinite(density)
    ? clamp(density, MIN_FLOOR_GRID_DENSITY, MAX_FLOOR_GRID_DENSITY)
    : DEFAULT_FLOOR_GRID_SETTINGS.density;
}

function resolveGridStyle(viewerTheme = {}, floorSettings = {}) {
  const gridSettings = floorSettings?.grid || {};
  return {
    color: gridSettings.color
      || gridSettings.centerColor
      || GRID_COLORS.light.color,
    minorColor: gridSettings.minorColor || GRID_COLORS.light.minorColor,
    originColor: gridSettings.originColor || GRID_COLORS.light.originColor,
    opacity: Number.isFinite(Number(gridSettings?.opacity))
      ? clamp(Number(gridSettings.opacity), 0, 1)
      : GRID_COLORS.light.opacity
  };
}

// The round step (1, 2 or 5 x 10^n) at or above `minimumStep`, or with `nearest` the one nearest it.
function roundStep(minimumStep, nearest = false) {
  if (!Number.isFinite(minimumStep) || minimumStep <= 0) {
    return getSceneScaleSettings(VIEWER_SCENE_SCALE.CAD).minGridSize / 100;
  }
  const exponent = Math.floor(Math.log10(minimumStep));
  const candidates = [1, 2, 5, 10].map(digit => digit * 10 ** exponent);
  if (nearest) {
    // Nearest on a log scale: the step whose ratio to the target is smallest.
    return candidates.reduce((best, next) =>
      Math.abs(Math.log(next / minimumStep)) < Math.abs(Math.log(best / minimumStep)) ? next : best);
  }
  return candidates.find(step => step >= minimumStep * (1 - 1e-9)) || candidates[3];
}

export function niceGridStep(minimumStep) {
  return roundStep(minimumStep);
}

/**
 * The grid for a model of `radius`: its minor step (`cellSize`) and the minor cells per major
 * (`majorEvery`, always five). Its reach is the view's, fitted to the camera that draws it
 * (`followGridToView`).
 */
export function buildGridConfig(radius, sceneScaleMode, floorSettings = {}) {
  const gridDensity = normalizeGridDensity(floorSettings?.grid?.density);
  const safeRadius = clampSceneModelRadius(radius, sceneScaleMode);
  const framing = safeRadius * 2 * DEFAULT_AUTO_ZOOM_PADDING;
  return {
    cellSize: roundStep(framing / (GRID_TARGET_VISIBLE_CELLS * gridDensity), true),
    majorEvery: GRID_MAJOR_EVERY
  };
}

const GRID_VERTEX_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vWorld;
varying float vViewDepth;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vec4 view = viewMatrix * world;
  vWorld = world.xyz;
  vViewDepth = -view.z;
  gl_Position = projectionMatrix * view;
  #include <logdepthbuf_vertex>
}
`;

const GRID_FRAGMENT_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform vec3 color;
uniform vec3 minorColor;
uniform vec3 originColor;
uniform float opacity;
uniform float minorStep;
uniform float targetDepth;
uniform float fadeStart;
uniform float fadeEnd;
varying vec3 vWorld;
varying float vViewDepth;

// How much of this pixel the lines at every whole \`coord\` cover, box filtered by the pixel: a line
// thinner than a pixel is fainter rather than broken.
float lineCover(float coord, float width) {
  float dist = abs(fract(coord - 0.5) - 0.5) / max(fwidth(coord), 1e-7);
  return clamp(0.5 * width + 0.5 - dist, 0.0, min(width, 1.0));
}

// \`ink\` at \`alpha\` laid over \`under\`, both premultiplied.
vec4 over(vec4 under, vec3 ink, float alpha) {
  return vec4(ink * alpha, alpha) + under * (1.0 - alpha);
}

// One direction of lines, those at every whole step of world coordinate \`units\`, premultiplied, at
// its own level of detail: how many fivefold steps up from the base step its lines must go to stay
// LOD_MIN_CELL_PIXELS apart on screen. The level's fraction fades the finest lines out and turns
// the majors into minors, so a step up is seamless; lines foreshortened at a grazing angle coarsen
// without thinning out the lines across them.
vec4 lineFamily(float units) {
  float base = units / minorStep;
  float lod = max(0.0, log(max(fwidth(base), 1e-7) * ${LOD_MIN_CELL_PIXELS.toFixed(2)}) / log(${GRID_MAJOR_EVERY.toFixed(1)}));
  float blend = fract(lod);
  float fine = base / pow(${GRID_MAJOR_EVERY.toFixed(1)}, floor(lod));
  vec4 ink = over(vec4(0.0), minorColor, lineCover(fine, ${MINOR_WIDTH.toFixed(2)}) * (1.0 - blend) * ${MINOR_STRENGTH.toFixed(2)} * opacity);
  ink = over(ink, mix(color, minorColor, blend), lineCover(fine / ${GRID_MAJOR_EVERY.toFixed(1)}, ${MAJOR_WIDTH.toFixed(2)}) * mix(1.0, ${MINOR_STRENGTH.toFixed(2)}, blend) * opacity);
  return over(ink, color, lineCover(fine / ${(GRID_MAJOR_EVERY * GRID_MAJOR_EVERY).toFixed(1)}, ${MAJOR_WIDTH.toFixed(2)}) * opacity);
}

// How far the origin is from this fragment in drawing-buffer pixels: the plane's offset taken back
// through the screen's derivatives, so the dot is round on screen however the plane is turned.
float originPixels(vec2 plane) {
  vec2 alongX = dFdx(plane);
  vec2 alongY = dFdy(plane);
  float det = alongX.x * alongY.y - alongY.x * alongX.y;
  if (abs(det) < 1e-20) return 1e9;
  return length(vec2(alongY.y * plane.x - alongY.x * plane.y, alongX.x * plane.y - alongX.y * plane.x) / det);
}

void main() {
  #include <logdepthbuf_fragment>
  vec2 plane = vWorld.xy;
  vec2 unitsPerPixel = max(fwidth(plane), vec2(1e-7));
  // The lines at whole steps of x and those at whole steps of y; where they cross, the stronger
  // shows, as one line drawn over another would.
  vec4 xLines = lineFamily(plane.x);
  vec4 yLines = lineFamily(plane.y);
  vec4 lines = xLines.a >= yLines.a ? xLines : yLines;
  // The origin's lines: X runs along y = 0, Y along x = 0.
  vec2 axisDistance = abs(plane.yx) / unitsPerPixel.yx;
  float halfAxis = 0.5 * ${AXIS_WIDTH.toFixed(2)} + 0.5;
  vec2 axis = clamp(vec2(halfAxis) - axisDistance, 0.0, 1.0);
  float originDot = clamp(${ORIGIN_DOT_RADIUS.toFixed(2)} + 0.5 - originPixels(plane), 0.0, 1.0);

  // The origin's lines over the grid's.
  lines = over(lines, color, max(axis.x, axis.y) * min(1.0, opacity * ${AXIS_STRENGTH.toFixed(2)}));

  // The lines dissolve with depth behind what the view looks at and fade as the plane turns edge-on;
  // seen from below the floor they are gone. The origin's dot shows from any side.
  vec3 toEye = isOrthographic ? vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]) : normalize(cameraPosition - vWorld);
  lines *= 1.0 - smoothstep(fadeStart, fadeEnd, vViewDepth - targetDepth);
  lines *= smoothstep(0.01, ${EDGE_ON_SINE.toFixed(2)}, toEye.z);
  vec4 ink = over(lines, originColor, originDot);
  if (ink.a < 0.002) discard;
  gl_FragColor = vec4(ink.rgb / ink.a, ink.a);
  #include <colorspace_fragment>
}
`;

function applyGridUniforms(material, config) {
  const uniforms = material.uniforms;
  uniforms.color.value.set(config.color);
  uniforms.minorColor.value.set(config.minorColor);
  uniforms.originColor.value.set(config.originColor);
  uniforms.opacity.value = config.opacity;
  uniforms.minorStep.value = config.cellSize;
}

/**
 * The grid object for `config` (`buildGridConfig` with its colours): one quad in the XY plane. The
 * viewer and the snapshot both draw this, each fitting it to its camera (`followGridToView`).
 * `updateGridMesh` restyles it.
 */
export function createGridMesh(THREE, config) {
  const material = new THREE.ShaderMaterial({
    name: "cad-grid",
    uniforms: {
      color: { value: new THREE.Color() },
      minorColor: { value: new THREE.Color() },
      originColor: { value: new THREE.Color() },
      opacity: { value: 1 },
      minorStep: { value: 1 },
      targetDepth: { value: 0 },
      fadeStart: { value: 0 },
      fadeEnd: { value: 1 }
    },
    vertexShader: GRID_VERTEX_SHADER,
    fragmentShader: GRID_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    // A model face on the grid's plane wins over it rather than fighting it.
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
    toneMapped: false
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
  mesh.name = "cad-grid";
  mesh.userData.cadGrid = true;
  // Scene furniture: never what a pick lands on.
  mesh.raycast = () => {};
  updateGridMesh(mesh, config);
  return mesh;
}

export function updateGridMesh(mesh, config) {
  applyGridUniforms(mesh.material, config);
}

// The view depth of world point (`x`, `y`, `z`): its distance in front of `camera`'s eye plane.
function viewDepth(camera, x, y, z) {
  const e = camera.matrixWorldInverse.elements;
  return -(e[2] * x + e[6] * y + e[10] * z + e[14]);
}

// The world point of `camera`'s frame corner (`x`, `y`, each -1 or 1) at view `depth`, into `out`.
// A perspective frame's corners meet at the eye at depth 0; an orthographic frame's do not.
function frameCornerAt(camera, x, y, depth, out) {
  const p = camera.projectionMatrixInverse.elements;
  const w = p[3] * x + p[7] * y - p[11] + p[15];
  const nearZ = (p[2] * x + p[6] * y - p[10] + p[14]) / w;
  const scale = camera.isPerspectiveCamera ? depth / -nearZ : 1;
  const cx = ((p[0] * x + p[4] * y - p[8] + p[12]) / w) * scale;
  const cy = ((p[1] * x + p[5] * y - p[9] + p[13]) / w) * scale;
  const m = camera.matrixWorld.elements;
  out[0] = m[0] * cx + m[4] * cy - m[8] * depth + m[12];
  out[1] = m[1] * cx + m[5] * cy - m[9] * depth + m[13];
  out[2] = m[2] * cx + m[6] * cy - m[10] * depth + m[14];
}

const FRAME_CORNERS = Object.freeze([-1, -1, 1, -1, -1, 1, 1, 1]);
// Scratch for `coverVisibleFloor`, which runs every frame: a corner at the eye plane and at depth.
const eyeCorner = [0, 0, 0];
const farCorner = [0, 0, 0];

/**
 * Lays `mesh` over every point of its floor the frame shows up to view depth `maxDepth`: the
 * smallest XY box holding each frame corner's floor point in that range and the frame's corners at
 * that depth, which hold every point where the depth limit cuts the floor inside the frame.
 */
function coverVisibleFloor(mesh, camera, maxDepth) {
  const floorZ = mesh.position.z;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let corner = 0; corner < FRAME_CORNERS.length; corner += 2) {
    const x = FRAME_CORNERS[corner], y = FRAME_CORNERS[corner + 1];
    frameCornerAt(camera, x, y, 0, eyeCorner);
    frameCornerAt(camera, x, y, maxDepth, farCorner);
    minX = Math.min(minX, farCorner[0]); maxX = Math.max(maxX, farCorner[0]);
    minY = Math.min(minY, farCorner[1]); maxY = Math.max(maxY, farCorner[1]);
    const rise = farCorner[2] - eyeCorner[2];
    // Where this corner's ray meets the floor, as a fraction of the way to `maxDepth`: behind the
    // eye a perspective ray sees nothing, while an orthographic one sees the floor in front of it.
    const along = rise === 0 ? Infinity : (floorZ - eyeCorner[2]) / rise;
    if (along <= 1 && (along > 0 || camera.isOrthographicCamera)) {
      const hitX = eyeCorner[0] + along * (farCorner[0] - eyeCorner[0]);
      const hitY = eyeCorner[1] + along * (farCorner[1] - eyeCorner[1]);
      minX = Math.min(minX, hitX); maxX = Math.max(maxX, hitX);
      minY = Math.min(minY, hitY); maxY = Math.max(maxY, hitY);
    }
  }
  mesh.position.x = (minX + maxX) / 2;
  mesh.position.y = (minY + maxY) / 2;
  mesh.scale.set(Math.max(maxX - minX, Number.EPSILON), Math.max(maxY - minY, Number.EPSILON), 1);
}

/**
 * Fits the grid to the view that draws it, as a CAD viewport's floor: it dissolves with depth
 * behind what the camera looks at (`target`), in the camera's distances to it (an orthographic
 * camera's, the distance at which the viewer's lens frames the height it shows), and its quad
 * covers what of the floor the frame shows before that fade ends, so no edge of it is ever on
 * screen. The viewer calls it each frame, and a snapshot once, before the depth fit that reads its
 * footprint (`gridFootprint`).
 */
export function followGridToView(mesh, camera, target) {
  camera.updateMatrixWorld();
  const targetDepth = viewDepth(camera, target.x, target.y, target.z);
  const distance = camera.isOrthographicCamera
    ? (camera.top - camera.bottom) / (2 * camera.zoom) / Math.tan((VIEW_FOV_DEGREES * Math.PI) / 360)
    : targetDepth;
  if (!Number.isFinite(distance) || distance <= 0) return;
  const { uniforms } = mesh.material;
  uniforms.targetDepth.value = targetDepth;
  uniforms.fadeStart.value = distance * GRID_FADE_START_DISTANCES;
  uniforms.fadeEnd.value = distance * GRID_FADE_END_DISTANCES;
  coverVisibleFloor(mesh, camera, targetDepth + uniforms.fadeEnd.value);
}

/** The floor `mesh` covers, as the box a camera fits its depth range to. */
export function gridFootprint(mesh) {
  const { x, y, z } = mesh.position;
  const halfX = mesh.scale.x / 2, halfY = mesh.scale.y / 2;
  return { min: [x - halfX, y - halfY, z], max: [x + halfX, y + halfY, z] };
}

export function updateGridHelper(
  runtime,
  viewerTheme,
  radius,
  floorZ = 0,
  sceneScaleMode = VIEWER_SCENE_SCALE.CAD,
  floorMode = THEME_FLOOR_MODES.STAGE,
  { disposeSceneObject = () => {}, floorSettings = {} } = {}
) {
  if (!runtime?.THREE || !runtime?.scene) {
    return;
  }
  runtime.gridRadius = radius;
  runtime.gridFloorZ = floorZ;
  const gridEnabled = floorSettings?.grid?.enabled === true || floorMode === THEME_FLOOR_MODES.GRID;
  runtime.floorMode = gridEnabled ? THEME_FLOOR_MODES.GRID : floorMode;
  if (!gridEnabled) {
    disposeSceneObject(runtime.gridHelper);
    runtime.gridHelper = null;
    runtime.gridConfig = null;
    return;
  }
  const nextConfig = {
    ...buildGridConfig(radius, sceneScaleMode, floorSettings),
    ...resolveGridStyle(viewerTheme, floorSettings)
  };
  // One grid for the runtime's life: a new step or colour is a uniform, not a new object.
  if (!runtime.gridHelper) {
    runtime.gridHelper = createGridMesh(runtime.THREE, nextConfig);
    runtime.scene.add(runtime.gridHelper);
  } else {
    updateGridMesh(runtime.gridHelper, nextConfig);
  }
  // Its plane's height; where on that plane it lies is the view's (`followGridToView`).
  runtime.gridHelper.position.z = floorZ;
  runtime.gridConfig = nextConfig;
}

function resolveAxisConfig(radius, viewerTheme = {}, floorSettings = {}) {
  const axisSettings = floorSettings?.axis || {};
  return {
    color: axisSettings.color || GRID_Z_AXIS_COLOR,
    opacity: clamp(
      Number.isFinite(Number(axisSettings.opacity))
        ? Number(axisSettings.opacity)
        : DEFAULT_FLOOR_AXIS_SETTINGS.opacity,
      0,
      1
    ),
    length: Math.max(radius, 1) * FLOOR_AXIS_RADIUS_MULTIPLE
  };
}

// A vertical line through the world origin, rising from the floor along +Z: the Z axis, beside
// the grid's red X and green Y. Kept separate from the grid so either shows on its own.
export function updateOriginAxis(
  runtime,
  viewerTheme,
  radius,
  floorZ = 0,
  { disposeSceneObject = () => {}, floorSettings = {} } = {}
) {
  if (!runtime?.THREE || !runtime?.scene) {
    return;
  }
  const THREE = runtime.THREE;
  if (floorSettings?.axis?.enabled !== true) {
    disposeSceneObject(runtime.originAxis);
    runtime.originAxis = null;
    runtime.originAxisConfig = null;
    return;
  }
  const nextConfig = resolveAxisConfig(radius, viewerTheme, floorSettings);
  const currentConfig = runtime.originAxisConfig;
  if (
    runtime.originAxis &&
    currentConfig &&
    currentConfig.color === nextConfig.color &&
    currentConfig.opacity === nextConfig.opacity &&
    currentConfig.length === nextConfig.length
  ) {
    runtime.originAxis.position.set(0, 0, floorZ);
    return;
  }

  disposeSceneObject(runtime.originAxis);
  const geometry = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 0, -nextConfig.length),
    new THREE.Vector3(0, 0, nextConfig.length)
  ]);
  // Depth-tested like the grid: the axis is scene furniture, so any model
  // surface in front of it hides it rather than being drawn over.
  const material = new THREE.LineBasicMaterial({
    color: nextConfig.color,
    transparent: true,
    opacity: nextConfig.opacity,
    depthWrite: false,
    toneMapped: false
  });
  runtime.originAxis = new THREE.Line(geometry, material);
  runtime.originAxis.position.set(0, 0, floorZ);
  runtime.scene.add(runtime.originAxis);
  runtime.originAxisConfig = nextConfig;
}

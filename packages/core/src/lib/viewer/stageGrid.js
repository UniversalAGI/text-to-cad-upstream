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
import { createAxisSpan } from "./stageAxisSpan.js";

// The grid is graph paper on the floor, drawn as UniversalAGI's platform viewer draws its own: thin
// minor lines at a round step (1, 2 or 5 x 10^n model units) and a major line every 5 of them, in
// neutral greys, with a red X axis and a green Y axis through the origin (the view cube's colours),
// all anti-aliased in one fragment shader on one quad. Each family of lines fades only once its
// cells crowd to a few pixels, so there is no moire at a grazing angle or zoomed out, and the whole
// sheet dissolves gently far from the origin, so it reaches the edges of the default view yet has
// no edge of its own.
//
// About ten minor cells across the default framing at density 1, as the platform's; density scales the count.
export const GRID_TARGET_VISIBLE_CELLS = 10;
// Where the grid starts to fade, and where it has faded out, from the origin, in default framings
// (the model's diameter with the fit's padding): past the corners of the default view, so the
// paper fills it and only dissolves toward the horizon.
export const GRID_FADE_START_FRAMINGS = 1.5;
export const GRID_FADE_END_FRAMINGS = 6;
// The paper's ink: one colour, the majors' at full strength; the minors are the same ink, lighter.
// The platform's greys: a dark grey on a light backdrop, a light one on a dark backdrop.
// (`lib/viewportTheme.js`, the scene's colours written once.)
export const GRID_LINE_DEFAULTS = GRID_COLORS;
// Line widths in drawing-buffer pixels, and how strong each family is beside the grid's opacity. The
// platform draws its lines aliased, a full pixel wherever they fall; at a pixel and a half a line's
// brightest pixel is lit fully wherever it falls too. Its minors are about a third as bright as its majors.
const MINOR_WIDTH = 1.5;
const MAJOR_WIDTH = 1.5;
const AXIS_WIDTH = 1.5;
const MINOR_STRENGTH = 0.3;
// The X and Y axes as strong as they always were (0.85 of full), the grid's opacity now the platform's.
const AXIS_STRENGTH = 0.95;
// The pixel size of a cell below which its family starts to fade (it is gone at 2.5x less).
const MINOR_CROWD = 3.5;
const MAJOR_CROWD = 3.5;
// The axes in the view cube's colours, a shade deeper on a light backdrop to hold their contrast.
export const GRID_AXIS_COLORS = AXIS_COLORS;
// The Axes setting's line is the third axis, Z, through the origin: blue, as on the view cube.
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
    xAxisColor: gridSettings.xAxisColor || GRID_AXIS_COLORS.light.x,
    yAxisColor: gridSettings.yAxisColor || GRID_AXIS_COLORS.light.y,
    opacity: Number.isFinite(Number(gridSettings?.opacity))
      ? clamp(Number(gridSettings.opacity), 0, 1)
      : GRID_COLORS.light.opacity
  };
}

// The round step (1, 2 or 5 x 10^n) at or above `minimumStep`, or with `nearest` the one nearest
// it, and its leading digit.
function roundStep(minimumStep, nearest = false) {
  if (!Number.isFinite(minimumStep) || minimumStep <= 0) {
    return { step: getSceneScaleSettings(VIEWER_SCENE_SCALE.CAD).minGridSize / 100, digit: 1 };
  }
  const exponent = Math.floor(Math.log10(minimumStep));
  const candidates = [1, 2, 5, 10].map(digit => ({ step: digit * 10 ** exponent, digit: digit === 10 ? 1 : digit }));
  if (nearest) {
    // Nearest on a log scale: the step whose ratio to the target is smallest.
    return candidates.reduce((best, next) =>
      Math.abs(Math.log(next.step / minimumStep)) < Math.abs(Math.log(best.step / minimumStep)) ? next : best);
  }
  return candidates.find(candidate => candidate.step >= minimumStep * (1 - 1e-9)) || candidates[3];
}

export function niceGridStep(minimumStep) {
  return roundStep(minimumStep).step;
}

/**
 * The grid for a model of `radius`: its minor step (`cellSize`), the minor cells per major
 * (`majorEvery`), and its reach — `fadeStart` and `fadeEnd` from the origin, and `size`, the
 * square that holds it, which a camera fits its depth range to.
 */
export function buildGridConfig(radius, sceneScaleMode, floorSettings = {}) {
  const gridDensity = normalizeGridDensity(floorSettings?.grid?.density);
  const safeRadius = clampSceneModelRadius(radius, sceneScaleMode);
  const framing = safeRadius * 2 * DEFAULT_AUTO_ZOOM_PADDING;
  const { step: cellSize } = roundStep(framing / (GRID_TARGET_VISIBLE_CELLS * gridDensity), true);
  const majorEvery = 5;
  const fadeEnd = framing * GRID_FADE_END_FRAMINGS;
  return {
    size: fadeEnd * 2,
    cellSize,
    majorEvery,
    fadeStart: framing * GRID_FADE_START_FRAMINGS,
    fadeEnd
  };
}

// How near edge-on the floor may be and still have a map (`gridScreenMap`).
const EDGE_ON = 1e-4;

// `value` within its cell of `step`, from the nearest line: between -step/2 and step/2.
function fromNearestLine(value, step) {
  return value - Math.round(value / step) * step;
}

// The inverse of a 3x3 matrix given by its rows, as rows, or null where it has none.
function invert3([a, b, c, d, e, f, g, h, i]) {
  const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (!Number.isFinite(det) || det === 0) {
    return null;
  }
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map(value => value / det);
}

/**
 * The map from a pixel to the floor for one draw, for the grid's shader: with `screenToPlane` (a
 * 3x3 matrix by rows) and `p` the pixel's offset from `viewCentre` in drawing-buffer pixels,
 * `screenToPlane * [p.x, p.y, 1]` divided by its third part is the floor point under the pixel as
 * an offset from `anchor`, the floor point at the view's centre. `anchorMinor` and `anchorMajor`
 * are `anchor` from its nearest minor and major line. Null where the floor is edge-on to the view
 * and has no such map; the shader then uses the sheet's own interpolated position.
 *
 * It is worked out here in JavaScript's double precision and the shader only adds small offsets,
 * so the lines stay straight however small the view: the shader's single precision is spent on
 * the view's width, not on the sheet's. `projection` and `view` are the camera's matrices as
 * three.js keeps them (column-major, 16 numbers), `viewport` its `{ x, y, z: width, w: height }`
 * in drawing-buffer pixels, and `floorZ` the grid's height.
 */
export function gridScreenMap({ projection, view, viewport, floorZ = 0, minorStep = 1, majorStep = 1 }) {
  const width = viewport?.z, height = viewport?.w;
  if (!(width > 0) || !(height > 0)) {
    return null;
  }
  const p = projection, v = view;
  // Edge-on, the floor has no place under a pixel and its map would be rounding alone. Parallel
  // views are edge-on by their direction; the shader has faded the grid out long before this, at
  // a hundredth. A view in perspective is edge-on only with the eye in the floor itself.
  if (p[15] !== 0) {
    if (!(Math.abs(v[10]) > EDGE_ON * Math.hypot(v[2], v[6], v[10]))) {
      return null;
    }
  } else {
    // The eye is -R^T t, so its height uses the view matrix's third column of rotation (v[8..10], column-major).
    const eyeZ = -(v[8] * v[12] + v[9] * v[13] + v[10] * v[14]);
    if (!(Math.abs(eyeZ - floorZ) > EDGE_ON * Math.max(1, Math.hypot(v[12], v[13], v[14])))) {
      return null;
    }
  }
  // Rows x, y and w of projection * view: all the floor's place on screen needs.
  const row = r => [0, 1, 2, 3].map(c => p[r] * v[c * 4] + p[r + 4] * v[c * 4 + 1] + p[r + 8] * v[c * 4 + 2] + p[r + 12] * v[c * 4 + 3]);
  const rows = [row(0), row(1), row(3)];
  // The floor point `at + (u, v)` on screen, as [x, y, w] before the divide, is `toClip(at) * [u, v, 1]`.
  const toClip = at => rows.flatMap(r => [r[0], r[1], r[0] * at[0] + r[1] * at[1] + r[2] * floorZ + r[3]]);
  // The floor point at the view's centre, where the eye's own line meets the floor in front of it;
  // the origin where it does not (a view along the floor or away from it).
  let anchor = [0, 0];
  const fromOrigin = invert3(toClip(anchor));
  if (!fromOrigin) {
    return null;
  }
  const centre = [fromOrigin[2] / fromOrigin[8], fromOrigin[5] / fromOrigin[8]];
  const centreW = rows[2][0] * centre[0] + rows[2][1] * centre[1] + rows[2][2] * floorZ + rows[2][3];
  if (centre.every(Number.isFinite) && centreW > 0) {
    anchor = centre;
  }
  const fromClip = invert3(toClip(anchor));
  if (!fromClip) {
    return null;
  }
  // A pixel's offset from the centre to x and y of the device's square, then to the floor.
  const sx = 2 / width, sy = 2 / height;
  const map = [fromClip[0] * sx, fromClip[1] * sy, fromClip[2], fromClip[3] * sx, fromClip[4] * sy, fromClip[5], fromClip[6] * sx, fromClip[7] * sy, fromClip[8]];
  // Only the ratio to the third part matters: scaled so that part is 1 at the centre.
  const scale = map[8];
  if (!Number.isFinite(scale) || scale === 0) {
    return null;
  }
  return {
    screenToPlane: map.map(value => value / scale),
    viewCentre: [viewport.x + width / 2, viewport.y + height / 2],
    anchor,
    anchorMinor: anchor.map(value => fromNearestLine(value, minorStep)),
    anchorMajor: anchor.map(value => fromNearestLine(value, majorStep))
  };
}

const GRID_VERTEX_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vWorld;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
  #include <logdepthbuf_vertex>
}
`;

const GRID_FRAGMENT_SHADER = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform vec3 color;
uniform vec3 xAxisColor;
uniform vec3 yAxisColor;
uniform float opacity;
uniform float minorStep;
uniform float majorStep;
uniform float fadeStart;
uniform float fadeEnd;
uniform float screenMapped;
uniform mat3 screenToPlane;
uniform vec2 viewCentre;
uniform vec2 planeAnchor;
uniform vec2 anchorMinor;
uniform vec2 anchorMajor;
varying vec3 vWorld;

// Lines every cell of \`coord\`, which moves \`cellsPerPixel\` across a pixel; each direction fades
// out as its cells crowd under \`crowd\` pixels.
float gridLines(vec2 coord, vec2 cellsPerPixel, float width, float crowd) {
  // From the nearest line. Taken off the line's own number, not through a half-cell shift, which
  // would round a place a ten-millionth of a cell from its line onto it.
  vec2 dist = abs(coord - floor(coord + 0.5)) / cellsPerPixel;
  vec2 cellPixels = 1.0 / cellsPerPixel;
  vec2 keep = smoothstep(vec2(crowd), vec2(crowd * 2.5), cellPixels);
  // A box filtered by the pixel: a line thinner than a pixel is fainter rather than broken.
  vec2 cover = clamp(vec2(0.5 * width + 0.5) - dist, 0.0, min(width, 1.0)) * keep;
  return max(cover.x, cover.y);
}

void main() {
  #include <logdepthbuf_fragment>
  // Where this pixel is on the floor. A position interpolated across the whole sheet keeps only
  // the sheet's precision (a few thousandths of a model unit on a sheet tens of metres wide), so a
  // view a fraction of a unit across drew the lines stepped. \`screenToPlane\` (\`gridScreenMap\`)
  // gives it from the pixel instead, as a small offset \`rel\` from the floor point at the view's
  // centre, and the lines are found from that offset: \`anchorMinor\` and \`anchorMajor\` are that
  // centre point's own place within its cell, worked out in full precision.
  vec2 plane = vWorld.xy;
  vec2 rel = plane;
  vec2 minorAt = plane;
  vec2 majorAt = plane;
  if (screenMapped > 0.5) {
    vec3 onPlane = screenToPlane * vec3(gl_FragCoord.xy - viewCentre, 1.0);
    rel = onPlane.xy / onPlane.z;
    plane = planeAnchor + rel;
    minorAt = anchorMinor + rel;
    majorAt = anchorMajor + rel;
  }
  // A pixel's size on the floor, from the offset: it stays smooth where a place far from the
  // origin or from a line is rounded.
  vec2 unitsPerPixel = max(fwidth(rel), vec2(1e-7));
  float minor = gridLines(minorAt / minorStep, unitsPerPixel / minorStep, ${MINOR_WIDTH.toFixed(2)}, ${MINOR_CROWD.toFixed(2)});
  float major = gridLines(majorAt / majorStep, unitsPerPixel / majorStep, ${MAJOR_WIDTH.toFixed(2)}, ${MAJOR_CROWD.toFixed(2)});
  // The axes: X runs along y = 0, Y along x = 0. They fade where the majors crowd, never smear.
  vec2 axisDistance = abs(plane.yx) / unitsPerPixel.yx;
  vec2 axisKeep = smoothstep(vec2(2.0), vec2(8.0), vec2(majorStep) / unitsPerPixel.yx);
  float halfAxis = 0.5 * ${AXIS_WIDTH.toFixed(2)} + 0.5;
  vec2 axis = clamp(vec2(halfAxis) - axisDistance, 0.0, 1.0) * axisKeep;

  float gridAlpha = max(minor * ${MINOR_STRENGTH.toFixed(2)}, major) * opacity;
  float axisAlpha = max(axis.x, axis.y) * min(1.0, opacity * ${AXIS_STRENGTH.toFixed(2)});
  vec3 axisColor = axis.x >= axis.y ? xAxisColor : yAxisColor;
  float alpha = axisAlpha + gridAlpha * (1.0 - axisAlpha);
  vec3 rgb = (axisColor * axisAlpha + color * gridAlpha * (1.0 - axisAlpha)) / max(alpha, 1e-5);

  // Dissolve far from the origin, and, gently, where the plane turns edge-on to the view.
  vec3 toEye = isOrthographic ? vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]) : normalize(cameraPosition - vWorld);
  alpha *= 1.0 - smoothstep(fadeStart, fadeEnd, length(plane));
  alpha *= smoothstep(0.01, 0.12, abs(toEye.z));
  if (alpha < 0.002) discard;
  gl_FragColor = vec4(rgb, alpha);
  #include <colorspace_fragment>
}
`;

function applyGridUniforms(material, config) {
  const uniforms = material.uniforms;
  uniforms.color.value.set(config.color);
  uniforms.xAxisColor.value.set(config.xAxisColor);
  uniforms.yAxisColor.value.set(config.yAxisColor);
  uniforms.opacity.value = config.opacity;
  uniforms.minorStep.value = config.cellSize;
  uniforms.majorStep.value = config.cellSize * config.majorEvery;
  uniforms.fadeStart.value = config.fadeStart;
  uniforms.fadeEnd.value = config.fadeEnd;
}

/**
 * The grid object for `config` (`buildGridConfig` with its colours): one quad in the XY plane,
 * centred on the origin. The viewer and the snapshot both draw this. `updateGridMesh` restyles it.
 */
export function createGridMesh(THREE, config) {
  const material = new THREE.ShaderMaterial({
    name: "cad-grid",
    uniforms: {
      color: { value: new THREE.Color() },
      xAxisColor: { value: new THREE.Color() },
      yAxisColor: { value: new THREE.Color() },
      opacity: { value: 1 },
      minorStep: { value: 1 },
      majorStep: { value: 10 },
      fadeStart: { value: 0 },
      fadeEnd: { value: 1 },
      screenMapped: { value: 0 },
      screenToPlane: { value: new THREE.Matrix3() },
      viewCentre: { value: new THREE.Vector2() },
      planeAnchor: { value: new THREE.Vector2() },
      anchorMinor: { value: new THREE.Vector2() },
      anchorMajor: { value: new THREE.Vector2() }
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
  // The pixel-to-floor map is the camera's and the viewport's, so it is made for each draw.
  const viewport = new THREE.Vector4();
  mesh.onBeforeRender = (renderer, _scene, camera) => {
    const { uniforms } = material;
    const map = typeof renderer?.getCurrentViewport === "function" && camera
      ? gridScreenMap({
          projection: camera.projectionMatrix.elements,
          view: camera.matrixWorldInverse.elements,
          viewport: renderer.getCurrentViewport(viewport),
          floorZ: mesh.matrixWorld.elements[14],
          minorStep: uniforms.minorStep.value,
          majorStep: uniforms.majorStep.value
        })
      : null;
    uniforms.screenMapped.value = map ? 1 : 0;
    if (map) {
      uniforms.screenToPlane.value.set(...map.screenToPlane);
      uniforms.viewCentre.value.set(...map.viewCentre);
      uniforms.planeAnchor.value.set(...map.anchor);
      uniforms.anchorMinor.value.set(...map.anchorMinor);
      uniforms.anchorMajor.value.set(...map.anchorMajor);
    }
    material.uniformsNeedUpdate = true;
  };
  updateGridMesh(mesh, config);
  return mesh;
}

export function updateGridMesh(mesh, config) {
  applyGridUniforms(mesh.material, config);
  mesh.scale.set(config.size, config.size, 1);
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
  // One grid for the runtime's life: a new size, step or colour is a uniform, not a new object.
  if (!runtime.gridHelper) {
    runtime.gridHelper = createGridMesh(runtime.THREE, nextConfig);
    runtime.scene.add(runtime.gridHelper);
  } else {
    updateGridMesh(runtime.gridHelper, nextConfig);
  }
  runtime.gridHelper.position.set(0, 0, floorZ);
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
    runtime.originAxis.userData.floorZ = floorZ;
    return;
  }

  disposeSceneObject(runtime.originAxis);
  // One unit of height, stretched over whichever stretch of the axis is in view each time it is drawn.
  const geometry = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, 0, 1)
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
  const axis = new THREE.Line(geometry, material);
  runtime.originAxis = axis;
  axis.userData.floorZ = floorZ;
  axis.userData.length = nextConfig.length;
  // Its stretch changes with every draw, so the box it was made with says nothing about what is seen.
  axis.frustumCulled = false;
  const visibleAxisSpan = createAxisSpan(THREE);
  axis.onBeforeRender = (renderer, scene, camera) => {
    const { floorZ: base, length } = axis.userData;
    const span = visibleAxisSpan(camera, 0, 0, base - length, base + length);
    axis.position.z = span ? span.low : base;
    axis.scale.z = span ? span.high - span.low : 0;
    axis.updateMatrixWorld();
  };
  // Drawn over the grid's paper, as the grid's own X and Y are, whichever of the two was made last:
  // both are transparent at the origin, where three.js would otherwise order them by when each was made.
  runtime.originAxis.renderOrder = 0.5;
  runtime.scene.add(axis);
  runtime.originAxisConfig = nextConfig;
}

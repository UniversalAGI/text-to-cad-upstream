import { memo, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, House, RotateCcw, RotateCw } from "lucide-react";
import { ToolbarButton } from "@cad/ui/primitives/toolbar-button";
import { VIEW_CUBE_CORNERS, VIEW_CUBE_EDGES, viewPlaneTitle } from "./viewportCameraKit.js";
import { axisColors } from "@cad/core/lib/viewportTheme.js";
import { useI18n } from "../../../i18n/react.js";
import { useControlUsage } from "../../../usage/controls.js";

// The view cube. A cube drawn from the camera's orientation: its faces are the six plane
// views (click TOP, FRONT, RIGHT...) and its corners are the eight isometric views. The
// face, edge and corner shortcuts preserve the current zoom and target. The
// X/Y/Z guides follow the cube edges from its negative corner.

const ORIENTATION_FALLBACK = Object.freeze({
  x: [1, 0, 0],
  y: [0, 1, 0],
  z: [0, 0, 1]
});

// Each face names its side on the cube, in the view's language (`viewCube.face.*`).
const FACE_SIDES = Object.freeze({ z: "top", zNeg: "bottom", yNeg: "front", y: "back", x: "right", xNeg: "left" });
const DEFAULT_VIEW_PLANE_SIZE = "7rem";
const HOME_CORNER_ID = "iso+-+";
// What a hover changes eases in, briefly; what it lights is one plain, lighter shade.
const HOVER_TRANSITION = Object.freeze({ transition: "fill 120ms ease-out" });
const HOVER_FILL = "color-mix(in oklch, var(--background) 55%, var(--foreground))";
// The faces' greys, how much of the theme's background each mix keeps, as CSS so the theme picks
// them. On a light view a face stands near white; on a dark one, a couple of grey steps above the
// view, and a face turning to the camera lightens (`--cube-turn`), so the cube never reads dark on dark.
const CUBE_GREYS_CLASS = "[--cube-base:94%] [--cube-turn:5%] [--cube-bevel:90%] [--cube-active:82%] dark:[--cube-base:72%] dark:[--cube-turn:-8%] dark:[--cube-bevel:78%] dark:[--cube-active:58%]";
// SVG units: the cube's half-size on screen, and where its centre sits.
const SCALE = 23;
const CENTER = 50;
// An axis label's centre, kept inside the 0–100 view box by more than half its 10-unit glyph.
const inBox = value => Math.min(94, Math.max(6, value));
// The arrows round the cube (`stepView`), each a quarter turn of the view (`turntable.js`'s `viewStep`): a lane a small
// icon button wide on each side of its box, the straight arrows mid-side and the roll arrows over its top corners, where
// FreeCAD's and Fusion's view cubes put them. Each takes the grid cell `area` names (row / column), and its tooltip the
// side away from the corner's edges. Dragged (`dragView`), each turns the view on with the pointer: `way` is the
// screen's way that drives it the arrow's way, back the other. A straight arrow's is where it points; a curved
// arrow's is down, its rim's way where it stands on a wheel round the cube (clockwise at the top right).
const ARROWS = Object.freeze([
  { step: "anticlockwise", Icon: RotateCcw, area: "1 / 1", side: "left", way: [0, 1] },
  { step: "up", Icon: ChevronUp, area: "1 / 2", side: "left", way: [0, -1] },
  { step: "clockwise", Icon: RotateCw, area: "1 / 3", side: "bottom", way: [0, 1] },
  { step: "left", Icon: ChevronLeft, area: "2 / 1", side: "left", way: [-1, 0] },
  { step: "right", Icon: ChevronRight, area: "2 / 3", side: "bottom", way: [1, 0] },
  { step: "down", Icon: ChevronDown, area: "3 / 2", side: "left", way: [0, 1] }
]);
// The arrows stand outside the cube's box, which holds all it draws (its axes and their letters too), so no turn of the
// cube runs under one; the ring's padding stands the top arrow on the tool strip's middle line (`viewportLayout.js`).
// Each arrow is on the quiet chrome's surface, legible over the grid and the model, its glyph at full strength.
// Where the tool strip has no room beside the arrows (`data-cad-corner-compact`, `FloatingToolBar.js`), they fold away
// and the ring closes round the cube, as UniversalAGI's platform viewer drops its cube's ring in a narrow view.
const ARROW_RING_CLASS = ["pointer-events-auto grid grid-cols-[var(--cad-icon-button)_auto_var(--cad-icon-button)] grid-rows-[var(--cad-icon-button)_auto_var(--cad-icon-button)] place-items-center p-2",
  "[[data-cad-corner-compact]_&]:grid-cols-[0_auto_0] [[data-cad-corner-compact]_&]:grid-rows-[0_auto_0] [[data-cad-corner-compact]_&]:p-0"].join(" ");
// Quiet glyphs round the cube, the platform viewer's: no chip of their own, the muted ink, lit on hover.
const ARROW_BUTTON_CLASS = "rounded-full bg-transparent text-muted-foreground opacity-80 hover:bg-foreground/10 hover:text-foreground hover:opacity-100 dark:hover:bg-foreground/10 active:scale-90 [[data-cad-corner-compact]_&]:hidden";
// Home (`goHome`) stands in the ring's bottom-right cell, its tooltip below it as the right-hand arrows' are.
const HOME_AREA = "3 / 3";
// A draggable arrow says which way it drags, and a touch drag turns the view rather than scrolling the page.
const DRAG_BUTTON_CLASS = { across: `${ARROW_BUTTON_CLASS} touch-none cursor-ew-resize`, along: `${ARROW_BUTTON_CLASS} touch-none cursor-ns-resize` };

function normalizeCssLength(value, fallback = "") {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return `${value}px`;
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function normalizeAxis(axis, fallback) {
  if (!Array.isArray(axis) || axis.length !== 3) return [...fallback];
  const [x, y, z] = axis.map(Number);
  const magnitude = Math.hypot(x, y, z);
  if (![x, y, z].every(Number.isFinite) || magnitude < 1e-6) return [...fallback];
  return [x / magnitude, y / magnitude, z / magnitude];
}

function normalizeOrientation(orientation) {
  return {
    x: normalizeAxis(orientation?.x, ORIENTATION_FALLBACK.x),
    y: normalizeAxis(orientation?.y, ORIENTATION_FALLBACK.y),
    z: normalizeAxis(orientation?.z, ORIENTATION_FALLBACK.z)
  };
}

// World direction -> camera space: x right, y up, z toward the viewer.
function toView(orientation, [dx = 0, dy = 0, dz = 0]) {
  return [0, 1, 2].map((i) => orientation.x[i] * dx + orientation.y[i] * dy + orientation.z[i] * dz);
}

function toScreen(view, scale = SCALE, cx = CENTER, cy = CENTER) {
  return [cx + view[0] * scale, cy - view[1] * scale];
}

// A face's four corners, in order around it, from its outward normal.
function faceCorners(direction) {
  const axis = direction.findIndex((value) => value !== 0);
  const [u, v] = [0, 1, 2].filter((index) => index !== axis);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => {
    const corner = [0, 0, 0];
    corner[axis] = direction[axis];
    corner[u] = a;
    corner[v] = b;
    return corner;
  });
}

// Which way is "up" on each face's label: Z on the sides, back (+Y) on top and bottom.
function faceLabelUp(direction) {
  return direction[2] !== 0 ? [0, 1, 0] : [0, 0, 1];
}

function cross([ax, ay, az], [bx, by, bz]) {
  return [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
}

// The label lies ON its face: an affine map from the face's own flat coordinates (x along its
// right, y down it, each face spanning -1..1) to the screen. A face seen edge-on narrows, and
// its label narrows with it instead of spilling past the edge.
function faceLabelTransform(orientation, direction) {
  const up = faceLabelUp(direction);
  const right = cross(up, direction);
  const screenVector = (world) => {
    const view = toView(orientation, world);
    return [view[0] * SCALE, -view[1] * SCALE];
  };
  const [rx, ry] = screenVector(right);
  const [dx, dy] = screenVector(up.map((value) => -value));
  const [cx, cy] = toScreen(toView(orientation, direction));
  return `matrix(${rx} ${ry} ${dx} ${dy} ${cx} ${cy})`;
}

// Rounded inset tiles leave a broad bevel for edge and corner picking.
function roundedInsetFace(points) {
  const center = points.reduce((sum, point) => [sum[0] + point[0] / 4, sum[1] + point[1] / 4], [0, 0]);
  const inset = points.map(point => point.map((value, axis) => center[axis] + (value - center[axis]) * 0.84));
  const lerp = (a, b, t) => a.map((value, axis) => value + (b[axis] - value) * t).join(" ");
  return inset.map((point, index) => {
    const before = lerp(point, inset[(index + 3) % 4], 0.2);
    const after = lerp(point, inset[(index + 1) % 4], 0.2);
    return `${index ? "L" : "M"}${before} Q${point.join(" ")} ${after}`;
  }).join(" ") + " Z";
}

// What a hovered edge or corner lights, ON the cube, as a CAD view cube does: an edge, a band along
// it across both faces that meet there; a corner, a square on each of its three faces. Each patch is
// `HOVER_BAND` of its face's width deep (faces span -1..1), drawn where its face is in view.
const HOVER_BAND = 0.36;
function hoverPatches(orientation, direction) {
  const axes = [0, 1, 2].filter(axis => direction[axis] !== 0);
  const inward = value => value * (1 - HOVER_BAND);
  return axes.flatMap(normal => {
    const facing = toView(orientation, [0, 1, 2].map(axis => (axis === normal ? direction[axis] : 0)))[2];
    if (facing <= 0.02) return [];
    const others = [0, 1, 2].filter(axis => axis !== normal);
    // On this face, each other axis runs from the edge or corner inward when it is part of it,
    // and across the whole face when it is not (an edge's length).
    const spans = others.map(axis => direction[axis] !== 0 ? [direction[axis], inward(direction[axis])] : [-1, 1]);
    const quad = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([i, j]) => {
      const point = [0, 0, 0];
      point[normal] = direction[normal];
      point[others[0]] = spans[0][i];
      point[others[1]] = spans[1][j];
      return toScreen(toView(orientation, point));
    });
    return [quad.map(point => point.join(",")).join(" ")];
  });
}

function activateOnKey(event, activate) {
  if (event.key !== "Enter" && event.key !== " ") return;
  event.preventDefault();
  event.stopPropagation();
  activate();
}

function ViewPlaneControl({
  showViewPlane,
  isLoading,
  meshData,
  viewPlaneOffsetRight,
  viewPlaneOffsetLeft,
  viewPlaneOffsetBottom = 16,
  viewPlaneOffsetTop,
  activeViewPlaneFace,
  viewPlaneFaces,
  orientation: orientationStore,
  compact = false,
  disabled = false,
  viewPlaneSize,
  viewPlaneHeader = null,
  activateViewPlaneFace,
  orbitViewCube,
  // Turns the view a quarter turn for an arrow round the cube (`ARROWS`); without it the cube has no arrows.
  stepView,
  // Turns the view as an arrow is dragged: `(step, alongPx, starts)`, the pixels from the press the arrow's way (`way`).
  dragView,
  // Eases to the home view, the whole model from the opening direction; without it the ring has no Home.
  goHome,
  // The viewport's light or dark (`lib/viewportTheme.js`): the axes in the one XYZ palette, as the grid's.
  scheme = "light"
}) {
  const AXIS_COLORS = axisColors(scheme);
  // The cube's own subscription to the camera's orientation (`createViewPlaneOrientationStore`):
  // a moving camera re-renders the cube and nothing around it.
  const viewPlaneOrientation = useSyncExternalStore(orientationStore.subscribe, orientationStore.getSnapshot, orientationStore.getSnapshot);
  // A face, an edge or a corner pressed, or the cube turned by a drag (`usage/controls.js`).
  const usage = useControlUsage();
  const { t } = useI18n();
  const [hoveredId, setHoveredId] = useState("");
  const [dragging, setDragging] = useState(false);
  // The arrow being dragged, its tooltip kept out of the way.
  const [draggingArrow, setDraggingArrow] = useState("");
  // A press that moves more than a few pixels is a drag that orbits or rolls, not a click on a face or an arrow.
  const draggedRef = useRef(false);
  const dragCleanupRef = useRef(null);
  useEffect(() => () => dragCleanupRef.current?.(), []);

  useEffect(() => {
    if (!disabled) return;
    dragCleanupRef.current?.();
    setHoveredId("");
  }, [disabled]);

  const showSelector = showViewPlane;
  if (isLoading || !meshData || (!showSelector && !viewPlaneHeader)) {
    return null;
  }

  const orientation = normalizeOrientation(viewPlaneOrientation);
  const faces = (Array.isArray(viewPlaneFaces) ? viewPlaneFaces : [])
    .map((face) => {
      const facing = toView(orientation, face.direction)[2];
      const points = faceCorners(face.direction).map((corner) => toScreen(toView(orientation, corner)));
      const labelTransform = faceLabelTransform(orientation, face.direction);
      return { ...face, facing, points, labelTransform, label: FACE_SIDES[face.id] ? t(`viewCube.face.${FACE_SIDES[face.id]}`) : face.label || "" };
    })
    // A convex cube: the faces turned toward the camera never overlap, so they are all it draws.
    .filter((face) => face.facing > 0.02);
  const edges = VIEW_CUBE_EDGES.filter((edge) => edge.direction.some((sign, axis) =>
    sign && orientation[["x", "y", "z"][axis]][2] * sign > 0.02
  )).map((edge) => {
    const ends = [-1, 1].map((sign) => {
      const point = [...edge.direction];
      point[edge.along] = sign;
      return toScreen(toView(orientation, point));
    });
    return { ...edge, ends };
  });
  const corners = VIEW_CUBE_CORNERS
    .map((corner) => {
      const view = toView(orientation, corner.direction);
      const [x, y] = toScreen(view);
      return { ...corner, x, y, facing: view[2] };
    })
    .filter((corner) => corner.facing > 0.05);
  // Anchor all three axes to one model-space corner, just outside the cube.
  // Their projection follows the cube edges, extending past each positive face.
  const axisOrigin = [-1.08, -1.08, -1.08];
  const [axisX, axisY] = toScreen(toView(orientation, axisOrigin));
  const triad = ["x", "y", "z"].map((axis, index) => {
    const end = [...axisOrigin];
    end[index] = 1.4;
    const [x, y] = toScreen(toView(orientation, end));
    const dx = x - axisX, dy = y - axisY;
    const length = Math.hypot(dx, dy);
    const fallback = axis === "x" ? [1, 0] : axis === "y" ? [0, -1] : [-0.7, -0.7];
    const direction = length > 1 ? [dx / length, dy / length] : fallback;
    // The two adjacent faces determine whether this edge lies behind the cube.
    const visible = ["x", "y", "z"].some((other) => other !== axis && orientation[other][2] < 0);
    // A label sits a little past its axis's end, but never outside the cube's own box: in a corner
    // of the view the box's edge is the view's, which would cut it off.
    return { axis, x, y, lx: inBox(x + direction[0] * 7), ly: inBox(y + direction[1] * 7), visible };
  });

  const hoveredPick = VIEW_CUBE_EDGES.find(edge => edge.id === hoveredId) || VIEW_CUBE_CORNERS.find(corner => corner.id === hoveredId);
  const hoveredPatches = hoveredPick ? hoverPatches(orientation, hoveredPick.direction) : [];

  const sizeStyle = compact ? undefined : {
    width: normalizeCssLength(viewPlaneSize, DEFAULT_VIEW_PLANE_SIZE),
    height: normalizeCssLength(viewPlaneSize, DEFAULT_VIEW_PLANE_SIZE)
  };
  // A press followed to its release: once it has moved a few pixels it is a drag, and `drag(moveEvent, starts)` hears
  // every move from there, `starts` on the first; `done` when it is let go.
  const follow = (event, drag, done) => {
    dragCleanupRef.current?.();
    draggedRef.current = false;
    const startX = event.clientX;
    const startY = event.clientY;
    const move = (moveEvent) => {
      if (!draggedRef.current && Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < 3) return;
      const starts = !draggedRef.current;
      draggedRef.current = true;
      drag(moveEvent, starts);
    };
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      done();
      dragCleanupRef.current = null;
      // Keep the drag flag through the click; the next press clears it.
    };
    dragCleanupRef.current = end;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };
  const startDrag = (event) => {
    if (disabled || event.button !== 0 || typeof orbitViewCube !== "function") return;
    let lastX = event.clientX;
    let lastY = event.clientY;
    follow(event, (moveEvent, starts) => {
      // The drag's first turn says so: the orbit holds its sideways sense from there to the drag's end.
      if (starts) {
        setDragging(true);
        usage.used("view_cube_drag");
      }
      orbitViewCube(moveEvent.clientX - lastX, moveEvent.clientY - lastY, starts);
      lastX = moveEvent.clientX;
      lastY = moveEvent.clientY;
    }, () => setDragging(false));
  };
  // An arrow pressed and moved turns the view with the pointer, as far as it has gone its `way`; let go where it moved,
  // its click is no quarter turn.
  const startArrowDrag = (event, { step, way: [wayX, wayY] }) => {
    draggedRef.current = false;
    if (disabled || event.button !== 0 || typeof dragView !== "function") return;
    const startX = event.clientX;
    const startY = event.clientY;
    follow(event, (moveEvent, starts) => {
      if (starts) {
        setDraggingArrow(step);
        usage.used("view_cube_drag");
      }
      dragView(step, (moveEvent.clientX - startX) * wayX + (moveEvent.clientY - startY) * wayY, starts);
    }, () => setDraggingArrow(""));
  };
  const bottom = typeof viewPlaneOffsetBottom === "number" ? `${viewPlaneOffsetBottom}px` : viewPlaneOffsetBottom;
  const hoverProps = (id) => disabled ? {} : ({
    onPointerEnter: () => setHoveredId(id),
    onPointerLeave: () => setHoveredId((current) => (current === id ? "" : current)),
    onFocus: () => setHoveredId(id),
    onBlur: () => setHoveredId((current) => (current === id ? "" : current))
  });
  const pickProps = (id, title, activate) => ({
    role: "button",
    tabIndex: disabled ? -1 : 0,
    "aria-disabled": disabled,
    "aria-label": title,
    className: `${disabled ? "cursor-default" : "cursor-pointer"} focus:outline-none`,
    onPointerDown: (event) => { event.stopPropagation(); startDrag(event); },
    onClick: (event) => {
      event.stopPropagation();
      if (disabled || draggedRef.current) return;
      usage.used("view_cube");
      activate();
    },
    onKeyDown: (event) => activateOnKey(event, () => { if (!disabled) { usage.used("view_cube"); activate(); } }),
    ...hoverProps(id)
  });

  // The cube's own box: the drawing, which a drag on it orbits.
  const cube = (
    <div
      data-cad-view-cube=""
      className={`pointer-events-auto relative touch-none select-none text-foreground ${CUBE_GREYS_CLASS} ${compact ? "h-20 w-20" : ""} ${dragging ? "cursor-grabbing" : ""}`}
      style={sizeStyle}
      onPointerDown={(event) => { event.stopPropagation(); startDrag(event); }}
    >
      <svg className="absolute inset-0 h-full w-full overflow-visible" viewBox="0 0 100 100" aria-label={t("viewCube.label")}>
        {faces.map((face) => {
          const active = activeViewPlaneFace === face.id;
          const hovered = hoveredId === face.id;
          // Each face shaded by how far it turns from the camera, so the cube reads as solid.
          const shade = `calc(var(--cube-base) + ${face.facing.toFixed(2)} * var(--cube-turn))`;
          // Hovered, a face lights plainly (the patch colour an edge or corner lights with), its
          // label at full strength; the view on screen a little less.
          const fill = hovered
            ? HOVER_FILL
            : active
              ? "color-mix(in oklch, var(--background) var(--cube-active), var(--foreground))"
              : `color-mix(in oklch, var(--background) ${shade}, var(--foreground))`;
          return (
            <g key={face.id} {...pickProps(face.id, viewPlaneTitle(face, t), () => activateViewPlaneFace?.(face.id))}>
              <polygon points={face.points.map((point) => point.join(",")).join(" ")}
                fill="color-mix(in oklch, var(--background) var(--cube-bevel), var(--foreground))" stroke="var(--background)" strokeWidth="0.6" strokeLinejoin="round" />
              <path d={roundedInsetFace(face.points)} fill={fill} pointerEvents="none" style={HOVER_TRANSITION} />
              {/* A face's name: 0.5 of the face's half-size, 10px on a face seen square-on in the 96px cube
                  (the type scale's floor for text drawn into the viewport), foreshortened with its face. */}
              {face.facing > 0.25 ? (
                <text x="0" y="0" transform={face.labelTransform} textAnchor="middle" dominantBaseline="central"
                  fontSize="0.5" fontWeight={hovered || active ? 600 : 500} fill={hovered || active ? "var(--foreground)" : "color-mix(in oklch, var(--foreground) 90%, transparent)"}
                  opacity={Math.min(1, face.facing * 1.6)} pointerEvents="none" aria-hidden="true">
                  {face.label}
                </text>
              ) : null}
            </g>
          );
        })}
        {/* The hovered edge's or corner's patches, on the faces, under the pickers. */}
        {hoveredPatches.map((points, index) => <polygon key={index} points={points} fill={HOVER_FILL}
          stroke="var(--background)" strokeWidth="0.6" strokeLinejoin="round" pointerEvents="none" data-view-cube-hover="" />)}
        {edges.map((edge) => {
          // An edge is a view too: hovered (or the view on screen) it shows as a bar along the
          // cube's edge, where nothing marked it before.
          return (
            <g key={edge.id} {...pickProps(edge.id, viewPlaneTitle(edge, t), () => activateViewPlaneFace?.(edge.id))}>
              <line x1={edge.ends[0][0]} y1={edge.ends[0][1]} x2={edge.ends[1][0]} y2={edge.ends[1][1]}
                stroke="transparent" strokeWidth="8" />
            </g>
          );
        })}
        {corners.map((corner) => {
          // Every corner is an isometric view and shows a dot; the right-front-top one, the
          // usual isometric view, is darker so it is the one to aim for.
          const home = corner.id === HOME_CORNER_ID;
          const tone = home ? 55 : 25;
          return (
            <g key={corner.id} {...pickProps(corner.id, viewPlaneTitle(corner, t), () => activateViewPlaneFace?.(corner.id))}>
              <circle cx={corner.x} cy={corner.y} r="6" fill="transparent" />
              <circle cx={corner.x} cy={corner.y} r={home ? 2.4 : 1.8} pointerEvents="none"
                fill={`color-mix(in oklch, var(--foreground) ${tone}%, var(--background))`}
                stroke="var(--background)" strokeWidth="0.8" />
            </g>
          );
        })}
        <g aria-hidden="true" pointerEvents="none">
          {triad.map(({ axis, x, y, lx, ly, visible }) => (
            <g key={axis} opacity={visible ? 1 : 0.4}>
              <line x1={axisX} y1={axisY} x2={x} y2={y} stroke={AXIS_COLORS[axis]} strokeWidth="1.7" strokeLinecap="round" />
              <text x={lx} y={ly} textAnchor="middle" dominantBaseline="central" fontSize="10" fontWeight="600" fill={AXIS_COLORS[axis]}>
                {axis.toUpperCase()}
              </text>
            </g>
          ))}
        </g>
      </svg>
    </div>
  );

  return (
    <div
      className="pointer-events-none absolute z-30 flex flex-col items-center gap-0" data-view-cube=""
      style={{ ...(viewPlaneOffsetLeft != null ? { left: `${viewPlaneOffsetLeft}px` } : {
        left: "var(--cad-viewport-corner-left, auto)", right: `var(--cad-viewport-corner-right, ${viewPlaneOffsetRight}px)` }),
        ...(viewPlaneOffsetTop != null ? { top: viewPlaneOffsetTop } : { bottom }) }}
    >
      {viewPlaneHeader ? (
        <div className="pointer-events-auto" onPointerDown={(event) => event.stopPropagation()}>
          {viewPlaneHeader}
        </div>
      ) : null}
      {showSelector && typeof stepView === "function" && !compact ? (
        <div className={ARROW_RING_CLASS} data-view-cube-steps="" onPointerDown={(event) => event.stopPropagation()}>
          <div style={{ gridArea: "2 / 2" }}>{cube}</div>
          {ARROWS.map((arrow) => {
            const { step, Icon, area, side, way } = arrow;
            const drags = typeof dragView === "function";
            return (
              <ToolbarButton key={step} label={t(`viewCube.step.${step}`)} tooltipSide={side} disabled={disabled}
                tooltip={drags ? t(`viewCube.step.${step}Tip`) : true} tooltipHidden={draggingArrow === step}
                className={drags ? DRAG_BUTTON_CLASS[way[0] ? "across" : "along"] : ARROW_BUTTON_CLASS} style={{ gridArea: area }}
                data-view-cube-step={step} onPointerDown={drags ? (event) => startArrowDrag(event, arrow) : undefined}
                onClick={(event) => {
                  // The pointer's click that ends a drag has turned the view already; a key's (`detail` 0) never ends one.
                  if (drags && event.detail > 0 && draggedRef.current) return;
                  usage.used("view_cube");
                  stepView(step);
                }}>
                <Icon className="size-glyph-sm" />
              </ToolbarButton>
            );
          })}
          {typeof goHome === "function" ? (
            <ToolbarButton label={t("viewCube.home")} tooltip={t("viewCube.homeTip")} tooltipSide="bottom" disabled={disabled}
              className={ARROW_BUTTON_CLASS} style={{ gridArea: HOME_AREA }} data-view-cube-home=""
              onClick={() => { usage.used("view_home"); goHome(); }}>
              <House className="size-glyph-sm" />
            </ToolbarButton>
          ) : null}
        </div>
      ) : showSelector ? cube : null}
    </div>
  );
}

// Its props change with the camera and the theme, never with the model's pose: a viewer that
// re-renders per animation frame must not rebuild the cube's faces with it.
export default memo(ViewPlaneControl);

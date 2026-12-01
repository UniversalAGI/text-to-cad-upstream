import { useEffect, useState } from "react";
import { axisColors, resolveViewportTheme } from "@cad/core/lib/viewportTheme.js";

// The origin, marked where the grid's red X and green Y meet the blue Z: a short arm along each
// axis from 0,0,0, named at its end, in the view cube's colours and letters (`ViewPlaneControl.js`).
// It is a fixed size on screen whatever the zoom, and drawn over the canvas in a layer that takes
// no pointer, so a click reaches the model behind it and no picture of the scene (a snapshot, a
// library card, the view's capture) ever has it.

// The triad's size: an arm's length on screen when it lies square to the view (seen at a slant it
// is shortened, as the cube's are). A quiet mark, a third of the cube's arms; its lines, their halo
// and the letters' place are drawn in proportion to it.
export const ARM_PX = 18;
const INK_PX = ARM_PX / 14;
const HALO_PX = ARM_PX / 6;
// A letter's centre past its arm's end.
const LABEL_PX = ARM_PX * 0.4;
// An arm seen end-on, shorter than this, is left out with its letter: it would only cover the others.
const END_ON_PX = ARM_PX / 8;
// The letters at the floor of the picture's own text, the cube's letters' size (`docs/design-system.md`).
const LETTER_PX = 10;
const AXES = Object.freeze([["x", [1, 0, 0]], ["y", [0, 1, 0]], ["z", [0, 0, 1]]]);
const tenth = value => Math.round(value * 10) / 10;

/**
 * Where the triad falls in a view `width` x `height` CSS pixels drawn by `camera` (a three.js
 * camera): `{ at: [x, y], arms: [{ axis, x, y, lx, ly }] }`, the arms farthest first, or null when
 * the origin is behind the eye. Each arm runs from `at` along its axis as the camera projects it
 * there (in perspective too, so it lies on the grid's own line), `ARM_PX` long for an axis square
 * to the view; `lx, ly` is its letter's centre.
 */
export function originTriadOnScreen(THREE, camera, width, height) {
  camera.updateMatrixWorld();
  const origin = new THREE.Vector3();
  const depth = -origin.clone().applyMatrix4(camera.matrixWorldInverse).z;
  if (camera.isPerspectiveCamera && depth <= camera.near) return null;
  const toScreen = point => {
    const ndc = point.clone().project(camera);
    return [(ndc.x + 1) * width / 2, (1 - ndc.y) * height / 2];
  };
  const at = toScreen(origin);
  // A step small beside the view, so the projection is as good as straight over it.
  const step = 1e-3 * (camera.isOrthographicCamera ? (camera.top - camera.bottom) / camera.zoom : depth);
  const moved = direction => {
    const [x, y] = toScreen(direction.clone().multiplyScalar(step));
    return [x - at[0], y - at[1]];
  };
  // Pixels for the step square to the view (the camera's own right): what a whole arm is.
  const across = Math.hypot(...moved(new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0)));
  if (!(across > 0)) return null;
  const toward = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 2);
  const arms = AXES.map(([axis, direction]) => {
    const vector = new THREE.Vector3(...direction);
    const [dx, dy] = moved(vector).map(value => value / across * ARM_PX);
    const length = Math.hypot(dx, dy);
    return { axis, length, near: vector.dot(toward), x: at[0] + dx, y: at[1] + dy,
      lx: at[0] + dx + dx / length * LABEL_PX, ly: at[1] + dy + dy / length * LABEL_PX };
  }).filter(arm => arm.length >= END_ON_PX).sort((a, b) => a.near - b.near);
  return { at: at.map(tenth), arms: arms.map(({ axis, x, y, lx, ly }) => ({ axis, x: tenth(x), y: tenth(y), lx: tenth(lx), ly: tenth(ly) })) };
}

/**
 * The triad over the viewport (`ShellViewport`): it follows the camera frame by frame, drawn again
 * only when it moved. `scheme`: the viewport's light or dark, for the axes' colours and the halo
 * of the viewport's canvas that keeps them legible over the model.
 */
export default function OriginTriad({ runtimeRef, hostRef, scheme = "light" }) {
  const [drawn, setDrawn] = useState(null);
  useEffect(() => {
    let frame = 0, painted = "";
    const follow = () => {
      frame = window.requestAnimationFrame(follow);
      const runtime = runtimeRef.current, host = hostRef.current;
      if (!runtime?.camera || !runtime?.THREE || !host) return;
      const next = originTriadOnScreen(runtime.THREE, runtime.camera, host.clientWidth || 1, host.clientHeight || 1);
      const key = JSON.stringify(next);
      if (key !== painted) { painted = key; setDrawn(next); }
    };
    frame = window.requestAnimationFrame(follow);
    return () => window.cancelAnimationFrame(frame);
  }, [runtimeRef, hostRef]);
  if (!drawn) return null;
  const colors = axisColors(scheme);
  const halo = resolveViewportTheme(scheme).canvas;
  return (
    <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-hidden" aria-hidden="true" data-origin-triad="">
      {drawn.arms.map(({ axis, x, y, lx, ly }) => (
        <g key={axis} data-origin-axis={axis}>
          <line x1={drawn.at[0]} y1={drawn.at[1]} x2={x} y2={y} stroke={halo} strokeWidth={HALO_PX} strokeLinecap="round" />
          <line x1={drawn.at[0]} y1={drawn.at[1]} x2={x} y2={y} stroke={colors[axis]} strokeWidth={INK_PX} strokeLinecap="round" />
          <text x={lx} y={ly} textAnchor="middle" dominantBaseline="central" fontSize={LETTER_PX} fontWeight="600" fill={colors[axis]}
            stroke={halo} strokeWidth={LETTER_PX / 5} strokeLinejoin="round" paintOrder="stroke">
            {axis.toUpperCase()}
          </text>
        </g>
      ))}
    </svg>
  );
}

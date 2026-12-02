// The Z axis reaches tens of metres from the origin, and a view can be a fraction of a millimetre
// across. A graphics card keeps every coordinate in 32 bits and places a line's far-off ends across
// the screen with them, so near the origin the line came out cut short or kinked once a view was a few
// hundred micrometres across, and missing from a perspective camera close in. This does the part that
// needs double precision (JavaScript's numbers) before the card sees it: which stretch of the line is
// in view.

// The line is drawn to this far past the view's edge, in clip space, so a clipped end never shows.
const VIEW_MARGIN = 1.1;
const PARALLEL = 1e-9;

/**
 * The part of the vertical line through (`x`, `y`) between heights `lowest` and `highest` that the
 * camera sees, or null when none of it is in view. Drawing only that part keeps the line's ends in
 * view, where a 32-bit card places them exactly.
 */
export function createAxisSpan(THREE) {
  const clipFromWorld = new THREE.Matrix4();
  const worldFromView = new THREE.Matrix4();

  return function visibleAxisSpan(camera, x, y, lowest, highest) {
    clipFromWorld.multiplyMatrices(camera.projectionMatrix, worldFromView.copy(camera.matrixWorld).invert());
    const e = clipFromWorld.elements;
    let low = lowest;
    let high = highest;
    // Each bound is `inside + along * z >= 0` for a point (x, y, z) in clip space (row r of the matrix).
    const bound = (inside, along) => {
      if (Math.abs(along) < PARALLEL) {
        if (inside < 0) high = -Infinity;
        return;
      }
      const edge = -inside / along;
      if (along > 0) low = Math.max(low, edge); else high = Math.min(high, edge);
    };
    const row = (r) => [e[r] * x + e[4 + r] * y + e[12 + r], e[8 + r]];
    const [wInside, wAlong] = row(3);
    bound(wInside, wAlong);
    for (const r of [0, 1]) {
      const [inside, along] = row(r);
      bound(VIEW_MARGIN * wInside + inside, VIEW_MARGIN * wAlong + along);
      bound(VIEW_MARGIN * wInside - inside, VIEW_MARGIN * wAlong - along);
    }
    return low < high ? { low, high } : null;
  };
}

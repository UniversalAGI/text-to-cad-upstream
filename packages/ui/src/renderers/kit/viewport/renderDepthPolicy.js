import { gridFootprint } from "@cad/core/lib/viewer/stageGrid.js";

// The interactive viewer can enable shadows at any time. Keep one compatible
// context for its lifetime; fitCameraDepthToBounds keeps near/far tight on every
// frame, including CAD closeups, instead of replacing the context per preset.
export function viewerLogarithmicDepthBuffer() {
  return false;
}

// The grid's plane and the floor it covers matter even when Floor is off: it is fitted to the view
// each frame (`followGridToView`), so the depth fit reads what it covers as drawn.
export function viewerDepthSettings(runtime) {
  const grid = runtime?.gridHelper;
  return {
    placedObjects: runtime?.placedObjects,
    modelGroup: runtime?.modelGroup,
    groundZ: runtime?.photographicStudio?.ground?.position.z ?? null,
    gridBounds: grid && grid.visible !== false ? gridFootprint(grid) : null
  };
}

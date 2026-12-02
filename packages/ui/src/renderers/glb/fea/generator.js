/**
 * What tells a results GLB without loading the results viewer's chunk. The generators an FEA result GLB names in
 * its mesh's extras: `cad solve`, as text-to-cad 0.11's `cad <type> solve --out DIR` writes `result.glb`, and
 * `cadgen fea`, as the 0.10 Studio line wrote a `.fea.glb` that a project may still hold. And a field result: any
 * other GLB whose meshes carry fields and the ramp they are coloured by, in the shape `cad solve` writes them
 * (`../fieldResult.js`), as a converter of simulation results writes one.
 */
const FEA_GENERATORS = new Set(["cad solve", "cadgen fea"]);

/** Whether a mesh's extras `generator` is an FEA result's. */
export function isFeaGenerator(generator) {
  return FEA_GENERATORS.has(generator);
}

/** Whether `raw` is a colour ramp as a writer gives one: two stops or more, each a position and an RGB triple. */
export function isRamp(raw) {
  return Array.isArray(raw) && raw.length >= 2 && raw.every((stop) =>
    Array.isArray(stop) && Number.isFinite(stop[0]) && Array.isArray(stop[1]) && stop[1].length === 3 && stop[1].every(Number.isFinite));
}

/** Whether a mesh is a field result's: not an FEA result's, its extras a non-empty `fields` list and a `ramp`. */
export function isFieldResultMesh(object) {
  const extras = object?.isMesh && object.geometry ? object.userData || {} : null;
  return Boolean(extras) && !isFeaGenerator(extras.generator) && Array.isArray(extras.fields) && extras.fields.length > 0
    && isRamp(extras.ramp);
}

function carries(root, test) {
  let found = false;
  root?.traverse?.((object) => {
    if (!found && test(object)) found = true;
  });
  return found;
}

/**
 * Whether a loaded scene carries an FEA result: a mesh a solve wrote. Its generator alone says so; what
 * else the result holds is `feaResult.js`'s to read, and one that does not read is the load's alert, never a plain GLB.
 */
export function carriesFeaResult(root) {
  return carries(root, (object) => object?.isMesh && object.geometry && isFeaGenerator(object.userData?.generator));
}

/** Whether a loaded scene carries a field result (`isFieldResultMesh`); one that does not read is the load's alert. */
export function carriesFieldResult(root) {
  return carries(root, isFieldResultMesh);
}

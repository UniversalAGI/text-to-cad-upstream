/**
 * A result's numbers: the small JSON file a result writes beside its picture, read through the workspace from beside
 * the GLB's own `url` (as a glTF's own files are). A CAM plan's job is `result.json` beside its `result.glb`
 * (`cam/useCamResult.jsx`); a simulation result's numbers are `<name>.cfd.json` beside `<name>.cfd.glb`
 * (`cfdResults.js`), its own and those of the results beside it. The one reader of either.
 *
 * The file is asked at the GLB's own version (its URL's `v`), or at `version` where the caller knows when the file was
 * written (a folder's listing says it of the results beside the one open: `CadFolder`'s `beside`), so a file written
 * again is read again rather than answered from the browser's cache.
 *
 * @param {{ readJson?: Function, resolveDependency?: Function } | null} resources  The workspace's (`client.resources`).
 * @param {string} url  A GLB's own asset URL (`entryMeshAssetUrl`) or one beside it.
 * @param {string} name  The JSON file's name, beside that GLB.
 * @param {{ signal?: AbortSignal, version?: string | number | null }} [options]
 */
export async function readBesideJson(resources, url, name, { signal, version = null } = {}) {
  if (typeof resources?.readJson !== "function" || typeof resources?.resolveDependency !== "function" || !url) {
    throw new Error("this view has no workspace to read it from");
  }
  let target = resources.resolveDependency(url, name);
  if (version !== null && version !== undefined && version !== "") {
    const absolute = /^[a-z][a-z0-9+.-]*:/i.test(target);
    const versioned = new URL(target, "http://cad.local/");
    versioned.searchParams.set("v", String(version));
    target = absolute ? versioned.href : `${versioned.pathname}${versioned.search}`;
  }
  return resources.readJson(target, { signal });
}

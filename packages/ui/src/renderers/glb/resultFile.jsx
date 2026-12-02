// Studio's results viewer (studio-base): the FEA, field and CAM results a GLB file can carry, kept out of
// GlbRenderer.jsx, which hands its file here and is handed back the surface to draw.
import { useContext, useEffect, useMemo, useState } from "react";
import { entryMeshAssetUrl } from "@cad/core/lib/entryAssets.js";
import { FilePanelContext, readFilePanel } from "../../file-viewer/filePanel.js";
import { useWorkspaceDocument } from "../workspace/useWorkspaceDocument.js";
import { carriesFeaResult, carriesFieldResult } from "./fea/generator.js";
import { useCamView } from "./cam/useCamResult.jsx";
import { peekResultCarry, releaseResultCarry } from "./resultCarry.js";
import { useCfdResults } from "./useCfdResults.js";
import { useGlbScene } from "./useGlbScene.js";

// The results viewer (`feaView.jsx`), once a result has loaded it, for every result after it.
let feaView = null;
/** Loads the results viewer: its own chunk, which a plain GLB never fetches. */
export const loadFeaView = () => import("./feaView.jsx").then((module) => { feaView = module; return module; });

/**
 * The results viewer for a scene that carries an FEA result or a field result, loaded the first time one does;
 * `pending` while it loads. A plain GLB's is null. Should the chunk fail to load, `error` says so, and the result is
 * not drawn as the plain GLB it is not. `fea`: whether it is an FEA result.
 */
function useFeaView(root) {
  const fea = useMemo(() => carriesFeaResult(root), [root]);
  const wanted = useMemo(() => fea || carriesFieldResult(root), [fea, root]);
  const [kit, setKit] = useState(feaView);
  const [error, setError] = useState(null);
  useEffect(() => {
    if (!wanted || kit || error) return undefined;
    let live = true;
    loadFeaView().then((module) => { if (live) setKit(module); }, (failure) => { if (live) setError(failure); });
    return () => { live = false; };
  }, [wanted, kit, error]);
  return { kit: wanted && kit ? kit : null, pending: wanted && !kit && !error, error: wanted ? error : null, fea };
}

/**
 * The view's panel as a row of a result's Model tab left it (`carried.panel`: on Model, at its width), for the view
 * that row opened, until the panel says otherwise: the file viewer's own (`FilePanelContext`) holds it from then on.
 */
function useCarriedPanel(outer, carried) {
  const panel = useMemo(() => {
    if (!outer || !carried?.panel) return outer;
    const own = { ...readFilePanel(outer.panel), ...readFilePanel(carried.panel) };
    let adopted = false;
    return { get panel() { return adopted ? outer.panel : own; }, change(next) { adopted = true; outer.change(next); } };
  }, [outer, carried]);
  // The file's from its first frame: written as the person's choice would be.
  useEffect(() => { if (panel !== outer) panel.change(panel.panel); }, []);
  return panel;
}

/**
 * A GLB file: its scene, loaded once, drawn by the FEA result viewer when it carries a result (`FeaSurface.jsx`,
 * its own surface over the same shell) and by the GLB surface (`Surface`, GlbRenderer's) otherwise, which draws a
 * field result with the results viewer's chunk (`fields`, null for any other GLB: `useFieldResult.jsx`). A result
 * waits for its viewer as the file loading, so it is framed once, as that viewer draws it.
 *
 * A CAM result (a plan's `result.glb`, its job the `result.json` beside it; or a 0.10 `.cam.glb`) has a viewer of
 * its own (`cam/useCamResult.jsx`), loaded as its own chunk; it waits for it and for the job as the file loading, so
 * it is framed once, as the viewer draws it. A chunk that fails, a job that will not read, or one that is damaged, is
 * the file failing: drawn as a plain GLB, a result would hide its verdict. So the surface is handed the load as the
 * results make it (`loaded`: no scene, and still busy, while a viewer or a job loads; failed with its error) and the
 * CAM viewer and job (`cam`: `{ cv, job }`, nulls for any other GLB).
 *
 * A simulation result (`<name>.cfd.glb`, its numbers the `<name>.cfd.json` beside it) waits for its own numbers too,
 * so its Model tab, the results beside it (`useCfdResults.js`), is there from its first frame (`results`, null for any
 * other GLB). Opened from a row of that tab, the view takes what the view it replaced carried (`resultCarry.js`): its
 * record (the camera, the display, the field, the colours, the surface view and the bar's range) in place of the
 * file's own, and its panel, on Model (`carried`).
 */
export function GlbResultFile({ view: opened, data, surface }) {
  const [carried] = useState(() => peekResultCarry(opened.file.path));
  useEffect(() => { releaseResultCarry(carried); }, [carried]);
  const view = carried ? { ...opened, state: carried.record } : opened;
  const outerPanel = useContext(FilePanelContext);
  const panel = useCarriedPanel(outerPanel, carried);
  const document = useWorkspaceDocument({ view, data });
  const loaded = useGlbScene({ entry: document.entry, resources: document.client.resources });
  const { kit: fv, pending, error, fea } = useFeaView(loaded.scene?.document?.scene);
  const body = fv && fea ? <fv.FeaSurface view={view} document={document} loaded={loaded} fv={fv} />
    : <CamResultSurface view={view} document={document} loaded={loaded} pending={pending} feaError={error} surface={surface} fields={fv} carried={carried} />;
  return panel === outerPanel ? body : <FilePanelContext.Provider value={panel}>{body}</FilePanelContext.Provider>;
}

function CamResultSurface({ view, document, loaded, pending: feaPending, feaError, surface: Surface, fields, carried }) {
  const url = entryMeshAssetUrl(document.entry);
  const { kit: cv, cam: job, pending: camPending, failed: camFailed } = useCamView(loaded.scene?.document,
    { resources: document.client.resources, url });
  const cfd = useCfdResults({ path: view.file.path, client: document.client, url });
  const pending = feaPending || camPending || cfd.pending;
  const shown = {
    ...loaded,
    scene: pending || feaError || camFailed ? null : loaded.scene,
    error: loaded.error || feaError || camFailed,
    busy: loaded.busy || pending
  };
  return <Surface view={view} document={document} loaded={shown} cam={{ cv, job }} fields={fields} results={cfd.results} carried={carried} />;
}

/**
 * Studio (studio-base): whether the page shows the whole of what it opened: the home, a file's view drawn whole (its
 * renderer's `onReady`), or why the file will not open. A host that holds the view out of sight until then (Studio's
 * panel, `studio/notifications/view-shown`) hears it from `apps/mcp/src/host/studioHost.ts`, so a person sees one
 * wait and then the view, never the steps between. Set by `FileViewer`. One per page, as a page is one view.
 */
let shown = false;
const listeners = new Set<() => void>();

export const shownHost = {
  /** Whether the page shows the whole of what it opened now. */
  get: (): boolean => shown,
  set(next: boolean): void {
    if (next === shown) return;
    shown = next;
    for (const listener of listeners) listener();
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

// Studio (studio-base): its own, with nothing of the app's in it, so the shell (`shell.ts`) says it as the app does.
import type { Bridge } from './bridge';

/**
 * Tells a host that holds the view out of sight until it shows the whole of what it opened (`studioViewShown`: Studio's
 * panel) that it does: the app's view drawn whole (`studioHost.ts`, from `shownHost`), or the shell's notice of why there
 * is no view (`shell.ts`). The page declares at `ui/initialize` that it will (`bridge.ts`), so such a host waits for it.
 */
export function sayShown(bridge: Pick<Bridge, 'hostCapabilities' | 'notify'>): void {
  if (bridge.hostCapabilities.studioViewShown) bridge.notify('studio/notifications/view-shown', {});
}

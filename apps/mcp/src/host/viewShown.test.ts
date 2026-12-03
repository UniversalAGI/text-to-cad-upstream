// Studio (studio-base): the page tells a host that holds its view out of sight until it is whole that it is
// (`viewShown.ts`): the page says it will as it initializes, and the shell's notice of why there is no view says it is.
import { afterEach, expect, it, vi } from 'vitest';
import { createBridge } from './bridge';
import { OPENING, say } from './shell';
import { sayShown } from './viewShown';

afterEach(() => { document.body.replaceChildren(); });

const shown = (notify: ReturnType<typeof vi.fn>) => notify.mock.calls.filter(([method]) => method === 'studio/notifications/view-shown').length;

it('says at initialize that it will tell when its view is whole', async () => {
  const listeners = new Set<(event: MessageEvent) => void>();
  let declared: unknown;
  const host = {
    postMessage(message: any) {
      if (message.method !== 'ui/initialize') return;
      declared = message.params.appCapabilities;
      queueMicrotask(() => { for (const listener of listeners) listener({ data: { jsonrpc: '2.0', id: message.id, result: {} }, source: host } as unknown as MessageEvent); });
    },
  };
  const bridge = createBridge(host, { addEventListener: (_type: string, listener: any) => listeners.add(listener), removeEventListener() {} } as any);
  await bridge.initialize({ name: 'CAD', version: 'test' });
  expect(declared).toEqual({ availableDisplayModes: ['fullscreen'], studioViewShown: {} });
});

it('tells only a host that holds its view', () => {
  const notify = vi.fn();
  sayShown({ hostCapabilities: { studioViewShown: {} }, notify });
  sayShown({ hostCapabilities: {}, notify });
  expect(shown(notify)).toBe(1);
});

it("the shell's notice of why there is no view is the whole of the page; its Opening… is not", () => {
  document.body.innerHTML = '<div id="root"></div>';
  const notify = vi.fn();
  const bridge = { hostCapabilities: { studioViewShown: {} }, notify };
  say(OPENING);
  expect(shown(notify)).toBe(0);
  say('CAD could not open that.', bridge as any, 'tabs');
  expect(shown(notify)).toBe(1);
});

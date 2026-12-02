import { useCallback, useEffect, useState } from "react";

const NO_PINS = Object.freeze({ pins: Object.freeze([]), next: 1 });

/**
 * Pin `reading` onto `session`: numbered one past the last number given, so a pin keeps its number for its life
 * (removing one never renumbers the others) and numbering starts at 1 again only once nothing is pinned.
 *
 * @param {{ pins: readonly object[], next: number }} session
 * @param {import("./probeReading.js").ProbeReading} reading
 */
export function addPin(session, reading) {
  const next = session.pins.length ? session.next : 1;
  return { pins: [...session.pins, { number: next, place: reading.place, at: reading.at, point: reading.point }], next: next + 1 };
}

/**
 * Probe's session: the places a person pinned, in the order pinned, each with its number, where it is on the part
 * (`place`, `at`) and where the view drew it (`point`). A pin is a place: it reads the field shown there, whichever
 * that is now (`probeReading.js`'s `valueAt`). It goes with its X, with Clear, or with the scene (a new file or
 * revision). `lit` is the pin whose chip the pointer rests on, its whole reading drawn beside its mark.
 *
 * @param {{ scene: object | null }} options  The scene the readings were taken on.
 */
export function useProbeSession({ scene }) {
  const [session, setSession] = useState(NO_PINS);
  const [lit, light] = useState(0);
  useEffect(() => { setSession(NO_PINS); }, [scene]);
  const pin = useCallback(reading => setSession(current => addPin(current, reading)), []);
  const remove = useCallback(number => setSession(current => ({ ...current, pins: current.pins.filter(item => item.number !== number) })), []);
  const clear = useCallback(() => setSession(NO_PINS), []);
  return { pins: session.pins, pin, remove, clear, lit, light };
}

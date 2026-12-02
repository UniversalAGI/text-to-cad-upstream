import { useCallback, useEffect, useRef, useState } from "react";

const NO_PINS = Object.freeze([]);

/**
 * Probe's session: the readings a person pinned, each as it read when pinned (the field, its units, its value and
 * where), in the order pinned. A pin is a record of what was read: it stays as it is when the field shown changes,
 * and goes with its X, with Clear, or with the scene (a new file or revision).
 *
 * @param {{ scene: object | null }} options  The scene the readings were taken on.
 */
export function useProbeSession({ scene }) {
  const [pins, setPins] = useState(NO_PINS);
  const next = useRef(0);
  useEffect(() => { setPins(NO_PINS); }, [scene]);
  /** Pin a reading of `field`: `{ name, units }` and `reading` (`probeReading.js`'s). */
  const pin = useCallback((field, reading) => {
    next.current += 1;
    const key = String(next.current);
    setPins(list => [...list, { key, name: field.name, units: field.units, value: reading.value, at: reading.at, point: reading.point }]);
  }, []);
  const remove = useCallback(key => setPins(list => list.filter(item => item.key !== key)), []);
  const clear = useCallback(() => setPins(NO_PINS), []);
  return { pins, pin, remove, clear };
}

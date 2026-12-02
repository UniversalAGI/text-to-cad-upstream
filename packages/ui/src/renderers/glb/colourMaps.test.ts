import { describe, expect, it } from 'vitest';
import { COLOUR_MAPS, colourMap } from './colourMaps.js';

describe('the colour maps', () => {
  it('are the reservoir viewer\'s four, in its order, each either way round; a result opens in jet', () => {
    expect(COLOUR_MAPS.map((map: { id: string }) => map.id)).toEqual(['viridis', 'coolwarm', 'jet', 'seismic']);
    expect(colourMap(null).map.id).toBe('jet');
    for (const map of COLOUR_MAPS) {
      expect(map.ramp[0][0]).toBe(0);
      expect(map.ramp.at(-1)[0]).toBe(1);
      expect(map.reversedRamp.map(([, rgb]: [number, number[]]) => rgb)).toEqual([...map.ramp].reverse().map(([, rgb]: [number, number[]]) => rgb));
    }
  });

  it('reads a saved view\'s map: its id and whether it is reversed; an old "-r" id reversed; an id it does not know, jet', () => {
    const jet = COLOUR_MAPS.find((map: { id: string }) => map.id === 'jet');
    expect(colourMap('jet')).toEqual({ map: jet, reversed: false, ramp: jet.ramp });
    expect(colourMap('jet', true)).toEqual({ map: jet, reversed: true, ramp: jet.reversedRamp });
    expect(colourMap('seismic-r').reversed).toBe(true);
    expect(colourMap('seismic-r').map.id).toBe('seismic');
    for (const unknown of [null, undefined, '', 'turbo']) expect(colourMap(unknown).map.id).toBe('jet');
  });
});

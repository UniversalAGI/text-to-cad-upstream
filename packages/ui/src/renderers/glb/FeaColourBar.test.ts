import { describe, expect, it } from 'vitest';
import { colourBarText, valuePlaces } from './FeaColourBar.jsx';

describe('the colour bar\'s words', () => {
  it('are a field\'s word, its units apart, and its range and the bar\'s, at the load shown', () => {
    const stress = { attribute: '_von_mises', name: 'von Mises stress', units: 'MPa', min: 0, max: 47.3, component: null };
    expect(colourBarText(stress, [0, 47.3])).toEqual({ title: 'Stress', units: 'MPa', min: '0.0', max: '47.3', from: '0.0', to: '47.3' });
    expect(colourBarText(stress, [0, 94.6], [0, 100])).toMatchObject({ min: '0.0', max: '94.6', from: '0', to: '100' });
    expect(colourBarText({ attribute: '_displacement', name: 'displacement', units: 'mm', min: 0, max: 0.214, component: null }, [0, 0.214]))
      .toMatchObject({ title: 'Displacement', units: 'mm', min: '0.000', max: '0.214' });
    // A field result's is called by the name the file gives it; a vector's part by its axis after it; no units, none shown.
    expect(colourBarText({ attribute: '_cp', name: 'Cp', units: '', min: -2.4, max: 0.341, component: null }, [-2.4, 0.341]))
      .toMatchObject({ title: 'Cp', units: '', min: '\u22122.40', max: '0.34' });
    expect(colourBarText({ attribute: '_u', name: 'U', units: 'm/s', min: -3, max: 4, component: 0 }, [-3, 4]).title).toBe('U X');
  });
});

describe('where the bar\'s values stand', () => {
  const words = { minText: '396', maxText: '412', fromText: '390', toText: '420' };

  it('stand beside their handles, the bar\'s own ends shown where they clear them', () => {
    expect(valuePlaces({ low: 20, high: 80, horizontal: false, railPx: 240, ...words })).toEqual({ low: 20, high: 80, showFrom: true, showTo: true });
    // A handle at an end: the bar's own end there gives way.
    expect(valuePlaces({ low: 0, high: 100, horizontal: false, railPx: 240, ...words })).toMatchObject({ showFrom: false, showTo: false });
  });

  it('spread round their middle where they would meet, and stay on the bar', () => {
    const near = valuePlaces({ low: 50, high: 52, horizontal: false, railPx: 240, ...words });
    expect(near.high - near.low).toBeCloseTo((22 / 240) * 100, 6);
    expect((near.low + near.high) / 2).toBeCloseTo(51, 6);
    const top = valuePlaces({ low: 99, high: 100, horizontal: false, railPx: 240, ...words });
    expect(top.high).toBeLessThanOrEqual(100);
    // Flat, each value stays whole on the bar: half its width in from each end.
    const flat = valuePlaces({ low: 0, high: 100, horizontal: true, railPx: 280, ...words });
    expect(flat.low).toBeGreaterThan(0);
    expect(flat.high).toBeLessThan(100);
  });
});

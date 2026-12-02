import { describe, expect, it } from 'vitest';
import { colourBarText } from './FeaColourBar.jsx';

describe('the colour bar\'s words', () => {
  it('are a field\'s word and its range, at the load shown', () => {
    const stress = { attribute: '_von_mises', name: 'von Mises stress', units: 'MPa', min: 0, max: 47.3 };
    expect(colourBarText(stress, [0, 47.3])).toEqual({ title: 'Stress [MPa]', min: '0.0', max: '47.3' });
    expect(colourBarText(stress, [0, 94.6])).toEqual({ title: 'Stress [MPa]', min: '0.0', max: '94.6' });
    expect(colourBarText({ attribute: '_displacement', name: 'displacement', units: 'mm', min: 0, max: 0.214 }, [0, 0.214]))
      .toEqual({ title: 'Displacement [mm]', min: '0.000', max: '0.214' });
    // A field without units has no brackets; a field result's is called by the name the file gives it.
    expect(colourBarText({ attribute: '_cp', name: 'Pressure Coefficient', units: '', min: -2.4, max: 0.341 }, [-2.4, 0.341]))
      .toEqual({ title: 'Pressure Coefficient', min: '\u22122.40', max: '0.34' });
  });
});

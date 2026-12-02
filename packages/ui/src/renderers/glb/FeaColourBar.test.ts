import { describe, expect, it } from 'vitest';
import { colourBarText } from './FeaColourBar.jsx';

describe('the colour bar\'s words', () => {
  it('are a field\'s word and the range it is drawn over, each end to the range\'s figures, the high end with its units', () => {
    const stress = { attribute: '_von_mises', name: 'von Mises stress', units: 'MPa', min: 0, max: 47.3 };
    expect(colourBarText(stress, [0, 47.3])).toEqual({ word: 'Stress', min: '0.0', max: '47.3 MPa' });
    expect(colourBarText(stress, [0, 94.6])).toEqual({ word: 'Stress', min: '0.0', max: '94.6 MPa' });
    expect(colourBarText(stress, [-5, 20])).toEqual({ word: 'Stress', min: '\u22125.0', max: '20.0 MPa' });
    expect(colourBarText({ attribute: '_displacement', name: 'displacement', units: 'mm', min: 0, max: 0.214 }, [0, 0.214])).toEqual({ word: 'Displacement', min: '0.000', max: '0.214 mm' });
  });
});

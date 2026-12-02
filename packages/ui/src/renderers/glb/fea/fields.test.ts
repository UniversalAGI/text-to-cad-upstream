import { describe, expect, it } from 'vitest';
import { FIELD_WORDS, fieldWord } from './fields.js';

describe('the fields', () => {
  it('name the two a static result carries in plain words, and fall back to the file\'s name for any other', () => {
    expect(FIELD_WORDS).toEqual({ _von_mises: 'Stress', _displacement: 'Displacement' });
    expect(fieldWord({ attribute: '_VON_MISES', name: 'von Mises stress' })).toBe('Stress');
    expect(fieldWord({ attribute: '_displacement', name: 'displacement' })).toBe('Displacement');
    expect(fieldWord({ attribute: '_vorticity', name: 'vorticity' })).toBe('vorticity');
  });

  it('name a platform model\'s fields as the platform does, from the attribute the file holds each in, a component shown named for it', () => {
    expect(fieldWord({ attribute: '_CP', name: 'Cp' })).toBe('Pressure Coefficient');
    expect(fieldWord({ attribute: '_wallshearstress_x', name: 'WallShearStress_x' })).toBe('Wall Shear Stress (x)');
    expect(fieldWord({ attribute: '_wallshearstress', name: 'WallShearStress[1]', component: 1 })).toBe('Wall Shear Stress[1]');
  });
});

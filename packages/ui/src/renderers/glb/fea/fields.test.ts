import { describe, expect, it } from 'vitest';
import { FIELD_WORDS, fieldTitle, fieldWord, partAxis } from './fields.js';

describe('the fields', () => {
  it('name the two a static result carries in plain words, and fall back to the file\'s name for any other', () => {
    expect(FIELD_WORDS).toEqual({ _von_mises: 'Stress', _displacement: 'Displacement' });
    expect(fieldWord({ attribute: '_VON_MISES', name: 'von Mises stress' })).toBe('Stress');
    expect(fieldWord({ attribute: '_displacement', name: 'displacement', component: 1 })).toBe('Displacement[1]');
    expect(fieldWord({ attribute: '_vorticity', name: 'vorticity' })).toBe('vorticity');
  });

  it('call a field result\'s fields by the names its file gives them, with no table of names of their own', () => {
    expect(fieldWord({ attribute: '_CP', name: 'Cp' })).toBe('Cp');
    expect(fieldWord({ attribute: '_wallshearstress_x', name: 'WallShearStress_x' })).toBe('WallShearStress_x');
  });

  it('title a part by its axis, not by the value it reads inside its array: a vector\'s component and an array to an axis alike', () => {
    expect([partAxis(0), partAxis(2), partAxis(4), partAxis(null), partAxis(undefined)]).toEqual(['X', 'Z', '5', null, null]);
    expect(fieldTitle({ attribute: '_u', name: 'U', component: 0, axis: 0 })).toBe('U X');
    // The file's `WallShearStress_y` array, folded into WallShearStress: its one value read, its axis Y.
    expect(fieldTitle({ attribute: '_wallshearstress_y', name: 'WallShearStress', component: null, axis: 1 })).toBe('WallShearStress Y');
    expect(fieldTitle({ attribute: '_wallshearstress', name: 'WallShearStress', component: null, axis: null })).toBe('WallShearStress');
    expect(fieldTitle({ attribute: '_von_mises', name: 'von Mises stress', component: null })).toBe('Stress');
  });
});

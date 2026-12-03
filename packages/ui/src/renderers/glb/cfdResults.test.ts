import { describe, expect, it } from 'vitest';
import { cfdMeasureText, cfdNumbersName, cfdResultGroups, cfdRowTitle, cfdSiblings, cfdStem, isCfdResult, readCfdNumbers } from './cfdResults.js';

// A `.cfd.json` as CADx writes one (`blended_wing_drone-30mps-4deg-1km.cfd.json`, trimmed).
const numbers = (velocity: number | string, angle: number, document = 'assemblies/blended_wing_drone.step') => ({
  generator: 'CADx simulation result', analysis: 'aerodynamics', document, findings: [] as unknown[],
  verdict: { headline: 'Lift 65.06 N' },
  measurements: { outputs: [{ name: 'Lift', value: 65.06, units: 'N' }], conditions: [
    { name: 'Velocity', value: velocity, units: 'm/s' }, { name: 'Angle of attack', value: angle, units: 'deg' }, { name: 'Altitude', value: 1, units: 'km' },
  ], source: 'simulations/aerodynamics/pressure.vtp', time: null },
});
const result = (stem: string, json: unknown) => ({ stem, numbers: readCfdNumbers(json) });

describe('a simulation result by its name', () => {
  it('is a .cfd.glb, its numbers the .cfd.json of the same name beside it', () => {
    expect(isCfdResult('/m/wing-30mps.cfd.glb')).toBe(true);
    expect([isCfdResult('/m/wing.glb'), isCfdResult('/m/.cfd.glb'), isCfdResult('/m/wing.cfd.json'), isCfdResult('/m/result.glb')]).toEqual([false, false, false, false]);
    expect([cfdStem('/m/wing-30mps.cfd.glb'), cfdNumbersName('/m/wing-30mps.cfd.glb')]).toEqual(['wing-30mps', 'wing-30mps.cfd.json']);
  });
  it('is one of a run with every other result in its folder, and with nothing else', () => {
    expect(cfdSiblings('/m/wing-30mps.cfd.glb', '/m/wing-40mps.cfd.glb')).toBe(true);
    expect(cfdSiblings('C:\\m\\wing-30mps.cfd.glb', 'C:/m/tail-5mps.cfd.glb')).toBe(true);
    // At the top of a disk, its folder the top itself.
    expect([cfdSiblings('/wing-30mps.cfd.glb', '/tail-5mps.cfd.glb'), cfdSiblings('/wing-30mps.cfd.glb', '/m/wing-30mps.cfd.glb')]).toEqual([true, false]);
    expect([cfdSiblings('/m/wing-30mps.cfd.glb', '/n/wing-30mps.cfd.glb'), cfdSiblings('/m/wing-30mps.cfd.glb', '/m/fields.glb'),
      cfdSiblings('/m/fields.glb', '/m/wing-30mps.cfd.glb')]).toEqual([false, false, false]);
  });
});

describe('its numbers', () => {
  it('are its outputs and conditions in the file\'s order, its analysis, its findings\' words and its part; another file\'s are none', () => {
    const json = numbers(30, 4);
    json.findings = [{ severity: 'info', code: 'mesh', message: 'Mesh converged to 1%' }, { severity: 'info', code: 'none' }, 'loose words'];
    expect(readCfdNumbers(json)).toEqual({
      outputs: [{ name: 'Lift', value: 65.06, units: 'N' }],
      conditions: [{ name: 'Velocity', value: 30, units: 'm/s' }, { name: 'Angle of attack', value: 4, units: 'deg' }, { name: 'Altitude', value: 1, units: 'km' }],
      analysis: 'aerodynamics', notes: ['Mesh converged to 1%'], document: 'assemblies/blended_wing_drone.step', geometry: '', model: '',
    });
    // The fixture's: no outputs, no conditions, no analysis and no part.
    expect(readCfdNumbers({ generator: 'CADx simulation result', findings: [], verdict: { headline: 'U 0 to 5.831' }, measurements: { outputs: [], conditions: [] } }))
      .toEqual({ outputs: [], conditions: [], analysis: '', notes: [], document: '', geometry: '', model: '' });
    expect([readCfdNumbers({ generator: 'cad plan' }), readCfdNumbers([]), readCfdNumbers(null)]).toEqual([null, null, null]);
    // An output or a condition with no value to show is left out.
    json.measurements.conditions.push({ name: 'Mach', value: null as unknown as number, units: '' });
    json.measurements.outputs.push({ name: 'Moment', value: Number.NaN, units: 'N m' });
    expect([readCfdNumbers(json)!.conditions.length, readCfdNumbers(json)!.outputs.length]).toEqual([3, 1]);
  });
});

describe('its row', () => {
  it('reads its conditions, values with their units, the minus the real one; with none, its name', () => {
    expect(cfdRowTitle(readCfdNumbers(numbers(30, 4)), 'wing')).toBe('30 m/s · 4 deg · 1 km');
    // Each as Results reads it: a value with its units, or alone.
    expect([cfdMeasureText({ value: -2.5, units: 'N' }), cfdMeasureText({ value: 'cruise', units: '' })]).toEqual(['−2.5 N', 'cruise']);
    expect(cfdRowTitle(readCfdNumbers(numbers(12.5, -2)), 'wing')).toBe('12.5 m/s · −2 deg · 1 km');
    const unitless = numbers(30, 4);
    unitless.measurements.conditions = [{ name: 'Case', value: 'cruise' as unknown as number, units: '' }];
    expect(cfdRowTitle(readCfdNumbers(unitless), 'wing')).toBe('cruise');
    expect(cfdRowTitle(readCfdNumbers({ generator: 'CADx simulation result' }), 'box-fixture-slice-demo')).toBe('box-fixture-slice-demo');
  });
});

describe('a folder of results', () => {
  it('is ordered by part, then by each condition\'s value numerically in the file\'s order, then by name; grouped by part', () => {
    const results = [
      result('wing-50-2', numbers(50, 2)), result('wing-10-6', numbers(10, 6)), result('wing-10-12', numbers(10, 12)),
      result('wing-10-2', numbers(10, 2)), result('tail-30-4', numbers(30, 4, 'assemblies/SurveyVtail.step')),
      result('box', { generator: 'CADx simulation result', verdict: { headline: 'U 0 to 5.831' } }),
      result('tail-5-4', numbers(5, 4, 'assemblies/SurveyVtail.step')),
    ];
    const groups = cfdResultGroups(results);
    // Parts by name, case aside ("blended…" before "SurveyVtail…"); a result run on no part last.
    expect(groups.map(group => [group.part, group.results.map(entry => entry.stem)])).toEqual([
      ['blended_wing_drone.step', ['wing-10-2', 'wing-10-6', 'wing-10-12', 'wing-50-2']],
      ['SurveyVtail.step', ['tail-5-4', 'tail-30-4']],
      ['', ['box']],
    ]);
    // Numerically, not as text: 10 before 50, 6 before 12.
    expect(cfdResultGroups(results.slice(0, 4)).map(group => group.results.map(entry => entry.stem))).toEqual([['wing-10-2', 'wing-10-6', 'wing-10-12', 'wing-50-2']]);
    // The same conditions: by name, numbers in it read as numbers.
    expect(cfdResultGroups([result('run-10', numbers(30, 4)), result('run-9', numbers(30, 4))])[0].results.map(entry => entry.stem)).toEqual(['run-9', 'run-10']);
    // Words after numbers.
    expect(cfdResultGroups([result('b', numbers('cruise', 4)), result('a', numbers(30, 4))])[0].results.map(entry => entry.stem)).toEqual(['a', 'b']);
  });
});

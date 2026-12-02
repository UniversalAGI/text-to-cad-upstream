import { BufferAttribute, BufferGeometry, Mesh, MeshBasicMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import { colourMap } from './colourMaps.js';
import { feaRamp } from './fieldResult.js';
import { CREASE_DEGREES, DEFAULT_SURFACE_VIEW, drawField, rampTexture, rampTransform, releaseField, smoothValues, surfaceView } from './fieldSurface.js';

const { ramp: JET } = colourMap('jet');

/*
 * Triangles as a CFD export writes them: every triangle its own three corners (no point shared), each corner holding
 * its triangle's one value.
 */
function facets(triangles: number[][][], values: number[], parts?: number[]) {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(triangles.flat(2)), 3));
  geometry.setAttribute('_pressure', new BufferAttribute(new Float32Array(values.flatMap((value) => [value, value, value])), 1));
  if (parts) geometry.setAttribute('_part', new BufferAttribute(new Float32Array(parts.flatMap((part) => [part, part, part])), 1));
  return new Mesh(geometry, new MeshBasicMaterial());
}
const stored = (mesh: Mesh) => mesh.geometry.getAttribute('_pressure').array as Float32Array;
const field = { attribute: '_pressure', name: 'Pressure', units: 'Pa', min: 0, max: 10, attributeScale: 1, noValue: null, component: null };

// Two unit right triangles sharing the edge (1,0,0)-(0,1,0): flat, one plane.
const FLAT = [[[0, 0, 0], [1, 0, 0], [0, 1, 0]], [[1, 0, 0], [1, 1, 0], [0, 1, 0]]];
// The same two, the second folded down along their edge by `degrees` from flat.
const folded = (degrees: number) => {
  const turn = (degrees * Math.PI) / 180;
  // The far corner (1,1,0) turned about the shared edge's line x + y = 1.
  const [mx, my] = [0.5, 0.5];
  const [dx, dy] = [0.5, 0.5];
  const far = [mx + dx * Math.cos(turn), my + dy * Math.cos(turn), -Math.SQRT2 * 0.5 * Math.sin(turn)];
  return [FLAT[0], [[1, 0, 0], far, [0, 1, 0]]];
};

describe('the smooth view', () => {
  it('gives the corners two flat triangles share the area-weighted mean, and their own corners their own value', () => {
    const mesh = facets(FLAT, [0, 10]);
    const smooth = smoothValues(mesh, stored(mesh));
    // Corners 1 and 2 of the first triangle, 0 and 2 of the second, stand on the shared edge.
    expect([...smooth]).toEqual([0, 5, 5, 5, 10, 5]);
  });

  it('weighs each triangle by its area', () => {
    const mesh = facets([[[0, 0, 0], [3, 0, 0], [0, 1, 0]], [[3, 0, 0], [0, 1, 0], [0.5, 0.75, 0]]], [0, 10]);
    const smooth = smoothValues(mesh, stored(mesh));
    // Areas 1.5 and 0.125 on the shared edge.
    expect(smooth[1]).toBeCloseTo((0 * 1.5 + 10 * 0.125) / 1.625, 5);
  });

  it(`never carries a value across a crease past ${CREASE_DEGREES} degrees: a block's corner, a trailing edge`, () => {
    for (const degrees of [90, 170]) {
      const mesh = facets(folded(degrees), [0, 10]);
      expect([...smoothValues(mesh, stored(mesh))]).toEqual([0, 0, 0, 10, 10, 10]);
    }
    // A gentle fold, as the facets of a curved surface turn, is smoothed.
    const gentle = facets(folded(20), [0, 10]);
    expect(smoothValues(gentle, stored(gentle))[1]).toBeCloseTo(5, 5);
  });

  it('never carries a value from one part to another, nor counts a corner without a value', () => {
    const parts = facets(FLAT, [0, 10], [0, 1]);
    expect([...smoothValues(parts, stored(parts))]).toEqual([0, 0, 0, 10, 10, 10]);
    const holed = facets(FLAT, [Number.NaN, 10]);
    const smooth = smoothValues(holed, stored(holed));
    expect(Number.isNaN(smooth[0])).toBe(true);
    expect(smooth[1]).toBe(10);
  });
});

describe('the colour at each pixel', () => {
  // What the ramp texture gives at texture coordinate x of its first row, sampled linearly and clamped at its edges.
  const sample = (texture: ReturnType<typeof rampTexture>, x: number) => {
    const { data, width } = texture.image as { data: Uint8Array, width: number };
    const at = Math.min(Math.max(x * width - 0.5, 0), width - 1);
    const [i, f] = [Math.floor(at), at - Math.floor(at)];
    const j = Math.min(i + 1, width - 1);
    return [0, 1, 2].map((k) => (data[i * 4 + k] * (1 - f) + data[j * 4 + k] * f) / 255);
  };
  // The coordinate a pixel samples for `value`: the vertex's (`drawField`), through the texture's transform.
  const coordinate = (value: number, range: [number, number]) => {
    const { repeat, offset } = rampTransform([field.min, field.max], range);
    return ((value - field.min) / (field.max - field.min)) * repeat + offset;
  };

  it("reads the bar's colour for its value, between the handles and past them", () => {
    const texture = rampTexture(JET);
    const range: [number, number] = [2, 8];
    for (const value of [2, 3.5, 5, 6.4, 8]) {
      const want = feaRamp((value - range[0]) / (range[1] - range[0]), JET);
      sample(texture, coordinate(value, range)).forEach((channel, k) => expect(channel).toBeCloseTo(want[k], 1));
    }
    // Past an end, the end's colour.
    expect(sample(texture, coordinate(0, range))).toEqual(sample(texture, coordinate(2, range)));
    expect(sample(texture, coordinate(10, range))).toEqual(sample(texture, coordinate(8, range)));
  });

  it("passes through the ramp's middle halfway between two values, where blended vertex colours would not", () => {
    const texture = rampTexture(JET);
    // Halfway between the low end's blue and the high end's red, Jet is the yellow-green of its middle.
    const middle = sample(texture, (coordinate(0, [0, 10]) + coordinate(10, [0, 10])) / 2);
    const want = feaRamp(0.5, JET);
    middle.forEach((channel, k) => expect(channel).toBeCloseTo(want[k], 1));
  });
});

describe('drawing a field', () => {
  it('lays each view as a texture coordinate per vertex, and the bar as the texture transform alone', () => {
    const mesh = facets(FLAT, [0, 10]);
    const texture = rampTexture(JET);
    expect(drawField([mesh], field, 'computed', [0, 10], texture)).toBe(true);
    const uv = () => [...(mesh.geometry.getAttribute('uv').array as Float32Array)].filter((_, i) => i % 2 === 0);
    expect(uv()).toEqual([0, 0, 0, 1, 1, 1]);
    expect(mesh.userData.cadDataRamp).toBe(texture);
    expect(drawField([mesh], field, 'smooth', [0, 10], texture)).toBe(false);
    expect(uv()).toEqual([0, 0.5, 0.5, 0.5, 1, 0.5]);
    // A handle dragged: the coordinates stay, the transform moves.
    const before = mesh.geometry.getAttribute('uv').version;
    drawField([mesh], field, 'smooth', [2, 8], texture);
    expect(mesh.geometry.getAttribute('uv').version).toBe(before);
    expect(texture.repeat.x).toBeCloseTo(rampTransform([0, 10], [2, 8]).repeat, 9);
    releaseField([mesh]);
    expect([mesh.userData.cadDataRamp, mesh.userData.cadDataColors]).toEqual([undefined, false]);
  });

  it('draws a field of one value (its min its max) in the low end\'s colour, every number finite', () => {
    const flat = { ...field, min: 5, max: 5 };
    const mesh = facets(FLAT, [5, 5]);
    const texture = rampTexture(JET);
    drawField([mesh], flat, 'computed', [5, 5], texture);
    expect([...(mesh.geometry.getAttribute('uv').array as Float32Array)].filter((_, i) => i % 2 === 0)).toEqual([0, 0, 0, 0, 0, 0]);
    const { repeat, offset } = rampTransform([5, 5], [5, 5]);
    expect([repeat, offset]).toEqual([0, 0.5 / 256]);
    expect([texture.repeat.x, texture.offset.x]).toEqual([0, 0.5 / 256]);
  });

  it('lays a log scale as each value\'s logarithm along the field\'s, where the field and the range are above zero; else in proportion', () => {
    const wide = { ...field, min: 1, max: 100 };
    const mesh = facets(FLAT, [10, 100]);
    const texture = rampTexture(JET);
    const uv = () => [...(mesh.geometry.getAttribute('uv').array as Float32Array)].filter((_, i) => i % 2 === 0);
    drawField([mesh], wide, 'computed', [10, 100], texture, 'log');
    uv().forEach((x, i) => expect(x).toBeCloseTo([0.5, 0.5, 0.5, 1, 1, 1][i], 6));
    const log = rampTransform([0, Math.log(100)], [Math.log(10), Math.log(100)]);
    expect([texture.repeat.x, texture.offset.x].map((n) => Number(n.toFixed(9)))).toEqual([log.repeat, log.offset].map((n) => Number(n.toFixed(9))));
    // A range down to zero has no logarithm: drawn in proportion.
    drawField([mesh], wide, 'computed', [0, 100], texture, 'log');
    uv().forEach((x, i) => expect(x).toBeCloseTo([9 / 99, 9 / 99, 9 / 99, 1, 1, 1][i], 6));
    expect(texture.repeat.x).toBeCloseTo(rampTransform([1, 100], [0, 100]).repeat, 9);
  });

  it('opens in one view, set in one place', () => {
    expect(surfaceView(null)).toBe(DEFAULT_SURFACE_VIEW);
    expect(surfaceView('computed')).toBe('computed');
  });
});

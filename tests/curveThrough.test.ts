import { describe, expect, it } from 'vitest';
import { cubicAt, type Cubic } from '../src/pattern/curveFit';
import { closestCurve, curvesThrough, largestMiss, MISS_WARNING, replaceEdge, sampleIndex } from '../src/pattern/curveThrough';
import type { PatternPoint, Vec2 } from '../src/types';

const along = (curve: Cubic, count: number): Vec2[] =>
  Array.from({ length: count }, (_, i) => cubicAt(curve, (i + 1) / (count + 1)));
const ends = (curve: Cubic, samples: Vec2[]): Vec2[] => [curve[0], ...samples, curve[3]];
const square = (edge?: PatternPoint['edge']): PatternPoint[] => [
  { x: 0, y: 0 },
  edge ? { x: 20, y: 0, edge } : { x: 20, y: 0 },
  { x: 20, y: 30 },
  { x: 0, y: 30 },
];
const cross = (a: Vec2, b: Vec2) => (a.x * b.y - a.y * b.x) / (Math.hypot(a.x, a.y) * Math.hypot(b.x, b.y));

/** Curves as they occur in patterns, sampled from A to B. */
const shapes: Record<string, Cubic> = {
  armhole: [{ x: 0, y: 24 }, { x: -6, y: 18 }, { x: -6, y: 0 }, { x: 8, y: 0 }],
  neckline: [{ x: 0, y: 0 }, { x: 0, y: -5 }, { x: 3, y: -8 }, { x: 8, y: -8 }],
  hip: [{ x: 0, y: 0 }, { x: 2, y: 5 }, { x: 4, y: 12 }, { x: 4, y: 20 }],
  'half sleeve cap': [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 9, y: 15 }, { x: 17, y: 15 }],
};
const wave = [0, 5, -5, 5, -5, 0].map((y, i) => ({ x: i * 8, y }));

describe('curve through samples', () => {
  for (const [name, curve] of Object.entries(shapes)) {
    it(`finds the ${name} from a few samples`, () => {
      for (const count of [4, 6, 10]) {
        const fitted = closestCurve(ends(curve, along(curve, count)));
        expect(fitted[0]).toEqual(curve[0]);
        expect(fitted[3]).toEqual(curve[3]);
        expect(largestMiss([fitted], along(curve, 100))).toBeLessThan(0.1);
      }
    });
  }

  it('passes a single sample', () => {
    const sample = { x: 6, y: 4 };
    const fitted = closestCurve([{ x: 0, y: 0 }, sample, { x: 20, y: 0 }]);
    expect(largestMiss([fitted], [sample])).toBeLessThan(0.01);
  });

  it('misses a wave that one curve cannot follow, which several can', () => {
    expect(largestMiss([closestCurve(wave)], wave)).toBeGreaterThan(MISS_WARNING);
    const curves = curvesThrough(wave);
    expect(curves.length).toBeGreaterThan(1);
    expect(largestMiss(curves, wave)).toBeLessThan(0.11);
    for (let i = 1; i < curves.length; i += 1) {
      const [, , before, join] = curves[i - 1]!;
      const after = curves[i]![1];
      expect(cross({ x: join.x - before.x, y: join.y - before.y }, { x: after.x - join.x, y: after.y - join.y })).toBeCloseTo(0);
    }
  });

  it('does not make loops to reach samples on both sides', () => {
    const zigzag = [[0, 0], [7, 6], [15, -6], [23, 6], [31, -6], [38, 0]].map(([x, y]) => ({ x: x!, y: y! }));
    const curve = closestCurve(zigzag);
    const row = [curve[0], ...along(curve, 100), curve[3]];
    const length = row.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - row[i]!.x, p.y - row[i]!.y), 0);
    expect(length).toBeLessThan(70);
    expect(largestMiss([curve], zigzag)).toBeGreaterThan(MISS_WARNING);
  });

  it('puts a new sample where it makes the smallest detour', () => {
    const points = [{ x: 0, y: 0 }, { x: 10, y: 5 }, { x: 20, y: 0 }];
    expect(sampleIndex(points, { x: 4, y: 3 })).toBe(1);
    expect(sampleIndex(points, { x: 16, y: 3 })).toBe(2);
  });
});

describe('turning an edge into a curve', () => {
  const marks = { allowance: 2.5, notches: [0.25, 0.75], darts: [{ at: 0.5, width: 2, tip: { x: -8, y: 0 } }] };

  it('keeps the edge, its number and its marks with one curve', () => {
    const points = square(marks);
    const { points: outline, edgeMap } = replaceEdge(points, 1, [closestCurve([points[1]!, { x: 24, y: 15 }, points[2]!])]);
    expect(outline.map(({ x, y }) => [x, y])).toEqual(points.map(({ x, y }) => [x, y]));
    expect([0, 1, 2, 3].map(edgeMap)).toEqual([[0], [1], [2], [3]]);
    expect(outline[1]!.edge).toEqual(marks);
    expect(outline[1]!.outHandle).toBeDefined();
    expect(outline[2]!.inHandle).toBeDefined();
    expect(points).toEqual(square(marks));
  });

  it('works on the edge that closes the outline', () => {
    const points = square();
    const { points: outline } = replaceEdge(points, 3, [closestCurve([points[3]!, { x: -4, y: 15 }, points[0]!])]);
    expect(outline).toHaveLength(4);
    expect(outline[3]!.outHandle).toBeDefined();
    expect(outline[0]!.inHandle).toBeDefined();
  });

  it('shares out the marks when the edge is split', () => {
    const points = square(marks);
    const samples = [{ x: 26, y: 6 }, { x: 15, y: 12 }, { x: 26, y: 18 }, { x: 15, y: 24 }];
    const curves = curvesThrough([points[1]!, ...samples, points[2]!]);
    expect(curves.length).toBeGreaterThan(1);
    const { points: outline, edgeMap } = replaceEdge(points, 1, curves);
    expect(outline).toHaveLength(3 + curves.length);
    expect([0, 1, 2, 3].map(edgeMap)).toEqual([[0], curves.map((_, i) => 1 + i), [1 + curves.length], [2 + curves.length]]);
    const parts = outline.slice(1, 1 + curves.length);
    expect(parts.every((p) => p.edge?.allowance === 2.5)).toBe(true);
    expect(parts.flatMap((p) => p.edge!.notches!)).toHaveLength(2);
    expect(parts.flatMap((p) => p.edge!.darts!)).toHaveLength(1);
    expect(outline.slice(2, 1 + curves.length).every((p) => p.handleType === 'smooth')).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';
import { cubicAt, type Cubic } from '../src/pattern/curveFit';
import { curveThrough, guideIndex, replaceEdges, runsOn } from '../src/pattern/curveThrough';
import type { PatternPoint, Vec2 } from '../src/types';

const gap = (curves: Cubic[], p: Vec2): number => {
  let best = Infinity;
  for (const curve of curves) {
    for (let i = 0; i <= 500; i += 1) {
      const q = cubicAt(curve, i / 500);
      best = Math.min(best, Math.hypot(q.x - p.x, q.y - p.y));
    }
  }
  return best;
};
const arc = (guides: number, degrees: number, radius: number): Vec2[] =>
  Array.from({ length: guides + 2 }, (_, i) => {
    const a = ((i / (guides + 1)) * degrees * Math.PI) / 180;
    return { x: radius * Math.sin(a), y: radius * (1 - Math.cos(a)) };
  });
const square = (): PatternPoint[] => [
  { x: 0, y: 0 },
  { x: 20, y: 0 },
  { x: 20, y: 30 },
  { x: 0, y: 30 },
];
const cross = (a: Vec2, b: Vec2) => (a.x * b.y - a.y * b.x) / (Math.hypot(a.x, a.y) * Math.hypot(b.x, b.y));

describe('curve through guide points', () => {
  it('rounds a square corner as a circle with one curve, with or without guides', () => {
    for (const guides of [0, 1, 2, 4]) {
      const curves = curveThrough(arc(guides, 90, 10), { x: 1, y: 0 }, { x: 0, y: 1 });
      expect(curves).toHaveLength(1);
      for (const p of arc(40, 90, 10)) expect(gap(curves, p)).toBeLessThan(0.05);
    }
  });

  it('passes every guide within 1 mm and joins its curves smoothly', () => {
    const shapes: [Vec2[], Vec2?, Vec2?][] = [
      [[{ x: 0, y: 24 }, { x: -3.5, y: 14 }, { x: -3, y: 6 }, { x: 2, y: 1.5 }, { x: 8, y: 0 }], undefined, { x: 1, y: 0 }],
      [[{ x: 0, y: 0 }, { x: 6, y: 3 }, { x: 11, y: 11 }, { x: 17, y: 15 }, { x: 23, y: 11 }, { x: 28, y: 3 }, { x: 34, y: 0 }]],
      [arc(12, 300, 20)],
    ];
    for (const [points, start, end] of shapes) {
      const curves = curveThrough(points, start, end);
      for (const p of points) expect(gap(curves, p)).toBeLessThan(0.11);
      expect(curves.length).toBeLessThanOrEqual(2);
      for (let i = 1; i < curves.length; i += 1) {
        const [, , before, join] = curves[i - 1]!;
        const after = curves[i]![1];
        expect(cross({ x: join.x - before.x, y: join.y - before.y }, { x: after.x - join.x, y: after.y - join.y })).toBeCloseTo(0);
      }
    }
  });

  it('starts and ends in the given directions', () => {
    const [curve] = curveThrough([{ x: 0, y: 0 }, { x: 3, y: 8 }, { x: 12, y: 12 }], { x: 0, y: 1 }, { x: 1, y: 0 });
    expect(curve![1].x).toBeCloseTo(0);
    expect(curve![2].y).toBeCloseTo(12);
  });

  it('puts a new guide where it makes the smallest detour', () => {
    const points = [{ x: 0, y: 0 }, { x: 10, y: 5 }, { x: 20, y: 0 }];
    expect(guideIndex(points, { x: 4, y: 3 })).toBe(1);
    expect(guideIndex(points, { x: 16, y: 3 })).toBe(2);
  });

  it('runs on from a line at a gentle turn only', () => {
    expect(runsOn({ x: 1, y: 0 }, { x: 1, y: 1 })).toBe(true);
    expect(runsOn({ x: 1, y: 0 }, { x: 0, y: 1 })).toBe(false);
  });
});

describe('replacing edges by a curve', () => {
  const two = (a: Vec2, d: Vec2): Cubic[] => curveThrough([a, { x: 26, y: 10 }, { x: 17, y: 20 }, { x: 26, y: 25 }, d]);

  it('renumbers the edges after the curve and drops the replaced one', () => {
    const points = square();
    const curves = two(points[1]!, points[2]!);
    expect(curves.length).toBeGreaterThan(1);
    const { points: outline, edgeMap } = replaceEdges(points, 1, 2, curves);
    expect(outline).toHaveLength(3 + curves.length);
    expect(edgeMap(1)).toBeNull();
    for (const edge of [0, 2, 3]) expect(outline[edgeMap(edge)!]).toMatchObject({ x: points[edge]!.x, y: points[edge]!.y });
    expect(outline[1]!.handleType).toBe('smooth');
    expect(outline[0]!.handleType).toBeUndefined();
    expect(points).toEqual(square());
  });

  it('works across the first point and keeps the number of an edge replaced one for one', () => {
    const points = square();
    const curves = curveThrough([points[3]!, { x: -4, y: 15 }, points[0]!]);
    const { points: outline, edgeMap } = replaceEdges(points, 3, 0, curves);
    expect(outline).toHaveLength(4);
    expect(edgeMap(3)).toBe(0);
    expect(outline[0]!.outHandle).toBeDefined();
    expect(outline[1]).toMatchObject({ x: 0, y: 0 });
    expect(outline[1]!.inHandle).toBeDefined();
  });

  it('merges several edges, but leaves the piece at least three points', () => {
    const points = square();
    const { points: outline } = replaceEdges(points, 0, 3, curveThrough([points[0]!, { x: 14, y: 15 }, points[3]!]));
    expect(outline).toHaveLength(3);
    expect(outline[1]!.handleType).toBe('smooth');
    expect(outline[2]).toMatchObject({ x: 0, y: 30 });
  });

  it('leaves a straight result without handles', () => {
    const points = square();
    const { points: outline } = replaceEdges(points, 0, 1, curveThrough([points[0]!, points[1]!]));
    expect(outline).toEqual(square());
  });
});

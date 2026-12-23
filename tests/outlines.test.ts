import { describe, expect, it } from 'vitest';
import { cubicAt, fitCurve, type Cubic } from '../src/pattern/curveFit';
import { findOutlines, lineSegment, outlinePoints, type LinePath } from '../src/pattern/outlines';
import type { PatternPoint, Vec2 } from '../src/types';

const same = (p: Vec2): Vec2 => p;
const p = (x: number, y: number): Vec2 => ({ x, y });
const polyline = (...points: Vec2[]): LinePath => points.slice(1).map((b, i) => lineSegment(points[i]!, b));
const arc = (from: number, to: number, r: number, n: number): Vec2[] =>
  Array.from({ length: n + 1 }, (_, i) => {
    const a = from + ((to - from) * i) / n;
    return p(r * Math.cos(a), r * Math.sin(a));
  });

function edges(points: PatternPoint[]): Cubic[] {
  return points.map((a, i) => {
    const b = points[(i + 1) % points.length]!;
    const [out, back] = [a.outHandle, b.inHandle];
    const line = lineSegment(a, b);
    return [a, out ? p(a.x + out.x, a.y + out.y) : line[1], back ? p(b.x + back.x, b.y + back.y) : line[2], b];
  });
}

const length = (c: Cubic) => {
  let sum = 0;
  for (let i = 0; i < 100; i += 1) {
    const [a, b] = [cubicAt(c, i / 100), cubicAt(c, (i + 1) / 100)];
    sum += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return sum;
};

describe('fitCurve', () => {
  it('finds the single curve that points were taken from', () => {
    const curve: Cubic = [p(0, 0), p(2, 8), p(9, 9), p(12, 3)];
    const fitted = fitCurve(Array.from({ length: 30 }, (_, i) => cubicAt(curve, i / 29)), 0.05);
    expect(fitted).toHaveLength(1);
    expect(length(fitted[0]!)).toBeCloseTo(length(curve), 1);
  });

  it('keeps to the tangents it is given and joins its curves smoothly', () => {
    const points = arc(0, Math.PI * 1.5, 10, 80);
    const fitted = fitCurve(points, 0.01, p(0, 1), p(1, 0));
    expect(fitted.length).toBeGreaterThan(1);
    expect(fitted[0]![1].x).toBeCloseTo(10);
    expect(fitted.at(-1)![2].y).toBeCloseTo(-10);
    fitted.slice(1).forEach((next, i) => {
      const [, , c, d] = fitted[i]!;
      const cross = (d.x - c.x) * (next[1].y - d.y) - (d.y - c.y) * (next[1].x - d.x);
      expect(Math.abs(cross)).toBeLessThan(1e-6);
    });
    for (const curve of fitted) {
      for (let t = 0; t <= 1; t += 0.1) {
        const q = cubicAt(curve, t);
        expect(Math.abs(Math.hypot(q.x, q.y) - 10)).toBeLessThan(0.03);
      }
    }
  });
});

describe('findOutlines', () => {
  const square = polyline(p(0, 0), p(10, 0), p(10, 10), p(0, 10), p(0, 0));

  it('finds a closed line once, also when it is drawn twice', () => {
    expect(findOutlines([square, square], 0.1)).toHaveLength(1);
  });

  it('joins separate lines whose ends meet, and leaves out loose ones', () => {
    const lines = [
      polyline(p(0, 0), p(10, 0)),
      polyline(p(10, 10), p(10.05, 0)),
      polyline(p(10, 10), p(0, 10), p(0, 0)),
      polyline(p(10, 10), p(14, 14)), // a notch
      polyline(p(3, 3), p(3, 7)), // a grainline
    ];
    const outlines = findOutlines(lines, 0.1);
    expect(outlines).toHaveLength(1);
    expect(outlines[0]!.area).toBeCloseTo(100, 0);
  });

  it('offers both halves and the whole when a line divides a piece', () => {
    const lines = [polyline(p(0, 0), p(10, 0)), polyline(p(10, 0), p(10, 10), p(0, 10), p(0, 0)), polyline(p(0, 0), p(10, 10))];
    const areas = findOutlines(lines, 0.1).map((o) => Math.round(o.area));
    expect(areas.sort((a, b) => a - b)).toEqual([50, 50, 100]);
  });
});

describe('outlinePoints', () => {
  const make = (path: LinePath) => outlinePoints(findOutlines([path], 0.01)[0]!, same);

  it('drops points on a straight edge, wherever the line starts', () => {
    const points = make(polyline(p(5, 0), p(8, 0), p(10, 0), p(10, 10), p(4, 10), p(0, 10), p(0, 0), p(5, 0)));
    expect(points).toHaveLength(4);
    expect(points.every((q) => !q.inHandle && !q.outHandle)).toBe(true);
  });

  it('runs counter-clockwise whichever way the line was drawn', () => {
    for (const path of [polyline(p(0, 0), p(9, 0), p(9, 9), p(0, 0)), polyline(p(0, 0), p(9, 9), p(9, 0), p(0, 0))]) {
      const [a, b, c] = make(path);
      expect((b!.x - a!.x) * (c!.y - a!.y) - (b!.y - a!.y) * (c!.x - a!.x)).toBeGreaterThan(0);
    }
  });

  it('makes points inside a curve smooth and leaves corners free', () => {
    const circle = make(polyline(...arc(0, 2 * Math.PI, 10, 90)));
    expect(circle.every((q) => q.handleType === 'smooth')).toBe(true);
    // Two arcs that meet at a right angle.
    const lens = make(polyline(...arc(0, Math.PI / 2, 10, 24), ...arc(0, Math.PI / 2, 10, 24).map((q) => p(10 - q.x, 10 - q.y))));
    const corner = lens.find((q) => Math.hypot(q.x - 10, q.y) < 0.01)!;
    expect(corner.inHandle && corner.outHandle).toBeTruthy();
    expect(corner.handleType).toBeUndefined();
  });

  it('turns a curve made of many short lines into one curved edge', () => {
    const points = make(polyline(p(0, 0), ...arc(0, Math.PI / 2, 10, 24), p(0, 0)));
    expect(points).toHaveLength(3);
    const curved = edges(points).filter((_, i) => points[i]!.outHandle);
    expect(curved).toHaveLength(1);
    expect(length(curved[0]!)).toBeCloseTo((10 * Math.PI) / 2, 1);
  });

  it('keeps a slight corner between two long straight edges', () => {
    expect(make(polyline(p(0, 0), p(20, 0), p(40, 2), p(40, 30), p(0, 30), p(0, 0)))).toHaveLength(5);
  });

  it('gives a round outline at least three points', () => {
    const points = make(polyline(...arc(0, Math.PI * 2, 8, 90)));
    expect(points.length).toBeGreaterThanOrEqual(3);
    expect(points.every((q) => q.handleType === 'smooth')).toBe(true);
    expect(edges(points).reduce((sum, e) => sum + length(e), 0)).toBeCloseTo(16 * Math.PI, 0);
  });
});

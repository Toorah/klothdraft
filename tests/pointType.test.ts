import { describe, expect, it } from 'vitest';
import { mirrorPoints } from '../src/pattern/mirrorLink';
import { moveHandle, pointType, setPointType } from '../src/pattern/pointType';
import { turnPoints } from '../src/pattern/turn';
import { parseProjectJson, serializeProject } from '../src/project/storage';
import type { PatternPoint } from '../src/types';

const outline = (point: Partial<PatternPoint> = {}): PatternPoint[] => [
  { x: 0, y: 0 },
  { x: 20, y: 0, ...point },
  { x: 20, y: 30 },
  { x: 0, y: 30 },
];
const len = (v?: { x: number; y: number }) => Math.hypot(v!.x, v!.y);
const cross = (p: PatternPoint) => p.inHandle!.x * p.outHandle!.y - p.inHandle!.y * p.outHandle!.x;
const dot = (p: PatternPoint) => p.inHandle!.x * p.outHandle!.x + p.inHandle!.y * p.outHandle!.y;

describe('point types', () => {
  it('gives a corner handles in one line, and takes them away again', () => {
    for (const type of ['free', 'smooth', 'symmetric'] as const) {
      const points = outline();
      setPointType(points, 1, type);
      expect(pointType(points[1]!)).toBe(type);
      expect(cross(points[1]!)).toBeCloseTo(0);
      expect(dot(points[1]!)).toBeLessThan(0);
      setPointType(points, 1, 'corner');
      expect(points).toEqual(outline());
    }
  });

  it('lines up free handles: smooth keeps their lengths, symmetric evens them out', () => {
    const free = { inHandle: { x: -4, y: 0 }, outHandle: { x: 0, y: 8 } };
    const smooth = outline(free);
    setPointType(smooth, 1, 'smooth');
    expect(cross(smooth[1]!)).toBeCloseTo(0);
    expect([len(smooth[1]!.inHandle), len(smooth[1]!.outHandle)]).toEqual([expect.closeTo(4), expect.closeTo(8)]);
    setPointType(smooth, 1, 'symmetric');
    expect([len(smooth[1]!.inHandle), len(smooth[1]!.outHandle)]).toEqual([expect.closeTo(6), expect.closeTo(6)]);
  });

  it('adds the missing handle opposite the only one', () => {
    const points = outline({ outHandle: { x: 3, y: 4 } });
    expect(pointType(points[1]!)).toBe('free');
    setPointType(points, 1, 'smooth');
    expect(points[1]!.outHandle).toEqual({ x: expect.closeTo(3), y: expect.closeTo(4) });
    expect(cross(points[1]!)).toBeCloseTo(0);
    expect(dot(points[1]!)).toBeLessThan(0);
  });

  it('moves the other handle along as the type asks', () => {
    const start = { inHandle: { x: -4, y: 0 }, outHandle: { x: 8, y: 0 } };
    const [free, smooth, symmetric] = ([undefined, 'smooth', 'symmetric'] as const).map((handleType) => {
      const point: PatternPoint = { x: 0, y: 0, ...structuredClone(start), handleType };
      moveHandle(point, 'in', { x: 0, y: -5 });
      return point.outHandle!;
    });
    expect(free).toEqual({ x: 8, y: 0 });
    expect(smooth!.x).toBeCloseTo(0);
    expect(smooth!.y).toBeCloseTo(8);
    expect(symmetric!.x).toBeCloseTo(0);
    expect(symmetric!.y).toBeCloseTo(5);
  });

  it('keeps the type when mirrored, turned, saved and loaded', () => {
    const points = outline();
    setPointType(points, 1, 'symmetric');
    setPointType(points, 2, 'smooth');
    expect(mirrorPoints(points).map(pointType)).toEqual(['corner', 'smooth', 'symmetric', 'corner']);
    expect(turnPoints(points, 0.4, 2).map(pointType)).toEqual(['corner', 'symmetric', 'smooth', 'corner']);
    const panel = {
      id: 'a', name: 'a', points, fabricId: 'f', canvasOffset: { x: 0, y: 0 },
      placement: { zone: 'front' as const, position: { x: 0, y: 1, z: 0 }, rotationY: 0, curvature: 0 },
    };
    const json = serializeProject({ name: 'x', panels: [panel], seams: [], fabrics: [], selectedPanelId: null });
    expect(parseProjectJson(json)!.panels[0]!.points).toEqual(points);
  });
});

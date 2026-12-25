// Closed inner lines that are cut out of a piece: holes, and darts with a point at both ends, which are sewn shut again.
import type { InnerLine, PatternPanel, PatternPoint, Vec2 } from '../types';
import { edgePath } from './marks';

/** Fabric that has to be left between a hole and the outline or another hole (cm). */
export const HOLE_MARGIN = 0.5;

export function linePolygon({ points }: Pick<InnerLine, 'points'>): Vec2[] {
  return points.flatMap((_, i) => edgePath(points, i).points.slice(0, -1));
}

export function inPolygon(p: Vec2, polygon: Vec2[]): boolean {
  let inside = false;
  polygon.forEach((a, i) => {
    const b = polygon[(i + 1) % polygon.length]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  });
  return inside;
}

/** Above zero if `p` is on the left of the line from `a` to `b`. */
export const side = (a: Vec2, b: Vec2, p: Vec2): number => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);

function gap(p: Vec2, a: Vec2, b: Vec2): number {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

/** Whether the lines of two polygons cross or come closer than `margin`. `open` if the first is a line with two ends. */
export function touches(one: Vec2[], two: Vec2[], open = false, margin = HOLE_MARGIN): boolean {
  return one.some((a, i) => {
    if (open && i === one.length - 1) return false;
    const b = one[(i + 1) % one.length]!;
    return two.some((c, j) => {
      const d = two[(j + 1) % two.length]!;
      return (
        (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) ||
        Math.min(gap(a, c, d), gap(c, a, b)) < margin
      );
    });
  });
}

function crossesItself(polygon: Vec2[]): boolean {
  const n = polygon.length;
  return polygon.some((a, i) => {
    const b = polygon[(i + 1) % n]!;
    return polygon.some((c, j) => {
      if (j < i + 2 || (j + 1) % n === i) return false;
      const d = polygon[(j + 1) % n]!;
      return side(a, b, c) * side(a, b, d) <= 0 && side(c, d, a) * side(c, d, b) <= 0;
    });
  });
}

/**
 * The lines that can be cut out of a piece with this outline. One that crosses itself, or that is not clear of the
 * outline or of an earlier hole, stays an ordinary line.
 */
export function openHoles({ lines = [] }: PatternPanel, outline: Vec2[]): Map<InnerLine, Vec2[]> {
  const holes = new Map<InnerLine, Vec2[]>();
  for (const line of lines) {
    if (!line.cut || !line.closed) continue;
    const polygon = linePolygon(line);
    const clear =
      !crossesItself(polygon) &&
      inPolygon(polygon[0]!, outline) &&
      !touches(polygon, outline) &&
      [...holes.values()].every((o) => !touches(polygon, o) && !inPolygon(polygon[0]!, o) && !inPolygon(o[0]!, polygon));
    if (clear) holes.set(line, polygon);
  }
  return holes;
}

/** A shape can be sewn shut if it has as many edges on one side as on the other. */
export function canSewShut({ points, closed }: InnerLine): boolean {
  return !!closed && points.length >= 4 && points.length % 2 === 0;
}

/** Numbers of the two points of a dart: the opposite points that are furthest apart. */
export function dartTips(points: PatternPoint[]): [number, number] {
  const half = points.length / 2;
  const reach = (i: number) => Math.hypot(points[i]!.x - points[i + half]!.x, points[i]!.y - points[i + half]!.y);
  let tip = 0;
  for (let i = 1; i < half; i += 1) if (reach(i) > reach(tip)) tip = i;
  return [tip, tip + half];
}

/** The pairs of edges that are sewn together to close a dart, which run in opposite directions. */
export function dartSides({ points }: InnerLine): [number, number][] {
  const n = points.length;
  const [tip] = dartTips(points);
  return Array.from({ length: n / 2 }, (_, k) => [(tip + k) % n, (tip - 1 - k + n) % n]);
}

/** Middle, direction (unit), length and width of a dart. */
function dartAxis(points: PatternPoint[]) {
  const [a, b] = dartTips(points).map((i) => points[i]!) as [PatternPoint, PatternPoint];
  const length = Math.hypot(b.x - a.x, b.y - a.y) || 1e-6;
  const along = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
  const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const across = linePolygon({ points }).map((p) => (p.y - middle.y) * along.x - (p.x - middle.x) * along.y);
  return { middle, along, length, width: Math.max(...across) - Math.min(...across) };
}

export function dartSize(points: PatternPoint[]): { length: number; width: number } {
  const { length, width } = dartAxis(points);
  return { length, width };
}

/** Change the size of a dart, keeping its middle and direction. */
export function resizeDart(points: PatternPoint[], size: { length?: number; width?: number }): PatternPoint[] {
  const { middle, along, length, width } = dartAxis(points);
  const stretch = (size.length ?? length) / length;
  const widen = width > 0 ? (size.width ?? width) / width : 1;
  const change = ({ x, y }: Vec2): Vec2 => {
    const u = (x * along.x + y * along.y) * stretch;
    const v = (y * along.x - x * along.y) * widen;
    return { x: u * along.x - v * along.y, y: u * along.y + v * along.x };
  };
  return points.map((source) => {
    const p = change({ x: source.x - middle.x, y: source.y - middle.y });
    const point: PatternPoint = { ...source, x: middle.x + p.x, y: middle.y + p.y };
    if (source.inHandle) point.inHandle = change(source.inHandle);
    if (source.outHandle) point.outHandle = change(source.outHandle);
    if (point.handleType === 'symmetric') point.handleType = 'smooth';
    return point;
  });
}

/** An upright dart around `middle`. */
export function newDart(middle: Vec2, width: number, length: number): InnerLine {
  const { x, y } = middle;
  return {
    points: [{ x, y: y + length / 2 }, { x: x - width / 2, y }, { x, y: y - length / 2 }, { x: x + width / 2, y }],
    closed: true,
    cut: 'dart',
  };
}

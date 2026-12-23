// Finds closed outlines among the lines of a reference, and turns them into the points of a piece.
import type { PatternPoint, Vec2 } from '../types';
import { cubicAt, fitCurve, splitCubic, type Cubic } from './curveFit';
import { linkAlignedHandles } from './pointType';

/** One line as drawn in the file: connected straight or curved segments. */
export type LinePath = Cubic[];

export interface Outline {
  /** Closed: each segment starts where the one before it ends. */
  segments: Cubic[];
  /** The same outline as short straight lines. */
  polygon: Vec2[];
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  area: number;
  /** Centre of the area. */
  center: Vec2;
}

const SAMPLES = 8;
/** Cm. Pieces made from an outline stay this close to it. */
const FIT_TOLERANCE = 0.05;
/** Cm. From this length on, a straight part next to a curve stays a straight edge of its own. */
const LONG_EDGE = 3;
/** Degrees. Sharper turns are corners. */
const CORNER = 20;
/** Cm. A slight turn between straight lines is a corner too if rounding it off would move the line this far. */
const CORNER_DEPTH = 0.1;
/** Degrees. Up to this turn a curve continues smoothly from a straight edge. */
const SMOOTH = 2;

export function lineSegment(a: Vec2, b: Vec2): Cubic {
  const at = (t: number): Vec2 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  return [a, at(1 / 3), at(2 / 3), b];
}

/**
 * Every closed outline in `paths`: lines that are closed by themselves, and areas enclosed by separate
 * lines whose ends meet within `gap`. For those, both the areas and the outline around them are returned.
 */
export function findOutlines(paths: LinePath[], gap: number): Outline[] {
  const outlines: Outline[] = [];
  const add = (segments: Cubic[]) => {
    const outline = makeOutline(segments);
    const { minX, minY, maxX, maxY, area, center } = outline;
    if (area < gap * gap) return;
    const known = outlines.some(
      (o) =>
        Math.abs(o.minX - minX) < gap &&
        Math.abs(o.minY - minY) < gap &&
        Math.abs(o.maxX - maxX) < gap &&
        Math.abs(o.maxY - maxY) < gap &&
        Math.abs(o.area - area) < area * 0.01 &&
        distance(o.center, center) < gap,
    );
    if (!known) outlines.push(outline);
  };

  const open: Cubic[] = [];
  for (const path of paths) {
    const first = path[0];
    const last = path[path.length - 1];
    if (!first || !last) continue;
    if (path.length > 1 && distance(first[0], last[3]) < gap) add(path);
    else open.push(...path);
  }
  for (const loop of enclosedLoops(open, gap)) add(loop);
  return outlines;
}

function makeOutline(segments: Cubic[]): Outline {
  const polygon = segments.flatMap((s) => samples(s).slice(0, -1));
  const xs = polygon.map((p) => p.x);
  const ys = polygon.map((p) => p.y);
  const bound = (values: number[], pick: (a: number, b: number) => number) => values.reduce((a, b) => pick(a, b));
  return {
    segments,
    polygon,
    minX: bound(xs, Math.min),
    minY: bound(ys, Math.min),
    maxX: bound(xs, Math.max),
    maxY: bound(ys, Math.max),
    area: Math.abs(signedArea(polygon)),
    center: centerOf(polygon),
  };
}

interface HalfEdge {
  segment: Cubic;
  to: number;
  /** Direction in which it leaves its start. */
  angle: number;
  twin: HalfEdge;
  used: boolean;
}

/** Walks around every area enclosed by the segments, and around the outside of each connected group. */
function enclosedLoops(segments: Cubic[], gap: number): Cubic[][] {
  const nodeAt = nodeFinder(gap);
  const leaving: HalfEdge[][] = [];
  const seen = new Set<string>();
  for (const segment of segments) {
    const [from, to] = [nodeAt(segment[0]), nodeAt(segment[3])];
    if (from === to) continue;
    const middle = nodeAt(cubicAt(segment, 0.5));
    const key = `${Math.min(from, to)},${Math.max(from, to)},${middle}`;
    if (seen.has(key)) continue; // drawn twice
    seen.add(key);
    const out = halfEdge(segment, to);
    const back = halfEdge(reverse(segment), from);
    out.twin = back;
    back.twin = out;
    (leaving[from] ??= []).push(out);
    (leaving[to] ??= []).push(back);
  }

  // Lines with a loose end, such as notches and grainlines, enclose nothing.
  const loose = leaving.flatMap((edges) => (edges?.length === 1 ? edges : []));
  for (let edge = loose.pop(); edge; edge = loose.pop()) {
    const start = edge.twin.to;
    if (leaving[start]!.length !== 1) continue;
    leaving[start] = [];
    leaving[edge.to] = leaving[edge.to]!.filter((e) => e !== edge!.twin);
    if (leaving[edge.to]!.length === 1) loose.push(leaving[edge.to]![0]!);
  }

  for (const edges of leaving) edges?.sort((a, b) => a.angle - b.angle);
  const loops: Cubic[][] = [];
  for (const start of leaving.flatMap((edges) => edges ?? [])) {
    const loop: Cubic[] = [];
    for (let edge = start; !edge.used; ) {
      edge.used = true;
      loop.push(edge.segment);
      const next = leaving[edge.to]!;
      edge = next[(next.indexOf(edge.twin) + 1) % next.length]!;
    }
    if (loop.length > 1) loops.push(loop);
  }
  return loops;
}

function halfEdge(segment: Cubic, to: number): HalfEdge {
  const ahead = cubicAt(segment, 0.05);
  const edge = { segment, to, angle: Math.atan2(ahead.y - segment[0].y, ahead.x - segment[0].x), used: false };
  return Object.assign(edge, { twin: edge as unknown as HalfEdge });
}

/** Gives points closer together than `gap` the same number. */
function nodeFinder(gap: number): (p: Vec2) => number {
  const cells = new Map<string, number[]>();
  const nodes: Vec2[] = [];
  return (p) => {
    const cx = Math.floor(p.x / gap);
    const cy = Math.floor(p.y / gap);
    for (let x = cx - 1; x <= cx + 1; x += 1) {
      for (let y = cy - 1; y <= cy + 1; y += 1) {
        for (const id of cells.get(`${x},${y}`) ?? []) if (distance(nodes[id]!, p) < gap) return id;
      }
    }
    const key = `${cx},${cy}`;
    const cell = cells.get(key) ?? [];
    cell.push(nodes.length);
    cells.set(key, cell);
    return nodes.push(p) - 1;
  };
}

/** Points of a piece that follows the outline, counter-clockwise. `toCm` puts the file's points on the table. */
export function outlinePoints(outline: Outline, toCm: (p: Vec2) => Vec2): PatternPoint[] {
  let edges = mergeStraight(outline.segments.map(([a, b, c, d]): Cubic => [toCm(a), toCm(b), toCm(c), toCm(d)]));
  if (signedArea(edges.flatMap((s) => samples(s).slice(0, -1))) < 0) edges = edges.map(reverse).reverse();

  const breaks: { index: number; smooth: Vec2 | undefined }[] = [];
  edges.forEach((edge, index) => {
    const before = edges[(index + edges.length - 1) % edges.length]!;
    const turn = turnBetween(endDirection(before), startDirection(edge));
    const lines = isLine(before) && isLine(edge);
    const depth = (Math.min(chord(before), chord(edge)) * turn * Math.PI) / 180 / 8;
    if (turn > CORNER || (lines && depth > CORNER_DEPTH)) breaks.push({ index, smooth: undefined });
    else {
      const straight = standsOut(before, edge) ? before : standsOut(edge, before) ? edge : null;
      if (straight) breaks.push({ index, smooth: turn > SMOOTH ? undefined : startDirection(straight) });
    }
  });
  if (breaks.length === 0) breaks.push({ index: 0, smooth: startDirection(edges[0]!) });

  let fitted: Cubic[] = breaks.flatMap(({ index, smooth }, i) => {
    const next = breaks[(i + 1) % breaks.length]!;
    const count = (next.index - index + edges.length) % edges.length || edges.length;
    const run = Array.from({ length: count }, (_, k) => edges[(index + k) % edges.length]!);
    if (run.length === 1 && isStraight(run[0]!)) return run;
    return fitCurve(evenPoints(run), FIT_TOLERANCE, smooth, next.smooth);
  });
  while (fitted.length < 3) fitted = fitted.flatMap((c) => (isStraight(c) ? [c] : splitCubic(c, 0.5)));

  return fitted.map((curve, i) => {
    const before = fitted[(i + fitted.length - 1) % fitted.length]!;
    const at = curve[0];
    const point: PatternPoint = { ...at };
    if (!isStraight(curve)) point.outHandle = { x: curve[1].x - at.x, y: curve[1].y - at.y };
    if (!isStraight(before)) point.inHandle = { x: before[2].x - at.x, y: before[2].y - at.y };
    linkAlignedHandles(point);
    return point;
  });
}

/** Joins straight segments that continue each other, and drops segments without length. */
function mergeStraight(segments: Cubic[]): Cubic[] {
  const kept = segments.filter((s) => distance(s[0], s[3]) > 1e-3 || !isStraight(s));
  // Start at a turn, so that no straight part is cut in two by the start of the outline.
  const start = kept.findIndex((s, i) => {
    const before = kept[(i + kept.length - 1) % kept.length]!;
    return !isLine(s) || !isLine(before) || turnBetween(endDirection(before), startDirection(s)) > 0.5;
  });
  const ordered = [...kept.slice(Math.max(0, start)), ...kept.slice(0, Math.max(0, start))];
  const merged: Cubic[] = [];
  let corners: Vec2[] = [];
  for (const segment of ordered) {
    const last = merged[merged.length - 1];
    if (last && isLine(last) && isLine(segment)) {
      const joined = lineSegment(last[0], segment[3]);
      const between = [...corners, segment[0]];
      const forward = turnBetween(endDirection(last), startDirection(segment)) < 90;
      if (forward && between.every((p) => distanceToLine(p, joined[0], joined[3]) < 0.005)) {
        merged[merged.length - 1] = joined;
        corners = between;
        continue;
      }
    }
    merged.push(segment);
    corners = [];
  }
  return merged;
}

function isStraight([a, b, c, d]: Cubic): boolean {
  return distanceToLine(b, a, d) < 0.005 && distanceToLine(c, a, d) < 0.005;
}

/** Drawn as a line, not as a flat part of a curve. */
function isLine([a, b, c, d]: Cubic): boolean {
  return distanceToLine(b, a, d) < 5e-4 && distanceToLine(c, a, d) < 5e-4;
}

/** A line that is an edge of its own beside `next`, rather than one of many short lines that draw a curve. */
function standsOut(segment: Cubic, next: Cubic): boolean {
  return isLine(segment) && chord(segment) >= LONG_EDGE && (!isLine(next) || chord(segment) > 2 * chord(next));
}

function chord(segment: Cubic): number {
  return distance(segment[0], segment[3]);
}

function samples(segment: Cubic): Vec2[] {
  return Array.from({ length: SAMPLES + 1 }, (_, i) => cubicAt(segment, i / SAMPLES));
}

/** Points along connected segments at even distances, so that every part counts the same in a fit. */
function evenPoints(run: Cubic[]): Vec2[] {
  const dense = run.flatMap((s, k) => {
    const count = Math.max(8, Math.ceil(chord(s) / 0.05));
    return Array.from({ length: count + (k === 0 ? 1 : 0) }, (_, i) => cubicAt(s, (i + (k === 0 ? 0 : 1)) / count));
  });
  const along = [0];
  dense.slice(1).forEach((p, i) => along.push(along[i]! + distance(dense[i]!, p)));
  const total = along[along.length - 1]!;
  const count = Math.min(200, Math.max(8, Math.ceil(total / 0.25)));
  let k = 0;
  const points = Array.from({ length: count }, (_, i) => {
    while (along[k + 1]! < (total * i) / count) k += 1;
    return dense[k]!;
  });
  return [...points, dense[dense.length - 1]!];
}

function reverse([a, b, c, d]: Cubic): Cubic {
  return [d, c, b, a];
}

function startDirection(segment: Cubic): Vec2 {
  const p = cubicAt(segment, 0.01);
  return { x: p.x - segment[0].x, y: p.y - segment[0].y };
}

function endDirection(segment: Cubic): Vec2 {
  const p = cubicAt(segment, 0.99);
  return { x: segment[3].x - p.x, y: segment[3].y - p.y };
}

/** Degrees between two directions, 0 to 180. */
function turnBetween(a: Vec2, b: Vec2): number {
  return Math.abs((Math.atan2(a.x * b.y - a.y * b.x, a.x * b.x + a.y * b.y) * 180) / Math.PI);
}

function signedArea(polygon: Vec2[]): number {
  let twice = 0;
  polygon.forEach((p, i) => {
    const q = polygon[(i + 1) % polygon.length]!;
    twice += p.x * q.y - q.x * p.y;
  });
  return twice / 2;
}

function centerOf(polygon: Vec2[]): Vec2 {
  // Relative to the first point, because far from (0, 0) the sums lose precision.
  const o = polygon[0]!;
  let [x, y, twice] = [0, 0, 0];
  polygon.forEach((p, i) => {
    const q = polygon[(i + 1) % polygon.length]!;
    const cross = (p.x - o.x) * (q.y - o.y) - (q.x - o.x) * (p.y - o.y);
    twice += cross;
    x += (p.x + q.x - 2 * o.x) * cross;
    y += (p.y + q.y - 2 * o.y) * cross;
  });
  return twice === 0 ? o : { x: o.x + x / (3 * twice), y: o.y + y / (3 * twice) };
}

function distance(a: Vec2, b: Vec2): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function distanceToLine(p: Vec2, a: Vec2, b: Vec2): number {
  const length = distance(a, b);
  if (length < 1e-9) return distance(p, a);
  return Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / length;
}

// The curve tool: a curve with as few points as possible through a handful of guide points,
// and putting it into an outline in place of the edges between two lines.
import type { EdgeMarks, PatternPoint, Vec2 } from '../types';
import { cubicAt, fitOne, solveLinear, splitCubic, type Cubic } from './curveFit';
import { dartShape, edgePath, nearestFraction, pointOn, sewnDarts, type EdgePath } from './marks';

/** How far the curve may pass from a guide point (cm). */
const TOLERANCE = 0.1;
/** How far one curve may stray from the spline through all guides, as a share of its length. */
const STRAY = 0.05;
/** With few guides the handles settle slowly. */
const ROUNDS = 40;
/** Up to this turn (degrees) a line runs on into the curve; a sharper one makes a corner. */
const SMOOTH_TURN = 60;

const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
const size = (v: Vec2): number => Math.hypot(v.x, v.y);
const cosBetween = (a: Vec2, b: Vec2): number => (a.x * b.x + a.y * b.y) / (size(a) * size(b) || 1);

export function runsOn(line: Vec2, chord: Vec2): boolean {
  return cosBetween(line, chord) >= Math.cos((SMOOTH_TURN * Math.PI) / 180) - 1e-9;
}

/**
 * Curves from the first to the last of `points`, passing the ones between. `start` and `end` are the
 * directions of travel at the ends; without one, the end is free.
 */
export function curveThrough(points: Vec2[], start?: Vec2, end?: Vec2): Cubic[] {
  const { spans, tangents } = splineThrough(points, start, end);
  const last = points.length - 1;
  // Points taken from the spline between two guides; many guides need fewer to hold the shape.
  const samples = Math.min(8, Math.max(2, Math.round(24 / last)));

  const fit = (from: number, to: number): { curve: Cubic; error: number } => {
    if (to === from + 1) return { curve: spans[from]!, error: 0 };
    const row = [points[from]!];
    const guides = [true];
    for (let i = from; i < to; i += 1) {
      for (let k = 1; k <= samples; k += 1) {
        row.push(k === samples ? points[i + 1]! : cubicAt(spans[i]!, k / samples));
        guides.push(k === samples);
      }
    }
    let length = 0;
    for (let i = 1; i < row.length; i += 1) length += size(sub(row[i]!, row[i - 1]!));
    const light = Math.min(1, TOLERANCE / (STRAY * length));
    const startTangent = from === 0 ? start : tangents[from];
    const endTangent = to === last ? end : tangents[to];
    return fitOne(row, startTangent, endTangent, guides.map((guide) => (guide ? 1 : light)), ROUNDS);
  };

  // The fewest curves that reach each guide, and among those the closest fit.
  const best: { count: number; error: number; curves: Cubic[] }[] = [{ count: 0, error: 0, curves: [] }];
  for (let from = 0; from < last; from += 1) {
    const before = best[from]!;
    for (let to = from + 1, misses = 0; to <= last && misses < 2; to += 1) {
      const { curve, error } = fit(from, to);
      if (error > TOLERANCE) {
        misses += 1; // a longer stretch would hardly do better
        continue;
      }
      const known = best[to];
      const [count, total] = [before.count + 1, before.error + error];
      if (!known || count < known.count || (count === known.count && total < known.error)) {
        best[to] = { count, error: total, curves: [...before.curves, curve] };
      }
    }
  }
  return best[last]!.curves;
}

/** A spline with even curvature through all `points`: one curve per gap, and the direction at each point. */
function splineThrough(points: Vec2[], start?: Vec2, end?: Vec2): { spans: Cubic[]; tangents: Vec2[] } {
  const last = points.length - 1;
  const chords = points.slice(1).map((p, i) => sub(p, points[i]!));
  // Centripetal spacing, which keeps unevenly spaced points from making loops.
  const h = chords.map((chord) => Math.sqrt(size(chord)) || 1e-3);
  if (last === 1 && !start && !end) {
    const third = { x: chords[0]!.x / 3, y: chords[0]!.y / 3 };
    const [a, d] = [points[0]!, points[1]!];
    const straight: Cubic = [a, { x: a.x + third.x, y: a.y + third.y }, sub(d, third), d];
    return { spans: [straight], tangents: [chords[0]!, chords[0]!] };
  }

  // A given direction gets the speed that makes a circle out of an evenly turning end.
  const speed = (direction: Vec2, gap: number): Vec2 => {
    const chord = chords[gap]!;
    const factor = ((2 / Math.max(0.5, 1 + cosBetween(direction, chord))) * size(chord)) / h[gap]!;
    const unit = factor / (size(direction) || 1);
    return { x: direction.x * unit, y: direction.y * unit };
  };
  const solve = (axis: 'x' | 'y'): number[] => {
    const rows = points.map((_, i) => {
      const row = new Array<number>(last + 2).fill(0);
      const given = i === 0 ? start && speed(start, 0) : i === last ? end && speed(end, last - 1) : undefined;
      if (given) {
        row[i] = 1;
        row[last + 1] = given[axis];
      } else if (i === 0 || i === last) {
        const gap = i === 0 ? 0 : last - 1;
        row[gap] = 1;
        row[gap + 1] = 1;
        row[last + 1] = (2 * chords[gap]![axis]) / h[gap]!;
      } else {
        const [a, b] = [h[i - 1]!, h[i]!];
        row[i - 1] = 1 / a;
        row[i] = 2 / a + 2 / b;
        row[i + 1] = 1 / b;
        row[last + 1] = 3 * (chords[i - 1]![axis] / (a * a) + chords[i]![axis] / (b * b));
      }
      return row;
    });
    return solveLinear(rows)!;
  };
  const [xs, ys] = [solve('x'), solve('y')];
  const tangents = points.map((_, i) => ({ x: xs[i]!, y: ys[i]! }));
  const spans = chords.map((_, i): Cubic => {
    const [a, d] = [points[i]!, points[i + 1]!];
    const [m, n] = [tangents[i]!, tangents[i + 1]!];
    const third = h[i]! / 3;
    return [a, { x: a.x + m.x * third, y: a.y + m.y * third }, { x: d.x - n.x * third, y: d.y - n.y * third }, d];
  });
  return { spans, tangents };
}

/** Where a new guide belongs in `points`, which start and end with the ends of the curve: the smallest detour. */
export function guideIndex(points: Vec2[], guide: Vec2): number {
  let best = 1;
  let least = Infinity;
  for (let i = 1; i < points.length; i += 1) {
    const [a, b] = [points[i - 1]!, points[i]!];
    const detour = size(sub(guide, a)) + size(sub(b, guide)) - size(sub(b, a));
    if (detour < least) {
      least = detour;
      best = i;
    }
  }
  return best;
}

/**
 * Replace the edges from point `from` on to point `to` with `curves`. Returns the new outline, which starts
 * at `from`, the new number of each old edge (null for replaced edges, unless their count is unchanged), and how
 * many notches and darts of the replaced edges found no place on the curves.
 */
export function replaceEdges(
  points: PatternPoint[],
  from: number,
  to: number,
  fitted: Cubic[],
): { points: PatternPoint[]; edgeMap: (edge: number) => number | null; dropped: number } {
  const count = points.length;
  const replaced = (to - from + count) % count;
  const curves = fitted.slice();
  // A piece needs at least three points.
  while (count - replaced + curves.length < 3) curves.splice(0, 1, ...splitCubic(curves[0]!, 0.5));
  const rest = Array.from({ length: count - replaced + 1 }, (_, i) => ({ ...points[(to + i) % count]! }));
  // `from` is the last of the rest, seen from `to`.
  const first = rest.pop() as PatternPoint;
  const outline = [first];
  curves.forEach(([a, b, c, d], i) => {
    const straight = curves.length === 1 && isStraight([a, b, c, d]);
    const before = outline[i]!;
    const after: PatternPoint = i < curves.length - 1 ? { x: d.x, y: d.y } : (rest[0] ?? first);
    if (straight) {
      delete before.outHandle;
      delete after.inHandle;
    } else {
      before.outHandle = sub(b, a);
      after.inHandle = sub(c, d);
    }
    if (i < curves.length - 1) outline.push(after);
  });
  outline.push(...rest);
  for (const point of [first, ...outline.slice(1, curves.length + 1)]) matchType(point);
  const edgeMap = (edge: number): number | null => {
    const steps = (edge - from + count) % count;
    if (steps < replaced) return replaced === curves.length ? steps : null;
    return steps - replaced + curves.length;
  };
  const old = Array.from({ length: replaced }, (_, i) => (from + i) % count);
  return { points: outline, edgeMap, dropped: moveMarks(points, old, outline, curves.length) };
}

/**
 * Put the marks of the `old` edges of `points` on the first `count` edges of `outline`: each notch and dart at the
 * nearest place, with the tip of a dart staying where it is. Returns how many had no place.
 */
function moveMarks(points: PatternPoint[], old: number[], outline: PatternPoint[], count: number): number {
  const paths = Array.from({ length: count }, (_, i) => edgePath(outline, i));
  const oldPaths = old.map((edge) => edgePath(points, edge));
  const marks = paths.map((): EdgeMarks => ({}));

  const nearest = (p: Vec2): { edge: number; at: number } | null => {
    let best = { edge: 0, at: 0, gap: Infinity };
    paths.forEach((path, edge) => {
      const at = nearestFraction(path, p);
      const gap = size(sub(pointOn(path, at).point, p));
      if (gap < best.gap) best = { edge, at, gap };
    });
    // Marks beyond the ends of the curve would pile up there.
    const beyond = (best.edge === 0 && best.at === 0) || (best.edge === count - 1 && best.at === 1);
    return beyond && best.gap > TOLERANCE ? null : best;
  };

  let dropped = 0;
  old.forEach((edge, i) => {
    const { notches = [], darts = [] } = points[edge]!.edge ?? {};
    for (const at of notches) {
      const place = nearest(pointOn(oldPaths[i]!, at).point);
      if (place) (marks[place.edge]!.notches ??= []).push(place.at);
      else dropped += 1;
    }
    darts.forEach((dart, index) => {
      const { middle, tip } = dartShape(oldPaths[i]!, dart, index);
      const place = nearest(middle);
      const path = place && paths[place.edge]!;
      if (!place || !path || path.length <= dart.width) {
        dropped += 1;
        return;
      }
      const moved = { ...dart, at: place.at };
      moved.tip = sub(tip, dartShape(path, moved, 0).middle);
      const { inward } = pointOn(path, place.at);
      if (moved.tip.x * inward.x + moved.tip.y * inward.y <= 0) dropped += 1; // the curve passes beyond the tip
      else (marks[place.edge]!.darts ??= []).push(moved);
    });
  });

  const total = oldPaths.reduce((sum, path) => sum + path.length, 0);
  const newTotal = paths.reduce((sum, path) => sum + path.length, 0);
  let before = 0;
  marks.forEach((mark, i) => {
    const path = paths[i]!;
    if (mark.darts) {
      // Darts pushed into each other cannot both be sewn.
      const fits = sewnDarts(path, mark).map(({ index }) => mark.darts![index]!);
      dropped += mark.darts.length - fits.length;
      mark.darts = fits;
    }
    const middle = ((before + path.length / 2) / newTotal) * total;
    const allowance = points[old[edgeAt(oldPaths, middle)]!]!.edge?.allowance;
    if (allowance !== undefined) mark.allowance = allowance;
    before += path.length;
    if (Object.keys(mark).length > 0) outline[i]!.edge = mark;
    else delete outline[i]!.edge;
  });
  return dropped;
}

/** Which of the `paths`, laid end to end, holds the point `distance` along. */
function edgeAt(paths: EdgePath[], distance: number): number {
  let reached = 0;
  const found = paths.findIndex((path) => (reached += path.length) >= distance);
  return found < 0 ? paths.length - 1 : found;
}

function isStraight([a, b, c, d]: Cubic): boolean {
  const chord = sub(d, a);
  const off = (p: Vec2) => Math.abs(chord.x * (p.y - a.y) - chord.y * (p.x - a.x)) / (size(chord) || 1);
  return off(b) < 1e-4 && off(c) < 1e-4;
}

/** Handles in one line stay in one line when they are moved later; others are free. */
function matchType(point: PatternPoint): void {
  const { inHandle, outHandle } = point;
  if (inHandle && outHandle && cosBetween(inHandle, outHandle) < -0.99999) point.handleType = 'smooth';
  else delete point.handleType;
}

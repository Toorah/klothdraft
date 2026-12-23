// The curve tool: turning an edge into a curve that follows points sampled from another one.
import type { EdgeMarks, PatternPoint, Vec2 } from '../types';
import { cubicAt, fitOne, nearestParam, solveLinear, type Cubic } from './curveFit';
import { edgePath, splitMarks } from './marks';
import { linkAlignedHandles } from './pointType';

/** The user is warned when one curve misses a sample by more than this (cm). Taps by hand are off by about 1 mm. */
export const MISS_WARNING = 0.2;
/** Where an edge is split, each curve passes its samples within this (cm). */
const CURVE_TOLERANCE = 0.1;
/** How far one curve may stray from the spline through all samples, as a share of its length. */
const STRAY = 0.05;
/** A curve this much longer than the way along its samples has loops. */
const MAX_DETOUR = 1.15;
/** With few samples the handles settle slowly. Splitting tries many stretches, so it gets fewer rounds. */
const ROUNDS = 400;
const SPLIT_ROUNDS = 40;

const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
const size = (v: Vec2): number => Math.hypot(v.x, v.y);
const lengthOf = (row: Vec2[]): number => row.reduce((sum, p, i) => sum + (i ? size(sub(p, row[i - 1]!)) : 0), 0);

/** The single curve from the first to the last of `points` that comes closest to the ones between. */
export function closestCurve(points: Vec2[]): Cubic {
  const fit = fitter(points, ROUNDS);
  const last = points.length - 1;
  const { curve, detour } = fit(0, last);
  // Samples that one curve cannot follow can make it loop to reach them; then keep to the overall shape.
  return detour > MAX_DETOUR ? fit(0, last, true).curve : curve;
}

/** As few curves as it takes to pass all `points`, joined smoothly at some of them. */
export function curvesThrough(points: Vec2[]): Cubic[] {
  const last = points.length - 1;
  const fit = fitter(points, SPLIT_ROUNDS);
  // The fewest curves that reach each sample, and among those the closest fit.
  const best: { count: number; error: number; curves: Cubic[] }[] = [{ count: 0, error: 0, curves: [] }];
  for (let from = 0; from < last; from += 1) {
    const before = best[from]!;
    for (let to = from + 1, misses = 0; to <= last && misses < 2; to += 1) {
      const { curve, error } = fit(from, to);
      if (error > CURVE_TOLERANCE) {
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

interface Fit {
  curve: Cubic;
  error: number;
  /** Length of the curve as a share of the spline through the same points. */
  detour: number;
}

/** Fits one curve to the stretch of `points` between two of them; `hold` keeps it to the shape of the spline. */
function fitter(points: Vec2[], rounds: number): (from: number, to: number, hold?: boolean) => Fit {
  const { spans, tangents } = splineThrough(points);
  const last = points.length - 1;
  // Points taken from the spline between two samples; many samples need fewer to hold the shape.
  const samples = Math.min(8, Math.max(2, Math.round(24 / last)));

  return (from, to, hold) => {
    if (to === from + 1) return { curve: spans[from]!, error: 0, detour: 1 };
    const row = [points[from]!];
    const sampled = [true];
    for (let i = from; i < to; i += 1) {
      for (let k = 1; k <= samples; k += 1) {
        row.push(k === samples ? points[i + 1]! : cubicAt(spans[i]!, k / samples));
        sampled.push(k === samples);
      }
    }
    const length = lengthOf(row);
    const light = hold ? 1 : Math.min(1, CURVE_TOLERANCE / (STRAY * length));
    const startTangent = from === 0 ? undefined : tangents[from];
    const endTangent = to === last ? undefined : tangents[to];
    const fitted = fitOne(row, startTangent, endTangent, sampled.map((given) => (given ? 1 : light)), hold ? 1 : rounds);
    const drawn = Array.from({ length: 41 }, (_, i) => cubicAt(fitted.curve, i / 40));
    return { ...fitted, detour: lengthOf(drawn) / length };
  };
}

/** A spline with even curvature through all `points`: one curve per gap, and the direction at each point. */
function splineThrough(points: Vec2[]): { spans: Cubic[]; tangents: Vec2[] } {
  const last = points.length - 1;
  const chords = points.slice(1).map((p, i) => sub(p, points[i]!));
  // Centripetal spacing, which keeps unevenly spaced points from making loops.
  const h = chords.map((chord) => Math.sqrt(size(chord)) || 1e-3);
  if (last === 1) {
    const third = { x: chords[0]!.x / 3, y: chords[0]!.y / 3 };
    const [a, d] = [points[0]!, points[1]!];
    const straight: Cubic = [a, { x: a.x + third.x, y: a.y + third.y }, sub(d, third), d];
    return { spans: [straight], tangents: [chords[0]!, chords[0]!] };
  }

  const solve = (axis: 'x' | 'y'): number[] => {
    const rows = points.map((_, i) => {
      const row = new Array<number>(last + 2).fill(0);
      if (i === 0 || i === last) {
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

/** Where a new sample belongs in `points`, which start and end with the ends of the curve: the smallest detour. */
export function sampleIndex(points: Vec2[], sample: Vec2): number {
  let best = 1;
  let least = Infinity;
  for (let i = 1; i < points.length; i += 1) {
    const [a, b] = [points[i - 1]!, points[i]!];
    const detour = size(sub(sample, a)) + size(sub(b, sample)) - size(sub(b, a));
    if (detour < least) {
      least = detour;
      best = i;
    }
  }
  return best;
}

/** The largest distance from one of the `samples` to the curves. */
export function largestMiss(curves: Cubic[], samples: Vec2[]): number {
  const gap = (curve: Cubic, p: Vec2): number => {
    const away = (t: number) => size(sub(cubicAt(curve, t), p));
    let t = 0;
    for (let i = 1; i <= 50; i += 1) if (away(i / 50) < away(t)) t = i / 50;
    const coarse = away(t);
    for (let i = 0; i < 4; i += 1) t = nearestParam(curve, p, t);
    return Math.min(coarse, away(t));
  };
  return Math.max(0, ...samples.map((p) => Math.min(...curves.map((curve) => gap(curve, p)))));
}

/**
 * Turn the edge from point `edge` to the next one into `curves`, which start and end at those two points. The marks
 * keep their place along the edge. Returns the new outline and the new number of each old edge; with one curve
 * nothing is renumbered, with more the replaced edge has no single successor (null).
 */
export function replaceEdge(
  points: PatternPoint[],
  edge: number,
  curves: Cubic[],
): { points: PatternPoint[]; edgeMap: (edge: number) => number | null } {
  const outline = points.map((p) => ({ ...p }));
  const added = curves.slice(1).map(([a]): PatternPoint => ({ x: a.x, y: a.y }));
  const row = [outline[edge]!, ...added, outline[(edge + 1) % points.length]!];
  curves.forEach(([a, b, c, d], i) => {
    row[i]!.outHandle = sub(b, a);
    row[i + 1]!.inHandle = sub(c, d);
  });
  row.forEach(linkAlignedHandles);
  outline.splice(edge + 1, 0, ...added);

  let rest: EdgeMarks | undefined = row[0]!.edge;
  if (rest) {
    const lengths = curves.map((_, i) => edgePath(outline, edge + i).length);
    let left = lengths.reduce((sum, length) => sum + length, 0);
    added.forEach((point, i) => {
      [row[i]!.edge, rest] = splitMarks(rest!, lengths[i]! / left);
      left -= lengths[i]!;
      point.edge = rest;
    });
  }
  const extra = added.length;
  return {
    points: outline,
    edgeMap: (e) => (e < edge ? e : e > edge ? e + extra : extra === 0 ? e : null),
  };
}

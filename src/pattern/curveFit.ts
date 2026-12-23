// Fits smooth curves with as few points as possible through a dense row of points.
import type { Vec2 } from '../types';

/** Start, its handle, the end's handle, end. All four are positions. */
export type Cubic = readonly [Vec2, Vec2, Vec2, Vec2];

const MAX_ROUNDS = 12;

export function cubicAt([a, b, c, d]: Cubic, t: number): Vec2 {
  const u = 1 - t;
  const [w0, w1, w2, w3] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
  return { x: w0 * a.x + w1 * b.x + w2 * c.x + w3 * d.x, y: w0 * a.y + w1 * b.y + w2 * c.y + w3 * d.y };
}

export function splitCubic([a, b, c, d]: Cubic, t: number): [Cubic, Cubic] {
  const mix = (p: Vec2, q: Vec2): Vec2 => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
  const [ab, bc, cd] = [mix(a, b), mix(b, c), mix(c, d)];
  const [abc, bcd] = [mix(ab, bc), mix(bc, cd)];
  const middle = mix(abc, bcd);
  return [[a, ab, abc, middle], [middle, bcd, cd, d]];
}

/**
 * Curves through `points` that stay within `tolerance` of them, joined smoothly. The first and last point
 * are kept exactly. The tangents are the directions of travel at the ends; without one, the end is free.
 */
export function fitCurve(points: Vec2[], tolerance: number, startTangent?: Vec2, endTangent?: Vec2): Cubic[] {
  const curves: Cubic[] = [];
  let from = 0;
  let tangent = startTangent;
  while (from < points.length - 1) {
    // The longest stretch that one curve can follow.
    const last = points.length - 1;
    let best = { to: last, curve: fitOne(points.slice(from), tangent, endTangent) };
    if (best.curve.error > tolerance && last - from > 3) {
      let [low, high] = [from + 2, last - 2];
      const fitTo = (to: number) => fitOne(points.slice(from, to + 1), tangent, tangentAt(points, to));
      best = { to: low, curve: fitTo(low) };
      while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        const curve = fitTo(middle);
        if (curve.error <= tolerance) {
          low = middle;
          best = { to: middle, curve };
        } else high = middle - 1;
      }
      if (last - best.to < (best.to - from) / 3) {
        // Two even curves rather than a long one and a stub.
        const middle = Math.round((from + last) / 2);
        const curve = fitTo(middle);
        if (curve.error <= tolerance) best = { to: middle, curve };
      }
    }
    curves.push(best.curve.curve);
    from = best.to;
    tangent = tangentAt(points, from);
  }
  return curves;
}

function tangentAt(points: Vec2[], i: number): Vec2 {
  const reach = Math.max(1, Math.min(3, i, points.length - 1 - i));
  const a = points[Math.max(0, i - reach)]!;
  const b = points[Math.min(points.length - 1, i + reach)]!;
  return { x: b.x - a.x, y: b.y - a.y };
}

/**
 * One curve along `points`, and how far it misses them. `weights` say how much each point matters: a point
 * with weight 0.1 may be missed by ten times as much as one with weight 1.
 */
export function fitOne(
  points: Vec2[],
  startTangent?: Vec2,
  endTangent?: Vec2,
  weights?: number[],
  rounds = MAX_ROUNDS,
) {
  const first = points[0]!;
  const last = points[points.length - 1]!;
  if (points.length <= 2) {
    const third = { x: (last.x - first.x) / 3, y: (last.y - first.y) / 3 };
    const curve: Cubic = [
      first,
      { x: first.x + third.x, y: first.y + third.y },
      { x: last.x - third.x, y: last.y - third.y },
      last,
    ];
    return { curve, error: 0 };
  }
  const params = [0];
  for (let i = 1; i < points.length; i += 1) {
    params.push(params[i - 1]! + Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y));
  }
  const length = params[params.length - 1]! || 1;
  for (let i = 0; i < params.length; i += 1) params[i]! /= length;

  let best = { curve: solveHandles(points, params, length, startTangent, endTangent, weights), error: Infinity };
  for (let round = 0; round < rounds; round += 1) {
    const curve = round === 0 ? best.curve : solveHandles(points, params, length, startTangent, endTangent, weights);
    let error = 0;
    for (let i = 1; i < points.length - 1; i += 1) {
      const p = points[i]!;
      params[i] = nearestParam(curve, p, params[i]!);
      const q = cubicAt(curve, params[i]!);
      error = Math.max(error, Math.hypot(q.x - p.x, q.y - p.y) * (weights?.[i] ?? 1));
    }
    if (error < best.error) best = { curve, error };
  }
  return best;
}

/** Least-squares handles for fixed positions along the curve. A given tangent leaves only the handle's length open. */
function solveHandles(
  points: Vec2[],
  params: number[],
  length: number,
  startTangent?: Vec2,
  endTangent?: Vec2,
  weights?: number[],
): Cubic {
  const a = points[0]!;
  const d = points[points.length - 1]!;
  const unit = (v: Vec2, sign: number): Vec2 => {
    const size = Math.hypot(v.x, v.y) || 1;
    return { x: (v.x / size) * sign, y: (v.y / size) * sign };
  };
  const axes = [{ x: 1, y: 0 }, { x: 0, y: 1 }];
  const startDirs = startTangent ? [unit(startTangent, 1)] : axes;
  const endDirs = endTangent ? [unit(endTangent, -1)] : axes;
  const dirs = [...startDirs, ...endDirs];
  const n = dirs.length;
  const rows = dirs.map(() => new Array<number>(n + 1).fill(0));
  points.forEach((p, k) => {
    const t = params[k]!;
    const u = 1 - t;
    const [w1, w2] = [3 * u * u * t, 3 * u * t * t];
    const near = u * u * u + w1;
    const far = t * t * t + w2;
    const restX = p.x - near * a.x - far * d.x;
    const restY = p.y - near * a.y - far * d.y;
    const importance = weights?.[k] ?? 1;
    const weight = (i: number) => (i < startDirs.length ? w1 : w2) * importance;
    for (let i = 0; i < n; i += 1) {
      const di = dirs[i]!;
      for (let j = 0; j < n; j += 1) {
        rows[i]![j]! += weight(i) * weight(j) * (di.x * dirs[j]!.x + di.y * dirs[j]!.y);
      }
      rows[i]![n]! += weight(i) * importance * (di.x * restX + di.y * restY);
    }
  });
  const sizes = solveLinear(rows);
  const handle = (from: number, count: number): Vec2 => {
    let x = 0;
    let y = 0;
    for (let i = from; i < from + count; i += 1) {
      let size = sizes?.[i] ?? NaN;
      // A handle with a fixed direction must not point backwards.
      if (count === 1 && !(size > length * 1e-3)) size = length / 3;
      x += dirs[i]!.x * size;
      y += dirs[i]!.y * size;
    }
    return { x, y };
  };
  let h1 = handle(0, startDirs.length);
  let h2 = handle(startDirs.length, endDirs.length);
  if (!Number.isFinite(h1.x + h1.y)) h1 = { x: (d.x - a.x) / 3, y: (d.y - a.y) / 3 };
  if (!Number.isFinite(h2.x + h2.y)) h2 = { x: (a.x - d.x) / 3, y: (a.y - d.y) / 3 };
  return [a, { x: a.x + h1.x, y: a.y + h1.y }, { x: d.x + h2.x, y: d.y + h2.y }, d];
}

/** Gaussian elimination on rows of [coefficients..., result]. Returns null when there is no single answer. */
export function solveLinear(rows: number[][]): number[] | null {
  const n = rows.length;
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let r = col + 1; r < n; r += 1) if (Math.abs(rows[r]![col]!) > Math.abs(rows[pivot]![col]!)) pivot = r;
    if (Math.abs(rows[pivot]![col]!) < 1e-10) return null;
    [rows[col], rows[pivot]] = [rows[pivot]!, rows[col]!];
    for (let r = 0; r < n; r += 1) {
      if (r === col) continue;
      const factor = rows[r]![col]! / rows[col]![col]!;
      for (let c = col; c <= n; c += 1) rows[r]![c]! -= factor * rows[col]![c]!;
    }
  }
  return rows.map((row, i) => row[n]! / row[i]!);
}

/** One Newton step from `t` towards the point of the curve nearest to `p`. */
export function nearestParam(curve: Cubic, p: Vec2, t: number): number {
  const [a, b, c, d] = curve;
  const u = 1 - t;
  const q = cubicAt(curve, t);
  const slope = (k: 'x' | 'y') => 3 * (u * u * (b[k] - a[k]) + 2 * u * t * (c[k] - b[k]) + t * t * (d[k] - c[k]));
  const bend = (k: 'x' | 'y') => 6 * (u * (c[k] - 2 * b[k] + a[k]) + t * (d[k] - 2 * c[k] + b[k]));
  const [sx, sy] = [slope('x'), slope('y')];
  const [ex, ey] = [q.x - p.x, q.y - p.y];
  const denominator = sx * sx + sy * sy + ex * bend('x') + ey * bend('y');
  if (Math.abs(denominator) < 1e-12) return t;
  return Math.min(1, Math.max(0, t - (ex * sx + ey * sy) / denominator));
}

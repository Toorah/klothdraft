// Knife pleats: folds in an edge that keep their fabric, unlike a dart. Each takes twice its depth out of the edge and
// lies behind the fabric beside it. Pleats are held where they meet the edge. Below it the folds hang free, or are pressed
// down to the other side of the piece.
import type { EdgeMarks, PatternPanel, Pleat, Vec2 } from '../types';
import { linePolygon } from './holes';
import { edgePath, pointOn, sewnDarts, type EdgePath } from './marks';

/** The simulation keeps layers 0.4 cm apart, so it cannot fold smaller pleats (cm). */
export const MIN_PLEAT_DEPTH = 1;
/** Mesh spacing around a pleat: that many columns between its folds, but no closer than the simulation can handle (cm). */
const COLUMNS = 2;
const LEAST_SPACING = 1;
/** How far the fabric on top starts in front of the fabric at the back (m). */
const LIFT = 0.01;

/** One fold. Places are fractions of the edge length. */
export interface PleatFold {
  /** Index in EdgeMarks.pleats. */
  index: number;
  /** The fabric taken out of the edge. The two ends meet once it is folded. */
  from: number;
  to: number;
  /** cm */
  depth: number;
  flip: boolean;
  pressed: boolean;
}

/** Mesh spacing between the folds of a pleat, where the rest of the piece has `step` (cm). */
export function pleatSpacing(depth: number, step: number): number {
  return Math.min(step, Math.max(depth / COLUMNS, LEAST_SPACING));
}

/** Distance between two pleats as worn. They cannot lie on top of each other. */
const gapOf = ({ gap, depth }: Pleat): number => Math.max(gap, depth);

/** Where the pleats of a group start (cm along the edge). Those that do not fit are left out. */
function starts(pleat: Pleat, length: number): number[] {
  const { at, depth, count, flip } = pleat;
  const each = 2 * depth + gapOf(pleat);
  const fit = Math.min(count, Math.floor((length - depth + gapOf(pleat)) / each + 1e-6));
  if (fit < 1) return [];
  const total = fit * each - gapOf(pleat);
  // The fold behind needs room beside the pleat, so that it does not stick out past the end of the edge.
  const first = Math.max(flip ? 0 : depth, Math.min(at * length - total / 2, length - total - (flip ? depth : 0)));
  return Array.from({ length: fit }, (_, k) => first + k * each);
}

/** The part of the edge that a pleat needs, with the fabric that covers it. */
export function pleatRoom({ from, to, flip }: PleatFold): [number, number] {
  const depth = (to - from) / 2;
  return flip ? [from, to + depth] : [from - depth, to];
}

/** The pleats of an edge, in order. One that overlaps a dart or an earlier pleat is left out. */
export function pleatFolds(path: EdgePath, marks: EdgeMarks | undefined): PleatFold[] {
  if (!marks?.pleats?.length) return [];
  const used = sewnDarts(path, marks).map((d): [number, number] => [d.from, d.to]);
  const folds = marks.pleats.flatMap((pleat, index) =>
    starts(pleat, path.length).flatMap((start): PleatFold[] => {
      const { depth, flip = false, pressed = false } = pleat;
      const fold = { index, from: start / path.length, to: (start + 2 * depth) / path.length, depth, flip, pressed };
      const [low, high] = pleatRoom(fold);
      if (used.some(([a, b]) => low < b - 1e-6 && high > a + 1e-6)) return [];
      used.push([low, high]);
      return [fold];
    }),
  );
  return folds.sort((a, b) => a.from - b.from);
}

/** Middle of the fabric that a group of pleats takes, as a fraction of the edge length; null if it does not fit. */
export function pleatMiddle(pleat: Pleat, length: number): number | null {
  const all = starts(pleat, length);
  return all.length > 0 ? ((all[0]! + all.at(-1)!) / 2 + pleat.depth) / length : null;
}

/** Divide a group over the two edges that an edge is split into at `at`. */
export function splitPleat(pleat: Pleat, at: number, length: number): [Pleat[], Pleat[]] {
  const middles = starts(pleat, length).map((start) => (start + pleat.depth) / length);
  const part = (own: number[], move: (x: number) => number): Pleat[] =>
    own.length > 0 ? [{ ...pleat, count: own.length, at: move((own[0]! + own.at(-1)!) / 2) }] : [];
  return [
    part(middles.filter((m) => m < at), (x) => x / at),
    part(middles.filter((m) => m >= at), (x) => (x - at) / (1 - at)),
  ];
}

/* Folding the whole piece, for its start in 3D */

interface FoldedEdge {
  path: Vec2[];
  origin: Vec2;
  /** Along the edge and into the piece. */
  along: Vec2;
  inward: Vec2;
  folds: Array<{ start: number; depth: number; flip: boolean }>;
}

const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y;
const clamp = (v: number, min: number, max: number): number => Math.max(min, Math.min(max, v));

/** All folds of an edge run square to the line between its ends, so that they cannot cross. */
function directions(path: EdgePath): Pick<FoldedEdge, 'origin' | 'along' | 'inward'> {
  const [a, b] = [path.points[0]!, path.points.at(-1)!];
  const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const along = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
  return { origin: a, along, inward: { x: -along.y, y: along.x } };
}

function foldedEdges({ points }: PatternPanel): FoldedEdge[] {
  return points.flatMap(({ edge }, i): FoldedEdge[] => {
    if (!edge?.pleats?.length) return [];
    const path = edgePath(points, i);
    const { origin, along, inward } = directions(path);
    const place = (at: number) => dot(pointOn(path, at).point, along) - dot(origin, along);
    const folds = pleatFolds(path, edge).flatMap(({ from, to, flip }) => {
      const depth = (place(to) - place(from)) / 2;
      return depth > 0 ? [{ start: place(from), depth, flip }] : [];
    });
    return folds.length > 0 ? [{ path: path.points, origin, along, inward, folds }] : [];
  });
}

/** How far fabric at `s` along the edge moves back, and how far out it is lifted (0 to 1). */
function foldAt({ folds }: FoldedEdge, s: number): { back: number; lift: number } {
  let [back, lift] = [0, 0];
  for (const { start, depth, flip } of folds) {
    // From the outer fold: below 0 is the fabric on top, up to `depth` goes back behind it, up to twice that returns.
    const t = flip ? start + 2 * depth - s : s - start;
    const turned = clamp(2 * t, 0, 2 * depth);
    back += flip ? 2 * depth - turned : turned;
    // Rises towards the outer fold and sinks behind it, so that no layer passes through another.
    if (t > -2 * depth && t < depth) lift += t < 0 ? 1 + t / (2 * depth) : 1 - t / depth;
  }
  return { back, lift };
}

function distanceTo(path: Vec2[], p: Vec2): number {
  let best = Infinity;
  for (let i = 1; i < path.length; i += 1) {
    const [a, b] = [path[i - 1]!, path[i]!];
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const t = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1), 0, 1);
    best = Math.min(best, Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy));
  }
  return best;
}

/** Folds points of a piece (cm); `lift` is how far they are lifted off it (m). */
export type Fold = (p: Vec2) => Vec2 & { lift: number };

const flat: Fold = ({ x, y }) => ({ x, y, lift: 0 });

const range = (values: number[]): [number, number] => [Math.min(...values), Math.max(...values)];

/**
 * Folds the pleats of a piece from the edge down to the other side. If edges opposite each other both have pleats, each
 * is folded near itself and one goes over into the other in between. The middle of the piece stays its middle.
 */
export function foldPleats(panel: PatternPanel): Fold {
  const edges = foldedEdges(panel);
  if (edges.length === 0) return flat;
  const near = (p: Vec2, towards: (other: FoldedEdge) => boolean) =>
    Math.min(...edges.filter(towards).map(({ path }) => distanceTo(path, p)));
  const fold: Fold = (p) => {
    const out = { x: p.x, y: p.y, lift: 0 };
    for (const edge of edges) {
      const { back, lift } = foldAt(edge, dot(p, edge.along) - dot(edge.origin, edge.along));
      const opposite = near(p, (other) => dot(other.along, edge.along) < -0.5);
      const own = opposite === Infinity ? 0 : near(p, (other) => dot(other.along, edge.along) > 0.5);
      const share = opposite === Infinity ? 1 : opposite / (own + opposite || 1);
      out.x -= edge.along.x * back * share;
      out.y -= edge.along.y * back * share;
      out.lift += lift * share * LIFT;
    }
    return out;
  };
  const before = linePolygon(panel);
  const after = before.map(fold);
  const [dx, dy] = (['x', 'y'] as const).map((axis) => {
    const [low, high] = range(before.map((p) => p[axis]));
    const [newLow, newHigh] = range(after.map((p) => p[axis]));
    return newLow - (low / (high - low || 1)) * (newHigh - newLow);
  }) as [number, number];
  return (p) => {
    const { x, y, lift } = fold(p);
    return { x: x - dx, y: y - dy, lift };
  };
}

/** Size of the piece with its pleats folded, as a share of its area. */
export function foldedShare(panel: PatternPanel): number {
  if (!panel.points.some((p) => p.edge?.pleats?.length)) return 1;
  const fold = foldPleats(panel);
  const size = (points: Vec2[]) => {
    const [[a, b], [c, d]] = [range(points.map((p) => p.x)), range(points.map((p) => p.y))];
    return (b - a) * (d - c);
  };
  const outline = linePolygon(panel);
  return size(outline.map(fold)) / (size(outline) || 1);
}

/** A line across a piece: from an edge to the place where it leaves the piece, a fraction `at` of the length of `edge`. */
export interface PleatLine {
  points: [Vec2, Vec2];
  edge: number;
  at: number;
}

/** The line from a place on an edge, square to that edge as a whole. */
export function lineAcross({ points }: PatternPanel, from: number, at: number): PleatLine | null {
  const path = edgePath(points, from);
  const { inward } = directions(path);
  const { point: start } = pointOn(path, at);
  let best: PleatLine | null = null;
  let nearest = Infinity;
  points.forEach((_, edge) => {
    const other = edgePath(points, edge);
    other.points.slice(1).forEach((b, i) => {
      const a = other.points[i]!;
      const d = { x: b.x - a.x, y: b.y - a.y };
      const det = inward.x * d.y - inward.y * d.x;
      if (Math.abs(det) < 1e-9) return;
      const away = ((a.x - start.x) * d.y - (a.y - start.y) * d.x) / det;
      const t = ((a.x - start.x) * inward.y - (a.y - start.y) * inward.x) / det;
      if (away < 0.1 || away >= nearest || t < -1e-9 || t > 1 + 1e-9) return;
      nearest = away;
      const end = { x: start.x + inward.x * away, y: start.y + inward.y * away };
      best = { points: [start, end], edge, at: (other.at[i]! + t * (other.at[i + 1]! - other.at[i]!)) / other.length };
    });
  });
  return best;
}

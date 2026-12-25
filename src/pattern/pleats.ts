// Pleats: folds in an edge that keep their fabric, unlike a dart. A knife fold takes twice its depth out of the edge and
// lies behind the fabric beside it. A box pleat is two of them that face apart, an inverted one two that face each other. Pleats are held where they meet the edge. Below it the folds hang free, or are pressed
// down to the other side of the piece.
import type { EdgeMarks, PatternPanel, Pleat, Vec2 } from '../types';
import { linePolygon } from './holes';
import { edgePath, pointOn, sewnDarts, type EdgePath } from './marks';

/** The simulation keeps layers 0.4 cm apart, so it cannot fold smaller pleats (cm). */
export const MIN_PLEAT_DEPTH = 1;
/** Mesh spacing around a pleat: that many columns between its folds, but no closer than the simulation can handle (cm). */
const COLUMNS = 2;
const LEAST_SPACING = 1;
/** At the narrow end of a pleat that is not as deep there, columns may come this close (cm). */
const LEAST_AT_END = 0.75;
/** How far the fabric on top starts in front of the fabric at the back (m). */
const LIFT = 0.01;

/** One knife fold. Places are fractions of the edge length. */
export interface PleatFold {
  /** Index in EdgeMarks.pleats. */
  index: number;
  /** The fabric taken out of the edge. The two ends meet once it is folded. */
  from: number;
  to: number;
  /** cm */
  depth: number;
  /** Depth at the other side of the piece, as far as there is room for it (cm). */
  bottom: number;
  /** Middle of the pleat, about which it gets wider or narrower towards the other side. */
  centre: number;
  flip: boolean;
  pressed: boolean;
}

/** Mesh spacing between the folds of a pleat, where the rest of the piece has `step` (cm). */
export function pleatSpacing({ depth, bottom }: Pick<PleatFold, 'depth' | 'bottom'>, step: number): number {
  const middle = (depth + bottom) / 2;
  const spacing = Math.min(step, Math.max(middle / COLUMNS, LEAST_SPACING));
  // As many columns as fit where the pleat is narrowest.
  const count = Math.max(1, Math.min(Math.ceil(middle / spacing - 1e-6), Math.floor(Math.min(depth, bottom) / LEAST_AT_END + 1e-6)));
  return depth === bottom ? spacing : depth / count;
}

/** The knife folds of one pleat, from its middle, and how far it needs room on either side; all in depths. */
function shapeOf(pleat: Pleat): { folds: Array<{ start: number; flip: boolean }>; before: number; after: number } {
  const { kind, flip = false } = pleat;
  if (kind === 'box') return { folds: [{ start: -3, flip: true }, { start: 1, flip: false }], before: 3, after: 3 };
  if (kind === 'inverted') return { folds: [{ start: -2, flip: false }, { start: 0, flip: true }], before: 3, after: 3 };
  // The fold behind needs room beside the pleat, so that it does not stick out past the end of the edge.
  return { folds: [{ start: -1, flip }], before: flip ? 1 : 2, after: flip ? 2 : 1 };
}

/** Least distance between two pleats as worn (cm). They cannot lie on top of each other. */
export function leastGap(pleat: Pleat): number {
  const { folds, before, after } = shapeOf(pleat);
  return (before + after - 2 * folds.length) * pleat.depth;
}

/** Middles of the pleats of a group (cm along the edge). Those that do not fit are left out. */
function middles(pleat: Pleat, length: number): number[] {
  const { at, depth, count } = pleat;
  const { folds, before, after } = shapeOf(pleat);
  const each = 2 * folds.length * depth + Math.max(pleat.gap, leastGap(pleat));
  const fit = Math.min(count, Math.floor((length - (before + after) * depth) / each + 1 + 1e-6));
  if (fit < 1) return [];
  const total = (fit - 1) * each;
  const first = Math.max(before * depth, Math.min(at * length - total / 2, length - total - after * depth));
  return Array.from({ length: fit }, (_, k) => first + k * each);
}

/** The part of the edge that a pleat needs, with the fabric that covers it. */
export function pleatRoom({ from, to, flip }: PleatFold): [number, number] {
  const depth = (to - from) / 2;
  return flip ? [from, to + depth] : [from - depth, to];
}

/** The folds of an edge, in order. A pleat that overlaps a dart or an earlier pleat is left out. */
export function pleatFolds(path: EdgePath, marks: EdgeMarks | undefined): PleatFold[] {
  if (!marks?.pleats?.length) return [];
  const { length } = path;
  const used = sewnDarts(path, marks).map((d): [number, number] => [d.from * length, d.to * length]);
  const pleats = marks.pleats.flatMap((pleat, index) =>
    middles(pleat, length).flatMap((middle) => {
      const { depth, bottom = depth, pressed = false } = pleat;
      const { folds, before, after } = shapeOf(pleat);
      const [low, high] = [middle - before * depth, middle + after * depth];
      if (used.some(([a, b]) => low < b - 1e-6 * length && high > a + 1e-6 * length)) return [];
      used.push([low, high]);
      return [{ index, middle, depth, bottom, pressed, folds, before, after }];
    }),
  );
  pleats.sort((a, b) => a.middle - b.middle);
  // Pleats that get deeper towards the other side must not run into each other there.
  pleats.slice(1).forEach((next, i) => {
    const last = pleats[i]!;
    const most = (next.middle - last.middle) / (last.after + next.before);
    for (const pleat of [last, next]) pleat.bottom = Math.min(pleat.bottom, most);
  });
  return pleats.flatMap(({ index, middle, depth, bottom, pressed, folds }) =>
    folds.map(({ start, flip }): PleatFold => {
      const from = middle + start * depth;
      return { index, from: from / length, to: (from + 2 * depth) / length, depth, bottom, centre: middle / length, flip, pressed };
    }),
  );
}

/** Middle of the fabric that a group of pleats takes, as a fraction of the edge length; null if it does not fit. */
export function pleatMiddle(pleat: Pleat, length: number): number | null {
  const all = middles(pleat, length);
  return all.length > 0 ? (all[0]! + all.at(-1)!) / 2 / length : null;
}

/** Divide a group over the two edges that an edge is split into at `at`. */
export function splitPleat(pleat: Pleat, at: number, length: number): [Pleat[], Pleat[]] {
  const all = middles(pleat, length).map((middle) => middle / length);
  const part = (own: number[], move: (x: number) => number): Pleat[] =>
    own.length > 0 ? [{ ...pleat, count: own.length, at: move((own[0]! + own.at(-1)!) / 2) }] : [];
  return [
    part(all.filter((m) => m < at), (x) => x / at),
    part(all.filter((m) => m >= at), (x) => (x - at) / (1 - at)),
  ];
}

/* Folding the whole piece, for its start in 3D */

interface FoldedEdge {
  path: Vec2[];
  origin: Vec2;
  /** Along the edge and into the piece. */
  along: Vec2;
  inward: Vec2;
  /** `middle` and `inwards` are where the pleat gets wider from, by `widen` times its size per cm into the piece. */
  folds: Array<{ start: number; depth: number; flip: boolean; middle: number; inwards: number; widen: number }>;
}

const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y;
const clamp = (v: number, min: number, max: number): number => Math.max(min, Math.min(max, v));

/** Folds run square to the line between the ends of their edge, apart from how much their pleat gets wider. */
function directions(path: EdgePath): Pick<FoldedEdge, 'origin' | 'along' | 'inward'> {
  const [a, b] = [path.points[0]!, path.points.at(-1)!];
  const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const along = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
  return { origin: a, along, inward: { x: -along.y, y: along.x } };
}

/** How much a pleat gets wider per cm into the piece, as a share of its size at its edge. */
function widening(panel: PatternPanel, edge: number, { depth, bottom, centre }: PleatFold): number {
  if (Math.abs(bottom - depth) < 1e-6) return 0;
  const line = lineAcross(panel, edge, centre);
  // The pleats of an opposite edge have a depth of their own.
  if (!line || panel.points[line.edge]!.edge?.pleats?.length) return 0;
  const [a, b] = line.points;
  return (bottom / depth - 1) / Math.hypot(b.x - a.x, b.y - a.y);
}

/** How far lines from an edge into the piece lean along it, per cm, so that they follow its pleats, or the pleat of `own`. */
export function pleatLean(panel: PatternPanel, edge: number): (at: number, own?: PleatFold) => number {
  const path = edgePath(panel.points, edge);
  const { along } = directions(path);
  const place = (at: number) => dot(pointOn(path, at).point, along);
  const folds = pleatFolds(path, panel.points[edge]!.edge).map((fold) => {
    const [low, high] = pleatRoom(fold);
    const [middle, widen] = [place(fold.centre), widening(panel, edge, fold)];
    return { low, high, centre: fold.centre, lean: (at: number) => (place(at) - middle) * widen };
  });
  if (folds.every(({ low, lean }) => lean(low) === 0)) return () => 0;
  const ends = [{ at: 0, lean: 0 }, ...folds.flatMap(({ low, high, lean }) => [low, high].map((at) => ({ at, lean: lean(at) }))), { at: 1, lean: 0 }];
  return (at, own) => {
    const inside = folds.filter(({ low, high, centre }) => (own ? centre === own.centre : at > low - 1e-9 && at < high + 1e-9));
    if (inside.length > 0) return inside.reduce((sum, { lean }) => sum + lean(at), 0) / inside.length;
    const before = ends.filter((end) => end.at <= at).at(-1)!;
    const after = ends.find((end) => end.at > at) ?? before;
    return before.lean + ((after.lean - before.lean) * (at - before.at)) / (after.at - before.at || 1);
  };
}

function foldedEdges(panel: PatternPanel): FoldedEdge[] {
  const { points } = panel;
  return points.flatMap(({ edge }, i): FoldedEdge[] => {
    if (!edge?.pleats?.length) return [];
    const path = edgePath(points, i);
    const { origin, along, inward } = directions(path);
    const from = (at: number, axis: Vec2) => dot(pointOn(path, at).point, axis) - dot(origin, axis);
    const folds = pleatFolds(path, edge).flatMap((fold) => {
      const start = from(fold.from, along);
      const depth = (from(fold.to, along) - start) / 2;
      if (depth <= 0) return [];
      return [{ start, depth, flip: fold.flip, middle: from(fold.centre, along), inwards: from(fold.centre, inward), widen: widening(panel, i, fold) }];
    });
    return folds.length > 0 ? [{ path: path.points, origin, along, inward, folds }] : [];
  });
}

/** How far fabric at `s` along the edge and `into` the piece moves back, and how far out it is lifted (0 to 1). */
function foldAt({ folds }: FoldedEdge, s: number, into: number): { back: number; lift: number } {
  let [back, lift] = [0, 0];
  for (const fold of folds) {
    const { flip, middle, inwards, widen } = fold;
    const size = Math.max(0, 1 + widen * (into - inwards));
    const [start, depth] = [middle + (fold.start - middle) * size, fold.depth * size];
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
      const { back, lift } = foldAt(edge, dot(p, edge.along) - dot(edge.origin, edge.along), dot(p, edge.inward) - dot(edge.origin, edge.inward));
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
  /** Square to the edge it starts from. */
  inward: Vec2;
  edge: number;
  at: number;
}

/** The line from a place on an edge, square to that edge as a whole or leaning along it by `lean` per cm. */
export function lineAcross({ points }: PatternPanel, from: number, at: number, lean = 0): PleatLine | null {
  const path = edgePath(points, from);
  const { inward: square, along } = directions(path);
  const inward = { x: square.x + along.x * lean, y: square.y + along.y * lean };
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
      best = { points: [start, end], inward: square, edge, at: (other.at[i]! + t * (other.at[i + 1]! - other.at[i]!)) / other.length };
    });
  });
  return best;
}

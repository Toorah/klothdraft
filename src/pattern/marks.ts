// Sewing marks: seam allowance, darts, pleats and notches belong to an edge (PatternPoint.edge), the grain direction to the
// piece. Positions along an edge are fractions of its length, so they keep their place when the piece changes.
import type { Dart, EdgeMarks, PatternPanel, PatternPoint, Vec2 } from '../types';
import { buttonShape } from './closures';
import { dartTips } from './holes';
import { allEdges, allPoints, edgeEnd, placeOf } from './innerLines';
import { curvePoint, edgeCurve, polygonCentroid } from './curve';
import { lineAcross, pleatFolds, pleatLean, splitPleat, type PleatFold } from './pleats';

export const MARK_KINDS = ['allowance', 'darts', 'pleats', 'notches', 'grain'] as const;
export type MarkKind = (typeof MARK_KINDS)[number];

export const DEFAULT_ALLOWANCE = 1;
const UPRIGHT = Math.PI / 2;
/** Notch line: length on the piece, and outside it when no allowance is shown (cm). */
const NOTCH_IN = 0.3;
const NOTCH_OUT = 0.5;
/** Pleat lines: length if they are not pressed, and where the arrow between them is, from the edge (cm). */
const PLEAT_LENGTH = 10;
const PLEAT_ARROW = 2;
const GRAIN_HALF = 10;
const GRAIN_HEAD = 1;

const add = (a: Vec2, b: Vec2, scale = 1): Vec2 => ({ x: a.x + b.x * scale, y: a.y + b.y * scale });
const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
const cross = (a: Vec2, b: Vec2): number => a.x * b.y - a.y * b.x;
const clamp = (v: number, min: number, max: number): number => Math.max(min, Math.min(max, v));

/* Positions along an edge */

/** An edge as a line of points, `at` being the length up to each one. */
export interface EdgePath {
  points: Vec2[];
  at: number[];
  length: number;
}

export function edgePath(points: PatternPoint[], edge: number, end = (edge + 1) % points.length): EdgePath {
  const curve = edgeCurve(points[edge]!, points[end]!);
  const steps = curve.curved ? 64 : 1;
  const path: Vec2[] = [curve.p0];
  const at = [0];
  for (let i = 1; i <= steps; i += 1) {
    const p = curvePoint(curve, i / steps);
    const last = path[i - 1]!;
    path.push(p);
    at.push(at[i - 1]! + Math.hypot(p.x - last.x, p.y - last.y));
  }
  return { points: path, at, length: at[steps]! };
}

/** The point at a fraction of the length, and the unit direction pointing into a counter-clockwise piece there. */
export function pointOn({ points, at, length }: EdgePath, fraction: number): { point: Vec2; inward: Vec2 } {
  const target = clamp(fraction, 0, 1) * length;
  const next = clamp(at.findIndex((d) => d >= target), 1, points.length - 1);
  const a = points[next - 1]!;
  const b = points[next]!;
  const step = at[next]! - at[next - 1]! || 1;
  const d = sub(b, a);
  return {
    point: add(a, d, (target - at[next - 1]!) / step),
    inward: { x: -d.y / step, y: d.x / step },
  };
}

/** Fraction of the length at the curve parameter `t`. */
export function fractionAt({ at, length }: EdgePath, t: number): number {
  const position = clamp(t, 0, 1) * (at.length - 1);
  const i = Math.min(Math.floor(position), at.length - 2);
  return length > 0 ? (at[i]! + (at[i + 1]! - at[i]!) * (position - i)) / length : 0;
}

/** The curve parameter at a fraction of the length; the opposite of `fractionAt`. */
export function paramAt({ at, length }: EdgePath, fraction: number): number {
  const target = clamp(fraction, 0, 1) * length;
  const next = Math.max(1, at.findIndex((d) => d >= target - 1e-9));
  const [before, after] = [at[next - 1]!, at[next]!];
  return clamp((next - 1 + (target - before) / (after - before || 1)) / (at.length - 1), 0, 1);
}

export function nearestFraction({ points, at, length }: EdgePath, p: Vec2): number {
  let best = 0;
  let bestDistance = Infinity;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1]!;
    const d = sub(points[i]!, a);
    const step = at[i]! - at[i - 1]!;
    const along = step > 0 ? clamp(((p.x - a.x) * d.x + (p.y - a.y) * d.y) / (step * step), 0, 1) : 0;
    const q = add(a, d, along);
    const distance = Math.hypot(p.x - q.x, p.y - q.y);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = (at[i - 1]! + along * step) / (length || 1);
    }
  }
  return best;
}

/* Darts */

export interface DartShape {
  /** Index in EdgeMarks.darts. */
  index: number;
  /** Ends of the opening, as fractions of the edge length. */
  from: number;
  to: number;
  start: Vec2;
  middle: Vec2;
  end: Vec2;
  tip: Vec2;
}

export function dartShape(path: EdgePath, dart: Dart, index: number): DartShape {
  const half = Math.min(dart.width / path.length, 1) / 2;
  const at = clamp(dart.at, half, 1 - half);
  const middle = pointOn(path, at).point;
  return {
    index,
    from: at - half,
    to: at + half,
    start: pointOn(path, at - half).point,
    middle,
    end: pointOn(path, at + half).point,
    tip: add(middle, dart.tip),
  };
}

/** The darts that are sewn, in order along the edge. One that overlaps the dart before it is left out. */
export function sewnDarts(path: EdgePath, marks: EdgeMarks | undefined): DartShape[] {
  const shapes = (marks?.darts ?? []).map((dart, i) => dartShape(path, dart, i)).sort((a, b) => a.from - b.from);
  let reached = 0;
  return shapes.filter((shape) => {
    if (shape.from < reached - 1e-6) return false;
    reached = shape.to;
    return true;
  });
}

/** Part of an edge that is gone once it is sewn, as fractions of its length. */
type Taken = Pick<DartShape, 'from' | 'to'>;

/** The darts and pleats that are sewn, in order along the edge. */
export function takenOn(path: EdgePath, marks: EdgeMarks | undefined): Array<DartShape | PleatFold> {
  return [...sewnDarts(path, marks), ...pleatFolds(path, marks)].sort((a, b) => a.from - b.from);
}

const takenIn = (taken: Taken[]): number => taken.reduce((sum, d) => sum + d.to - d.from, 0);

/** Length of an edge once its darts and pleats are closed. */
export function sewnLength(points: PatternPoint[], edge: number): number {
  const path = edgePath(points, edge);
  return path.length * (1 - takenIn(takenOn(path, points[edge]!.edge)));
}

/** Fraction of the open edge to fraction of the edge with its darts and pleats closed. */
export function toSewn(taken: Taken[], fraction: number): number {
  const before = taken.reduce((sum, d) => sum + clamp(fraction - d.from, 0, d.to - d.from), 0);
  return (fraction - before) / (1 - takenIn(taken) || 1);
}

export function fromSewn(taken: Taken[], sewn: number): number {
  let fraction = sewn * (1 - takenIn(taken));
  for (const d of taken) if (fraction > d.from) fraction += d.to - d.from;
  return Math.min(fraction, 1);
}

/* Changing marks. EdgeMarks are never changed in place, because copies of a piece share them. */

export function transformMarks(marks: EdgeMarks, turn: (v: Vec2) => Vec2, scale: number): EdgeMarks {
  const out = { ...marks };
  if (marks.darts) out.darts = marks.darts.map((d) => ({ ...d, width: d.width * scale, tip: turn(d.tip) }));
  if (marks.pleats) out.pleats = marks.pleats.map((p) => ({ ...p, depth: p.depth * scale, gap: p.gap * scale, ...(p.bottom && { bottom: p.bottom * scale }) }));
  return out;
}

/** Marks of an edge reflected left to right, on which the direction of the edge is reversed too. */
export function mirrorMarks(marks: EdgeMarks): EdgeMarks {
  const mirrored = { ...marks };
  if (marks.notches) mirrored.notches = marks.notches.map((at) => 1 - at);
  if (marks.darts) {
    mirrored.darts = marks.darts.map((d) => ({ ...d, at: 1 - d.at, tip: { x: -d.tip.x, y: d.tip.y } }));
  }
  if (marks.pleats) {
    mirrored.pleats = marks.pleats.map(({ flip, ...p }) => ({ ...p, at: 1 - p.at, ...(!flip && { flip: true as const }) }));
  }
  return mirrored;
}

/** Make an edge that is its own mirror image symmetric, copying the half that holds `at` to the other half. */
export function balanceMarks(marks: EdgeMarks, at: number): EdgeMarks {
  const other = mirrorMarks(marks);
  const centred = (x: number) => Math.abs(x - 0.5) < 1e-3;
  const keep = (x: number) => centred(x) || x < 0.5 === at < 0.5;
  const fill = (x: number) => !centred(x) && !keep(x);
  const balanced = { ...marks };
  if (marks.notches) balanced.notches = [...marks.notches.filter(keep), ...other.notches!.filter(fill)];
  if (marks.darts) {
    balanced.darts = [...marks.darts.filter((d) => keep(d.at)), ...other.darts!.filter((d) => fill(d.at))];
  }
  if (marks.pleats) {
    balanced.pleats = [...marks.pleats.filter((p) => keep(p.at)), ...other.pleats!.filter((p) => fill(p.at))];
  }
  return balanced;
}

/** Divide the marks of an edge, `length` cm long, that gets a new point at `at`. */
export function splitMarks(marks: EdgeMarks, at: number, length: number): [EdgeMarks, EdgeMarks] {
  const part = (inPart: (x: number) => boolean, move: (x: number) => number): EdgeMarks => {
    const out = { ...marks };
    if (marks.notches) out.notches = marks.notches.filter(inPart).map(move);
    if (marks.darts) out.darts = marks.darts.filter((d) => inPart(d.at)).map((d) => ({ ...d, at: move(d.at) }));
    return out;
  };
  const parts: [EdgeMarks, EdgeMarks] = [part((x) => x < at, (x) => x / at), part((x) => x >= at, (x) => (x - at) / (1 - at))];
  if (marks.pleats) {
    const groups = marks.pleats.map((pleat) => splitPleat(pleat, at, length));
    parts.forEach((out, i) => (out.pleats = groups.flatMap((group) => group[i]!)));
  }
  return parts;
}

/** Marks of the edge that is left when the point between two edges is deleted. */
export function joinMarks(a: EdgeMarks = {}, lengthA: number, b: EdgeMarks = {}, lengthB: number): EdgeMarks {
  const share = lengthA / (lengthA + lengthB || 1);
  const first = (x: number) => x * share;
  const second = (x: number) => share + x * (1 - share);
  const joined = { ...a };
  if (a.notches || b.notches) joined.notches = [...(a.notches ?? []).map(first), ...(b.notches ?? []).map(second)];
  if (a.darts || b.darts) {
    joined.darts = [
      ...(a.darts ?? []).map((d) => ({ ...d, at: first(d.at) })),
      ...(b.darts ?? []).map((d) => ({ ...d, at: second(d.at) })),
    ];
  }
  if (a.pleats || b.pleats) {
    joined.pleats = [
      ...(a.pleats ?? []).map((p) => ({ ...p, at: first(p.at) })),
      ...(b.pleats ?? []).map((p) => ({ ...p, at: second(p.at) })),
    ];
  }
  return joined;
}

/* Grain */

export function grainOf(panel: PatternPanel): number {
  return panel.grain ?? UPRIGHT;
}

export function setGrain(panel: PatternPanel, angle: number): void {
  const grain = Math.atan2(Math.sin(angle), Math.cos(angle)); // -180 to 180 degrees
  if (Math.abs(grain - UPRIGHT) < 1e-9) delete panel.grain;
  else panel.grain = grain;
}

/** Bottom and top end of the grainline, inside the piece. */
export function grainLine(panel: PatternPanel): [Vec2, Vec2] {
  const outline = panel.points.flatMap((_, i) => edgePath(panel.points, i).points.slice(0, -1));
  const middle = polygonCentroid(outline);
  const up = { x: Math.cos(grainOf(panel)), y: Math.sin(grainOf(panel)) };
  let room = GRAIN_HALF / 0.7;
  outline.forEach((a, i) => {
    const d = sub(outline[(i + 1) % outline.length]!, a);
    const det = cross(up, d);
    if (Math.abs(det) < 1e-9) return;
    const u = cross(sub(a, middle), up) / det;
    if (u >= 0 && u <= 1) room = Math.min(room, Math.abs(cross(sub(a, middle), d) / det));
  });
  const half = Math.max(room * 0.7, 1);
  return [add(middle, up, -half), add(middle, up, half)];
}

/* Seam allowance */

export function allowanceOf(point: PatternPoint): number {
  return point.edge?.allowance ?? DEFAULT_ALLOWANCE;
}

export function maxAllowance(panels: PatternPanel[]): number {
  return Math.max(0, ...panels.flatMap((panel) => panel.points.map(allowanceOf)));
}

/** Where the lines a0-a1 and b0-b1 cross: position along each, 0 to 1 being between the two points. */
function crossing(a0: Vec2, a1: Vec2, b0: Vec2, b1: Vec2): { point: Vec2; s: number; t: number } | null {
  const a = sub(a1, a0);
  const b = sub(b1, b0);
  const det = cross(a, b);
  if (Math.abs(det) < 1e-3 * Math.hypot(a.x, a.y) * Math.hypot(b.x, b.y)) return null;
  const s = cross(sub(b0, a0), b) / det;
  return { point: add(a0, a, s), s, t: cross(sub(b0, a0), a) / det };
}

/** The outline including seam allowance. */
export function cutLine(points: PatternPoint[]): Vec2[] {
  const sides = points.map((point, i) => {
    const path = edgePath(points, i).points;
    return path.map((p, k) => {
      const d = sub(path[Math.min(k + 1, path.length - 1)]!, path[Math.max(k - 1, 0)]!);
      return add(p, { x: d.y, y: -d.x }, allowanceOf(point) / (Math.hypot(d.x, d.y) || 1));
    });
  });
  sides.forEach((side, i) => {
    const next = (i + 1) % sides.length;
    const after = sides[next]!;
    const [a0, a1] = [side.at(-2)!, side.at(-1)!];
    const [b0, b1] = [after[0]!, after[1]!];
    if (cross(sub(a1, a0), sub(b1, b0)) < 0) {
      // An inner corner: the two sides overlap, so cut both where they cross.
      for (let k = side.length - 1; k > 0; k -= 1) {
        for (let m = 1; m < after.length; m += 1) {
          const hit = crossing(side[k - 1]!, side[k]!, after[m - 1]!, after[m]!);
          if (!hit || hit.s < 0 || hit.s > 1 || hit.t < 0 || hit.t > 1) continue;
          side.splice(k, Infinity, hit.point);
          after.splice(0, m, hit.point);
          return;
        }
      }
      return;
    }
    // An outer corner: extend both sides until they meet, unless that would give a long spike.
    const hit = crossing(a0, a1, b0, b1);
    const reach = 3 * Math.max(allowanceOf(points[i]!), allowanceOf(points[next]!));
    if (hit && Math.hypot(hit.point.x - points[next]!.x, hit.point.y - points[next]!.y) <= reach) side.push(hit.point);
  });
  return sides.flat();
}

/* Drawing */

export interface MarkLine {
  kind: MarkKind | 'line';
  points: Vec2[];
  dashed?: boolean;
  closed?: boolean;
}

/** The lines and buttons inside a piece, for printing and exports. Pins are left out, because they only matter in 3D. Holes and the sides of darts are solid, the middle of a dart dashed. */
export function innerLinePaths(panel: PatternPanel): MarkLine[] {
  const points = allPoints(panel);
  const edges = allEdges(panel).slice(panel.points.length);
  const middles = (panel.lines ?? []).filter((line) => line.cut === 'dart').map(({ points: p }) => dartTips(p).map((i) => p[i]!));
  return [
    ...edges.map((edge): MarkLine => ({
      kind: 'line',
      points: edgePath(points, edge, edgeEnd(panel, edge)!).points,
      dashed: !placeOf(panel, edge)!.line!.cut,
    })),
    ...middles.map((middle): MarkLine => ({ kind: 'line', points: middle, dashed: true })),
    ...(panel.buttons ?? []).filter((b) => b.kind !== 'pin').flatMap((button) =>
      buttonShape(button, grainOf(panel), !!button.along).map((shape): MarkLine => ({ kind: 'line', ...shape })),
    ),
  ];
}

/** Each pleat as its outer fold, the dashed line that the fold is laid on, and an arrow from one to the other. */
function pleatLines(panel: PatternPanel, edge: number, folds: PleatFold[]): MarkLine[] {
  const lean = pleatLean(panel, edge);
  return folds.flatMap((own) => {
    const { from, to, flip, pressed } = own;
    const [fold, onto] = (flip ? [to, from] : [from, to]).map((at) => {
      const line = lineAcross(panel, edge, at, lean(at, own));
      if (!line) return null;
      const [a, b] = line.points;
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      const along = (cm: number) => add(a, sub(b, a), Math.min(cm / length, 1));
      return { points: [a, pressed ? b : along(PLEAT_LENGTH)], arrow: along(PLEAT_ARROW) };
    });
    if (!fold || !onto) return [];
    const d = sub(onto.arrow, fold.arrow);
    const size = 0.6 / (Math.hypot(d.x, d.y) || 1);
    const [left, right] = [1, -1].map((side) => add(add(onto.arrow, d, -size), { x: -d.y, y: d.x }, (side * size) / 2));
    return [
      { kind: 'pleats', points: fold.points },
      { kind: 'pleats', points: onto.points, dashed: true },
      { kind: 'pleats', points: [fold.arrow, onto.arrow, left!, onto.arrow, right!] },
    ];
  });
}

/** All marks of the given kinds as lines, in the piece's own coordinates. */
export function markLines(panel: PatternPanel, kinds: ReadonlySet<MarkKind>): MarkLine[] {
  const { points } = panel;
  const lines: MarkLine[] = [];
  if (points.length < 3) return lines;
  const allowance = kinds.has('allowance');
  if (allowance && maxAllowance([panel]) > 0) {
    lines.push({ kind: 'allowance', points: cutLine(points), dashed: true, closed: true });
  }
  points.forEach((point, i) => {
    const marks = point.edge;
    if (!marks?.darts?.length && !marks?.pleats?.length && !marks?.notches?.length) return;
    const path = edgePath(points, i);
    if (kinds.has('darts')) {
      (marks.darts ?? []).forEach((dart, index) => {
        const { start, middle, end, tip } = dartShape(path, dart, index);
        lines.push({ kind: 'darts', points: [start, tip, end] }, { kind: 'darts', points: [middle, tip], dashed: true });
      });
    }
    if (kinds.has('pleats')) lines.push(...pleatLines(panel, i, pleatFolds(path, marks)));
    if (kinds.has('notches')) {
      const out = (allowance && allowanceOf(point)) || NOTCH_OUT;
      for (const at of marks.notches ?? []) {
        const { point: p, inward } = pointOn(path, at);
        lines.push({ kind: 'notches', points: [add(p, inward, NOTCH_IN), add(p, inward, -out)] });
      }
    }
  });
  if (kinds.has('grain')) {
    const [bottom, top] = grainLine(panel);
    const angle = grainOf(panel);
    const [left, right] = [2.7, -2.7].map((turn) =>
      add(top, { x: Math.cos(angle + turn), y: Math.sin(angle + turn) }, GRAIN_HEAD),
    );
    lines.push({ kind: 'grain', points: [bottom, top] }, { kind: 'grain', points: [left!, top, right!] });
  }
  return lines;
}

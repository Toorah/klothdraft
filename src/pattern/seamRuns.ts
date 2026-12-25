// The sides of a seam. Each is a row of one or more connected edges of a piece, and the two meet by share of length, so
// two edges can be sewn to one.
import type { PatternPanel, Seam, Vec2 } from '../types';
import { allPoints, edgeEnd } from './innerLines';
import { edgePath, fromSewn, pointOn, sewnDarts, sewnLength, type EdgePath } from './marks';
import { mirrorEdge } from './mirrorLink';

/** The edges of a row of `count` that starts with `first`. It goes on past the last point of a closed line, once around at most. */
export function edgeRun(panel: PatternPanel, first: number, count = 1): number[] {
  const run: number[] = [];
  for (let edge = first; run.length < count; ) {
    const end = edgeEnd(panel, edge);
    if (end === null) break;
    run.push(edge);
    if (end === first) break;
    edge = end;
  }
  return run;
}

/** Add an edge to either end of a row, or take it off there. Null if it is not connected, or in the middle. */
export function changeRun(panel: PatternPanel, run: number[], edge: number): number[] | null {
  if (run.at(-1) === edge) return run.slice(0, -1);
  if (run[0] === edge) return run.slice(1);
  if (run.includes(edge)) return null;
  if (run.length === 0 || edgeEnd(panel, run.at(-1)!) === edge) return [...run, edge];
  return edgeEnd(panel, edge) === run[0] ? [edge, ...run] : null;
}

/** The sides of a seam that are on this piece: none, one, or both if it is sewn to itself. */
export function seamEdges(seam: Seam, panel: PatternPanel): number[] {
  return [
    ...(seam.panelA === panel.id ? edgeRun(panel, seam.edgeA, seam.countA) : []),
    ...(seam.panelB === panel.id ? edgeRun(panel, seam.edgeB, seam.countB) : []),
  ];
}

/** Set the edges of one side of a seam. */
export function setSeamSide(seam: Seam, side: 'A' | 'B', run: number[]): void {
  seam[`edge${side}`] = run[0]!;
  if (run.length > 1) seam[`count${side}`] = run.length;
  else delete seam[`count${side}`];
}

/** The first edge of a row after its piece, with `points` outline points, is mirrored. */
export function mirrorRun(first: number, count = 1, points: number): number {
  return first < points ? mirrorEdge((first + count - 1) % points, points) : first;
}

export const pathOf = (panel: PatternPanel, edge: number): EdgePath =>
  edgePath(allPoints(panel), edge, edgeEnd(panel, edge)!);

/** Where the edges of a row begin and end, as shares of its length with darts closed: 0 first and 1 last. */
export function runCorners(panel: PatternPanel, run: number[]): number[] {
  const corners = [0];
  for (const edge of run) {
    corners.push(corners.at(-1)! + (edge < panel.points.length ? sewnLength(panel.points, edge) : pathOf(panel, edge).length));
  }
  const total = corners.at(-1)! || 1;
  return corners.map((c, i) => (i === run.length ? 1 : c / total));
}

/** The place at a share of the sewn length of a row: the edge, the fraction of its length and its curve parameter there. */
export function placeOnRun(panel: PatternPanel, run: number[], share: number): { edge: number; at: number; t: number } {
  const corners = runCorners(panel, run);
  const i = Math.max(0, corners.findIndex((c) => c >= share) - 1);
  const edge = run[i]!;
  const path = pathOf(panel, edge);
  const darts = edge < panel.points.length ? sewnDarts(path, panel.points[edge]!.edge) : [];
  const at = fromSewn(darts, (share - corners[i]!) / (corners[i + 1]! - corners[i]! || 1));
  const next = Math.max(1, path.at.findIndex((d) => d >= at * path.length - 1e-9));
  const [before, after] = [path.at[next - 1]!, path.at[next]!];
  const t = (next - 1 + (at * path.length - before) / (after - before || 1)) / (path.at.length - 1);
  return { edge, at, t: Math.min(1, Math.max(0, t)) };
}

/** Points spread evenly along a row, its two ends included. */
export function alongRun(panel: PatternPanel, run: number[], count = 5): Vec2[] {
  return Array.from({ length: count }, (_, k) => {
    const { edge, at } = placeOnRun(panel, run, k / (count - 1));
    return pointOn(pathOf(panel, edge), at).point;
  });
}

/** Part of an edge, from one share of its length to another, that the mesh divides into `count`. */
export interface Stretch {
  from: number;
  to: number;
  count: number;
}

/**
 * How the mesh divides the edges of seams with several edges on a side, by piece and edge. Both sides are divided
 * alike, also at each other's corners, so that every mesh corner has a partner and the cloth does not pucker.
 */
export function runStretches(panels: PatternPanel[], seams: Seam[], step: number): Map<string, Map<number, Stretch[]>> {
  const byPiece = new Map(panels.map((panel) => [panel.id, new Map<number, Stretch[]>()]));
  const piece = (id: string) => panels.find((p) => p.id === id);
  for (const seam of seams) {
    const [a, b] = [piece(seam.panelA), piece(seam.panelB)];
    if (!a || !b || Math.max(seam.countA ?? 1, seam.countB ?? 1) === 1) continue;
    const sides = [
      { panel: a, run: edgeRun(a, seam.edgeA, seam.countA), flip: false },
      { panel: b, run: edgeRun(b, seam.edgeB, seam.countB), flip: seam.reversed },
    ].map((side) => {
      const corners = runCorners(side.panel, side.run);
      const length = side.run.reduce((sum, edge) => sum + pathOf(side.panel, edge).length, 0);
      return { ...side, corners, length };
    });
    if (sides.some(({ run }) => run.length === 0)) continue;

    // Every corner of either side, with its place on both. Corners that nearly meet count as one.
    const near = (0.5 * step) / Math.max(...sides.map((s) => s.length), 1e-6);
    const own = sides.map(({ corners, flip }) => corners.slice(1, -1).map((c) => (flip ? 1 - c : c)));
    const breaks = [[0, 0], [1, 1], ...own[0]!.map((c) => [c, own[1]!.find((d) => Math.abs(c - d) < near) ?? c])];
    const met = new Set(breaks.map((at) => at[1]));
    for (const d of own[1]!) if (!met.has(d)) breaks.push([d, d]);
    breaks.sort((p, q) => p[0]! - q[0]! || p[1]! - q[1]!);

    sides.forEach(({ panel, run, corners, flip }, side) => {
      const stretches = new Map<number, Stretch[]>();
      breaks.slice(1).forEach((end, k) => {
        const start = breaks[k]!;
        const count = Math.max(1, Math.ceil(Math.max(...sides.map((s, i) => (end[i]! - start[i]!) * s.length)) / step - 1e-6));
        const [from, to] = flip ? [1 - end[side]!, 1 - start[side]!] : [start[side]!, end[side]!];
        const i = Math.max(0, corners.findIndex((c) => c > (from + to) / 2) - 1);
        const share = (t: number) => Math.min(1, Math.max(0, (t - corners[i]!) / (corners[i + 1]! - corners[i]! || 1)));
        const edge = run[i]!;
        stretches.set(edge, [...(stretches.get(edge) ?? []), { from: share(from), to: share(to), count }]);
      });
      const known = byPiece.get(panel.id)!;
      for (const [edge, parts] of stretches) if (!known.has(edge)) known.set(edge, parts.sort((p, q) => p.from - q.from));
    });
  }
  return byPiece;
}

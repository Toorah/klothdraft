// Lines that cut into a piece: from edge to edge, which cuts it in two (see cutPiece.ts), or only part of the way, which
// opens a slit. The mesh of a slit is made in triangulate.ts.
import type { InnerLine, PatternPanel, PatternPoint, Seam, Vec2 } from '../types';
import { inPolygon, linePolygon, side, touches } from './holes';
import { placeOf } from './innerLines';
import { dartShape, edgePath, nearestFraction, paramAt, pointOn } from './marks';
import { pleatFolds, pleatRoom } from './pleats';
import { seamEdges } from './seamRuns';

/** An end of the line this close to the outline is moved onto it (cm). */
export const CUT_REACH = 1;
/** An end this close to a point of the outline uses that point, so that no tiny edge is left (cm). */
export const SAME_POINT = 0.3;

/** Why a line cannot cut its piece in two: it does not go from edge to edge, leaves the piece or crosses itself, or something is in the way. */
export type CutProblem = 'ends' | 'path' | 'blocked';
/** Why a line cannot be a slit: it goes from edge to edge, something is sewn to it, or as above. */
export type SlitProblem = CutProblem | 'sewn';

/** A place on the outline: curve parameter `t` of an edge, 0 being the point it starts at. */
export interface OutlinePlace {
  edge: number;
  t: number;
  at: Vec2;
}

type Ends<T> = [T | null, T | null];

export const distance = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);

export const area = (polygon: Vec2[]): number =>
  polygon.reduce((sum, a, i) => {
    const b = polygon[(i + 1) % polygon.length]!;
    return sum + (a.x * b.y - b.x * a.y) / 2;
  }, 0);

export function openPath(points: PatternPoint[]): Vec2[] {
  return [...points.slice(1).flatMap((_, i) => edgePath(points, i).points.slice(0, -1)), points.at(-1)!];
}

/** Without a little at both ends, which may lie exactly on another line. */
function shortened(path: Vec2[], by = 0.05): Vec2[] {
  const trim = (points: Vec2[]): Vec2[] => {
    let left = by;
    let i = 0;
    while (i < points.length - 2 && distance(points[i]!, points[i + 1]!) <= left) {
      left -= distance(points[i]!, points[i + 1]!);
      i += 1;
    }
    const [a, b] = [points[i]!, points[i + 1]!];
    const share = Math.min(left / (distance(a, b) || 1), 0.4);
    return [{ x: a.x + (b.x - a.x) * share, y: a.y + (b.y - a.y) * share }, ...points.slice(i + 1)];
  };
  return trim(trim(path).reverse()).reverse();
}

/** Whether two open lines cross, or one crosses itself. */
function crosses(one: Vec2[], two: Vec2[]): boolean {
  const same = one === two;
  return one.slice(1).some((b, i) => {
    const a = one[i]!;
    return two.slice(same ? i + 3 : 1).some((d, k) => {
      const c = two[same ? i + 2 + k : k]!;
      return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
    });
  });
}

export function placeOnOutline(points: PatternPoint[], p: Vec2): OutlinePlace | null {
  let best: OutlinePlace | null = null;
  let nearest = CUT_REACH;
  points.forEach((_, edge) => {
    const path = edgePath(points, edge);
    const fraction = nearestFraction(path, p);
    const at = pointOn(path, fraction).point;
    if (distance(at, p) >= nearest) return;
    nearest = distance(at, p);
    best = { edge, t: paramAt(path, fraction), at };
  });
  const place = best as OutlinePlace | null;
  if (!place) return null;
  const ends = [place.edge, (place.edge + 1) % points.length].sort((a, b) => distance(points[a]!, place.at) - distance(points[b]!, place.at));
  const corner = ends[0]!;
  return distance(points[corner]!, place.at) < SAME_POINT ? { edge: corner, t: 0, at: points[corner]! } : place;
}

/** Where a line starts and ends on the outline; null for an end inside the piece. */
export function endsOnOutline(outline: PatternPoint[], line: InnerLine): Ends<OutlinePlace> {
  if (line.closed || line.points.length < 2) return [null, null];
  return [placeOnOutline(outline, line.points[0]!), placeOnOutline(outline, line.points.at(-1)!)];
}

/** The points of a line, with its ends moved to these places. */
export function withEnds(points: PatternPoint[], [start, end]: Ends<{ at: Vec2 }>): PatternPoint[] {
  const moved = points.map((p) => ({ ...p }));
  if (start) Object.assign(moved[0]!, { x: start.at.x, y: start.at.y });
  if (end) Object.assign(moved.at(-1)!, { x: end.at.x, y: end.at.y });
  return moved;
}

/** Whether the fabric can be cut along a line between these ends. */
export function pathProblem(panel: PatternPanel, line: InnerLine, ends: Ends<OutlinePlace>): 'path' | 'blocked' | null {
  const { points: outline } = panel;
  const cut = shortened(openPath(withEnds(line.points, ends)));
  const border = linePolygon({ points: outline });
  if (!cut.every((p) => inPolygon(p, border)) || crosses(cut, cut) || crosses(cut, [...border, border[0]!])) return 'path';
  // Away from its ends it may not touch the outline either, which would leave a part hanging by a thread.
  if (touches(shortened(cut, 1), border, true, 0.1)) return 'path';

  for (const other of panel.lines ?? []) {
    if (other === line) continue;
    const path = other.closed ? linePolygon(other) : openPath(other.points);
    if (other.closed && other.cut ? touches(cut, path, true) : crosses(cut, other.closed ? [...path, path[0]!] : shortened(path))) return 'blocked';
  }
  for (const [edge, { edge: marks }] of outline.entries()) {
    if (!marks?.darts?.length && !marks?.pleats?.length) continue;
    const path = edgePath(outline, edge);
    const cutsBetween = (from: number, to: number) => ends.some((end) => {
      if (end?.edge !== edge) return false;
      const fraction = nearestFraction(path, end.at);
      return fraction > from + 1e-6 && fraction < to - 1e-6;
    });
    for (const [index, dart] of (marks.darts ?? []).entries()) {
      const { from, to, start: a, tip, end: b } = dartShape(path, dart, index);
      if (cutsBetween(from, to) || crosses(cut, [a, tip, b])) return 'blocked';
    }
    if (pleatFolds(path, marks).some((fold) => cutsBetween(...pleatRoom(fold)))) return 'blocked';
  }
  return null;
}

/** The points of a slit along this line, or why there cannot be one. At most one end may be on the edge of the piece. */
function slitPoints(panel: PatternPanel, seams: Seam[], line: InnerLine): PatternPoint[] | SlitProblem {
  const ends = endsOnOutline(panel.points, line);
  if (line.closed || (ends[0] && ends[1])) return 'ends';
  const own = seams.some((seam) => seamEdges(seam, panel).some((edge) => placeOf(panel, edge)?.line === line));
  return own ? 'sewn' : (pathProblem(panel, line, ends) ?? withEnds(line.points, ends));
}

export function slitProblem(panel: PatternPanel, seams: Seam[], line: InnerLine): SlitProblem | null {
  const points = slitPoints(panel, seams, line);
  return typeof points === 'string' ? points : null;
}

/** The lines that are open as a slit, with their points. One that cannot be stays an ordinary line. */
export function openSlits(panel: PatternPanel, seams: Seam[]): Map<InnerLine, PatternPoint[]> {
  const slits = new Map<InnerLine, PatternPoint[]>();
  for (const line of panel.lines ?? []) {
    if (line.cut !== 'slit') continue;
    const points = slitPoints(panel, seams, line);
    if (typeof points !== 'string') slits.set(line, points);
  }
  return slits;
}

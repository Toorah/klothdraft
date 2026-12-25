// Starts a piece that is sewn onto inner lines, such as a pocket, on top of those lines. From anywhere else its seams
// would drag the cloth below along.
import type { PatternPanel, Seam, Vec2 } from '../types';
import { linePolygon } from './holes';
import { foldPleats } from './pleats';
import { alongRun, edgeRun } from './seamRuns';
import { startRadius, startsFlat, wrapOf } from './triangulate';
import { bodyPiece } from './turn';

/**
 * Place the piece with this id on the one whose inner lines it is sewn to. Does nothing for a piece that is also sewn to
 * something else, which decides where it belongs. Returns the pieces, with the one on top after the one below.
 */
export function placeOnLines(panels: PatternPanel[], seams: Seam[], id: string): PatternPanel[] {
  const patch = panels.find((p) => p.id === id);
  const sewn = seams.flatMap(({ panelA, edgeA, countA, panelB, edgeB, countB, reversed }) => [
    ...(panelA === id ? [{ edge: edgeA, count: countA, base: panelB, baseEdge: edgeB, baseCount: countB, reversed }] : []),
    ...(panelB === id ? [{ edge: edgeB, count: countB, base: panelA, baseEdge: edgeA, baseCount: countA, reversed }] : []),
  ]);
  const base = panels.find((p) => p.id === sewn[0]?.base);
  if (!patch || !base || base === patch) return panels;
  if (sewn.some((s) => s.base !== base.id || s.baseEdge < base.points.length || s.edge >= patch.points.length)) return panels;

  // Where points on the sewn edges are, and where they should be.
  const from: Vec2[] = [];
  const to: Vec2[] = [];
  const onBody = bodyPiece(base);
  const fold = foldPleats(onBody);
  for (const { edge, count = 1, baseEdge, baseCount = 1, reversed } of sewn) {
    const [run, baseRun] = [edgeRun(patch, edge, count), edgeRun(onBody, baseEdge, baseCount)];
    if (run.length === 0 || baseRun.length === 0) continue;
    // One edge on each side is placed by its ends, several also by points in between.
    const places = Math.max(count, baseCount) === 1 ? 2 : 13;
    const source = alongRun(patch, run, places);
    const target = alongRun(onBody, baseRun, places).map(fold);
    from.push(...source);
    to.push(...(reversed ? target.reverse() : target));
  }
  if (from.length === 0) return panels;

  const middle = (points: Vec2[]): Vec2 => ({
    x: points.reduce((sum, p) => sum + p.x, 0) / points.length,
    y: points.reduce((sum, p) => sum + p.y, 0) / points.length,
  });
  const [a, b] = [middle(from), middle(to)];
  let dot = 0;
  let cross = 0;
  from.forEach((p, i) => {
    const [u, v] = [{ x: p.x - a.x, y: p.y - a.y }, { x: to[i]!.x - b.x, y: to[i]!.y - b.y }];
    dot += u.x * v.x + u.y * v.y;
    cross += u.x * v.y - u.y * v.x;
  });
  const angle = Math.atan2(cross, dot);
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const { placement } = base;
  // The same tube as the piece below, also where this piece reaches past it.
  const wrap = wrapOf(onBody, seams);
  const reach = Math.max(...linePolygon(onBody).map((p) => Math.abs(fold(p).x)));
  patch.placement = {
    ...placement,
    ...(wrap.radius > 0 && { wrap: { ...wrap, whole: undefined } }),
    position: { ...placement.position },
    flat: startsFlat(onBody, seams) || undefined,
    curvature: startRadius(onBody, seams, reach * 0.01),
    moved: true, // so that turning the piece in 2D does not turn it off the line
    turn: -angle,
    shift: { x: b.x - (c * a.x - s * a.y), y: b.y - (s * a.x + c * a.y) },
  };
  return panels.indexOf(patch) < panels.indexOf(base)
    ? panels.flatMap((p) => (p === patch ? [] : p === base ? [base, patch] : [p]))
    : panels;
}

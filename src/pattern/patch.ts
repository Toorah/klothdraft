// Starts a piece that is sewn onto inner lines, such as a pocket, on top of those lines. From anywhere else its seams
// would drag the cloth below along.
import type { PatternPanel, Seam, Vec2 } from '../types';
import { allPoints, edgeEnd } from './innerLines';
import { edgePath } from './marks';
import { wrappingRadius } from './triangulate';
import { bodyPiece } from './turn';

/**
 * Place the piece with this id on the one whose inner lines it is sewn to. Does nothing for a piece that is also sewn to
 * something else, which decides where it belongs. Returns the pieces, with the one on top after the one below.
 */
export function placeOnLines(panels: PatternPanel[], seams: Seam[], id: string): PatternPanel[] {
  const patch = panels.find((p) => p.id === id);
  const sewn = seams.flatMap(({ panelA, edgeA, panelB, edgeB, reversed }) => [
    ...(panelA === id ? [{ edge: edgeA, base: panelB, baseEdge: edgeB, reversed }] : []),
    ...(panelB === id ? [{ edge: edgeB, base: panelA, baseEdge: edgeA, reversed }] : []),
  ]);
  const base = panels.find((p) => p.id === sewn[0]?.base);
  if (!patch || !base || base === patch) return panels;
  if (sewn.some((s) => s.base !== base.id || s.baseEdge < base.points.length || s.edge >= patch.points.length)) return panels;

  // Where the ends of the sewn edges are, and where they should be.
  const from: Vec2[] = [];
  const to: Vec2[] = [];
  const onBody = bodyPiece(base);
  const ends = (panel: PatternPanel, edge: number): Vec2[] => {
    const end = edgeEnd(panel, edge);
    const points = allPoints(panel);
    return end === null ? [] : [points[edge]!, points[end]!];
  };
  for (const { edge, baseEdge, reversed } of sewn) {
    const target = ends(onBody, baseEdge);
    const source = ends(patch, edge);
    if (target.length !== source.length) continue;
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
  const reach = Math.max(...onBody.points.flatMap((_, i) => edgePath(onBody.points, i).points.map((p) => Math.abs(p.x))));
  patch.placement = {
    ...placement,
    position: { ...placement.position },
    curvature: wrappingRadius(placement.curvature, reach * 0.01),
    moved: true, // so that turning the piece in 2D does not turn it off the line
    turn: -angle,
    shift: { x: b.x - (c * a.x - s * a.y), y: b.y - (s * a.x + c * a.y) },
  };
  return panels.indexOf(patch) < panels.indexOf(base)
    ? panels.flatMap((p) => (p === patch ? [] : p === base ? [base, patch] : [p]))
    : panels;
}

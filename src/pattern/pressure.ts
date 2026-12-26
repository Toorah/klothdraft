// Pieces that are sewn into a closed shape, such as a pillow, which pressure from inside can inflate.
import type { PatternPanel, Seam } from '../types';
import { seamEdges } from './seamRuns';

/** Pieces of one closed shape by id: 1 if the front of the piece is on the same side as that of the first piece, else -1. */
export type ClosedShape = Map<string, 1 | -1>;

/** Highest pressure offered (Pa). The fabrics stretch too far above it. */
export const MAX_PRESSURE = 30;

const isClockwise = ({ points }: PatternPanel): boolean =>
  points.reduce((sum, p, i) => {
    const q = points[(i + 1) % points.length]!;
    return sum + p.x * q.y - q.x * p.y;
  }, 0) < 0;

/** Every group of sewn pieces without an unsewn outline edge, a hole, a slit or an open zipper. */
export function closedShapes(panels: PatternPanel[], seams: Seam[]): ClosedShape[] {
  const byId = new Map(panels.map((panel) => [panel.id, panel]));
  const shapes: ClosedShape[] = [];
  const seen = new Set<string>();
  for (const first of panels) {
    if (seen.has(first.id)) continue;
    const shape: ClosedShape = new Map([[first.id, 1]]);
    let closed = true;
    for (const [id, side] of shape) { // also visits the pieces added on the way
      seen.add(id);
      const panel = byId.get(id)!;
      const sewn = new Set<number>();
      for (const seam of seams) {
        if (seam.panelA !== id && seam.panelB !== id) continue;
        const other = byId.get(seam.panelA === id ? seam.panelB : seam.panelA);
        if (!other || seam.open) {
          closed = false;
          continue;
        }
        for (const edge of seamEdges(seam, panel)) sewn.add(edge);
        // Two outlines that run the same way round meet in opposite directions when the pieces face the same side.
        const same = seam.reversed === (isClockwise(panel) === isClockwise(other));
        const otherSide = same ? side : side === 1 ? -1 : 1;
        if (!shape.has(other.id)) shape.set(other.id, otherSide);
        else if (shape.get(other.id) !== otherSide) closed = false; // twisted: it has no inside
      }
      if (panel.points.length < 3 || panel.points.some((_, edge) => !sewn.has(edge))) closed = false;
      if (panel.lines?.some((line) => line.cut === 'hole' || line.cut === 'slit')) closed = false;
    }
    if (closed) shapes.push(shape);
  }
  return shapes;
}

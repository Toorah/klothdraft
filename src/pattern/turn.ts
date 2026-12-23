// Turning a piece on the 2D table. Its outline turns, and the grain (up on the table) stays where it is.
import type { PatternPanel, PatternPoint, Vec2 } from '../types';
import { placementRotation, rotate } from './placement';

/** Turn an outline around (0, 0); a positive angle (radians) is counter-clockwise. */
export function turnPoints(points: PatternPoint[], angle: number): PatternPoint[] {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const turn = ({ x, y }: Vec2): Vec2 => ({ x: c * x - s * y, y: s * x + c * y });
  return points.map((source) => {
    const point: PatternPoint = turn(source);
    if (source.inHandle) point.inHandle = turn(source.inHandle);
    if (source.outHandle) point.outHandle = turn(source.outHandle);
    return point;
  });
}

/** Make `center` (in the piece's own coordinates) its (0, 0) without moving it on the table or the body. */
export function recenterPanel(panel: PatternPanel, center: Vec2): void {
  const { position } = panel.placement;
  const shift = rotate(placementRotation(panel.placement), [center.x * 0.01, center.y * 0.01, 0]);
  panel.points = panel.points.map((p) => ({ ...p, x: p.x - center.x, y: p.y - center.y }));
  panel.canvasOffset = { x: panel.canvasOffset.x + center.x, y: panel.canvasOffset.y + center.y };
  panel.placement = {
    ...panel.placement,
    position: { x: position.x + shift[0], y: position.y + shift[1], z: position.z + shift[2] },
  };
}

/** Smallest turn that makes a line from `a` to `b` level or upright. */
export function levelTurn(a: Vec2, b: Vec2): number {
  const angle = Math.atan2(b.y - a.y, b.x - a.x);
  const quarter = Math.PI / 2;
  return Math.round(angle / quarter) * quarter - angle;
}

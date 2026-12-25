// Turning and scaling pieces on the 2D table, and what the body sees of that.
import { mapButtons, setButtons } from './closures';
import { mapLines, setLines } from './innerLines';
import { transformMarks } from './marks';
import type { PanelPlacement, PatternPanel, PatternPoint, Vec2 } from '../types';

/** Turn an outline around (0, 0) and scale it; a positive angle (radians) is counter-clockwise. */
export function turnPoints(points: PatternPoint[], angle: number, scale = 1): PatternPoint[] {
  const c = Math.cos(angle) * scale;
  const s = Math.sin(angle) * scale;
  const turn = ({ x, y }: Vec2): Vec2 => ({ x: c * x - s * y, y: s * x + c * y });
  return points.map((source) => {
    const point: PatternPoint = turn(source);
    if (source.inHandle) point.inHandle = turn(source.inHandle);
    if (source.outHandle) point.outHandle = turn(source.outHandle);
    if (source.handleType) point.handleType = source.handleType;
    if (source.edge) point.edge = transformMarks(source.edge, turn, scale);
    return point;
  });
}

/** The outline as it is put on the body: without the turns made in 2D after the piece was placed by hand. */
export function bodyOutline({ points, placement }: PatternPanel): PatternPoint[] {
  return toBody(points, placement);
}

/** The piece with its outline, inner lines and buttons as they are put on the body. */
export function bodyPiece(panel: PatternPanel): PatternPanel {
  const onBody = (points: PatternPoint[]) => toBody(points, panel.placement);
  return { ...panel, points: onBody(panel.points), lines: mapLines(panel.lines, onBody), buttons: mapButtons(panel.buttons, onBody) };
}

function toBody(points: PatternPoint[], { turn, shift }: PanelPlacement): PatternPoint[] {
  const outline = turn ? turnPoints(points, -turn) : points;
  return shift ? outline.map((p) => ({ ...p, x: p.x + shift.x, y: p.y + shift.y })) : outline;
}

/** Make `center` (in the piece's own coordinates) its (0, 0) without moving it on the table or the body. */
export function recenterPanel(panel: PatternPanel, center: Vec2): void {
  const { turn = 0, shift = { x: 0, y: 0 } } = panel.placement;
  const [onBody] = turnPoints([center], -turn);
  const move = (points: PatternPoint[]) => points.map((p) => ({ ...p, x: p.x - center.x, y: p.y - center.y }));
  panel.points = move(panel.points);
  setLines(panel, mapLines(panel.lines, move));
  setButtons(panel, mapButtons(panel.buttons, move));
  panel.canvasOffset = { x: panel.canvasOffset.x + center.x, y: panel.canvasOffset.y + center.y };
  panel.placement = { ...panel.placement, shift: { x: shift.x + onBody!.x, y: shift.y + onBody!.y } };
}

/** Smallest turn that makes a line from `a` to `b` level or upright. */
export function levelTurn(a: Vec2, b: Vec2): number {
  const angle = Math.atan2(b.y - a.y, b.x - a.x);
  const quarter = Math.PI / 2;
  return Math.round(angle / quarter) * quarter - angle;
}

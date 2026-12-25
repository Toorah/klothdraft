// Draws the sewing marks (pattern/marks.ts) in the 2D editor, and says where they can be picked up.
import type { PatternPanel, Vec2 } from '../types';
import { pleatMiddle } from '../pattern/pleats';
import { dartShape, edgePath, grainLine, markLines, pointOn, type MarkKind } from '../pattern/marks';
import { themeValue } from './theme';

/** A notch, a dart or a group of pleats on an edge. */
export interface MarkRef {
  kind: 'notch' | 'dart' | 'pleat';
  edge: number;
  index: number;
}

/** Where each kind is kept in EdgeMarks, which is also the kind of mark to show. */
export const MARKS_OF = { notch: 'notches', dart: 'darts', pleat: 'pleats' } as const;

/** Something to drag: a mark along its edge, the tip of a dart, or an end of the grainline (0 bottom, 1 top). */
export type MarkHandle = (MarkRef & { part: 'mark' | 'tip' }) | { part: 'grain'; index: number };

export function markHandles(panel: PatternPanel, shown: ReadonlySet<MarkKind>): { handle: MarkHandle; at: Vec2 }[] {
  const handles: { handle: MarkHandle; at: Vec2 }[] = [];
  if (panel.points.length < 3) return handles;
  panel.points.forEach(({ edge: marks }, edge) => {
    if (!marks) return;
    const path = edgePath(panel.points, edge);
    if (shown.has('darts')) {
      (marks.darts ?? []).forEach((dart, index) => {
        const { middle, tip } = dartShape(path, dart, index);
        handles.push({ handle: { part: 'mark', kind: 'dart', edge, index }, at: middle });
        handles.push({ handle: { part: 'tip', kind: 'dart', edge, index }, at: tip });
      });
    }
    if (shown.has('pleats')) {
      (marks.pleats ?? []).forEach((pleat, index) => {
        const at = pleatMiddle(pleat, path.length) ?? pleat.at;
        handles.push({ handle: { part: 'mark', kind: 'pleat', edge, index }, at: pointOn(path, at).point });
      });
    }
    if (shown.has('notches')) {
      (marks.notches ?? []).forEach((at, index) => {
        handles.push({ handle: { part: 'mark', kind: 'notch', edge, index }, at: pointOn(path, at).point });
      });
    }
  });
  if (shown.has('grain')) {
    grainLine(panel).forEach((at, index) => handles.push({ handle: { part: 'grain', index }, at }));
  }
  return handles;
}

function trace(ctx: CanvasRenderingContext2D, points: Vec2[]): void {
  ctx.beginPath();
  points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
}

/** `toScreen` takes a point of the piece. */
export function drawMarks(
  ctx: CanvasRenderingContext2D,
  panel: PatternPanel,
  shown: ReadonlySet<MarkKind>,
  toScreen: (p: Vec2) => Vec2,
  active: boolean,
): void {
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.strokeStyle = themeValue(active ? 'draft-outline-active' : 'draft-outline');
  for (const { kind, points, dashed, closed } of markLines(panel, shown)) {
    trace(ctx, points.map(toScreen));
    if (closed) ctx.closePath();
    ctx.setLineDash(dashed ? [6, 4] : []);
    ctx.lineWidth = kind === 'notches' ? 2.5 : 1.2;
    ctx.stroke();
  }
  ctx.restore();
}

/** Handles of the piece being edited; the picked mark is joined to the corner its position is measured from. */
export function drawMarkHandles(
  ctx: CanvasRenderingContext2D,
  panel: PatternPanel,
  shown: ReadonlySet<MarkKind>,
  toScreen: (p: Vec2) => Vec2,
  picked: { mark: MarkRef; at: number } | null,
): void {
  ctx.save();
  if (picked) {
    const path = edgePath(panel.points, picked.mark.edge);
    const from = picked.at <= 0.5 ? 0 : 1;
    const stretch = Array.from({ length: 33 }, (_, i) => pointOn(path, from + ((picked.at - from) * i) / 32).point);
    trace(ctx, stretch.map(toScreen));
    ctx.strokeStyle = themeValue('draft-point-active');
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.stroke();
  }
  for (const { handle, at } of markHandles(panel, shown)) {
    const { x, y } = toScreen(at);
    const isPicked =
      picked !== null &&
      handle.part !== 'grain' &&
      handle.kind === picked.mark.kind &&
      handle.edge === picked.mark.edge &&
      handle.index === picked.mark.index;
    // Diamonds, so they are not taken for the round points of the outline.
    trace(ctx, [{ x, y: y - 6 }, { x: x + 6, y }, { x, y: y + 6 }, { x: x - 6, y }]);
    ctx.closePath();
    ctx.fillStyle = themeValue(isPicked ? 'draft-point-active' : 'draft-point-fill');
    ctx.fill();
    ctx.strokeStyle = themeValue(isPicked ? 'draft-outline-active' : 'draft-point');
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  ctx.restore();
}

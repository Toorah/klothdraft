// Geometry of the reference sheet shown behind the pattern pieces.
import type { SheetReference, Vec2 } from '../types';

/** Reference pages are measured in points, 72 to the inch. */
export const CM_PER_POINT = 2.54 / 72;

export const MIN_SCALE = 1e-3;
export const MAX_SCALE = 1e3;

export function sheetSize(ref: SheetReference): { width: number; height: number } {
  return { width: ref.pageWidth * ref.scale, height: ref.pageHeight * ref.scale };
}

/**
 * Resize the sheet so that the distance from `a` to `b` on it becomes `lengthCm`. `a` stays in place.
 * Returns null when the line or the length cannot give a usable size.
 */
export function scaleSheetToLine(ref: SheetReference, a: Vec2, b: Vec2, lengthCm: number): SheetReference | null {
  const factor = lengthCm / Math.hypot(b.x - a.x, b.y - a.y);
  const scale = ref.scale * factor;
  if (!(scale >= MIN_SCALE && scale <= MAX_SCALE)) return null;
  return { ...ref, scale, x: a.x + (ref.x - a.x) * factor, y: a.y + (ref.y - a.y) * factor };
}

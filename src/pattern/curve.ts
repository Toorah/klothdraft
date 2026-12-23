// Shape of one outline edge, shared by the 2D editor's marks, the 3D mesh and the exports.
import type { PatternPoint, Vec2 } from '../types';

export interface EdgeCurve {
  p0: Vec2;
  c1: Vec2;
  c2: Vec2;
  p1: Vec2;
  curved: boolean;
}

/** An edge with only one handle gets its other control point a third along the straight line, as drawn on screen. */
export function edgeCurve(a: PatternPoint, b: PatternPoint): EdgeCurve {
  const third = { x: (b.x - a.x) / 3, y: (b.y - a.y) / 3 };
  const out = a.outHandle ?? third;
  const into = b.inHandle ?? { x: -third.x, y: -third.y };
  return {
    p0: { x: a.x, y: a.y },
    c1: { x: a.x + out.x, y: a.y + out.y },
    c2: { x: b.x + into.x, y: b.y + into.y },
    p1: { x: b.x, y: b.y },
    curved: Boolean(a.outHandle || b.inHandle),
  };
}

export function curvePoint({ p0, c1, c2, p1 }: EdgeCurve, t: number): Vec2 {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const d = t * t * t;
  return { x: a * p0.x + b * c1.x + c * c2.x + d * p1.x, y: a * p0.y + b * c1.y + c * c2.y + d * p1.y };
}

export function polygonCentroid(polygon: Vec2[]): Vec2 {
  if (polygon.length === 0) return { x: 0, y: 0 };
  let twiceArea = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < polygon.length; i += 1) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    if (!a || !b) continue;
    const cross = a.x * b.y - b.x * a.y;
    twiceArea += cross;
    cx += (a.x + b.x) * cross;
    cy += (a.y + b.y) * cross;
  }
  if (Math.abs(twiceArea) < 1e-8) {
    let sx = 0;
    let sy = 0;
    for (const p of polygon) {
      sx += p.x;
      sy += p.y;
    }
    return { x: sx / polygon.length, y: sy / polygon.length };
  }
  return {
    x: cx / (3 * twiceArea),
    y: cy / (3 * twiceArea),
  };
}

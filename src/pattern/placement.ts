// Orientation of a piece in 3D, and moving a piece that is already placed.
import type { PanelPlacement } from '../types';

export type Triple = [number, number, number];
/** 3 x 3 rotation matrix, row by row. */
export type Mat3 = [number, number, number, number, number, number, number, number, number];

/** Turn a piece around `pivot`, then shift it by `offset` (metres). */
export interface PieceMove {
  rotation: Mat3;
  pivot: Triple;
  offset: Triple;
}

export const NO_ROTATION: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

export function rotate(m: Mat3, [x, y, z]: Triple): Triple {
  return [
    m[0] * x + m[1] * y + m[2] * z,
    m[3] * x + m[4] * y + m[5] * z,
    m[6] * x + m[7] * y + m[8] * z,
  ];
}

/** Right-handed rotation around the world x (0), y (1) or z (2) axis. */
export function axisRotation(axis: 0 | 1 | 2, angle: number): Mat3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  if (axis === 0) return [1, 0, 0, 0, c, -s, 0, s, c];
  if (axis === 1) return [c, 0, s, 0, 1, 0, -s, 0, c];
  return [c, -s, 0, s, c, 0, 0, 0, 1];
}

export function multiply(a: Mat3, b: Mat3): Mat3 {
  const col = (i: 0 | 1 | 2) => rotate(a, [b[i], b[i + 3]!, b[i + 6]!]);
  const [p, q, r] = [col(0), col(1), col(2)];
  return [p[0], q[0], r[0], p[1], q[1], r[1], p[2], q[2], r[2]];
}

/** Rotation by `angle` around a unit `axis`. */
export function aroundAxis([x, y, z]: Triple, angle: number): Mat3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const t = 1 - c;
  return [
    c + t * x * x, t * x * y - s * z, t * x * z + s * y,
    t * x * y + s * z, c + t * y * y, t * y * z - s * x,
    t * x * z - s * y, t * y * z + s * x, c + t * z * z,
  ];
}

/** The shortest turn from one unit direction to another. */
export function turnBetween(a: Triple, b: Triple): { axis: Triple; angle: number } {
  const cross: Triple = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const sine = Math.hypot(...cross);
  const angle = Math.atan2(sine, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]);
  return { axis: sine < 1e-9 ? [1, 0, 0] : [cross[0] / sine, cross[1] / sine, cross[2] / sine], angle };
}

/** Applies rotationZ, then rotationX, then rotationY. A positive rotationY turns +x towards +z. */
export function placementRotation(p: PanelPlacement): Mat3 {
  return multiply(
    axisRotation(1, -p.rotationY),
    multiply(axisRotation(0, p.rotationX ?? 0), axisRotation(2, p.rotationZ ?? 0)),
  );
}

export function movePoint(move: PieceMove, point: Triple): Triple {
  const { pivot, offset } = move;
  const r = rotate(move.rotation, [point[0] - pivot[0], point[1] - pivot[1], point[2] - pivot[2]]);
  return [pivot[0] + r[0] + offset[0], pivot[1] + r[1] + offset[1], pivot[2] + r[2] + offset[2]];
}

/** The placement with a note of where it is now, before a piece is moved by hand, unless that was done before. */
export function keepHome(placement: PanelPlacement): PanelPlacement {
  const { home, moved, position, rotationX, rotationY, rotationZ, zone } = placement;
  // On an arm or a leg and in the pillow, pieces count as moved from the start.
  if (home || (moved && /^(front|back|left|right)$/.test(zone))) return placement;
  return { ...placement, home: { position: { ...position }, rotationX, rotationY, rotationZ, moved } };
}

/** The placement that puts a piece where `move` takes it. */
export function movePlacement(placement: PanelPlacement, move: PieceMove): PanelPlacement {
  const round = (v: number, digits: number) => Number(v.toFixed(digits)) + 0;
  const { x, y, z } = placement.position;
  const at = movePoint(move, [x, y, z]);
  const next: PanelPlacement = {
    ...placement,
    moved: true,
    position: { x: round(at[0], 4), y: round(at[1], 4), z: round(at[2], 4) },
  };
  if (move.rotation === NO_ROTATION) return next;

  const m = multiply(move.rotation, placementRotation(placement));
  // Tilted flat, rotationY and rotationZ do the same thing, so all of it goes into rotationY.
  const flat = Math.abs(m[5]) > 0.99999;
  next.rotationX = round(Math.asin(Math.max(-1, Math.min(1, -m[5]))), 5);
  next.rotationY = round(flat ? Math.atan2(m[6], m[0]) : Math.atan2(-m[2], m[8]), 5);
  next.rotationZ = flat ? 0 : round(Math.atan2(m[3], m[4]), 5);
  return next;
}

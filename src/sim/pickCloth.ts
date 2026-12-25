// Which cloth is under the pointer in the 3D view.
import type { Triple } from '../pattern/placement';
import type { Ray } from './gizmo';

export interface Triangles {
  /** x, y and z of each corner, at the start of every `stride` numbers. */
  positions: Float32Array;
  stride: number;
  /** Three corners per triangle. */
  indices: Uint32Array;
}

export interface PickedCloth {
  /** The corner of the mesh nearest to the pointer. */
  vertex: number;
  at: Triple;
  /** How far along the ray that corner is. */
  depth: number;
}

/** Nothing closer to the camera than this can be picked (m). */
const NEAR = 0.05;
/** A press this far beside the cloth still takes it (m). */
const BESIDE = 0.055;
/** Cloth lies this close to the skin, or slightly in it, and still counts as in front of the body (m). */
const SKIN = 0.015;

/** The first triangle that the ray goes through, seen from either side. */
export function firstHit({ origin: o, dir: d }: Ray, { positions: p, stride, indices }: Triangles): { triangle: number; depth: number } | null {
  let triangle = -1;
  let depth = Infinity;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i]! * stride, b = indices[i + 1]! * stride, c = indices[i + 2]! * stride;
    const ax = p[a]!, ay = p[a + 1]!, az = p[a + 2]!;
    const ux = p[b]! - ax, uy = p[b + 1]! - ay, uz = p[b + 2]! - az;
    const vx = p[c]! - ax, vy = p[c + 1]! - ay, vz = p[c + 2]! - az;
    // Möller-Trumbore
    const px = d[1] * vz - d[2] * vy, py = d[2] * vx - d[0] * vz, pz = d[0] * vy - d[1] * vx;
    const det = ux * px + uy * py + uz * pz;
    if (Math.abs(det) < 1e-12) continue;
    const sx = o[0] - ax, sy = o[1] - ay, sz = o[2] - az;
    const u = (sx * px + sy * py + sz * pz) / det;
    if (u < 0 || u > 1) continue;
    const qx = sy * uz - sz * uy, qy = sz * ux - sx * uz, qz = sx * uy - sy * ux;
    const v = (d[0] * qx + d[1] * qy + d[2] * qz) / det;
    if (v < 0 || u + v > 1) continue;
    const t = (vx * qx + vy * qy + vz * qz) / det;
    if (t > NEAR && t < depth) {
      depth = t;
      triangle = i / 3;
    }
  }
  return triangle < 0 ? null : { triangle, depth };
}

/** The cloth that is seen under the pointer, or right beside it. Cloth behind the body does not count. */
export function pickCloth(ray: Ray, cloth: Triangles, body: Triangles | null): PickedCloth | null {
  const { positions, stride, indices } = cloth;
  const limit = ((body && firstHit(ray, body)?.depth) ?? Infinity) + SKIN;
  const hit = firstHit(ray, cloth);
  const corners = hit && hit.depth <= limit ? indices.subarray(hit.triangle * 3, hit.triangle * 3 + 3) : null;

  let best: PickedCloth | null = null;
  let bestScore = Infinity;
  for (let i = 0; i < (corners?.length ?? positions.length / stride); i++) {
    const vertex = corners ? corners[i]! : i;
    const at: Triple = [positions[vertex * stride]!, positions[vertex * stride + 1]!, positions[vertex * stride + 2]!];
    const from = at.map((x, k) => x - ray.origin[k]!);
    const depth = from[0]! * ray.dir[0] + from[1]! * ray.dir[1] + from[2]! * ray.dir[2];
    const beside = Math.hypot(...from.map((x, k) => x - ray.dir[k]! * depth));
    if (!corners && (depth <= NEAR || depth > limit || beside > BESIDE)) continue;
    // Beside the cloth, the piece in front wins over one behind it that is about as close to the pointer.
    const score = corners ? beside : Math.max(0, beside - 0.025) + depth * 0.015;
    if (score < bestScore) {
      bestScore = score;
      best = { vertex, at, depth };
    }
  }
  return best;
}

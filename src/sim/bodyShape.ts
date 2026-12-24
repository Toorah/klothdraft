// Gives a mannequin the sizes that were typed. The sizes are measured on the 3D body itself, as with a tape, and the
// shape is corrected until they match. The collision field is made from the same body, so cloth lies on what is shown.
import type { Arm } from '../pattern/onArm';
import type { Triple } from '../pattern/placement';
import type { AvatarMeasurements } from '../types';
import { measurementLimits, type AvatarGender, type FullMeasurements, type MeasurementKey } from './avatar';
import { SKINNED_VERTEX_STRIDE, type LoadedAvatar, type LoadedAvatarSdf } from './avatarLoader';
import { bakeSdf } from './bodySdf';

/** Heights of the crotch and of the three girths on the unshaped bodies (m, the origin is near the waist). */
const LEVELS: Record<AvatarGender, { crotch: number; hip: number; waist: number; bust: number }> = {
  female: { crotch: -0.248, hip: -0.2, waist: 0.06, bust: 0.2 },
  male: { crotch: -0.195, hip: -0.16, waist: 0.06, bust: 0.27 },
};

/** Below this height the legs keep their thickness (m). */
const KNEE = -0.55;

/** How far the part from crotch to waist can stretch so that the other lengths add up to the height. */
const RISE_LIMITS = [0.6, 1.4] as const;

/** Passes of measuring and correcting; the sizes are right to about a millimetre after half of them. */
const PASSES = 8;

export interface ShapedBody {
  gender: AvatarGender;
  /** Same layout as LoadedAvatarMesh.vertexBytes. */
  vertexBytes: Uint8Array;
  floorY: number;
  /** The sizes that this body really has. */
  sizes: FullMeasurements;
  /** The arms in the standing pose. */
  arms: Record<'left-arm' | 'right-arm', Arm>;
  /** Made when it is first asked for, because that takes much longer than the shape. */
  readonly sdf: LoadedAvatarSdf;
}

interface Scales {
  bust: number;
  waist: number;
  hip: number;
  leg: number;
  back: number;
  /** Crotch to waist. */
  rise: number;
  /** Nape to top. Only follows the height, so that the face is not distorted. */
  head: number;
  arm: number;
  /** How far each shoulder moves outward (m). */
  shoulder: number;
}

/** What is read from an avatar once and stays the same for every size. */
interface BodyBase {
  positions: Float32Array;
  /** Share of the left and right upper arm, forearm and hand in each vertex: six values. */
  armShare: Float32Array;
  /** Triangles without the arms, which a tape around the body leaves out. */
  trunk: Uint32Array;
  /** Vertices along the spine from the waist to the nape. */
  spine: number[];
  /** The vertex at the tip of the left shoulder. */
  shoulderTip: number;
  arms: Arm[];
  nape: number;
  top: number;
}

const ARM_BONES = ['upperarm_l', 'lowerarm_l', 'hand_l', 'upperarm_r', 'lowerarm_r', 'hand_r'];
const bases = new WeakMap<LoadedAvatar, BodyBase>();

function smoothstep(from: number, to: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (x: number, [lo, hi]: readonly [number, number]) => Math.max(lo, Math.min(hi, x));

function readBase(avatar: LoadedAvatar): BodyBase {
  const known = bases.get(avatar);
  if (known) return known;
  const { mesh, rig, gender } = avatar;
  const n = mesh.numVerts;
  // The file does not align the vertices for a Float32Array.
  const bytes = mesh.vertexBytes.slice();
  const f32 = new Float32Array(bytes.buffer);
  const positions = new Float32Array(n * 3);
  const armShare = new Float32Array(n * 6);
  const isArm = new Uint8Array(n);
  const slotOf = rig.bones.map((bone) => ARM_BONES.indexOf(bone.name));
  for (let i = 0; i < n; i++) {
    positions.set(f32.subarray(i * 11, i * 11 + 3), i * 3);
    let share = 0;
    for (let k = 0; k < 4; k++) {
      const slot = slotOf[bytes[i * SKINNED_VERTEX_STRIDE + 24 + k]!] ?? -1;
      if (slot < 0) continue;
      const weight = f32[i * 11 + 7 + k]!;
      armShare[i * 6 + slot]! += weight;
      share += weight;
    }
    isArm[i] = share > 0.5 ? 1 : 0;
  }

  if (gender === 'female') flattenNipples(positions, mesh.indices, LEVELS[gender].waist);

  const trunk: number[] = [];
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const [a, b, c] = [mesh.indices[t]!, mesh.indices[t + 1]!, mesh.indices[t + 2]!];
    if (!isArm[a] && !isArm[b] && !isArm[c]) trunk.push(a, b, c);
  }

  const head = (name: string) => rig.bones.find((bone) => bone.name === name)!.head as Triple;
  const arms = ['l', 'r'].map((side): Arm => [head(`upperarm_${side}`), head(`lowerarm_${side}`), head(`hand_${side}`)]);
  const nape = head('neck_01')[1];
  const { waist } = LEVELS[gender];

  const spine: number[] = [];
  const [joint] = arms[0]!;
  let shoulderTip = 0;
  let nearest = Infinity;
  for (let i = 0; i < n; i++) {
    const [x, y, z] = [positions[i * 3]!, positions[i * 3 + 1]!, positions[i * 3 + 2]!];
    if (Math.abs(x) < 1e-4 && z < -0.03 && y >= waist - 0.005 && y <= nape + 0.005) spine.push(i);
    // The tip of the shoulder bone lies above the joint, a little further out.
    const far = Math.hypot(x - joint[0] - 0.02, z - joint[2]);
    if (y > joint[1] && far < nearest) {
      nearest = far;
      shoulderTip = i;
    }
  }
  spine.sort((a, b) => positions[a * 3 + 1]! - positions[b * 3 + 1]!);

  const base = { positions, armShare, trunk: new Uint32Array(trunk), spine, shoulderTip, arms, nape, top: mesh.headY };
  bases.set(avatar, base);
  return base;
}

/**
 * Cloth is held off the body only at the corners of its triangles, so points as small as these come through it. They are
 * drawn flat between the skin around them.
 */
function flattenNipples(p: Float32Array, indices: Uint32Array, waist: number): void {
  const RADIUS = 0.024;
  for (const side of [1, -1]) {
    let tip = -1;
    for (let i = 0; i < p.length; i += 3) {
      if (p[i]! * side > 0.05 && p[i + 1]! > waist + 0.05 && (tip < 0 || p[i + 2]! > p[tip + 2]!)) tip = i;
    }
    const at = p.slice(tip, tip + 3);
    const neighbours = new Map<number, Set<number>>();
    for (let t = 0; t < indices.length; t += 3) {
      for (let e = 0; e < 3; e++) {
        const i = indices[t + e]! * 3;
        if (Math.hypot(p[i]! - at[0]!, p[i + 1]! - at[1]!, p[i + 2]! - at[2]!) > RADIUS) continue;
        const near = neighbours.get(i) ?? new Set<number>();
        neighbours.set(i, near.add(indices[t + ((e + 1) % 3)]! * 3).add(indices[t + ((e + 2) % 3)]! * 3));
      }
    }
    for (let pass = 0; pass < 100; pass++) {
      for (const [i, near] of neighbours) {
        for (let axis = 0; axis < 3; axis++) {
          let sum = 0;
          for (const j of near) sum += p[j + axis]!;
          p[i + axis] = sum / near.size;
        }
      }
    }
  }
}

/** Where heights of the unshaped body end up. */
function heightMap({ nape }: BodyBase, gender: AvatarGender, s: Scales): (y: number) => number {
  const { crotch, waist } = LEVELS[gender];
  const crotchTo = waist + (crotch - waist) * s.rise;
  const napeTo = waist + (nape - waist) * s.back;
  return (y) => {
    if (y < crotch) return crotchTo + (y - crotch) * s.leg;
    if (y < waist) return waist + (y - waist) * s.rise;
    if (y < nape) return waist + (y - waist) * s.back;
    return napeTo + (y - nape) * s.head;
  };
}

function shapeArms({ arms }: BodyBase, trunkPoint: (p: Triple) => Triple, stretch: number): Arm[] {
  return arms.map(([shoulder, elbow, wrist]): Arm => {
    const from = trunkPoint(shoulder);
    const next = (at: Triple, a: Triple, b: Triple): Triple => [
      at[0] + (b[0] - a[0]) * stretch,
      at[1] + (b[1] - a[1]) * stretch,
      at[2] + (b[2] - a[2]) * stretch,
    ];
    const elbowTo = next(from, shoulder, elbow);
    return [from, elbowTo, next(elbowTo, elbow, wrist)];
  });
}

function shape(base: BodyBase, gender: AvatarGender, s: Scales, out: Float32Array): { arms: Arm[]; mapY: (y: number) => number } {
  const { hip, waist, bust } = LEVELS[gender];
  const mapY = heightMap(base, gender, s);
  const [jointX, jointY] = base.arms[0]![0];
  const width = (y: number) => {
    if (y < hip) return mix(1, s.hip, smoothstep(KNEE, hip, y));
    if (y < waist) return mix(s.hip, s.waist, smoothstep(hip, waist, y));
    if (y < bust) return mix(s.waist, s.bust, smoothstep(waist, bust, y));
    return mix(s.bust, 1, smoothstep(bust, base.nape, y));
  };
  const trunkPoint = ([x, y, z]: Triple): Triple => {
    const w = width(y);
    const outward = s.shoulder * smoothstep(jointX * 0.35, jointX, Math.abs(x)) * smoothstep(bust, jointY, y);
    return [x * w + Math.sign(x) * outward, mapY(y), z * w];
  };

  const arms = shapeArms(base, trunkPoint, s.arm);
  // Each part of an arm: where it starts before and after, its direction, and its stretch. The arms keep their thickness.
  const parts = base.arms.flatMap(([shoulder, elbow, wrist], side) => {
    const to = arms[side]!;
    const along = (a: Triple, b: Triple): Triple => {
      const d: Triple = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const length = Math.hypot(...d);
      return [d[0] / length, d[1] / length, d[2] / length];
    };
    return [
      { from: shoulder, to: to[0], d: along(shoulder, elbow), stretch: s.arm },
      { from: elbow, to: to[1], d: along(elbow, wrist), stretch: s.arm },
      { from: wrist, to: to[2], d: along(elbow, wrist), stretch: 1 },
    ];
  });

  const { positions, armShare } = base;
  for (let i = 0; i < positions.length / 3; i++) {
    const p: Triple = [positions[i * 3]!, positions[i * 3 + 1]!, positions[i * 3 + 2]!];
    const q = trunkPoint(p);
    let rest = 1;
    let [x, y, z] = [0, 0, 0];
    for (let k = 0; k < 6; k++) {
      const share = armShare[i * 6 + k]!;
      if (share === 0) continue;
      rest -= share;
      const { from, to, d, stretch } = parts[k]!;
      const v = [p[0] - from[0], p[1] - from[1], p[2] - from[2]] as const;
      const t = v[0] * d[0] + v[1] * d[1] + v[2] * d[2];
      // Behind its start a part is not stretched, so the shoulder keeps its roundness.
      const extra = t > 0 ? t * (stretch - 1) : 0;
      x += share * (to[0] + v[0] + d[0] * extra);
      y += share * (to[1] + v[1] + d[1] * extra);
      z += share * (to[2] + v[2] + d[2] * extra);
    }
    out[i * 3] = x + rest * q[0];
    out[i * 3 + 1] = y + rest * q[1];
    out[i * 3 + 2] = z + rest * q[2];
  }
  return { arms, mapY };
}

/** Length of a tape pulled tight around the triangles at height `y`, so hollows are bridged (m). */
export function girth(positions: Float32Array, triangles: Uint32Array, y: number): number {
  const points: Array<[number, number]> = [];
  for (let t = 0; t < triangles.length; t += 3) {
    for (let e = 0; e < 3; e++) {
      const a = triangles[t + e]! * 3;
      const b = triangles[t + ((e + 1) % 3)]! * 3;
      const [ya, yb] = [positions[a + 1]!, positions[b + 1]!];
      // Each edge belongs to two triangles; one direction is enough.
      if (!(ya < y && yb >= y)) continue;
      const k = (y - ya) / (yb - ya);
      points.push([mix(positions[a]!, positions[b]!, k), mix(positions[a + 2]!, positions[b + 2]!, k)]);
    }
  }
  points.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const half = (list: Array<[number, number]>) => {
    const hull: Array<[number, number]> = [];
    for (const p of list) {
      while (hull.length > 1) {
        const [a, b] = [hull[hull.length - 2]!, hull[hull.length - 1]!];
        if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0) break;
        hull.pop();
      }
      hull.push(p);
    }
    let length = 0;
    for (let i = 1; i < hull.length; i++) length += Math.hypot(hull[i]![0] - hull[i - 1]![0], hull[i]![1] - hull[i - 1]![1]);
    return length;
  };
  return half(points) + half(points.reverse());
}

function measure(
  base: BodyBase,
  gender: AvatarGender,
  p: Float32Array,
  { arms, mapY }: { arms: Arm[]; mapY: (y: number) => number },
  floorY: number,
): FullMeasurements {
  const { hip, waist, bust, crotch } = LEVELS[gender];
  const point = (i: number): Triple => [p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!];
  const apart = (a: Triple, b: Triple) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const tip = point(base.shoulderTip);
  const [, elbow, wrist] = arms[0]!;
  let back = 0;
  for (let i = 1; i < base.spine.length; i++) back += apart(point(base.spine[i - 1]!), point(base.spine[i]!));
  return {
    bustCm: girth(p, base.trunk, mapY(bust)) * 100,
    waistCm: girth(p, base.trunk, mapY(waist)) * 100,
    hipCm: girth(p, base.trunk, mapY(hip)) * 100,
    heightCm: (mapY(base.top) - mapY(floorY)) * 100,
    shoulderCm: tip[0] * 200,
    backCm: back * 100,
    armCm: (apart(tip, elbow) + apart(elbow, wrist)) * 100,
    legCm: (mapY(crotch) - mapY(floorY)) * 100,
  };
}

export function shapeBody(avatar: LoadedAvatar, wanted: AvatarMeasurements): ShapedBody {
  const { gender, mesh } = avatar;
  const base = readBase(avatar);
  const { crotch, waist } = LEVELS[gender];
  const scales: Scales = { bust: 1, waist: 1, hip: 1, leg: 1, back: 1, rise: 1, head: 1, arm: 1, shoulder: 0 };
  const positions = new Float32Array(base.positions.length);
  let shaped = shape(base, gender, scales, positions);
  const plain = measure(base, gender, positions, shaped, mesh.floorY);

  const within = (key: MeasurementKey, value: number) => {
    const { min, max } = measurementLimits(gender, key);
    return clamp(value, [min, max]);
  };
  const bustCm = within('bustCm', wanted.bustCm);
  const heightCm = within('heightCm', wanted.heightCm);
  // Lengths that were not typed follow the height.
  const taller = heightCm / plain.heightCm;
  const length = (key: 'shoulderCm' | 'backCm' | 'armCm' | 'legCm') => (wanted[key] === undefined ? plain[key] * taller : within(key, wanted[key]));
  const target: FullMeasurements = {
    bustCm,
    heightCm,
    waistCm: within('waistCm', wanted.waistCm),
    hipCm: within('hipCm', wanted.hipCm),
    shoulderCm: length('shoulderCm'),
    backCm: length('backCm'),
    armCm: length('armCm'),
    legCm: length('legCm'),
  };

  let sizes = plain;
  for (let pass = 0; pass < PASSES; pass++) {
    scales.bust *= target.bustCm / sizes.bustCm;
    scales.waist *= target.waistCm / sizes.waistCm;
    scales.hip *= target.hipCm / sizes.hipCm;
    scales.back *= target.backCm / sizes.backCm;
    scales.arm *= target.armCm / sizes.armCm;
    scales.shoulder += (target.shoulderCm - sizes.shoulderCm) / 200;
    scales.leg = target.legCm / plain.legCm;
    scales.head = taller;
    const others = target.legCm / 100 + (base.nape - waist) * scales.back + (base.top - base.nape) * scales.head;
    scales.rise = clamp((target.heightCm / 100 - others) / (waist - crotch), RISE_LIMITS);
    shaped = shape(base, gender, scales, positions);
    sizes = measure(base, gender, positions, shaped, mesh.floorY);
  }

  const vertexBytes = mesh.vertexBytes.slice();
  const f32 = new Float32Array(vertexBytes.buffer);
  const normals = smoothNormals(positions, mesh.indices);
  for (let i = 0; i < mesh.numVerts; i++) {
    f32.set(positions.subarray(i * 3, i * 3 + 3), i * 11);
    f32.set(normals.subarray(i * 3, i * 3 + 3), i * 11 + 3);
  }
  const [left, right] = shaped.arms;
  let sdf: LoadedAvatarSdf | null = null;
  return {
    gender,
    vertexBytes,
    floorY: shaped.mapY(mesh.floorY),
    sizes,
    arms: { 'left-arm': left!, 'right-arm': right! },
    get sdf() {
      return (sdf ??= bakeSdf(positions, mesh.indices));
    },
  };
}

function smoothNormals(p: Float32Array, indices: Uint32Array): Float32Array {
  const normals = new Float32Array(p.length);
  for (let t = 0; t < indices.length; t += 3) {
    const corners = [indices[t]! * 3, indices[t + 1]! * 3, indices[t + 2]! * 3] as const;
    const [a, b, c] = corners;
    const ab = [p[b]! - p[a]!, p[b + 1]! - p[a + 1]!, p[b + 2]! - p[a + 2]!] as const;
    const ac = [p[c]! - p[a]!, p[c + 1]! - p[a + 1]!, p[c + 2]! - p[a + 2]!] as const;
    for (const v of corners) {
      normals[v]! += ab[1] * ac[2] - ab[2] * ac[1];
      normals[v + 1]! += ab[2] * ac[0] - ab[0] * ac[2];
      normals[v + 2]! += ab[0] * ac[1] - ab[1] * ac[0];
    }
  }
  for (let i = 0; i < normals.length; i += 3) {
    const length = Math.hypot(normals[i]!, normals[i + 1]!, normals[i + 2]!) || 1;
    normals[i]! /= length;
    normals[i + 1]! /= length;
    normals[i + 2]! /= length;
  }
  return normals;
}

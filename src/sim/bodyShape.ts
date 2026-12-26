// Gives a mannequin the sizes that were typed. The sizes are measured on the 3D body itself, as with a tape, and the
// shape is corrected until they match. The collision field is made from the same body, so cloth lies on what is shown.
import type { Arm } from '../pattern/onArm';
import type { Leg } from '../pattern/onLeg';
import type { Triple } from '../pattern/placement';
import type { AvatarMeasurements } from '../types';
import { getDefaultMeasurements, measurementLimits, type AvatarGender, type FullMeasurements, type MeasurementKey } from './avatar';
import { SKINNED_VERTEX_STRIDE, type LoadedAvatar, type LoadedAvatarSdf } from './avatarLoader';
import { addWebs, bakeSdf } from './bodySdf';

/** Heights of the crotch and of the three girths on the unshaped bodies (m, the origin is near the waist). */
const LEVELS: Record<AvatarGender, { crotch: number; hip: number; waist: number; bust: number }> = {
  female: { crotch: -0.248, hip: -0.2, waist: 0.06, bust: 0.2 },
  male: { crotch: -0.195, hip: -0.16, waist: 0.06, bust: 0.27 },
};

/** Below this height the legs keep their thickness (m). */
const KNEE = -0.55;

/** How much the bust grows in width, compared with how much it grows forward. */
const BUST_WIDTH = { back: 0.4, front: 0.7 };

/** How much the waist grows backward, compared with forward and to the sides. */
const WAIST_BACK = 0.3;

/** The feet up to here above the floor keep their height (m). */
const FOOT = 0.08;

/** Half the thickness of the webs between the fingers that hold cloth off, a little more than that of a finger (m). */
const WEB = 0.012;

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
  /** The legs in the standing pose, from the height of the crotch. */
  legs: Record<'left-leg' | 'right-leg', Leg>;
  /** How much higher the shoulders are than those of the standard body (m). */
  shoulderRise: number;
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
  /** Nape to top. Only follows the height, in all directions, so that the face is not distorted. */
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
  /** The tips of the thumb, the index finger and the little finger of each hand, from the wrist (m). */
  hands: Array<[thumb: Triple, index: Triple, little: Triple]>;
  leg: Leg;
  nape: number;
  top: number;
  floor: number;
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

  if (gender === 'female') flattenNipples(positions, LEVELS[gender].waist);

  const trunk: number[] = [];
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const [a, b, c] = [mesh.indices[t]!, mesh.indices[t + 1]!, mesh.indices[t + 2]!];
    if (!isArm[a] && !isArm[b] && !isArm[c]) trunk.push(a, b, c);
  }

  const head = (name: string) => rig.bones.find((bone) => bone.name === name)!.head as Triple;
  const arms = ['l', 'r'].map((side): Arm => [head(`upperarm_${side}`), head(`lowerarm_${side}`), head(`hand_${side}`)]);
  const hands = arms.map(([, , wrist], side) => fingertips(positions, armShare, side, wrist));
  const leg: Leg = [head('thigh_l'), head('calf_l'), head('foot_l')];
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

  const base = { positions, armShare, trunk: new Uint32Array(trunk), spine, shoulderTip, arms, hands, leg, nape, top: mesh.headY, floor: mesh.floorY };
  bases.set(avatar, base);
  return base;
}

/** Finds the fingertips by where they point: the thumb to the body, the index finger forward, the little finger down and out. */
function fingertips(p: Float32Array, armShare: Float32Array, side: number, wrist: Triple): [Triple, Triple, Triple] {
  const hand: Triple[] = [];
  for (let i = 0; i < p.length / 3; i++) {
    if (armShare[i * 6 + side * 3 + 2]! > 0.9) hand.push([p[i * 3]! - wrist[0], p[i * 3 + 1]! - wrist[1], p[i * 3 + 2]! - wrist[2]]);
  }
  const outward = Math.sign(wrist[0]);
  const tip = (points: Triple[], reach: (q: Triple) => number): Triple => {
    const end = points.reduce((a, b) => (reach(b) > reach(a) ? b : a));
    // The middle of the finger near its end, not a point on its skin.
    const near = points.filter((q) => Math.hypot(q[0] - end[0], q[1] - end[1], q[2] - end[2]) < 0.012);
    return [0, 1, 2].map((axis) => near.reduce((sum, q) => sum + q[axis]!, 0) / near.length) as unknown as Triple;
  };
  return [
    tip(hand.filter((q) => q[2] > 0.06), (q) => -outward * q[0]),
    tip(hand, (q) => q[2]),
    tip(hand, (q) => outward * q[0] - q[1] - q[2]),
  ];
}

/**
 * Cloth is held off the body only at the corners of its triangles, so points as small as these come through it. The skin
 * around each lies on a sphere, and they are set down on that.
 */
function flattenNipples(p: Float32Array, waist: number): void {
  for (const side of [1, -1]) {
    let tip = -1;
    for (let i = 0; i < p.length; i += 3) {
      if (p[i]! * side > 0.05 && p[i + 1]! > waist + 0.05 && (tip < 0 || p[i + 2]! > p[tip + 2]!)) tip = i;
    }
    const at = p.slice(tip, tip + 3);
    const near: Array<{ i: number; far: number }> = [];
    for (let i = 0; i < p.length; i += 3) {
      const far = Math.hypot(p[i]! - at[0]!, p[i + 1]! - at[1]!, p[i + 2]! - at[2]!);
      if (far < 0.045) near.push({ i, far });
    }
    const { centre, radius } = fitSphere(near.filter(({ far }) => far > 0.015).map(({ i }) => [p[i]!, p[i + 1]!, p[i + 2]!]));
    for (const { i, far } of near) {
      const away = Math.hypot(p[i]! - centre[0], p[i + 1]! - centre[1], p[i + 2]! - centre[2]);
      const pull = mix(radius / away, 1, smoothstep(0.015, 0.04, far));
      for (let axis = 0; axis < 3; axis++) p[i + axis] = centre[axis]! + (p[i + axis]! - centre[axis]!) * pull;
    }
  }
}

/** The sphere that lies closest to the points, by least squares. */
function fitSphere(points: Triple[]): { centre: Triple; radius: number } {
  // |p|² = 2 c·p + k is linear in the centre c and in k = r² - |c|².
  const rows = Array.from({ length: 4 }, () => [0, 0, 0, 0, 0]);
  for (const [x, y, z] of points) {
    const row = [2 * x, 2 * y, 2 * z, 1, x * x + y * y + z * z];
    for (let a = 0; a < 4; a++) for (let b = 0; b < 5; b++) rows[a]![b]! += row[a]! * row[b]!;
  }
  for (let a = 0; a < 4; a++) {
    let pivot = a;
    for (let b = a + 1; b < 4; b++) if (Math.abs(rows[b]![a]!) > Math.abs(rows[pivot]![a]!)) pivot = b;
    [rows[a], rows[pivot]] = [rows[pivot]!, rows[a]!];
    for (let b = 0; b < 4; b++) {
      if (b === a) continue;
      const factor = rows[b]![a]! / rows[a]![a]!;
      for (let k = a; k < 5; k++) rows[b]![k]! -= factor * rows[a]![k]!;
    }
  }
  const [x, y, z, k] = rows.map((row, a) => row[4]! / row[a]!) as [number, number, number, number];
  return { centre: [x, y, z], radius: Math.sqrt(k + x * x + y * y + z * z) };
}

/** Where heights of the unshaped body end up. */
function heightMap({ nape, floor }: BodyBase, gender: AvatarGender, s: Scales): (y: number) => number {
  const { crotch, waist } = LEVELS[gender];
  const crotchTo = waist + (crotch - waist) * s.rise;
  const napeTo = waist + (nape - waist) * s.back;
  const ankle = floor + FOOT;
  // The shins and thighs stretch for the whole leg.
  const leg = ((crotch - floor) * s.leg - FOOT) / (crotch - ankle);
  return (y) => {
    if (y < ankle) return crotchTo + (ankle - crotch) * leg + (y - ankle);
    if (y < crotch) return crotchTo + (y - crotch) * leg;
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

function shape(base: BodyBase, gender: AvatarGender, s: Scales, out: Float32Array): { arms: Arm[]; leg: Leg; mapY: (y: number) => number } {
  const { hip, waist, bust } = LEVELS[gender];
  const mapY = heightMap(base, gender, s);
  const [jointX, jointY] = base.arms[0]![0];
  // `chest`, `belly`: how much the bust and the waist count here.
  const width = (y: number, chest: number, belly: number) => {
    const bustHere = mix(1, s.bust, chest);
    const waistHere = mix(1, s.waist, belly);
    if (y < hip) return mix(1, s.hip, smoothstep(KNEE, hip, y));
    if (y < waist) return mix(s.hip, waistHere, smoothstep(hip, waist, y));
    if (y < bust) return mix(waistHere, bustHere, smoothstep(waist, bust, y));
    if (y < base.nape) return mix(bustHere, 1, smoothstep(bust, base.nape, y));
    return mix(1, s.head, smoothstep(base.nape, base.nape + 0.1, y));
  };
  const trunkPoint = ([x, y, z]: Triple): Triple => {
    // The bust grows mostly forward, less to the sides, and the back stays as deep as it is.
    // The waist hardly grows backward either.
    const front = smoothstep(-0.02, 0.06, z);
    const atShoulder = smoothstep(bust, jointY, y) * (1 - smoothstep(base.nape, base.nape + 0.05, y));
    const outward = s.shoulder * smoothstep(jointX * 0.35, jointX, Math.abs(x)) * atShoulder;
    return [x * width(y, mix(BUST_WIDTH.back, BUST_WIDTH.front, front), 1) + Math.sign(x) * outward, mapY(y), z * width(y, front, mix(WAIST_BACK, 1, front))];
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
  const { crotch } = LEVELS[gender];
  const [thigh, knee, ankle] = base.leg;
  const down = (thigh[1] - crotch) / (thigh[1] - knee[1]);
  const atCrotch: Triple = [mix(thigh[0], knee[0], down), crotch, mix(thigh[2], knee[2], down)];
  return { arms, leg: [trunkPoint(atCrotch), trunkPoint(knee), trunkPoint(ankle)], mapY };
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
  // The back does not take part, so the bust needs larger steps than its size asks for. Each pass shows how much larger.
  let bustPower = 1.6;
  for (let pass = 0; pass < PASSES; pass++) {
    const step = (target.bustCm / sizes.bustCm) ** bustPower;
    const before = sizes.bustCm;
    scales.bust *= step;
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
    const grown = Math.log(sizes.bustCm / before);
    if (Math.abs(grown) > 1e-4) bustPower = clamp(Math.log(step) / grown, [1, 5]);
  }

  const vertexBytes = mesh.vertexBytes.slice();
  const f32 = new Float32Array(vertexBytes.buffer);
  const normals = smoothNormals(positions, mesh.indices);
  for (let i = 0; i < mesh.numVerts; i++) {
    f32.set(positions.subarray(i * 3, i * 3 + 3), i * 11);
    f32.set(normals.subarray(i * 3, i * 3 + 3), i * 11 + 3);
  }
  const [left, right] = shaped.arms;
  // On the standard body, everything above the waist is in proportion to the height.
  const jointY = base.arms[0]![0][1];
  const standardJointY = waist + ((jointY - waist) * getDefaultMeasurements(gender).heightCm) / plain.heightCm;
  const { leg } = shaped;
  let sdf: LoadedAvatarSdf | null = null;
  return {
    gender,
    vertexBytes,
    floorY: shaped.mapY(mesh.floorY),
    sizes,
    arms: { 'left-arm': left!, 'right-arm': right! },
    legs: { 'left-leg': leg, 'right-leg': leg.map(([x, y, z]): Triple => [-x, y, z]) as unknown as Leg },
    shoulderRise: left![0][1] - standardJointY,
    get sdf() {
      if (sdf) return sdf;
      sdf = bakeSdf(positions, mesh.indices);
      // Held off only at the corners of its triangles, cloth would slip between spread fingers. Hands keep their shape.
      const webs = shaped.arms.flatMap(([, , wrist], side) => {
        const [thumb, index, little] = base.hands[side]!.map((q): Triple => [wrist[0] + q[0], wrist[1] + q[1], wrist[2] + q[2]]) as [Triple, Triple, Triple];
        return [[wrist, thumb, index], [wrist, index, little]] as const;
      });
      addWebs(sdf, webs, WEB);
      return sdf;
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

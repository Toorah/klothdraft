import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { FIGURE_KEYS, getDefaultMeasurements, measurementLimits, type AvatarGender, type MeasurementKey } from '../src/sim/avatar';
import { parseAvatar } from '../src/sim/avatarLoader';
import { distanceToBody } from '../src/sim/bodySdf';
import { shapeBody, type ShapedBody } from '../src/sim/bodyShape';
import { startAround } from '../src/sim/startAround';
import { DEFAULT_FABRICS } from '../src/fabric/presets';
import { createBodiceALineDress, STANDARD_ARM, STANDARD_LEG } from '../src/pattern/presets';
import { buildGarmentMesh } from '../src/pattern/triangulate';
import { parseMeasurements } from '../src/project/storage';
import type { AvatarMeasurements } from '../src/types';

const GENDERS = ['female', 'male'] as const;

function load(gender: AvatarGender) {
  const file = readFileSync(`public/avatars/${gender}.bin`);
  const bytes = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
  return parseAvatar(gender, bytes, JSON.parse(readFileSync(`public/avatars/${gender}.rig.json`, 'utf8')));
}
const avatars = { female: load('female'), male: load('male') };

const make = (gender: AvatarGender, changes: Partial<AvatarMeasurements> = {}) =>
  shapeBody(avatars[gender], { ...getDefaultMeasurements(gender), ...changes });

const distanceAt = ({ sdf }: ShapedBody, p: ArrayLike<number>) => distanceToBody(sdf, p[0]!, p[1]!, p[2]!);

describe.each(GENDERS)('%s body', (gender) => {
  it('has the standard sizes, and others that match the limits', () => {
    const { sizes } = make(gender);
    for (const [key, value] of Object.entries(getDefaultMeasurements(gender))) {
      expect(sizes[key as MeasurementKey]).toBeCloseTo(value, 1);
    }
    for (const key of ['shoulderCm', 'backCm', 'armCm', 'legCm', 'neckCm', 'upperArmCm', 'thighCm', 'underbustCm', 'wristCm', 'calfCm'] as const) {
      const { min, max } = measurementLimits(gender, key);
      expect(sizes[key]).toBeGreaterThan(min);
      expect(sizes[key]).toBeLessThan(max);
    }
  });

  it.each(['bustCm', 'waistCm', 'hipCm', 'shoulderCm', 'backCm', 'armCm', 'legCm', 'neckCm', 'upperArmCm', 'thighCm', 'underbustCm', 'wristCm', 'calfCm'] as const)(
    'reaches both ends of %s without changing the other sizes',
    (key) => {
      const before = make(gender).sizes;
      const limits = measurementLimits(gender, key);
      for (const value of [limits.min, limits.max]) {
        const { sizes } = make(gender, { [key]: value });
        for (const other of Object.keys(sizes) as MeasurementKey[]) {
          // Long legs or a long back can leave too little room for the rest, and then the body gets taller.
          if (other === 'heightCm' && (key === 'backCm' || key === 'legCm')) continue;
          // Thighs that were not typed go with the hips.
          if (other === 'thighCm' && key === 'hipCm') continue;
          // An underbust that was not typed goes with the shape of the chest, which the arms and shoulders also change.
          if (other === 'underbustCm' && key !== 'underbustCm') continue;
          expect(Math.abs(sizes[other] - (other === key ? value : before[other])), `${other} at ${key} ${value}`).toBeLessThan(0.1);
        }
      }
    },
  );

  it.each([{}, { armCm: 60, heightCm: 185 }])('holds cloth off whole fingers and off the gap beside the thumb, with sizes %o', (changes) => {
    const body = make(gender, changes);
    const skin = new Float32Array(body.vertexBytes.buffer);
    for (const [, elbow, wrist] of Object.values(body.arms)) {
      const outward = Math.sign(wrist[0]);
      const hand: number[][] = [];
      for (let i = 0; i < skin.length; i += 11) {
        const p = [skin[i]!, skin[i + 1]!, skin[i + 2]!];
        const past = p.reduce((sum, v, k) => sum + (v - wrist[k]!) * (wrist[k]! - elbow[k]!), 0);
        if (past > 0 && p[0]! * outward > 0.3 && p[2]! > wrist[2]) hand.push(p);
      }
      expect(hand.length).toBeGreaterThan(1000);
      for (const p of hand) expect(distanceAt(body, p)).toBeLessThan(0.004);
      const thumb = hand.filter((p) => p[2]! > wrist[2] + 0.06).reduce((a, b) => (b[0]! * outward < a[0]! * outward ? b : a));
      const index = hand.reduce((a, b) => (b[2]! > a[2]! ? b : a));
      expect(distanceAt(body, thumb.map((v, k) => (v + index[k]!) / 2))).toBeLessThan(0);
    }
  });

  it('has every typed girth at once, also with other hips and another height', () => {
    const wanted = { bustCm: 110, waistCm: 90, hipCm: 112, heightCm: 172, neckCm: 38, upperArmCm: 36, thighCm: 66, underbustCm: 94, wristCm: 17, calfCm: 41 };
    const { sizes } = make(gender, wanted);
    for (const [key, value] of Object.entries(wanted)) expect(Math.abs(sizes[key as MeasurementKey] - value), key).toBeLessThan(0.1);
  });

  it('keeps a typed underbust when the chest around it changes', () => {
    for (const changes of [{ armCm: 45 }, { shoulderCm: 37 }, { figure: { shoulders: -100, tummy: 100 } }]) {
      const { sizes } = make(gender, { ...changes, underbustCm: 80 });
      expect(sizes.underbustCm).toBeCloseTo(80, 1);
      expect(sizes.bustCm).toBeCloseTo(getDefaultMeasurements(gender).bustCm, 1);
    }
  });

  it('keeps the thighs apart, however thick they are', () => {
    const plain = new Float32Array(make(gender).vertexBytes.buffer);
    const thick = new Float32Array(make(gender, { thighCm: measurementLimits(gender, 'thighCm').max }).vertexBytes.buffer);
    for (let i = 0; i < plain.length; i += 11) {
      if (Math.abs(plain[i]!) > 0.0001) expect(Math.sign(thick[i]!)).toBe(Math.sign(plain[i]!));
    }
  });

  it('keeps lengths in proportion when only the height changes', () => {
    const [plain, tall] = [make(gender).sizes, make(gender, { heightCm: 185 }).sizes];
    for (const key of ['shoulderCm', 'backCm', 'armCm', 'legCm', 'neckCm'] as const) {
      expect(tall[key] / plain[key]).toBeCloseTo(tall.heightCm / plain.heightCm, 2);
    }
  });

  it.each(FIGURE_KEYS)('keeps all sizes at both ends of %s', (key) => {
    const before = make(gender).sizes;
    for (const amount of [-100, 100]) {
      const figure = { [key]: amount };
      const { sizes } = make(gender, { figure });
      for (const size of Object.keys(sizes) as MeasurementKey[]) {
        // A back that bends is longer, until its length is typed. Thighs and an underbust that were not typed go with the rest.
        if (size === 'backCm' || size === 'underbustCm' || (size === 'thighCm' && (key === 'seat' || key === 'tummy'))) continue;
        expect(Math.abs(sizes[size] - before[size]), `${size} at ${key} ${amount}`).toBeLessThan(0.15);
      }
      expect(make(gender, { figure, backCm: 42 }).sizes.backCm).toBeCloseTo(42, 1);
    }
  });

  it('moves the parts that posture and shape are about', () => {
    const { mesh } = avatars[gender];
    const base = new Float32Array(mesh.vertexBytes.slice().buffer);
    const hip = gender === 'female' ? -0.2 : -0.16;
    const near = (y: number) => (i: number) => Math.abs(base[i * 11]!) < 0.08 && Math.abs(base[i * 11 + 1]! - y) < 0.02;
    /** The furthest point to the front (1) or back (-1) of the vertices at a height. */
    const reach = (figure: AvatarMeasurements['figure'], y: number, side: number) => {
      const f32 = new Float32Array(make(gender, { figure }).vertexBytes.buffer);
      return Math.max(...Array.from({ length: mesh.numVerts }, (_, i) => i).filter(near(y)).map((i) => side * f32[i * 11 + 2]!));
    };
    const grows = (figure: AvatarMeasurements['figure'], y: number, side: number) => reach(figure, y, side) - reach({}, y, side);
    expect(grows({ tummy: 100 }, hip + 0.1, 1)).toBeGreaterThan(0.015);
    expect(grows({ tummy: -100 }, hip + 0.1, 1)).toBeLessThan(-0.005);
    expect(grows({ seat: 100 }, hip, -1)).toBeGreaterThan(0.01);
    expect(grows({ seat: -100 }, hip, -1)).toBeLessThan(-0.005);
    expect(grows({ upperBack: 100 }, 0.27, -1)).toBeGreaterThan(0.01);
    expect(grows({ lowerBack: 100 }, 0.03, -1)).toBeLessThan(-0.02);
    /** The point of the left side of the chest that is furthest forward, [height, depth]. */
    const bust = gender === 'female' ? 0.2 : 0.27;
    const tip = (figure: AvatarMeasurements['figure']) => {
      const f32 = new Float32Array(make(gender, { figure }).vertexBytes.buffer);
      const chest = Array.from({ length: mesh.numVerts }, (_, i) => i).filter((i) => base[i * 11]! > 0.05 && Math.abs(base[i * 11 + 1]! - bust) < 0.05);
      const i = chest.reduce((a, b) => (f32[b * 11 + 2]! > f32[a * 11 + 2]! ? b : a));
      return [f32[i * 11 + 1]!, f32[i * 11 + 2]!] as const;
    };
    const [height, depth] = tip({});
    expect(tip({ bustHeight: 100 })[0] - height).toBeGreaterThan(0.02);
    expect(tip({ bustHeight: -100 })[0] - height).toBeLessThan(-0.02);
    expect(tip({ bustFullness: 100 })[1] - depth).toBeGreaterThan(0.012);
    expect(tip({ bustFullness: -100 })[1] - depth).toBeLessThan(-0.012);
    const shoulder = (shoulders: number) => make(gender, { figure: { shoulders } }).arms['left-arm'][0][1];
    expect(shoulder(100)).toBeLessThan(shoulder(0) - 0.02);
    expect(shoulder(-100)).toBeGreaterThan(shoulder(0) + 0.02);
  });

  it('changes only the parts that a measurement belongs to', () => {
    const { mesh, rig } = avatars[gender];
    const base = new Float32Array(mesh.vertexBytes.slice().buffer);
    const nape = rig.bones.find((bone) => bone.name === 'neck_01')!.head[1]!;
    const parts: Record<'head' | 'neck' | 'forearm' | 'hand' | 'calf' | 'foot', number[]> = { head: [], neck: [], forearm: [], hand: [], calf: [], foot: [] };
    for (let i = 0; i < mesh.numVerts; i++) {
      const [x, y] = [base[i * 11]!, base[i * 11 + 1]!];
      const bone = rig.bones[mesh.vertexBytes[i * 44 + 24]!]!.name;
      const alone = base[i * 11 + 7]! > 0.99;
      if (alone && bone === 'hand_l') parts.hand.push(i);
      else if (alone && bone === 'lowerarm_l') parts.forearm.push(i);
      else if (/arm|hand|clavicle/.test(bone)) continue;
      else if (y > nape + 0.1) parts.head.push(i);
      else if (y > nape + 0.05) parts.neck.push(i);
      else if (x > 0 && y < mesh.floorY + 0.08) parts.foot.push(i);
      else if (x > 0 && y < -0.56) parts.calf.push(i);
    }
    const allowed: Partial<Record<string, Array<keyof typeof parts>>> = {
      heightCm: ['head', 'neck', 'forearm', 'calf'],
      armCm: ['forearm'],
      legCm: ['calf'],
      neckCm: ['neck'],
      upperArmCm: ['forearm'],
      wristCm: ['forearm', 'hand'],
      calfCm: ['calf'],
      upperBack: ['neck'],
    };
    const plain = new Float32Array(make(gender).vertexBytes.buffer);
    const sizes = (['bustCm', 'waistCm', 'hipCm', 'heightCm', 'shoulderCm', 'backCm', 'armCm', 'legCm', 'neckCm', 'upperArmCm', 'thighCm', 'underbustCm', 'wristCm', 'calfCm'] as const).map((key) => {
      const { min, max } = measurementLimits(gender, key);
      return { key, ends: [min, max].map((value) => ({ value, changes: { [key]: value } })) };
    });
    const figures = FIGURE_KEYS.map((key) => ({ key, ends: [-100, 100].map((value) => ({ value, changes: { figure: { [key]: value } } })) }));
    for (const { key, ends } of [...sizes, ...figures]) {
      for (const { value, changes } of ends) {
        const changed = new Float32Array(make(gender, changes).vertexBytes.buffer);
        for (const [part, ids] of Object.entries(parts) as Array<[keyof typeof parts, number[]]>) {
          expect(ids.length, part).toBeGreaterThan(20);
          if (allowed[key]?.includes(part)) continue;
          // A part may move as a whole, but not change its shape.
          for (const axis of [0, 1, 2]) {
            const moved = ids.map((i) => changed[i * 11 + axis]! - plain[i * 11 + axis]!);
            expect(Math.max(...moved) - Math.min(...moved), `${part} at ${key} ${value}`).toBeLessThan(0.0025);
          }
        }
      }
    }
  }, 20_000); // it shapes nearly 50 bodies, which takes a slow computer more than the usual 5 seconds

  it.each([['bustCm', 0.002], ['waistCm', 0.015]] as const)('hardly changes the depth of the back with %s', (key, most) => {
    const { min, max } = measurementLimits(gender, key);
    const depths = (changes: Partial<AvatarMeasurements>) => {
      const f32 = new Float32Array(make(gender, changes).vertexBytes.buffer);
      return Array.from({ length: avatars[gender].mesh.numVerts }, (_, i) => f32[i * 11 + 2]!);
    };
    const plain = depths({});
    for (const value of [min, max]) {
      depths({ [key]: value }).forEach((z, i) => {
        if (plain[i]! < -0.03) expect(Math.abs(z - plain[i]!)).toBeLessThan(most);
      });
    }
  });

  it.each(['bustHeight', 'bustFullness'] as const)('does not change the back with %s', (key) => {
    const depths = (figure: AvatarMeasurements['figure']) => new Float32Array(make(gender, { figure }).vertexBytes.buffer).filter((_, i) => i % 11 === 2);
    const plain = depths({});
    for (const amount of [-100, 100]) {
      depths({ [key]: amount }).forEach((z, i) => {
        if (plain[i]! < -0.03) expect(Math.abs(z - plain[i]!)).toBeLessThan(0.002);
      });
    }
  });

  it('has a collision field that follows the visible body', () => {
    const wide = make(gender, { bustCm: measurementLimits(gender, 'bustCm').max, shoulderCm: measurementLimits(gender, 'shoulderCm').min });
    const f32 = new Float32Array(wide.vertexBytes.buffer);
    for (let i = 0; i < avatars[gender].mesh.numVerts; i += 50) {
      expect(Math.abs(distanceAt(wide, f32.subarray(i * 11, i * 11 + 3)))).toBeLessThan(0.02);
    }
    // Where the arm and the chest overlap is still inside.
    const [shoulder] = wide.arms['left-arm'];
    for (let x = 0; x <= shoulder[0]; x += 0.01) expect(distanceAt(wide, [x, 0.2, 0])).toBeLessThan(0);
  });

  it.each(['legCm', 'hipCm', 'heightCm', 'thighCm'] as const)('has leg joints inside its legs with any %s', (key) => {
    const { min, max } = measurementLimits(gender, key);
    for (const value of [min, max]) {
      const body = make(gender, { [key]: value });
      const [thigh, knee, ankle] = body.legs['left-leg'];
      expect(thigh[1] - body.floorY).toBeCloseTo(body.sizes.legCm / 100, 3);
      for (const joint of [thigh, knee, ankle]) expect(distanceAt(body, joint)).toBeLessThan(-0.01);
      expect(body.legs['right-leg'][1][0]).toBeCloseTo(-knee[0], 6);
    }
  });
});

it('has no small points on the chest that come through cloth', () => {
  const { mesh } = avatars.female;
  const f32 = new Float32Array(make('female').vertexBytes.buffer);
  const chest = Array.from({ length: mesh.numVerts }, (_, i) => [f32[i * 11]!, f32[i * 11 + 1]!, f32[i * 11 + 2]!] as const)
    .filter(([x, y, z]) => x > 0.05 && y > 0.12 && y < 0.3 && z > 0);
  const tip = chest.reduce((a, b) => (b[2] > a[2] ? b : a));
  const around = chest.filter((p) => {
    const far = Math.hypot(p[0] - tip[0], p[1] - tip[1], p[2] - tip[2]);
    return far > 0.008 && far < 0.018;
  });
  // The breast itself curves by about 4 mm over this distance, and the nipple stood out by 6 mm more.
  expect(around.length).toBeGreaterThan(5);
  const mean = around.reduce((sum, p) => sum + p[2], 0) / around.length;
  expect(tip[2] - mean).toBeLessThan(0.005);
});

it('reads posture and shape back, without values it does not know', () => {
  const sizes = getDefaultMeasurements('female');
  expect(parseMeasurements({ ...sizes, figure: { tummy: 40, seat: -300, upperBack: 0, other: 5, shoulders: 'x' } })).toEqual({ ...sizes, figure: { tummy: 40, seat: -100 } });
  expect(parseMeasurements({ ...sizes, figure: {} })).toEqual(sizes);
  expect(parseMeasurements(sizes)).toEqual(sizes);
});

describe('pieces that start inside a larger body', () => {
  const garment = createBodiceALineDress();
  const mesh = () => buildGarmentMesh(garment.panels, garment.seams, DEFAULT_FABRICS, 3);
  const large = make('female', { bustCm: 112, waistCm: 88, hipCm: 116 });
  const inside = ({ positions, numVerts }: ReturnType<typeof mesh>, body: ShapedBody) =>
    Array.from({ length: numVerts }, (_, i) => distanceAt(body, positions.subarray(i * 4, i * 4 + 3))).filter((d) => d < 0).length;

  it('are moved out of it', () => {
    const cloth = mesh();
    expect(inside(cloth, large)).toBeGreaterThan(50);
    startAround(cloth, garment.panels, large);
    expect(inside(cloth, large)).toBe(0);
  });

  it('keep their shape and height, and move with the pieces that face the same way', () => {
    const [before, after] = [mesh(), mesh()];
    startAround(after, garment.panels, large);
    const shifts = new Map<string, Set<string>>();
    for (let i = 0; i < before.numVerts; i++) {
      const by = [0, 1, 2].map((k) => (after.positions[i * 4 + k]! - before.positions[i * 4 + k]!).toFixed(4)).join();
      const { zone } = garment.panels[before.panelIds[i]!]!.placement;
      shifts.set(zone, (shifts.get(zone) ?? new Set()).add(by));
    }
    for (const seen of shifts.values()) expect(seen.size).toBe(1);
  });

  it('stay where they were moved to when they are placed there', () => {
    const moved = mesh();
    const shifts = startAround(moved, garment.panels, large);
    expect(shifts.size).toBeGreaterThan(0);
    const panels = garment.panels.map((p) => {
      const [x, y, z] = shifts.get(p.id) ?? [0, 0, 0];
      const { position } = p.placement;
      return { ...p, placement: { ...p.placement, position: { x: position.x + x, y: position.y + y, z: position.z + z } } };
    });
    const placed = buildGarmentMesh(panels, garment.seams, DEFAULT_FABRICS, 3);
    startAround(placed, panels, large);
    expect(inside(placed, large)).toBe(0);
    placed.positions.forEach((v, i) => expect(Math.abs(v - moved.positions[i]!)).toBeLessThan(0.0051));
  });

  it('follow the shoulders when they hang from them', () => {
    const long = make('female', { backCm: 40 });
    expect(long.shoulderRise).toBeGreaterThan(0.04);
    expect(Math.abs(make('female').shoulderRise)).toBeLessThan(0.001);
    const lift = (panels: typeof garment.panels) => {
      const seams = garment.seams.filter((s) => [s.panelA, s.panelB].every((id) => panels.some((p) => p.id === id)));
      const [before, after] = [0, 1].map(() => buildGarmentMesh(panels, seams, DEFAULT_FABRICS, 3)) as [ReturnType<typeof mesh>, ReturnType<typeof mesh>];
      startAround(after, panels, long);
      return Array.from({ length: before.numVerts }, (_, i) => after.positions[i * 4 + 1]! - before.positions[i * 4 + 1]!);
    };
    for (const by of lift(garment.panels)) expect(by).toBeCloseTo(long.shoulderRise, 4);
    for (const by of lift(garment.panels.filter((p) => /skirt/i.test(p.name)))) expect(by).toBe(0);
  });
});

it('has its arms and legs where the sleeves and trousers of the presets are', () => {
  const { arms, legs } = make('female');
  arms['left-arm'].forEach((joint, i) => joint.forEach((value, k) => expect(value).toBeCloseTo(STANDARD_ARM[i]![k]!, 3)));
  legs['left-leg'].forEach((joint, i) => joint.forEach((value, k) => expect(value).toBeCloseTo(STANDARD_LEG[i]![k]!, 3)));
});

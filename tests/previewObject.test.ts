import { describe, expect, it } from 'vitest';
import { hemStrips, makePreviewObject, PREVIEW_FLOOR } from '../src/sim/previewObject';

const object = makePreviewObject();
const { positions, normals, uvs, indices } = object;
const corner = (i: number) => [positions[i * 4]!, positions[i * 4 + 1]! - PREVIEW_FLOOR, positions[i * 4 + 2]!] as const;

describe('the object that shows a fabric', () => {
  it('stands on the floor', () => {
    const heights = Array.from({ length: positions.length / 4 }, (_, i) => corner(i)[1]);
    expect(Math.min(...heights)).toBeCloseTo(0);
    expect(Math.max(...heights)).toBeCloseTo(object.height, 1);
  });

  it('has its front outside', () => {
    const middle = object.height - 0.42;
    for (let i = 0; i < 121 * 128 * 2; i += 97) {
      const [x, y, z] = corner(i);
      expect(x * normals[i * 4]! + (y - middle) * normals[i * 4 + 1]! + z * normals[i * 4 + 2]!).toBeGreaterThan(0);
    }
    for (const i of object.hem) expect(normals[i * 4 + 1]!).toBeGreaterThan(0);
  });

  it('has threads of about their true size everywhere', () => {
    for (let t = 0; t < indices.length; t += 3) {
      const [a, b, c] = [indices[t]!, indices[t + 1]!, indices[t + 2]!];
      const [p, q, r] = [corner(a), corner(b), corner(c)];
      const u = q.map((v, k) => v - p[k]!);
      const v = r.map((w, k) => w - p[k]!);
      const area = Math.hypot(u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!) * (100 / 7) ** 2;
      const flat = (i: number, k: number) => uvs[i * 2 + k]! - uvs[a * 2 + k]!;
      const onFabric = Math.abs(flat(b, 0) * flat(c, 1) - flat(b, 1) * flat(c, 0));
      expect(onFabric / area).toBeGreaterThan(0.4);
      expect(onFabric / area).toBeLessThan(2.5);
    }
  });

  it('closes the strip along the hem', () => {
    const strips = hemStrips(object, 0.001);
    expect(strips.length).toBe(object.hem.length * 3);
    expect(strips[strips.length - 2]).toBe(strips[0]);
  });
});

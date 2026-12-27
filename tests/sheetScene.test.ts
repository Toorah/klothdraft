import { describe, expect, it } from 'vitest';
import { DEFAULT_FABRICS } from '../src/fabric/presets';
import { PREVIEW_FLOOR } from '../src/sim/previewObject';
import { makeSheet, makeStone, SHEET_LENGTH, SHEET_WIDTH } from '../src/sim/sheetScene';

const sheet = makeSheet(DEFAULT_FABRICS[0]!);
const stone = makeStone();
const at = (v: number) => [0, 1, 2].map((k) => sheet.positions[v * 4 + k]!);

describe('the sheet of fabric', () => {
  it('has no holes or triangles on top of each other', () => {
    expect(sheet.faceArea.reduce((sum, area) => sum + area, 0)).toBeCloseTo((SHEET_WIDTH * SHEET_LENGTH) / 1e4, 3);
  });

  it('is bent without being stretched', () => {
    for (let i = 0; i < sheet.indexBuffer.length; i += 3) {
      const [a, b] = [sheet.indexBuffer[i]!, sheet.indexBuffer[i + 1]!];
      const flat = Math.hypot(sheet.uvs[a * 2]! - sheet.uvs[b * 2]!, sheet.uvs[a * 2 + 1]! - sheet.uvs[b * 2 + 1]!) / 100;
      const bent = Math.hypot(...at(a).map((x, k) => x - at(b)[k]!));
      expect(Math.abs(bent / flat - 1)).toBeLessThan(0.01);
    }
  });

  it('hangs only from its two upper corners', () => {
    const held = Array.from({ length: sheet.numVerts }, (_, v) => v).filter((v) => sheet.pinTargets[v * 4 + 3]! > 0);
    expect(held.length).toBeGreaterThan(1);
    for (const v of held) {
      expect(Math.abs(at(v)[0]!)).toBeGreaterThan(0.45);
      expect(at(v)[1]!).toBeGreaterThan(PREVIEW_FLOOR + 1.35);
    }
    expect(held.some((v) => at(v)[0]! < 0) && held.some((v) => at(v)[0]! > 0)).toBe(true);
  });

  it('starts clear of the stone', () => {
    let nearest = Infinity;
    for (let v = 0; v < sheet.numVerts; v++) {
      const [x, y, z] = at(v) as [number, number, number];
      for (let i = 0; i < stone.positions.length; i += 3 * 7) {
        nearest = Math.min(nearest, Math.hypot(x - stone.positions[i]!, y - stone.positions[i + 1]!, z - stone.positions[i + 2]!));
      }
    }
    expect(nearest).toBeGreaterThan(0.05);
  });
});

it('the stone stands on the floor and has its front outside', () => {
  const { positions, indices } = stone;
  let lowest = Infinity;
  for (let i = 1; i < positions.length; i += 3) lowest = Math.min(lowest, positions[i]!);
  expect(lowest).toBeCloseTo(PREVIEW_FLOOR);
  let volume = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => Array.from(positions.subarray(indices[t + k]! * 3, indices[t + k]! * 3 + 3))) as [number[], number[], number[]];
    volume += (a[0]! * (b[1]! * c[2]! - b[2]! * c[1]!) + a[1]! * (b[2]! * c[0]! - b[0]! * c[2]!) + a[2]! * (b[0]! * c[1]! - b[1]! * c[0]!)) / 6;
  }
  expect(volume).toBeGreaterThan(0.05);
});

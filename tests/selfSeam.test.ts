// A piece sewn to itself, such as a sleeve.
import { describe, expect, it } from 'vitest';
import { DEFAULT_FABRICS } from '../src/fabric/presets';
import { mirrorPlacement } from '../src/pattern/mirrorLink';
import { armPlacement, type Arm } from '../src/pattern/onArm';
import { buildGarmentMesh, canRollUp } from '../src/pattern/triangulate';
import { parseProjectJson, serializeProject } from '../src/project/storage';
import type { PanelPlacement, PatternPanel, Seam } from '../src/types';

const ARM: Arm = [[0.15, 0.3, -0.03], [0.31, 0.12, -0.03], [0.42, 0, 0.1]];
const front: PanelPlacement = { zone: 'front', position: { x: 0, y: 0, z: 0.22 }, rotationY: 0, curvature: 0.18 };
const sleeve = (placement = front): PatternPanel => ({
  id: 'sleeve',
  name: 'Sleeve',
  points: [{ x: -15, y: -10 }, { x: 15, y: -10 }, { x: 15, y: 10 }, { x: -15, y: 10 }],
  fabricId: 'cotton-poplin',
  canvasOffset: { x: 0, y: 0 },
  placement,
});
const underarm: Seam = { id: 's', panelA: 'sleeve', edgeA: 1, panelB: 'sleeve', edgeB: 3, reversed: true };
const mesh = (panel: PatternPanel, seams: Seam[]) => buildGarmentMesh([panel], seams, DEFAULT_FABRICS, 3);
const distance = (positions: Float32Array, a: number, b: number) =>
  Math.hypot(...[0, 1, 2].map((k) => positions[a * 4 + k]! - positions[b * 4 + k]!));

describe('a piece sewn to itself', () => {
  it('is stitched along its whole length and starts rolled up, with the edges close together', () => {
    const { positions, stitchesU32, numStitches } = mesh(sleeve(), [underarm]);
    expect(numStitches).toBeGreaterThan(5);
    for (let s = 0; s < numStitches; s++) {
      expect(distance(positions, stitchesU32[s * 2]!, stitchesU32[s * 2 + 1]!)).toBeLessThan(0.05);
    }
  });

  it('is not rolled up by a seam between its top and bottom', () => {
    const lengthwise: Seam = { ...underarm, edgeA: 0, edgeB: 2 };
    expect(mesh(sleeve(), [lengthwise]).positions).toEqual(mesh(sleeve(), []).positions);
  });

  it.each([front, armPlacement(sleeve(), 'left-arm', ARM)])('starts as if unsewn when rolling up is turned off', (placement) => {
    const open: PatternPanel = { ...sleeve(placement), unrolled: true };
    const sewn = mesh(open, [underarm]);
    expect(sewn.numStitches).toBeGreaterThan(5);
    expect(sewn.positions).toEqual(mesh(sleeve(placement), []).positions);
    expect(canRollUp(open, [underarm])).toBe(true);
    expect(canRollUp(open, [])).toBe(false);
    const saved = serializeProject({ name: 'x', panels: [open], seams: [underarm], fabrics: DEFAULT_FABRICS, selectedPanelId: null });
    expect(parseProjectJson(saved)!.panels[0]!.unrolled).toBe(true);
  });

  it.each(['left-arm', 'right-arm'] as const)('goes around the %s', (zone) => {
    const side = zone === 'left-arm' ? 1 : -1;
    const arm = ARM.map(([x, y, z]) => [side * x, y, z]) as unknown as Arm;
    const { positions, numVerts } = mesh(sleeve(armPlacement(sleeve(), zone, arm)), [underarm]);
    // Every corner of the tube is equally far from the line through the upper arm.
    const [s, e] = arm;
    const d = [0, 1, 2].map((k) => e[k]! - s[k]!);
    const length = Math.hypot(...d);
    for (let v = 0; v < numVerts; v++) {
      const p = [0, 1, 2].map((k) => positions[v * 4 + k]! - s[k]!);
      const t = p.reduce((sum, q, k) => sum + (q * d[k]!) / length, 0);
      expect(Math.sqrt(p.reduce((sum, q) => sum + q * q, 0) - t * t)).toBeCloseTo(0.15 / 2.8, 3);
      expect(t).toBeGreaterThan(-0.001);
      expect(t).toBeLessThan(0.201);
    }
  });

  it('follows the elbow and the wrist with a long sleeve that narrows', () => {
    const long: PatternPanel = { ...sleeve(), points: [{ x: -11, y: -29 }, { x: 11, y: -29 }, { x: 18, y: 29 }, { x: -18, y: 29 }] };
    const placement = armPlacement(long, 'left-arm', ARM);
    const { positions, numVerts, stitchesU32, numStitches } = mesh({ ...long, placement }, [underarm]);
    // The line through the forearm runs inside the sleeve: near its middle there is cloth on every side.
    const [, elbow, wrist] = ARM;
    const d = [0, 1, 2].map((k) => wrist[k]! - elbow[k]!);
    const length = Math.hypot(...d);
    let around = 0;
    for (let v = 0; v < numVerts; v++) {
      const p = [0, 1, 2].map((k) => positions[v * 4 + k]! - elbow[k]!);
      const t = p.reduce((sum, q, k) => sum + (q * d[k]!) / length, 0);
      const off = Math.sqrt(p.reduce((sum, q) => sum + q * q, 0) - t * t);
      if (Math.abs(t - length / 2) > 0.02 || off > 0.12) continue;
      around += 1;
      expect(off).toBeGreaterThan(0.036);
    }
    expect(around).toBeGreaterThan(8);
    for (let s = 0; s < numStitches; s++) {
      expect(distance(positions, stitchesU32[s * 2]!, stitchesU32[s * 2 + 1]!)).toBeLessThan(0.08);
    }

    const mirrored = mirrorPlacement(placement);
    const right = armPlacement(long, 'right-arm', ARM.map(([x, y, z]) => [-x, y, z]) as unknown as Arm);
    mirrored.bends!.forEach((b, i) => {
      for (const k of ['x', 'y', 'z'] as const) expect(b.down[k]).toBeCloseTo(right.bends![i]!.down[k], 6);
    });
  });
});

import { describe, expect, it } from 'vitest';
import { DEFAULT_FABRICS } from '../src/fabric/presets';
import { cutPiece } from '../src/pattern/cutPiece';
import { mirrorPlacement } from '../src/pattern/mirrorLink';
import { armPlacement, type Arm } from '../src/pattern/onArm';
import { placeOnLines } from '../src/pattern/patch';
import { buildGarmentMesh } from '../src/pattern/triangulate';
import { parseProjectJson, serializeProject } from '../src/project/storage';
import type { InnerLine, PanelPlacement, PatternPanel, Seam } from '../src/types';

const ARM: Arm = [[0.15, 0.3, -0.03], [0.31, 0.12, -0.03], [0.42, 0, 0.1]];
const front: PanelPlacement = { zone: 'front', position: { x: 0, y: 0, z: 0.22 }, rotationY: 0, curvature: 0.18 };

/** 40 x 50 cm; edge 0 is the bottom, 1 the right, 2 the top, 3 the left. */
const piece = (placement = front, lines?: InnerLine[], id = 'a'): PatternPanel => ({
  id,
  name: id,
  points: [{ x: -20, y: -25 }, { x: 20, y: -25 }, { x: 20, y: 25 }, { x: -20, y: 25 }],
  ...(lines && { lines }),
  fabricId: DEFAULT_FABRICS[0]!.id,
  canvasOffset: { x: 0, y: 0 },
  placement,
});
const flat = (placement: PanelPlacement): PanelPlacement => ({ ...placement, flat: true });
const sides: Seam = { id: 's', panelA: 'a', edgeA: 1, panelB: 'a', edgeB: 3, reversed: true };
const mesh = (panels: PatternPanel[], seams: Seam[] = []) => buildGarmentMesh(panels, seams, DEFAULT_FABRICS, 4);

/** How far apart the corners are in depth, and across (m). */
function size(panels: PatternPanel[], seams: Seam[] = []): { depth: number; width: number } {
  const { positions, numVerts } = mesh(panels, seams);
  const range = (k: number) => {
    const values = Array.from({ length: numVerts }, (_, i) => positions[i * 4 + k]!);
    return Math.max(...values) - Math.min(...values);
  };
  return { depth: range(2), width: range(0) };
}

describe('a piece with its curve turned off', () => {
  it('starts flat, at its full width', () => {
    expect(size([piece()]).depth).toBeGreaterThan(0.05);
    const { depth, width } = size([piece(flat(front))]);
    expect(depth).toBeCloseTo(0, 5);
    expect(width).toBeCloseTo(0.4, 3);
  });

  it('does not follow the joints of an arm', () => {
    const span = (placement: PanelPlacement) => {
      const { positions, numVerts } = mesh([piece(placement)]);
      const corners = Array.from({ length: numVerts }, (_, i) => [...positions.subarray(i * 4, i * 4 + 3)] as const);
      return Math.max(...corners.flatMap((p) => corners.map((q) => Math.hypot(p[0]! - q[0]!, p[1]! - q[1]!, p[2]! - q[2]!))));
    };
    const onArm = armPlacement(piece(), 'left-arm', ARM);
    const diagonal = Math.hypot(0.4, 0.5);
    expect(span(onArm)).toBeLessThan(diagonal - 0.01);
    expect(span(flat(onArm))).toBeCloseTo(diagonal, 3);
  });

  it('still starts rolled up when its sides are sewn together, unless that is off too', () => {
    expect(mesh([piece(flat(front))], [sides]).positions).toEqual(mesh([piece()], [sides]).positions);
    expect(size([{ ...piece(flat(front)), unrolled: true }], [sides]).depth).toBeCloseTo(0, 5);
  });

  it('keeps the choice when it is saved or mirrored', () => {
    const project = { name: 'x', panels: [piece(flat(front)), piece(front, undefined, 'b')], seams: [], fabrics: DEFAULT_FABRICS, selectedPanelId: null };
    expect(parseProjectJson(serializeProject(project))!.panels.map((p) => p.placement.flat)).toEqual([true, undefined]);
    expect(mirrorPlacement(flat(front)).flat).toBe(true);
  });

  it('is followed by a pocket on it', () => {
    const line = (y: number): InnerLine => ({ points: [{ x: -10, y }, { x: 10, y }] });
    const pocket: PatternPanel = { ...piece(front, undefined, 'p'), points: [{ x: -10, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 12 }, { x: -10, y: 12 }] };
    const on: Seam = { id: 'p', panelA: 'a', edgeA: 4, panelB: 'p', edgeB: 0, reversed: false };
    const placed = (base: PanelPlacement, seams: Seam[]) =>
      placeOnLines([piece(base, [line(-5)]), structuredClone(pocket)], seams, 'p').find((p) => p.id === 'p')!;
    expect(size([placed(flat(front), [on])]).depth).toBeCloseTo(0, 5);
    expect(size([placed(front, [on])]).depth).toBeGreaterThan(0.005);
    // The piece below starts rolled up, so the pocket cannot be flat.
    expect(placed(flat(front), [on, sides]).placement.flat).toBeUndefined();
  });

  it('is cut into flat halves, which get the curve of the whole when it is turned on', () => {
    const halves = (placement: PanelPlacement, seams: Seam[] = []) => {
      const whole = piece(placement, [{ points: [{ x: 5, y: -25 }, { x: 5, y: 25 }] }]);
      return cutPiece({ panels: [whole], seams }, whole, whole.lines![0]!, false, (prefix) => `${prefix}-2`)!.panels;
    };
    expect(size(halves(flat(front))).depth).toBeCloseTo(0, 5);
    const curved = halves(flat(front)).map((p) => ({ ...p, placement: { ...p.placement, flat: undefined } }));
    expect(mesh(curved).positions).toEqual(mesh(halves(front)).positions);
    expect(mesh(halves(flat(front), [sides])).positions).toEqual(mesh(halves(front, [sides])).positions);
  });
});

import { describe, expect, it } from 'vitest';
import { layOnFabric, type FabricLayout } from '../src/pattern/fabricLayout';
import { inPolygon, touches } from '../src/pattern/holes';
import { PRESETS } from '../src/pattern/presets';
import type { PatternPanel, Vec2 } from '../src/types';

/** A piece without seam allowance. */
function piece(id: string, corners: Array<[number, number]>, grain?: number): PatternPanel {
  return {
    id,
    name: id,
    points: corners.map(([x, y]) => ({ x, y, edge: { allowance: 0 } })),
    fabricId: 'cotton-poplin',
    canvasOffset: { x: 0, y: 0 },
    placement: { zone: 'front', position: { x: 0, y: 1, z: 0 }, rotationY: 0, curvature: 0 },
    ...(grain !== undefined && { grain }),
  };
}
const box = (id: string, w: number, h: number, grain?: number) => piece(id, [[0, 0], [w, 0], [w, h], [0, h]], grain);

function expectSound({ placed, length }: FabricLayout, width: number): void {
  placed.forEach(({ outline }, i) => {
    for (const p of outline) {
      expect(p.x).toBeGreaterThan(-1e-6);
      expect(p.x).toBeLessThan(length + 1e-6);
      expect(p.y).toBeGreaterThan(-1e-6);
      expect(p.y).toBeLessThan(width + 1e-6);
    }
    for (const { outline: other } of placed.slice(i + 1)) {
      // At least 0.5 cm between two pieces, and none inside another.
      expect(touches(outline, other, false, 0.499)).toBe(false);
      expect(inPolygon(outline[0]!, other) || inPolygon(other[0]!, outline)).toBe(false);
    }
  });
}

describe('Layout on fabric', () => {
  it('puts pieces side by side, and after each other once the width is used up', () => {
    const pieces = [box('a', 60, 80), box('b', 60, 80)];
    expect(layOnFabric(pieces, 140, false).length).toBeCloseTo(80);
    const narrow = layOnFabric(pieces, 100, false);
    expect(narrow.length).toBeCloseTo(160.5);
    expectSound(narrow, 100);
  });

  it('lays the grain along the roll, with the top away from its start', () => {
    const along = (panel: PatternPanel) => {
      const { placed, length } = layOnFabric([panel], 150, false);
      const grain = panel.grain ?? Math.PI / 2;
      const [a, b] = [{ x: 0, y: 0 }, { x: Math.cos(grain), y: Math.sin(grain) }].map(placed[0]!.toFabric) as [Vec2, Vec2];
      expect(b.x - a.x).toBeCloseTo(1);
      expect(b.y - a.y).toBeCloseTo(0);
      return length;
    };
    expect(along(box('upright', 30, 90))).toBeCloseTo(90);
    expect(along(box('across', 30, 90, 0))).toBeCloseTo(30);
    expect(along(box('bias', 30, 30, Math.PI / 4))).toBeCloseTo(30 * Math.SQRT2);
  });

  it('turns pieces upside down only if they may be', () => {
    const wedge = (id: string) => piece(id, [[0, 0], [50, 0], [0, 100]]);
    const pieces = [wedge('a'), wedge('b')];
    const oneWay = layOnFabric(pieces, 60, false);
    const either = layOnFabric(pieces, 60, true);
    expect(oneWay.placed.some((p) => p.turned)).toBe(false);
    expect(either.placed.filter((p) => p.turned)).toHaveLength(1);
    expect(either.length).toBeLessThan(oneWay.length);
    expectSound(oneWay, 60);
    expectSound(either, 60);
  });

  it('names pieces that are wider than the fabric, and takes one that just fits', () => {
    const { placed, tooWide } = layOnFabric([box('wide', 120.3, 40), box('fits', 110.3, 40)], 110.3, true);
    expect(tooWide.map(({ panel, width }) => [panel.id, width])).toEqual([['wide', 120.3]]);
    expect(placed.map((p) => p.panel.id)).toEqual(['fits']);
  });

  it('has nothing to lay out without pieces', () => {
    expect(layOnFabric([], 140, false)).toEqual({ length: 0, placed: [], tooWide: [] });
  });

  it.each(PRESETS.map((preset) => [preset.name, preset] as const))('lays out %s without overlaps', (_, preset) => {
    const { panels } = preset.create();
    const layout = layOnFabric(panels, 140, true);
    expect(layout.placed.length + layout.tooWide.length).toBe(panels.length);
    expectSound(layout, 140);
  });
});

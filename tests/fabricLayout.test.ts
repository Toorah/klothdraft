import { describe, expect, it } from 'vitest';
import { layOnFabric, type FabricLayout } from '../src/pattern/fabricLayout';
import { inPolygon, touches } from '../src/pattern/holes';
import { PRESETS } from '../src/pattern/presets';
import { layoutPlanPdf } from '../src/pattern/layoutPlan';
import { mirrorPoints } from '../src/pattern/mirrorLink';
import { parseProjectJson, serializeProject } from '../src/project/storage';
import type { GarmentProject, PatternPanel, SavedLayout, Seam, Vec2 } from '../src/types';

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
    expect(layOnFabric(pieces, [], { width: 140 }).length).toBeCloseTo(80);
    const narrow = layOnFabric(pieces, [], { width: 100 });
    expect(narrow.length).toBeCloseTo(160.5);
    expectSound(narrow, 100);
  });

  it('lays the grain along the roll, with the top away from its start', () => {
    const along = (panel: PatternPanel) => {
      const { placed, length } = layOnFabric([panel], [], { width: 150 });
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
    const oneWay = layOnFabric(pieces, [], { width: 60 });
    const either = layOnFabric(pieces, [], { width: 60, turn: true });
    expect(oneWay.placed.some((p) => p.turned)).toBe(false);
    expect(either.placed.filter((p) => p.turned)).toHaveLength(1);
    expect(either.length).toBeLessThan(oneWay.length);
    expectSound(oneWay, 60);
    expectSound(either, 60);
  });

  it('names pieces that are wider than the fabric, and takes one that just fits', () => {
    const { placed, tooWide } = layOnFabric([box('wide', 120.3, 40), box('fits', 110.3, 40)], [], { width: 110.3, turn: true });
    expect(tooWide).toEqual([{ name: 'wide', width: 120.3 }]);
    expect(placed.map((p) => p.id)).toEqual(['fits']);
  });

  it('has nothing to lay out without pieces', () => {
    expect(layOnFabric([], [], { width: 140 })).toMatchObject({ length: 0, placed: [], tooWide: [] });
  });

  it.each(PRESETS.map((preset) => [preset.name, preset] as const))('lays out %s without overlaps', (_, preset) => {
    const { panels } = preset.create();
    const layout = layOnFabric(panels, [], { width: 140, turn: true });
    expect(layout.placed.length + layout.tooWide.length).toBe(panels.length);
    expectSound(layout, 140);
  });

  describe('on folded fabric', () => {
    const slanted: Array<[number, number]> = [[0, 0], [30, 0], [40, 60], [0, 60]];
    const wayOf = (layout: FabricLayout) => Object.fromEntries(layout.placed.map((p) => [p.name, p.way]));

    it('cuts mirrored pieces together, symmetric ones on the fold and others from one layer', () => {
      const left = piece('left', slanted);
      const right = { ...piece('right', []), points: mirrorPoints(left.points) };
      const layout = layOnFabric([left, box('back', 50, 60), right, piece('patch', [[0, 0], [20, 0], [0, 10]])], [], { width: 140, folded: true });
      expect(wayOf(layout)).toEqual({ 'left + right': 'pair', back: 'fold', patch: 'single' });
      expect(layout.width).toBe(70);
      const back = layout.placed.find((p) => p.way === 'fold')!;
      expect(back.y).toBe(0);
      expect(Math.max(...back.outline.map((p) => p.y))).toBeCloseTo(25);
      expectSound(layout, 70);
    });

    it('does not cut two pieces together that are the same way round', () => {
      const layout = layOnFabric([piece('a', slanted), piece('b', slanted)], [], { width: 140, folded: true });
      expect(wayOf(layout)).toEqual({ a: 'single', b: 'single' });
    });

    it('takes a piece on the fold up to the full width, and any other up to half', () => {
      const layout = layOnFabric([box('wide', 100, 20), piece('odd', [[0, 0], [80, 0], [0, 20]])], [], { width: 100, folded: true });
      expect(layout.placed.map((p) => p.name)).toEqual(['wide']);
      expect(layout.tooWide).toEqual([{ name: 'odd', width: 80 }]);
    });
  });

  describe('matching stripes and checks', () => {
    /** The right side of `a` is sewn to the left side of `b`, bottom to bottom. */
    const sideSeam: Seam = { id: 's', panelA: 'a', edgeA: 1, panelB: 'b', edgeB: 3, reversed: true };

    it('puts the lower ends of a seam at the same place of the pattern', () => {
      const pieces = [box('a', 50, 80), piece('b', [[0, 0], [40, 0], [40, 83], [0, 80]])];
      const { placed, unmatched } = layOnFabric(pieces, [sideSeam], { width: 140, match: true, along: 7.3, across: 4.1 });
      const [a, b] = ['a', 'b'].map((id) => placed.find((p) => p.id === id)!) as [FabricLayout['placed'][0], FabricLayout['placed'][0]];
      const [onA, onB] = [a.toFabric({ x: 50, y: 0 }), b.toFabric({ x: 0, y: 0 })];
      const repeats = (cm: number, step: number) => Math.abs(cm / step - Math.round(cm / step));
      expect(repeats(onA.x - onB.x, 7.3)).toBeLessThan(1e-6);
      expect(repeats(onA.y - onB.y, 4.1)).toBeLessThan(1e-6);
      expect(unmatched).toEqual([]);
      // Moving one by hand keeps to the pattern.
      const moved = b.snap({ x: b.x + 9, y: b.y });
      expect(moved.x - b.x).toBeCloseTo(7.3);
    });

    it('neither folds nor turns, and names pieces with no room to match', () => {
      const pieces = [box('a', 99, 80), box('b', 98, 80)];
      const options = { width: 100, folded: true, turn: true, match: true, across: 30 } as const;
      const layout = layOnFabric(pieces, [sideSeam], options);
      expect(layout.width).toBe(100);
      expect(layout.placed.every((p) => p.way === 'flat' && !p.turned)).toBe(true);
      expect(layout.unmatched.map((p) => p.id)).toEqual(['b']);
    });

    it.each(PRESETS.map((preset) => [preset.name, preset] as const))('lays out %s without overlaps, also folded', (_, preset) => {
      const { panels, seams } = preset.create();
      expectSound(layOnFabric(panels, seams, { width: 150, match: true, along: 7.3, across: 4.1 }), 150);
      const folded = layOnFabric(panels, seams, { width: 150, folded: true, turn: true });
      expect(folded.placed.flatMap((p) => p.panels).length + folded.tooWide.length).toBe(panels.length);
      expectSound(folded, 75);
    });
  });

  describe('places set by hand', () => {
    const pieces = [box('a', 30, 40), box('b', 30, 40)];

    it('uses them, keeps them on the fabric and finds pieces that overlap', () => {
      const spots = [{ id: 'a', x: 10, y: 5 }, { id: 'b', x: 100, y: 500 }];
      const layout = layOnFabric(pieces, [], { width: 90 }, spots);
      expect(layout.placed.map(({ x, y }) => [x, y])).toEqual([[10, 5], [100, 60]]);
      expect(layout).toMatchObject({ byHand: true, length: 140, overlaps: [] });
      for (const at of [{ x: 20, y: 10 }, { x: 10, y: 5 }]) {
        expect(layOnFabric(pieces, [], { width: 90 }, [spots[0]!, { id: 'b', ...at }]).overlaps).toHaveLength(1);
      }
    });

    it('places the pieces itself once there are other pieces', () => {
      expect(layOnFabric(pieces, [], { width: 90 }, [{ id: 'a', x: 10, y: 5 }]).byHand).toBe(false);
    });

    it('is kept in the project, without what is not valid', () => {
      const layout: SavedLayout = { width: 90, length: 200, folded: true, spots: [{ id: 'a', x: 10, y: 5, turned: true }] };
      const project: GarmentProject = { name: 'p', panels: pieces, seams: [], fabrics: [], selectedPanelId: null, layouts: { linen: layout } };
      expect(parseProjectJson(serializeProject(project))!.layouts).toEqual({ linen: layout });
      const broken = { ...project, layouts: { linen: { ...layout, along: 0, spots: [{ id: 'a' }] }, denim: { width: -1 } } };
      expect(parseProjectJson(JSON.stringify(broken))!.layouts).toEqual({ linen: { ...layout, spots: [] } });
    });
  });

  it('draws the plan on one A4 page', () => {
    const settings: SavedLayout = { width: 90, folded: true };
    const pdf = new TextDecoder('latin1').decode(layoutPlanPdf(layOnFabric([box('Back', 30, 40)], [], settings), settings, 'Top', 'Linen'));
    expect(pdf).toContain('/Count 1');
    expect(pdf).toContain('/MediaBox [0 0 841.89 595.28]');
    expect(pdf).toContain('(Back, on the fold) Tj');
  });
});

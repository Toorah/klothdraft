// Seams with a row of connected edges on a side.
import { describe, expect, it } from 'vitest';
import { DEFAULT_FABRICS } from '../src/fabric/presets';
import { insertPoint, remapEdges, rememberPoints } from '../src/pattern/editEdges';
import { mirrorPoints } from '../src/pattern/mirrorLink';
import { closedShapes } from '../src/pattern/pressure';
import { createPillow } from '../src/pattern/presets';
import { changeRun, edgeRun, placeOnRun, runCorners } from '../src/pattern/seamRuns';
import { buildGarmentMesh } from '../src/pattern/triangulate';
import { parseProjectJson, serializeProject } from '../src/project/storage';
import type { PatternPanel, PatternPoint, Seam } from '../src/types';

const piece = (id: string, points: PatternPoint[], x = 0): PatternPanel => ({
  id,
  name: id,
  points,
  fabricId: 'cotton-poplin',
  canvasOffset: { x: 0, y: 0 },
  placement: { zone: 'front', position: { x, y: 0, z: 0.2 }, rotationY: 0, curvature: 0 },
});
/** 40 x 30 cm; edge 1 is the right side and edge 3 the left one. */
const square = (id: string, x = 0) =>
  piece(id, [{ x: -20, y: -15 }, { x: 20, y: -15 }, { x: 20, y: 15 }, { x: -20, y: 15 }], x);
/** The same with a curved right side. */
const curved = (): PatternPanel => {
  const panel = square('a', -0.25);
  panel.points[1]!.outHandle = { x: 8, y: 10 };
  panel.points[2]!.inHandle = { x: 8, y: -10 };
  return panel;
};
const seam = (more: Partial<Seam> = {}): Seam => ({ id: 's', panelA: 'a', edgeA: 1, panelB: 'b', edgeB: 3, reversed: true, ...more });

/** Stitched mesh corners as [corner of a, corner of b], on the rest shape. */
function stitches(panels: PatternPanel[], seams: Seam[], step = 3) {
  const mesh = buildGarmentMesh(panels, seams, DEFAULT_FABRICS, step);
  return Array.from({ length: mesh.numStitches }, (_, i) =>
    [mesh.stitchesU32[i * 2]!, mesh.stitchesU32[i * 2 + 1]!].map((v) => ({ v, y: mesh.positions[v * 4 + 1]! * 100 })),
  );
}
const isOneToOne = (pairs: ReturnType<typeof stitches>) =>
  [0, 1].every((side) => new Set(pairs.map((p) => p[side]!.v)).size === pairs.length);

describe('a row of edges', () => {
  it('goes on past the last point, once around at most, and stops at the end of an open line', () => {
    const panel = { ...square('a'), lines: [{ points: [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 5 }], closed: false }] } as PatternPanel;
    expect(edgeRun(panel, 3, 2)).toEqual([3, 0]);
    expect(edgeRun(panel, 2, 9)).toEqual([2, 3, 0, 1]);
    expect(edgeRun(panel, 4, 5)).toEqual([4, 5]);
  });

  it('only takes connected edges, and lets go of those at its ends', () => {
    const panel = square('a');
    expect(changeRun(panel, [3], 0)).toEqual([3, 0]);
    expect(changeRun(panel, [3], 2)).toEqual([2, 3]);
    expect(changeRun(panel, [3], 1)).toBeNull();
    expect(changeRun(panel, [2, 3, 0], 3)).toBeNull();
    expect(changeRun(panel, [2, 3, 0], 2)).toEqual([3, 0]);
  });

  it('finds the edge at a share of its length, with darts closed', () => {
    const panel = square('a');
    expect(runCorners(panel, [0, 1])).toEqual([0, 4 / 7, 1]);
    expect(placeOnRun(panel, [0, 1], 2 / 7)).toEqual({ edge: 0, at: expect.closeTo(0.5), t: expect.closeTo(0.5) });
    panel.points[0]!.edge = { darts: [{ at: 0.25, width: 10, tip: { x: 0, y: 8 } }] };
    expect(runCorners(panel, [0, 1])[1]).toBeCloseTo(0.5);
    expect(placeOnRun(panel, [0, 1], 0.4)).toMatchObject({ edge: 0, at: expect.closeTo(0.85) });
  });
});

describe('a seam of several edges', () => {
  it.each([1, 2.2, 3])('joins two edges to one, corner by corner, at a mesh of %d cm', (step) => {
    const a = square('a', -0.2);
    a.points.splice(2, 0, { x: 20, y: -4 });
    const pairs = stitches([a, square('b', 0.2)], [seam({ countA: 2 })], step);
    expect(pairs.length).toBeGreaterThanOrEqual(30 / step + 1);
    expect(isOneToOne(pairs)).toBe(true);
    for (const [p, q] of pairs) expect(p!.y).toBeCloseTo(q!.y, 3);
    expect(pairs.some(([p]) => Math.abs(p!.y + 4) < 1e-3)).toBe(true);
  });

  it('joins two to three that are split elsewhere, in either order', () => {
    const a = square('a', -0.2);
    a.points.splice(2, 0, { x: 20, y: 1 });
    const b = square('b', 0.2);
    b.points.push({ x: -20, y: 7 }, { x: -20, y: 0.6 }); // the second one nearly meets the corner of a
    for (const s of [seam({ countA: 2, countB: 3 }), seam({ panelA: 'b', edgeA: 3, countA: 3, panelB: 'a', edgeB: 1, countB: 2 })]) {
      const pairs = stitches([a, b], [s]);
      expect(isOneToOne(pairs)).toBe(true);
      for (const [p, q] of pairs) expect(Math.abs(p!.y - q!.y)).toBeLessThan(0.5);
    }
  });

  it('works within one piece, which still starts rolled up', () => {
    const sleeve = square('a');
    sleeve.points.splice(2, 0, { x: 20, y: 3 });
    const mesh = buildGarmentMesh([sleeve], [seam({ countA: 2, panelB: 'a', edgeB: 4 })], DEFAULT_FABRICS, 3);
    expect(mesh.numStitches).toBeGreaterThanOrEqual(11);
    for (let i = 0; i < mesh.numStitches; i += 1) {
      const [p, q] = [mesh.stitchesU32[i * 2]! * 4, mesh.stitchesU32[i * 2 + 1]! * 4];
      expect(Math.hypot(...[0, 1, 2].map((k) => mesh.positions[p + k]! - mesh.positions[q + k]!))).toBeLessThan(0.05);
    }
  });

  it('closes a shape as single edges do', () => {
    const { panels, seams } = createPillow();
    const first = panels[0]!;
    const [a, b] = [first.points[0]!, first.points[1]!];
    const inserted = insertPoint({ panels, seams }, first, 0, 0.4)!;
    expect(first.points[1]!.x).toBeCloseTo(a.x + (b.x - a.x) * 0.4, 0);
    expect(closedShapes(panels, inserted)).toHaveLength(1);
  });

  it('is saved, and an old seam stays as it was', () => {
    const project = { name: 'p', panels: [square('a'), square('b')], fabrics: DEFAULT_FABRICS, selectedPanelId: null };
    const load = (s: Seam) => parseProjectJson(serializeProject({ ...project, seams: [s] }))!.seams[0];
    expect(load(seam({ countA: 2 }))).toEqual(seam({ countA: 2 }));
    expect(load(seam())).toEqual(seam());
  });
});

describe('changing the points of a sewn edge', () => {
  it('keeps the whole seam when an edge is split, with every stitch where it was along the edge', () => {
    const [a, b] = [curved(), square('b', 0.25)];
    const seams = insertPoint({ panels: [a, b], seams: [seam()] }, a, 1, 0.3)!;
    expect(seams).toEqual([seam({ countA: 2 })]);
    const pairs = stitches([a, b], seams);
    expect(isOneToOne(pairs)).toBe(true);
    expect(pairs.length).toBeGreaterThanOrEqual(11);
  });

  it('renumbers the seams of a linked twin, whose edges run the other way', () => {
    const a = square('a');
    const twin = { ...square('t'), points: mirrorPoints(a.points), mirrorId: 'a' };
    a.mirrorId = 't';
    // Edge 1 of the piece is edge 1 of its twin; edge 0 is edge 2.
    const seams = insertPoint({ panels: [a, twin], seams: [seam({ panelA: 't', edgeA: 1, countA: 2 })] }, a, 1, 0.25)!;
    expect(twin.points).toHaveLength(5);
    expect(seams[0]).toMatchObject({ edgeA: 1, countA: 3 });
    expect(edgeRun(twin, 1, 3).map((e) => twin.points[e]!.y)).toEqual([15, -7.5, -15]);
  });

  it('shortens a row when one of its points goes, and drops a seam with no edges left', () => {
    const a = square('a');
    const old = rememberPoints(a);
    a.points.splice(2, 1);
    const without = (edge: number) => (edge === 2 ? [] : [edge > 2 ? edge - 1 : edge]);
    const seams = [seam({ countA: 3 }), seam({ edgeA: 2 })];
    expect(remapEdges({ panels: [a], seams }, a, old, without)).toEqual([seam({ countA: 2 })]);
  });
});

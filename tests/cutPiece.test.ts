import { describe, expect, it } from 'vitest';
import { DEFAULT_FABRICS } from '../src/fabric/presets';
import { cutPiece, cutProblem } from '../src/pattern/cutPiece';
import { linePolygon } from '../src/pattern/holes';
import { syncTwin } from '../src/pattern/mirrorLink';
import { createBodiceALineDress, createPillow } from '../src/pattern/presets';
import { closedShapes } from '../src/pattern/pressure';
import { alongRun, edgeRun } from '../src/pattern/seamRuns';
import { buildGarmentMesh } from '../src/pattern/triangulate';
import { parseProjectJson, serializeProject } from '../src/project/storage';
import type { InnerLine, PatternPanel, Seam, Vec2 } from '../src/types';

let ids = 0;
const newId = (prefix: string) => `${prefix}-${(ids += 1)}`;
const line = (...xy: [number, number][]): InnerLine => ({ points: xy.map(([x, y]) => ({ x, y })) });

/** 40 x 50 cm, counter-clockwise from the bottom left: edge 0 is the bottom, 1 the right, 2 the top, 3 the left. */
function rectangle(id: string, ...lines: InnerLine[]): PatternPanel {
  return {
    id,
    name: id,
    points: [{ x: -20, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 50 }, { x: -20, y: 50 }],
    ...(lines.length > 0 && { lines }),
    fabricId: DEFAULT_FABRICS[0]!.id,
    canvasOffset: { x: 0, y: 0 },
    placement: { zone: 'front', position: { x: 0, y: 0, z: 0.3 }, rotationY: 0, curvature: 0.18 },
  };
}
const seam = (panelA: string, edgeA: number, panelB: string, edgeB: number, more: Partial<Seam> = {}): Seam => ({
  id: newId('s'), panelA, edgeA, panelB, edgeB, reversed: true, ...more,
});
const gap = (a: Vec2, b: Vec2) => Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2);
const area = (panel: PatternPanel) => {
  const p = linePolygon(panel);
  return p.reduce((sum, a, i) => sum + (a.x * p[(i + 1) % p.length]!.y - p[(i + 1) % p.length]!.x * a.y) / 2, 0);
};

interface Garment { panels: PatternPanel[]; seams: Seam[] }

function cut(garment: Garment, id: string, sew = false): Garment & { before: Garment } {
  const before = structuredClone(garment);
  const panel = garment.panels.find((p) => p.id === id)!;
  const done = cutPiece(garment, panel, panel.lines!.at(-1)!, sew, newId);
  expect(done).not.toBeNull();
  return { ...done!, before };
}

/** Points that a seam holds together, each in the coordinates of its piece, which a cut does not change. */
function pairs({ panels }: Garment, s: Seam, count: number): [Vec2, Vec2][] {
  const [a, b] = (['A', 'B'] as const).map((k) => {
    const panel = panels.find((p) => p.id === s[`panel${k}`])!;
    return alongRun(panel, edgeRun(panel, s[`edge${k}`], s[`count${k}`]), count);
  }) as [Vec2[], Vec2[]];
  return a.map((p, i) => [p, b[s.reversed ? count - 1 - i : i]!]);
}

/** Every pair of points sewn after the cut was sewn before, and none is missing. */
function expectSameSeams(after: Garment & { before: Garment }, skip = 0): void {
  const all = (g: Garment, seams: Seam[], count: number) => seams.flatMap((s) => pairs(g, s, count));
  const now = after.seams.slice(0, after.seams.length - skip);
  // Millions of comparisons: a list for each, or Math.hypot, took over 5 s on CI.
  const away = (one: [Vec2, Vec2], among: [Vec2, Vec2][]) => {
    let least = Infinity;
    for (const [a, b] of among) least = Math.min(least, Math.max(gap(a, one[0]), gap(b, one[1])));
    return least;
  };
  const [old, cutUp] = [all(after.before, after.before.seams, 5001), all(after, now, 5001)];
  for (const pair of all(after, now, 24)) expect(away(pair, old)).toBeLessThan(0.02);
  for (const pair of all(after.before, after.before.seams, 24)) expect(away(pair, cutUp)).toBeLessThan(0.02);
}

describe('cutting a piece', () => {
  it('makes two pieces of the same total size, the larger one keeping its name', () => {
    const { panels } = cut({ panels: [rectangle('a', line([-20, 30], [20, 30]))], seams: [] }, 'a');
    expect(panels.map((p) => p.name)).toEqual(['a', 'a part 2']);
    expect(panels.map(area).map(Math.round)).toEqual([1200, 800]);
    expect(panels.every((p) => !p.lines)).toBe(true);
  });

  it('keeps the shape of a curved cut on both halves', () => {
    const curve: InnerLine = {
      points: [{ x: 0, y: 0, outHandle: { x: 8, y: 10 } }, { x: 5, y: 25, inHandle: { x: 0, y: -8 }, outHandle: { x: 0, y: 8 }, handleType: 'smooth' }, { x: 0, y: 50, inHandle: { x: 6, y: -9 } }],
    };
    const { panels, seams } = cut({ panels: [rectangle('a', curve)], seams: [] }, 'a', true);
    expect(area(panels[0]!) + area(panels[1]!)).toBeCloseTo(2000, 6);
    expect(seams).toHaveLength(1);
    expect(seams[0]).toMatchObject({ countA: 2, countB: 2 });
    for (const [a, b] of pairs({ panels, seams }, seams[0]!, 21)) expect(gap(a, b)).toBeLessThan(1e-6);
  });

  it('moves an end that is just short of the edge onto it, and uses a corner that is close', () => {
    const { panels } = cut({ panels: [rectangle('a', line([-19.9, 0.1], [19.2, 30]))], seams: [] }, 'a');
    expect(panels.map((p) => p.points.length).sort()).toEqual([3, 4]);
    expect(panels.flatMap((p) => p.points).some((p) => p.x === 20 && Math.abs(p.y - 30) < 1e-9)).toBe(true);
  });

  it.each([
    ['ends', line([-20, 30], [10, 30])],
    ['path', line([-20, 30], [30, 60], [20, 10])],
    ['path', line([-20, 20], [10, 30], [10, 10], [0, 40], [20, 40])],
    ['path', line([-10, 0], [10, 0])],
    ['path', line([-20, 20], [0, 50], [20, 20])],
  ])('says %s for a line that cannot cut', (problem, inner) => {
    expect(cutProblem(rectangle('a', inner), inner)).toBe(problem);
  });

  it('refuses to go through a hole, a dart or another line, but not past them', () => {
    const across = line([-20, 25], [20, 25]);
    const hole = (y: number): InnerLine => ({ ...line([-2, y], [2, y], [2, y + 4], [-2, y + 4]), closed: true, cut: 'hole' });
    expect(cutProblem(rectangle('a', hole(23), across), across)).toBe('blocked');
    expect(cutProblem(rectangle('a', hole(10), across), across)).toBeNull();
    expect(cutProblem(rectangle('a', line([0, 10], [0, 40]), across), across)).toBe('blocked');
    expect(cutProblem(rectangle('a', line([0, 10], [0, 25]), across), across)).toBeNull();
    const darted = rectangle('a', across);
    darted.points[0]!.edge = { darts: [{ at: 0.5, width: 3, tip: { x: 0, y: 30 } }] };
    expect(cutProblem(darted, across)).toBe('blocked');
    darted.points[0]!.edge = { darts: [{ at: 0.5, width: 3, tip: { x: 0, y: 12 } }] };
    expect(cutProblem(darted, across)).toBeNull();
  });

  it('puts notches, darts, lines, holes, buttons and pinned edges on their half', () => {
    const panel = rectangle('a', line([-10, 40], [10, 40]), { ...line([-5, 5], [5, 5], [0, 10]), closed: true, cut: 'hole' }, line([-20, 30], [20, 30]));
    panel.points[1]!.edge = { notches: [0.2, 0.8], darts: [{ at: 0.4, width: 2, tip: { x: -6, y: 0 } }] };
    panel.buttons = [{ id: 'low', kind: 'button', at: { x: 0, y: 15 }, size: 1 }, { id: 'high', kind: 'button', at: { x: 0, y: 45 }, size: 1 }];
    panel.pinnedEdges = [2];
    const { panels } = cut({ panels: [panel], seams: [] }, 'a');
    const [low, high] = panels as [PatternPanel, PatternPanel];
    expect([low, high].map((p) => p.buttons!.map((b) => b.id))).toEqual([['low'], ['high']]);
    expect([low, high].map((p) => p.lines!.map((l) => l.cut))).toEqual([['hole'], [undefined]]);
    expect(low.pinnedEdges).toEqual([]);
    const top = high.points[high.pinnedEdges![0]!]!;
    expect([top.x, top.y]).toEqual([20, 50]);
    const marks = (p: PatternPanel) => p.points.map((q) => q.edge).filter((e) => e?.notches?.length);
    expect(marks(low)).toHaveLength(1);
    expect(marks(low)[0]!.notches![0]).toBeCloseTo(1 / 3);
    expect(marks(low)[0]!.darts![0]!.at).toBeCloseTo(2 / 3);
    expect(marks(high)[0]!.notches![0]).toBeCloseTo(0.5);
    expect(marks(high)[0]!.darts ?? []).toEqual([]);
  });
});

describe('seams of a cut piece', () => {
  const across = () => line([-20, 30], [20, 20]);

  it('are divided, also when the other piece is shorter or sewn the other way round', () => {
    for (const reversed of [true, false]) {
      const other = rectangle('b');
      other.points = other.points.map((p) => ({ ...p, y: p.y * 0.8 }));
      const after = cut({ panels: [rectangle('a', across()), other], seams: [seam('a', 1, 'b', 3, { reversed }), seam('b', 1, 'a', 3, { reversed })] }, 'a');
      expect(after.seams).toHaveLength(4);
      expect(after.panels.find((p) => p.id === 'b')!.points).toHaveLength(6);
      expectSameSeams(after);
    }
  });

  it('keep the other seams of the edge that gets a point', () => {
    const panels = [rectangle('a', across()), rectangle('b'), rectangle('c')];
    const after = cut({ panels, seams: [seam('a', 1, 'b', 3), seam('c', 1, 'b', 3)] }, 'a');
    expect(after.seams).toHaveLength(3);
    expect(after.seams[2]).toMatchObject({ panelA: 'c', countB: 2 });
    expectSameSeams(after);
  });

  it('work for darts, several edges, a zipper and a piece sewn to itself', () => {
    const darted = rectangle('b');
    darted.points[3]!.edge = { darts: [{ at: 0.3, width: 4, tip: { x: 6, y: 0 } }] };
    expectSameSeams(cut({ panels: [rectangle('a', across()), darted], seams: [seam('a', 1, 'b', 3)] }, 'a'));

    const run = { panels: [rectangle('a', across()), rectangle('b')], seams: [seam('a', 0, 'b', 1, { countA: 3, countB: 3 })] };
    const divided = cut(run, 'a');
    expect(divided.seams).toHaveLength(2);
    expectSameSeams(divided);

    expectSameSeams(cut({ panels: [rectangle('a', across())], seams: [seam('a', 1, 'a', 3)] }, 'a'));

    const zip = { from: 'start', opening: 0.8 } as const;
    const zipped = cut({ panels: [rectangle('a', line([-20, 20], [20, 20])), rectangle('b')], seams: [seam('a', 1, 'b', 3, { zip, open: true })] }, 'a');
    expect(zipped.seams.map((s) => s.zip!.opening)).toEqual([1, expect.closeTo(2 / 3)]);
  });

  it('keep a pocket on the lines of its half', () => {
    const pocket = rectangle('p');
    const panel = rectangle('a', line([-10, 5], [10, 5]), line([-10, 45], [10, 45]), across());
    expectSameSeams(cut({ panels: [panel, pocket], seams: [seam('a', 6, 'p', 2), seam('p', 0, 'a', 4)] }, 'a'));
  });

  it('keep a piece sewn to the cutting line', () => {
    expectSameSeams(cut({ panels: [rectangle('a', across()), rectangle('p')], seams: [seam('a', 4, 'p', 0)] }, 'a'));
  });

  it('leave a pillow closed when it is sewn together again, but not when the halves are loose', () => {
    for (const sew of [true, false]) {
      const pillow = createPillow();
      const xs = pillow.panels[0]!.points.map((p) => p.x);
      pillow.panels[0]!.lines = [line([Math.min(...xs), 1], [Math.max(...xs), 3])];
      const after = cut(pillow, pillow.panels[0]!.id, sew);
      expect(closedShapes(after.panels, after.seams)).toHaveLength(sew ? 1 : 0);
    }
  });
});

describe('linked mirrored pieces', () => {
  const linked = (...lines: InnerLine[]): [PatternPanel, PatternPanel] => {
    const [a, b] = [rectangle('a', ...lines), rectangle('b')];
    a.points[2]!.x = 12;
    a.mirrorId = 'b';
    b.mirrorId = 'a';
    b.canvasOffset.x = 60;
    syncTwin(a, b);
    return [a, b];
  };

  it.each([true, false])('are both cut and stay linked in pairs (sewn to each other the usual way round: %s)', (reversed) => {
    const [a, b] = linked(line([-20, 30], [16.8, 20]));
    const seams = [seam('a', 3, 'b', 3, { reversed }), seam('a', 1, 'c', 1), seam('c', 3, 'b', 1)];
    // Edge 1 of the piece is edge 1 of its mirror image, and edge 3 is edge 3 only if the numbers agree.
    const mirrored = (3 + 4 - 2 - 3 + 4) % 4;
    seams[0]!.edgeB = mirrored;
    const after = cut({ panels: [a, b, rectangle('c')], seams }, 'a', true);
    expect(after.panels).toHaveLength(5);
    for (const p of after.panels.filter((q) => q.id !== 'c')) {
      const other = after.panels.find((q) => q.id === p.mirrorId)!;
      expect(other.mirrorId).toBe(p.id);
      expect(area(other)).toBeCloseTo(area(p), 6);
    }
    expectSameSeams(after, 2);
    for (const s of after.seams.slice(-2)) for (const [p, q] of pairs(after, s, 11)) expect(gap(p, q)).toBeLessThan(1e-6);
  });

  it('keep pieces that are sewn to the cutting line of either one', () => {
    const [a, b] = linked(line([-20, 30], [16.8, 20]));
    const seams = [seam('a', 4, 'p', 0), seam('b', 4, 'q', 0, { reversed: false }), seam('q', 2, 'b', 4)];
    expectSameSeams(cut({ panels: [a, b, rectangle('p'), rectangle('q')], seams }, 'a'));
  });
});

describe('start on the body', () => {
  const positions = (g: Garment, id: string[]) => {
    const mesh = buildGarmentMesh(g.panels, g.seams, DEFAULT_FABRICS, 1);
    return Array.from({ length: mesh.numVerts }, (_, v) => v)
      .filter((v) => id.includes(g.panels[mesh.panelIds[v]!]!.id))
      .map((v) => [0, 1, 2].map((k) => mesh.positions[v * 4 + k]!) as [number, number, number]);
  };

  it.each([['across', line([-15, 30], [17, 20])], ['lengthwise', line([2, 0], [-3, 50])]])('stays the same for a tapered tube cut %s', (_, inner) => {
    const tube = rectangle('a', inner);
    tube.points[2]!.x = 12;
    tube.points[3]!.x = -12;
    const garment = { panels: [tube], seams: [seam('a', 1, 'a', 3)] };
    const old = positions(structuredClone(garment), ['a']);
    const after = cut(garment, 'a', true);
    const project = parseProjectJson(serializeProject({ name: 'x', fabrics: DEFAULT_FABRICS, selectedPanelId: null, panels: after.panels, seams: after.seams }))!;
    for (const p of positions(project, project.panels.map((q) => q.id))) {
      expect(Math.min(...old.map((q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])))).toBeLessThan(0.011);
    }
  });

  it('meshes the dress preset after a cut through its front, with every seam closed on the table', () => {
    const dress = createBodiceALineDress();
    const front = dress.panels[0]!;
    const ys = front.points.map((p) => p.y);
    const middle = (Math.min(...ys) + Math.max(...ys)) / 2;
    front.lines = [line([Math.min(...front.points.map((p) => p.x)) + 0.5, middle - 4], [Math.max(...front.points.map((p) => p.x)) - 0.5, middle - 4])];
    const after = cut(dress, front.id, true);
    expectSameSeams(after, 1);
    const mesh = buildGarmentMesh(after.panels, after.seams, DEFAULT_FABRICS, 2);
    expect(mesh.numStitches).toBeGreaterThan(50);
    expect(mesh.faceArea.every((a) => a > 0)).toBe(true);
  });
});

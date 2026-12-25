import { describe, expect, it } from 'vitest';
import { DEFAULT_FABRICS } from '../src/fabric/presets';
import { insertPoint } from '../src/pattern/editEdges';
import { edgePath, joinMarks, markLines, mirrorMarks, sewnLength, splitMarks } from '../src/pattern/marks';
import { foldPleats, pleatFolds } from '../src/pattern/pleats';
import { buildGarmentMesh, samplePanelOutline } from '../src/pattern/triangulate';
import { parseProjectJson, serializeProject } from '../src/project/storage';
import { buildCollisionMesh } from '../src/sim/clothCollision';
import type { GarmentMeshData, PatternPanel, Pleat, Seam } from '../src/types';

/** Around (0, 0), counter-clockwise from the bottom left; edge 2 is the top, which runs from right to left. */
function rectangle(width: number, height: number, id = 'a'): PatternPanel {
  const [x, y] = [width / 2, height / 2];
  return {
    id,
    name: id,
    points: [{ x: -x, y: -y }, { x, y: -y }, { x, y }, { x: -x, y }],
    fabricId: DEFAULT_FABRICS[0]!.id,
    canvasOffset: { x: 0, y: 0 },
    placement: { zone: 'front', position: { x: 0, y: 0, z: 0.3 }, rotationY: 0, curvature: 0 },
  };
}

const pleat = (depth: number, count: number, gap: number, more: Partial<Pleat> = {}): Pleat => ({ at: 0.5, depth, count, gap, ...more });

function pleated(width: number, height: number, ...pleats: Pleat[]): PatternPanel {
  const panel = rectangle(width, height);
  panel.points[2]!.edge = { pleats };
  return panel;
}

const mesh = (panels: PatternPanel[], seams: Seam[] = [], step = 2.2) => buildGarmentMesh(panels, seams, DEFAULT_FABRICS, step);
const at = (m: GarmentMeshData, v: number) => [0, 1, 2].map((k) => m.positions[v * 4 + k]!) as [number, number, number];
const gapsOf = (m: GarmentMeshData) =>
  Array.from({ length: m.numStitches }, (_, i) => {
    const [a, b] = [at(m, m.stitchesU32[i * 2]!), at(m, m.stitchesU32[i * 2 + 1]!)];
    return { across: Math.hypot(a[0] - b[0], a[1] - b[1]), apart: Math.abs(a[2] - b[2]) };
  });
const area = (m: GarmentMeshData) => m.faceArea.reduce((sum, a) => sum + a, 0) * 1e4;

/** Mesh edges that go through a triangle they do not share a corner with, not only touch its rim. */
function cuts(m: GarmentMeshData): number {
  const { edges, numEdges, weld } = buildCollisionMesh(m);
  const sub = (a: number[], b: number[]) => a.map((x, k) => x - b[k]!);
  const cross = (a: number[], b: number[]) => [0, 1, 2].map((k) => a[(k + 1) % 3]! * b[(k + 2) % 3]! - a[(k + 2) % 3]! * b[(k + 1) % 3]!);
  const dot = (a: number[], b: number[]) => a.reduce((sum, x, k) => sum + x * b[k]!, 0);
  const points = Array.from({ length: m.numVerts }, (_, v) => at(m, v));
  let count = 0;
  for (let f = 0; f < m.numFaces; f += 1) {
    const corners = [0, 1, 2].map((k) => m.facesU32[f * 4 + k]!);
    const [a, b, c] = corners.map((v) => points[v]!) as [number[], number[], number[]];
    const [acrossX, acrossY] = [0, 1].map((k) => [Math.min(a[k]!, b[k]!, c[k]!), Math.max(a[k]!, b[k]!, c[k]!)]) as [number[], number[]];
    const n = cross(sub(b, a), sub(c, a));
    for (let e = 0; e < numEdges; e += 1) {
      const [i, j] = [edges[e * 4]!, edges[e * 4 + 1]!];
      const [u, w] = [points[i]!, points[j]!];
      if (Math.max(u[0]!, w[0]!) < acrossX[0]! || Math.min(u[0]!, w[0]!) > acrossX[1]!) continue;
      if (Math.max(u[1]!, w[1]!) < acrossY[0]! || Math.min(u[1]!, w[1]!) > acrossY[1]!) continue;
      if (corners.some((v) => weld[v] === weld[i] || weld[v] === weld[j])) continue;
      const [du, dw] = [dot(n, sub(u, a)), dot(n, sub(w, a))];
      if (du * dw >= 0) continue;
      const p = u.map((x, k) => x + (du / (du - dw)) * (w[k]! - x));
      if ([[a, b], [b, c], [c, a]].every(([p1, p2]) => dot(n, cross(sub(p1!, p), sub(p2!, p))) > 1e-4 * dot(n, n))) count += 1;
    }
  }
  return count;
}

describe('pleats on an edge', () => {
  const folds = (length: number, ...pleats: Pleat[]) => {
    const path = edgePath([{ x: 0, y: 0 }, { x: length, y: 0 }], 0);
    return pleatFolds(path, { pleats }).map(({ from, to }) => [from * length, to * length].map((x) => Math.round(x * 100) / 100));
  };

  it('take twice their depth each', () => {
    const { points } = pleated(60, 40, pleat(2, 3, 5));
    expect(sewnLength(points, 2)).toBeCloseTo(60 - 12);
    expect(folds(60, pleat(2, 3, 5))).toEqual([[19, 23], [28, 32], [37, 41]]);
  });

  it('never lie on top of each other, nor stick out past the end', () => {
    expect(folds(60, pleat(3, 2, 1))).toEqual([[22.5, 28.5], [31.5, 37.5]]);
    expect(folds(60, pleat(2, 1, 2, { at: 0 }))).toEqual([[2, 6]]);
    expect(folds(60, pleat(2, 1, 2, { at: 0, flip: true }))).toEqual([[0, 4]]);
    expect(folds(60, pleat(2, 1, 2, { at: 1, flip: true }))).toEqual([[54, 58]]);
  });

  it('are left out where there is no room', () => {
    expect(folds(20, pleat(2, 50, 2))).toHaveLength(3);
    expect(folds(5, pleat(2, 1, 2))).toEqual([]);
    expect(folds(60, pleat(2, 1, 2), pleat(2, 1, 2, { at: 0.55 }))).toHaveLength(1);
  });

  it('are two folds that face apart or each other in a box pleat', () => {
    expect(folds(60, pleat(2, 1, 4, { kind: 'box' }))).toEqual([[24, 28], [32, 36]]);
    expect(folds(60, pleat(2, 1, 4, { kind: 'inverted' }))).toEqual([[26, 30], [30, 34]]);
    for (const kind of ['box', 'inverted'] as const) {
      expect(sewnLength(pleated(60, 40, pleat(2, 5, 4, { kind })).points, 2)).toBeCloseTo(20);
      expect(folds(60, pleat(2, 9, 1, { kind }))).toHaveLength(10);
      expect(folds(60, pleat(2, 1, 4, { kind }), pleat(2, 1, 2, { at: 0.6 }))).toHaveLength(2);
      const path = edgePath([{ x: 0, y: 0 }, { x: 60, y: 0 }], 0);
      const count = splitMarks({ pleats: [pleat(2, 3, 4, { kind })] }, 0.6, 60).map(({ pleats }) => pleats!.map((p) => p.count));
      expect(count).toEqual([[2], [1]]);
      expect(pleatFolds(path, mirrorMarks({ pleats: [pleat(2, 3, 4, { kind })] })).map(({ flip }) => flip).slice(0, 2)).toEqual([kind === 'box', kind !== 'box']);
    }
  });

  it('get no deeper at the other end than there is room for', () => {
    const path = edgePath([{ x: 0, y: 0 }, { x: 60, y: 0 }], 0);
    const bottoms = (p: Pleat) => pleatFolds(path, { pleats: [p] }).map(({ bottom }) => bottom);
    expect(bottoms(pleat(2, 1, 2, { bottom: 5 }))).toEqual([5]);
    expect(bottoms(pleat(2, 2, 5, { bottom: 2.5 }))).toEqual([2.5, 2.5]);
    expect(bottoms(pleat(2, 2, 5, { bottom: 9 }))).toEqual([3, 3]);
    expect(bottoms(pleat(3, 2, 5))).toEqual([3, 3]);
  });

  it('stay in place when the edge gets a point, or loses it again', () => {
    const panel = pleated(60, 40, pleat(2, 5, 4));
    const before = sewnLength(panel.points, 2);
    insertPoint({ panels: [panel], seams: [] }, panel, 2, 0.5 + 4 / 60);
    const [a, b] = [panel.points[2]!.edge!, panel.points[3]!.edge!];
    expect([a.pleats![0]!.count, b.pleats![0]!.count]).toEqual([3, 2]);
    expect(sewnLength(panel.points, 2) + sewnLength(panel.points, 3)).toBeCloseTo(before);
    const joined = joinMarks(a, 34, b, 26);
    expect(joined.pleats!.map((p) => p.count)).toEqual([3, 2]);
    expect(joined.pleats![0]!.at * 60).toBeCloseTo(22);
  });

  it('fold the other way in a mirror', () => {
    const once = mirrorMarks({ pleats: [pleat(2, 3, 2, { at: 0.2 })] });
    expect(once.pleats![0]).toMatchObject({ at: 0.8, flip: true });
    expect(mirrorMarks(once).pleats![0]).toEqual(pleat(2, 3, 2, { at: expect.closeTo(0.2) as number }));
    expect(splitMarks({ pleats: [] }, 0.5, 10)).toEqual([{ pleats: [] }, { pleats: [] }]);
  });

  it('are drawn as a fold, a line to lay it on and an arrow, and are saved', () => {
    const panel = pleated(60, 40, pleat(2, 3, 2, { flip: true, kind: undefined, bottom: 1.5 }));
    delete panel.points[2]!.edge!.pleats![0]!.kind;
    expect(markLines(panel, new Set(['pleats']))).toHaveLength(9);
    const project = { name: 'x', panels: [panel], seams: [], fabrics: DEFAULT_FABRICS, selectedPanelId: null };
    expect(parseProjectJson(serializeProject(project))!.panels[0]!.points[2]!.edge).toEqual(panel.points[2]!.edge);
  });
});

describe('a pleated piece in 3D', () => {
  const cases: Array<[string, PatternPanel]> = [
    ['one pleat', pleated(40, 30, pleat(2, 1, 2))],
    ['full pleats', pleated(60, 30, pleat(2, 9, 2))],
    ['full pleats the other way', pleated(60, 30, pleat(2, 9, 2, { flip: true }))],
    ['deep pleats', pleated(60, 30, pleat(5, 3, 6))],
    ['shallow pleats', pleated(40, 30, pleat(1, 8, 1.5))],
    ['two groups that face each other', pleated(60, 30, pleat(3, 1, 3, { at: 0.38 }), pleat(3, 1, 3, { at: 0.62, flip: true }))],
  ];

  it.each(cases)('starts folded: %s', (_, panel) => {
    for (const step of [1.5, 2.2, 3]) {
      const m = mesh([panel], [], step);
      const [width, height] = [panel.points[1]!.x * 2, panel.points[2]!.y * 2];
      expect(area(m)).toBeCloseTo(width * height, 3);
      expect(m.numStitches).toBeGreaterThan(0);
      for (const { across, apart } of gapsOf(m)) {
        expect(across).toBeLessThan(1e-6);
        expect(apart).toBeLessThan(0.0101);
      }
      const xs = Array.from({ length: m.numVerts }, (__, v) => at(m, v)[0]);
      expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(sewnLength(panel.points, 2) / 100);
      expect(Math.max(...xs) + Math.min(...xs)).toBeCloseTo(0);
      expect(cuts(m)).toBe(0);
    }
  });

  const more: Array<[string, PatternPanel, number]> = [
    ['box pleats', pleated(60, 30, pleat(2, 5, 4, { kind: 'box' })), 0],
    ['inverted box pleats', pleated(60, 30, pleat(2, 5, 4, { kind: 'inverted' })), 0],
    ['one deep box pleat', pleated(60, 30, pleat(6, 1, 12, { kind: 'box' })), 0],
    ['less deep below', pleated(60, 40, pleat(3, 5, 5, { bottom: 1.5 })), 15],
    ['deeper below', pleated(60, 40, pleat(1.5, 5, 8, { bottom: 3 })), -15],
    ['deeper below, the other way', pleated(60, 40, pleat(1.5, 5, 8, { bottom: 3, flip: true })), -15],
    ['box pleats that are less deep below', pleated(60, 40, pleat(2, 4, 5, { kind: 'box', bottom: 1 })), 16],
    ['inverted box pleats that are deeper below', pleated(60, 40, pleat(1.5, 3, 12, { kind: 'inverted', bottom: 3 })), -18],
  ];

  it.each(more)('starts folded: %s', (_, panel, wider) => {
    for (const step of [1.5, 2.2, 3]) {
      const m = mesh([panel], [], step);
      const [width, height] = [panel.points[1]!.x * 2, panel.points[2]!.y * 2];
      expect(area(m)).toBeCloseTo(width * height, 3);
      expect(Math.max(...gapsOf(m).map((g) => g.across))).toBeLessThan(1e-6);
      const widthAt = (y: number) => {
        const row = Array.from({ length: m.numVerts }, (__, v) => at(m, v)).filter((p) => Math.abs(p[1] - y / 100) < 1e-6).map((p) => p[0]);
        return (Math.max(...row) - Math.min(...row)) * 100;
      };
      const top = sewnLength(panel.points, 2);
      expect(widthAt(height / 2)).toBeCloseTo(top);
      expect(widthAt(-height / 2)).toBeCloseTo(top + wider);
      expect(cuts(m)).toBe(0);
    }
  });

  it('keeps the shape of every triangle, apart from the slope of the layers', () => {
    const m = mesh([pleated(60, 30, pleat(4, 4, 4))]);
    for (let f = 0; f < m.numFaces; f += 1) {
      const [a, b, c] = [0, 1, 2].map((k) => at(m, m.facesU32[f * 4 + k]!)) as [number[], number[], number[]];
      const flatArea = Math.abs((b[0]! - a[0]!) * (c[1]! - a[1]!) - (b[1]! - a[1]!) * (c[0]! - a[0]!)) / 2;
      expect(flatArea / m.faceArea[f]!).toBeCloseTo(1, 1);
    }
  });

  it('starts folded with a curved, slanted or partly sewn edge', () => {
    const panel = pleated(60, 40, pleat(2, 5, 2));
    Object.assign(panel.points[2]!, { outHandle: { x: -15, y: -4 } });
    Object.assign(panel.points[3]!, { inHandle: { x: 15, y: -4 }, x: -26 });
    for (const step of [2.2, 3]) {
      const m = mesh([panel], [], step);
      expect(Math.max(...gapsOf(m).map((g) => g.across))).toBeLessThan(0.006);
      expect(cuts(m)).toBe(0);
    }
  });

  it('folds pleats of opposite edges only once', () => {
    const panel = pleated(60, 40, pleat(2, 5, 4));
    panel.points[0]!.edge = { pleats: [pleat(2, 5, 4, { flip: true })] };
    const fold = foldPleats(panel);
    for (const y of [-20, -7, 0, 20]) expect(fold({ x: 30, y }).x - fold({ x: -30, y }).x).toBeCloseTo(40);
    expect(cuts(mesh([panel]))).toBe(0);
  });

  it.each([1, 2])('is sewn point to point to a band as long as the folded edge, in %i parts', (countA) => {
    const band = rectangle(24, 4, 'b');
    band.placement.position = { x: 0, y: 0.17, z: 0.3 };
    const panel = pleated(60, 30, pleat(2, 9, 2));
    if (countA === 2) insertPoint({ panels: [panel], seams: [] }, panel, 2, 0.5 + 3 / 60);
    const seams: Seam[] = [{ id: 's', panelA: 'a', edgeA: 2, countA, panelB: 'b', edgeB: 0, reversed: true }];
    const m = mesh([panel, band], seams);
    const between = gapsOf(m).filter((_, i) => m.panelIds[m.stitchesU32[i * 2]!] !== m.panelIds[m.stitchesU32[i * 2 + 1]!]);
    expect(between.length).toBeGreaterThan(9);
    expect(Math.max(...between.map((g) => g.across))).toBeLessThan(1e-6);
  });

  it('is finer at the pleats only', () => {
    const columnsOf = (panel: PatternPanel) => samplePanelOutline(panel, 2.2).pts.filter((p) => p.y === 15).map((p) => p.x).sort((a, b) => a - b);
    const xs = columnsOf(pleated(60, 30, pleat(4, 1, 4)));
    const gaps = xs.slice(1).map((x, i) => ({ at: Math.abs((x + xs[i]!) / 2), gap: x - xs[i]! }));
    for (const { at: x, gap } of gaps) expect(gap).toBeLessThan(x < 8 ? 2.01 : 2.21);
    const fine = columnsOf(pleated(60, 30, pleat(2, 1, 2)));
    expect(fine.filter((x) => Math.abs(x) < 3.9)).toHaveLength(7);
    expect(fine.length).toBeLessThan(35);
  });

  it('is creased along the whole fold if it is pressed', () => {
    const angles = (pressed?: true) => {
      const m = mesh([pleated(60, 30, pleat(2, 3, 2, { pressed }))]);
      return Array.from({ length: m.numHinges }, (_, h) => ({ rest: m.hingeRestF32[h]!, ends: [m.hingesU32[h * 4 + 2]!, m.hingesU32[h * 4 + 3]!].map((v) => at(m, v)) }));
    };
    expect(angles().every(({ rest }) => rest === 0)).toBe(true);
    const creased = angles(true).filter(({ rest }) => rest !== 0);
    const length = (sign: number) =>
      creased.filter(({ rest }) => Math.sign(rest) === sign).reduce((sum, { ends: [a, b] }) => sum + Math.abs(a![1] - b![1]), 0);
    // The outer folds are creased one way, those behind them the other way.
    expect(length(1)).toBeCloseTo(0.9);
    expect(length(-1)).toBeCloseTo(0.9);
  });

  it('puts the ends of the folds on the opposite edge without moving its corners', () => {
    const { pts, pleatLines, edgeRanges } = samplePanelOutline(pleated(60, 30, pleat(2, 9, 2)), 3);
    expect(pleatLines.filter(({ kind }) => kind === 'fold')).toHaveLength(18);
    for (const { locals } of pleatLines) expect(pts[locals.at(-1)!]!.x).toBeCloseTo(pts[locals[0]!]!.x);
    expect(edgeRanges.map((r) => pts[r.start])).toEqual([[-30, -15], [30, -15], [30, 15], [-30, 15]].map(([x, y]) => ({ x, y })));
  });
});

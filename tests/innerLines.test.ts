import { describe, expect, it } from 'vitest';
import { DEFAULT_FABRICS } from '../src/fabric/presets';
import { allEdges, allPoints, edgeEnd, placeOf } from '../src/pattern/innerLines';
import { syncTwin } from '../src/pattern/mirrorLink';
import { placeOnLines } from '../src/pattern/patch';
import { exportPanelsToSvg, importSvgToPanels } from '../src/pattern/svgIO';
import { buildGarmentMesh, samplePanelOutline } from '../src/pattern/triangulate';
import { bodyPiece, recenterPanel } from '../src/pattern/turn';
import { parseProjectJson, serializeProject } from '../src/project/storage';
import type { InnerLine, PatternPanel, Seam, Vec2 } from '../src/types';

const STEPS = [1.8, 2.2, 3];

/** 40 x 50 cm, counter-clockwise from the bottom left. */
function rectangle(...lines: InnerLine[]): PatternPanel {
  return {
    id: 'a',
    name: 'a',
    points: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 50 }, { x: 0, y: 50 }],
    lines,
    fabricId: DEFAULT_FABRICS[0]!.id,
    canvasOffset: { x: 0, y: 0 },
    placement: { zone: 'front', position: { x: 0, y: 0, z: 0.3 }, rotationY: 0, curvature: 0 },
  };
}

const line = (...xy: [number, number][]): InnerLine => ({ points: xy.map(([x, y]) => ({ x, y })) });
const POCKET = line([10, 35], [10, 20], [24, 20], [24, 35]);
const length = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);

describe('numbers of points and edges', () => {
  const panel = rectangle(line([5, 5], [9, 5]), { ...line([10, 10], [20, 10], [15, 20]), closed: true });

  it('run on from the outline, and an open end has no edge', () => {
    expect(allPoints(panel)).toHaveLength(9);
    expect(allEdges(panel)).toEqual([0, 1, 2, 3, 4, 6, 7, 8]);
    expect([3, 4, 5, 8].map((edge) => edgeEnd(panel, edge))).toEqual([0, 5, null, 6]);
    expect(placeOf(panel, 7)).toMatchObject({ index: 1, start: 6, line: panel.lines![1] });
    expect(placeOf(panel, 9)).toBeNull();
  });
});

describe('mesh of a piece with inner lines', () => {
  it.each<[string, InnerLine]>([
    ['pocket', POCKET],
    ['slanted line', line([6, 7], [33, 41])],
    ['line 1 cm from an edge', line([1, 10], [1, 40])],
    ['line from edge to edge', line([0, 31], [40, 27])],
    ['line that sticks out', line([20, 25], [60, 33])],
    ['line on top of an edge', line([0, 10], [0, 30])],
    ['curve', { points: [{ x: 8, y: 20, outHandle: { x: 5, y: 15 } }, { x: 32, y: 20, inHandle: { x: -5, y: 15 } }] }],
  ])('has triangle edges all along a %s and keeps its size', (_, inner) => {
    for (const step of STEPS) {
      const panel = rectangle(inner);
      const mesh = buildGarmentMesh([panel], [], DEFAULT_FABRICS, step);
      expect(mesh.faceArea.reduce((a, b) => a + b, 0) * 1e4).toBeCloseTo(2000, 1);
      const { edgeRanges } = samplePanelOutline(panel, step);
      const joined = (a: number, b: number) =>
        mesh.neighbors.subarray(mesh.rowPtr[a]!, mesh.rowPtr[a + 1]!).includes(b);
      for (const { sewn } of edgeRanges.slice(4)) {
        for (let k = 1; k < sewn!.length; k += 1) expect(joined(sewn![k - 1]!.local, sewn![k]!.local)).toBe(true);
      }
      // No slivers, which would make the cloth stiff or unstable.
      const shortest = Math.min(...mesh.faceArea) * 1e4;
      expect(shortest).toBeGreaterThan(0.02 * step * step);
    }
  });

  it('is the same as without a line where the line is far away', () => {
    const plain = rectangle();
    delete plain.lines;
    expect(samplePanelOutline(rectangle(POCKET), 2.2).pts).toEqual(samplePanelOutline(plain, 2.2).pts);
  });

  it('sews a pocket on along three edges of a line', () => {
    const pocket: PatternPanel = { ...rectangle(), id: 'p', points: [...POCKET.points] };
    delete pocket.lines;
    const seams = [0, 1, 2].map((i): Seam => ({ id: `${i}`, panelA: 'a', edgeA: 4 + i, panelB: 'p', edgeB: i, reversed: false }));
    for (const step of STEPS) {
      const mesh = buildGarmentMesh([rectangle(POCKET), pocket], seams, DEFAULT_FABRICS, step);
      const at = (v: number) => ({ x: mesh.positions[v * 4]! * 100, y: mesh.positions[v * 4 + 1]! * 100 });
      expect(mesh.numStitches).toBe(2 * Math.ceil(15 / step) + Math.ceil(14 / step) + 1);
      for (let s = 0; s < mesh.numStitches; s += 1) {
        const [a, b] = [at(mesh.stitchesU32[s * 2]!), at(mesh.stitchesU32[s * 2 + 1]!)];
        expect(length(a, b)).toBeLessThan(0.01);
      }
    }
  });
});

describe('a piece sewn onto a line', () => {
  const sew = (edgeA: number, panelB: string, edgeB: number, reversed = false): Seam =>
    ({ id: `${edgeA}`, panelA: 'a', edgeA, panelB, edgeB, reversed });
  const base = () => ({ ...rectangle(POCKET), placement: { ...rectangle().placement, curvature: 0.16, turn: 0.2, shift: { x: -20, y: 3 } } });
  // The same pocket, but drawn elsewhere and upside down.
  const pocket = (): PatternPanel => ({ ...rectangle(), id: 'p', lines: undefined, points: POCKET.points.map(({ x, y }) => ({ x: 50 - x, y: 60 - y })) });

  it.each([[[0]], [[0, 1, 2]]])('starts on top of it when edges %j are sewn', (edges) => {
    const seams = edges.map((i) => sew(4 + i, 'p', i));
    // The pocket comes first in the list, and still ends up on the outside.
    const panels = placeOnLines([pocket(), base()], seams, 'p');
    expect(panels.map((p) => p.id)).toEqual(['a', 'p']);
    const { positions, stitchesU32, numStitches } = buildGarmentMesh(panels, seams, DEFAULT_FABRICS, 2.2);
    for (let s = 0; s < numStitches; s += 1) {
      const [a, b] = [stitchesU32[s * 2]! * 4, stitchesU32[s * 2 + 1]! * 4];
      expect(Math.hypot(...[0, 1, 2].map((k) => positions[a + k]! - positions[b + k]!)) * 100).toBeLessThan(0.7);
      expect(positions[b + 2]!).toBeGreaterThan(positions[a + 2]!);
    }
  });

  it('stays where it is when it is also sewn to something else', () => {
    const panels = [pocket(), base(), { ...rectangle(), id: 'c' }];
    const seams = [sew(4, 'p', 0), { ...sew(0, 'p', 2), panelA: 'c' }];
    expect(placeOnLines(panels, seams, 'p')).toBe(panels);
    expect(panels[0]!.placement).toEqual(pocket().placement);
  });
});

describe('inner lines follow their piece', () => {
  it('onto the linked mirrored piece, with the same numbers', () => {
    const panel = rectangle({ points: [{ x: 5, y: 5, outHandle: { x: 1, y: 2 } }, { x: 9, y: 7 }] });
    const twin = rectangle();
    syncTwin(panel, twin);
    expect(twin.lines).toEqual([{ points: [{ x: -5, y: 5, outHandle: { x: -1, y: 2 } }, { x: -9, y: 7 }] }]);
  });

  it('stay in place on the body when the piece gets another middle', () => {
    const panel = rectangle(POCKET);
    const before = bodyPiece(panel).lines;
    recenterPanel(panel, { x: 20, y: 25 });
    expect(panel.lines![0]!.points[0]).toMatchObject({ x: -10, y: 10 });
    expect(bodyPiece(panel).lines).toEqual(before);
  });

  it('are saved, and exported without being read back as pieces', () => {
    const panel = rectangle(POCKET, { ...line([1, 1], [5, 1], [3, 5]), closed: true });
    const project = { name: 'x', panels: [panel], seams: [], fabrics: DEFAULT_FABRICS, selectedPanelId: null };
    expect(parseProjectJson(serializeProject(project))!.panels[0]!.lines).toEqual(panel.lines);
    expect(importSvgToPanels(exportPanelsToSvg([panel]))).toHaveLength(1);
  });
});

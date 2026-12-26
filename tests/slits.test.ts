import { describe, expect, it } from 'vitest';
import { DEFAULT_FABRICS } from '../src/fabric/presets';
import { openSlits, slitProblem } from '../src/pattern/cutPath';
import { cutProblem } from '../src/pattern/cutPiece';
import { edgePath } from '../src/pattern/marks';
import { closedShapes } from '../src/pattern/pressure';
import { buildGarmentMesh } from '../src/pattern/triangulate';
import { parseProjectJson, serializeProject } from '../src/project/storage';
import { buildCollisionMesh } from '../src/sim/clothCollision';
import type { GarmentMeshData, GarmentProject, InnerLine, PatternPanel, Seam, Vec2 } from '../src/types';

const slit = (...points: Vec2[]): InnerLine => ({ points, cut: 'slit' });
const at = (x: number, y: number): Vec2 => ({ x, y });
const rectangle = (id: string, ...lines: InnerLine[]): PatternPanel => ({
  id,
  name: id,
  points: [at(-20, 0), at(20, 0), at(20, 50), at(-20, 50)],
  fabricId: 'cotton-poplin',
  canvasOffset: at(0, 0),
  placement: { zone: 'front', position: { x: 0, y: 1, z: 0.2 }, rotationY: 0, curvature: 0 },
  ...(lines.length > 0 && { lines }),
});
const seam = (panelA: string, edgeA: number, panelB: string, edgeB: number): Seam => ({ id: `${panelA}${edgeA}`, panelA, edgeA, panelB, edgeB, reversed: true });
const meshOf = (panels: PatternPanel[], seams: Seam[] = [], step = 3) => buildGarmentMesh(panels, seams, DEFAULT_FABRICS, step);
const areaOf = (mesh: GarmentMeshData) => mesh.faceArea.reduce((sum, a) => sum + a, 0) * 1e4;

/** How many separate parts the faces make, and the edges with fabric on one side only. */
function fabric(mesh: GarmentMeshData) {
  const faces = Array.from({ length: mesh.numFaces }, (_, f) => [...mesh.facesU32.subarray(f * 4, f * 4 + 3)]);
  const sides = new Map<string, number>();
  const root = Array.from({ length: mesh.numVerts }, (_, v) => v);
  const find = (v: number): number => (root[v] === v ? v : find(root[v]!));
  for (const [a, b, c] of faces as [number, number, number][]) {
    root[find(a)] = find(b);
    root[find(b)] = find(c);
    for (const [u, v] of [[a, b], [b, c], [c, a]]) {
      const key = [u, v].sort((p, q) => p! - q!).join(':');
      sides.set(key, (sides.get(key) ?? 0) + 1);
    }
  }
  const spot = (v: number) => at(mesh.positions[v * 4]! * 100, mesh.positions[v * 4 + 1]! * 100);
  const free = [...sides].filter(([, n]) => n === 1).map(([key]) => key.split(':').map((v) => spot(+v)));
  return {
    parts: new Set(faces.flat().map(find)).size,
    freeLength: free.reduce((sum, [p, q]) => sum + Math.hypot(p!.x - q!.x, p!.y - q!.y), 0),
    most: Math.max(...sides.values()),
  };
}

describe('slits', () => {
  it.each([0.8, 1.7, 3, 5])('come apart along both sides and stay joined at the ends inside the piece (mesh of %s cm)', (step) => {
    for (const { line, both } of [
      { line: slit(at(3, 12), at(5, 37)), both: 2 * Math.hypot(2, 25) },
      { line: slit(at(-9, 12), at(4, 20), at(-2, 37)), both: 2 * (Math.hypot(13, 8) + Math.hypot(6, 17)) },
      { line: slit(at(2, 0), at(3, 22)), both: 2 * Math.hypot(1, 22) },
    ]) {
      const [whole, mesh] = [meshOf([rectangle('a')], [], step), meshOf([rectangle('a', line)], [], step)];
      const cloth = fabric(mesh);
      expect(cloth.parts).toBe(1);
      expect(cloth.most).toBe(2);
      expect(cloth.freeLength).toBeCloseTo(fabric(whole).freeLength + both, 2);
      expect(areaOf(mesh)).toBeCloseTo(2000, 1);
      expect(mesh.slitPairs.length).toBeGreaterThan(0);
      for (let i = 0; i < mesh.slitPairs.length; i += 2) {
        const [u, v] = mesh.slitPairs.subarray(i, i + 2) as unknown as [number, number];
        expect(mesh.positions.subarray(u * 4, u * 4 + 3)).toEqual(mesh.positions.subarray(v * 4, v * 4 + 3));
        expect(mesh.vertexMass[u]).toBeGreaterThan(0);
        expect(mesh.vertexMass[v]).toBeGreaterThan(0);
      }
    }
  });

  it('follow a curve', () => {
    const line: InnerLine = { cut: 'slit', points: [{ ...at(-8, 15), outHandle: at(0, 15) }, { ...at(8, 15), inHandle: at(0, 15) }] };
    const path = edgePath(line.points, 0);
    const extra = fabric(meshOf([rectangle('a', line)], [], 1)).freeLength - 180;
    expect(extra / 2 / path.length).toBeCloseTo(1, 2);
  });

  it('do not change the mesh of an ordinary line, and need no copies there', () => {
    const plain = meshOf([rectangle('a', { points: [at(3, 12), at(5, 37)] })]);
    expect(plain.slitPairs).toHaveLength(0);
    expect(fabric(plain).freeLength).toBeCloseTo(180, 3);
  });

  it('take the end that is close to an edge through it', () => {
    const near = fabric(meshOf([rectangle('a', slit(at(2, 0.8), at(2, 22)))]));
    expect(near.freeLength).toBeCloseTo(180 + 44, 1);
  });

  it('leave both sides sewn where they reach a seam', () => {
    const line = slit(at(2, 50), at(2, 25));
    const mesh = meshOf([rectangle('a', line), rectangle('b')], [seam('a', 2, 'b', 0)]);
    const sewn = new Set(mesh.stitchesU32);
    const top = [...mesh.slitPairs].filter((v) => Math.abs(mesh.positions[v * 4 + 1]! - 1.5) < 1e-6);
    expect(top.length).toBeGreaterThan(0);
    expect(top.every((v) => sewn.has(v))).toBe(true);
  });

  it('are not pushed open by the distance kept between layers', () => {
    const mesh = meshOf([rectangle('a', slit(at(3, 12), at(5, 37)))]);
    const { weld } = buildCollisionMesh(mesh);
    for (let i = 0; i < mesh.slitPairs.length; i += 2) expect(weld[mesh.slitPairs[i]!]).toBe(weld[mesh.slitPairs[i + 1]!]);
  });

  it('say why a line cannot be one', () => {
    const problem = (line: InnerLine, others: InnerLine[] = [], seams: Seam[] = []) => slitProblem(rectangle('a', line, ...others), seams, line);
    expect(problem(slit(at(3, 12), at(5, 37)))).toBeNull();
    expect(problem(slit(at(3, 0), at(5, 37)))).toBeNull();
    expect(problem(slit(at(-20, 12), at(20, 37)))).toBe('ends');
    expect(problem(slit(at(3, 12), at(25, 37)))).toBe('path');
    expect(problem(slit(at(3, 12), at(5, 37)), [{ points: [at(-5, 20), at(10, 22)] }])).toBe('blocked');
    expect(problem(slit(at(3, 12), at(5, 37)), [], [seam('b', 0, 'a', 4)])).toBe('sewn');
  });

  it('stay an ordinary line in the mesh when they cannot open', () => {
    const line = slit(at(3, 12), at(5, 37));
    const panels = [rectangle('a', line), rectangle('b')];
    expect(openSlits(panels[0]!, [seam('b', 0, 'a', 4)]).size).toBe(0);
    expect(meshOf(panels, [seam('b', 0, 'a', 4)]).slitPairs).toHaveLength(0);
    expect(cutProblem(rectangle('a', slit(at(-20, 12), at(20, 37))), slit(at(-20, 12), at(20, 37)))).toBeNull();
  });

  it('are kept in a saved project', () => {
    const lines: InnerLine[] = [slit(at(1, 12), at(2, 20)), { points: [at(0, 0), at(3, 0), at(3, 3)], closed: true, cut: 'slit' }];
    const project: GarmentProject = { name: 'P', panels: [rectangle('a', ...lines)], seams: [], fabrics: DEFAULT_FABRICS, selectedPanelId: null };
    const [open, closed] = parseProjectJson(serializeProject(project))!.panels[0]!.lines!;
    expect(open!.cut).toBe('slit');
    expect(closed!.cut).toBeUndefined();
  });

  it('let the air out of a closed shape', () => {
    const seams = [0, 1, 2, 3].map((edge) => ({ ...seam('a', edge, 'b', edge), reversed: false }));
    expect(closedShapes([rectangle('a'), rectangle('b')], seams)).toHaveLength(1);
    expect(closedShapes([rectangle('a', slit(at(3, 12), at(5, 37))), rectangle('b')], seams)).toHaveLength(0);
  });
});

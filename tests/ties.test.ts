import { describe, expect, it } from 'vitest';
import { DEFAULT_FABRICS } from '../src/fabric/presets';
import { closureState, CORD_KNOT_SIZE, fastenings, KNOT_SIZE, renewButtons, setAllOpen } from '../src/pattern/closures';
import { allPoints, placeOf } from '../src/pattern/innerLines';
import { innerLinePaths } from '../src/pattern/marks';
import { addTie, CORD, isCord, NEW_TIE, setCord, setTieWidth, stripOf, tieSpot } from '../src/pattern/ties';
import { fabricPieces } from '../src/pattern/fabricLayout';
import { buildGarmentMesh } from '../src/pattern/triangulate';
import { parseProjectJson, serializeProject } from '../src/project/storage';
import { tiedJacket, wrapJacket } from '../src/pattern/wrapJacket';
import { buildCollisionMesh } from '../src/sim/clothCollision';
import type { PatternPanel } from '../src/types';

const build = ({ panels, seams }: ReturnType<typeof tiedJacket>) => buildGarmentMesh(panels, seams, DEFAULT_FABRICS, 2.2);
const LEFT = 2;
const FRONT_EDGE = 5;
const KNOT = 6;

describe('a new tie', () => {
  const add = (edge: number, t = 0.5) => {
    const garment = wrapJacket(false);
    let n = 0;
    return addTie(garment, garment.panels[LEFT]!, edge, t, (prefix) => `${prefix}${n++}`)!;
  };
  const length = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

  it('is a piece of its own, sewn by its end to a line on the garment', () => {
    const { panels, seams, tie } = add(FRONT_EDGE);
    const [a, b, c] = tie.points;
    expect(length(a!, b!)).toBeCloseTo(NEW_TIE.width);
    expect(length(b!, c!)).toBeCloseTo(NEW_TIE.length);
    const seam = seams.at(-1)!;
    expect([seam.panelA, seam.edgeA, seam.panelB]).toEqual([tie.id, 0, 'Left front']);
    const front = panels.find((p) => p.id === 'Left front')!;
    expect(allPoints(front)[seam.edgeB]!.x).toBeCloseTo(-12 + NEW_TIE.inset);
    expect(tie.canvasOffset.x + Math.min(...tie.points.map((p) => p.x))).toBeGreaterThan(140 + 28);
  });

  it('starts right where it is sewn on, off the piece at a free edge and over it at a sewn one', () => {
    for (const [edge, past] of [[FRONT_EDGE, true], [1, false]] as const) {
      const { panels, seams, tie } = add(edge);
      const mesh = build({ panels, seams });
      const at = (id: string) => [...mesh.panelIds].flatMap((p, v) => (panels[p]!.id === id ? [mesh.positions[v * 4]!] : []));
      const reach = Math.min(...at(tie.id));
      if (past) expect(reach).toBeLessThan(Math.min(...at('Left front')) - 0.02);
      else expect(reach).toBeGreaterThan(Math.min(...at('Left front')) - 0.02);
      const last = mesh.numStitches - 1; // the seam of the tie comes last
      const [v, w] = [mesh.stitchesU32[last * 2]!, mesh.stitchesU32[last * 2 + 1]!];
      const gap = Math.hypot(...[0, 1, 2].map((k) => mesh.positions[v * 4 + k]! - mesh.positions[w * 4 + k]!));
      expect(gap).toBeLessThan(0.01);
    }
  });

  it('stays on the cloth beside a corner, and does not go on a cut line', () => {
    const { panels, seams } = wrapJacket(false);
    const [a, b] = tieSpot(panels[LEFT]!, seams, FRONT_EDGE, 1)!.line;
    expect(Math.min(a.y, b.y)).toBeGreaterThan(-28);
    panels[LEFT]!.lines = [{ closed: true, cut: 'hole', points: [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 5 }] }];
    expect(tieSpot(panels[LEFT]!, seams, 6, 0.5)).toBeNull();
  });

  it('uses a short line that nothing is sewn to, over its whole width', () => {
    const garment = wrapJacket(false);
    const left = garment.panels[LEFT]!;
    left.lines = [{ points: [{ x: 20, y: 0 }, { x: 20, y: 4 }] }];
    const added = addTie(garment, left, 6, 0.5, (prefix) => prefix)!;
    expect(left.lines).toHaveLength(1);
    expect(length(added.tie.points[0]!, added.tie.points[1]!)).toBeCloseTo(4);
    // A second one on the same line gets a place of its own.
    expect(tieSpot(left, added.seams, 6, 0.5)?.edge).toBeUndefined();
  });
});

describe('knots', () => {
  it('hold two ties together when tied, and let go when not', () => {
    const jacket = tiedJacket();
    expect(fastenings(jacket.panels)).toHaveLength(1);
    expect(closureState(jacket)).toBe('closed');
    const tied = build(jacket);
    setAllOpen(jacket, true);
    const open = build(jacket);
    expect(open.positions).toEqual(tied.positions);
    expect(tied.numStitches).toBe(open.numStitches + 1);
    expect(open.buttons).toHaveLength(0);
    const kinds = [...tied.buttons].filter((_, i) => i % 3 === 1).map((kind) => kind & 7);
    expect(kinds).toEqual([4, 4, KNOT]);
  });

  it('do not push the ties apart that they hold, nor a garment the end of a tie from where it is sewn on', () => {
    const jacket = tiedJacket();
    const mesh = build(jacket);
    const { weld } = buildCollisionMesh(mesh);
    const names = [...new Set(mesh.heldPairs)].map((v) => jacket.panels[mesh.panelIds[v]!]!.name);
    expect(new Set(names)).toEqual(new Set(['Tie 1', 'Tie 2']));
    for (let i = 0; i < mesh.heldPairs.length; i += 2) expect(weld[mesh.heldPairs[i]!]).toBe(weld[mesh.heldPairs[i + 1]!]);
    // Only close to those places
    expect(new Set(mesh.heldPairs).size).toBeLessThan(30);
    expect(build(wrapJacket(false)).heldPairs).toHaveLength(0);
    // The layers may touch at the knot and at both ends that are sewn on, and only there.
    const touching = new Set([...mesh.panelIds.keys()].filter((v) => weld[v]! >= 0x80000000).map((v) => jacket.panels[mesh.panelIds[v]!]!.name));
    expect(touching).toEqual(new Set(['Tie 1', 'Tie 2', 'Left front', 'Right front']));
    expect(buildCollisionMesh(build(wrapJacket(false))).weld.every((w) => w < 0x80000000)).toBe(true);
  });

  it('are saved, loaded and printed', () => {
    const jacket = tiedJacket();
    const loaded = parseProjectJson(serializeProject({ name: 'x', ...jacket, fabrics: DEFAULT_FABRICS, selectedPanelId: null }));
    expect(loaded.panels.map((p) => p.buttons)).toEqual(jacket.panels.map((p) => p.buttons));
    const tie = jacket.panels.find((p) => p.name === 'Tie 1')!;
    expect(innerLinePaths(tie)).toHaveLength(1);
  });

  it('come loose on a copy, and never pair with a buttonhole', () => {
    const { panels } = tiedJacket();
    const tie = panels.find((p) => p.name === 'Tie 1')!;
    const copy = structuredClone(tie);
    renewButtons(copy, () => 'new');
    expect(copy.buttons![0]!.hole).toBeUndefined();
    panels.find((p) => p.name === 'Tie 2')!.buttons![0]!.kind = 'hole';
    expect(fastenings(panels)).toEqual([]);
  });
});

describe('a round cord', () => {
  const tieOf = ({ panels }: ReturnType<typeof tiedJacket>, name = 'Tie 1') => panels.find((p) => p.name === name)!;
  const width = (tie: PatternPanel) => stripOf(tie)!.width;

  it('is as thick as set, with the line it is sewn to and the knots to match, and can be flat again', () => {
    const jacket = tiedJacket();
    const tie = tieOf(jacket);
    const before = structuredClone(jacket);
    const lineWidth = () => {
      const seam = jacket.seams.find((s) => s.panelA === tie.id)!;
      const [a, b] = placeOf(jacket.panels.find((p) => p.id === seam.panelB)!, seam.edgeB)!.points;
      return Math.hypot(a!.x - b!.x, a!.y - b!.y);
    };
    setCord(jacket, tie, true);
    expect(isCord(tie)).toBe(true);
    expect(width(tie)).toBeCloseTo(CORD.width);
    expect(lineWidth()).toBeCloseTo(CORD.width);
    expect(fastenings(jacket.panels).map(({ button, hole }) => [button.size, hole.size])).toEqual([[CORD_KNOT_SIZE, CORD_KNOT_SIZE]]);
    setTieWidth(jacket, tie, 1);
    expect([width(tie), lineWidth()]).toEqual([expect.closeTo(1), expect.closeTo(1)]);
    setCord(jacket, tie, false);
    const old = tieOf(before);
    tie.points.forEach((p, i) => {
      expect(p.x).toBeCloseTo(old.points[i]!.x);
      expect(p.y).toBeCloseTo(old.points[i]!.y);
    });
    expect(tie.buttons![0]!.at.x).toBeCloseTo(old.buttons![0]!.at.x);
    expect(tie.buttons![0]!.at.y).toBeCloseTo(old.buttons![0]!.at.y);
    expect(tie.buttons![0]!.size).toBe(KNOT_SIZE);
  });

  it('is drawn as a tube over its whole length, and its cloth comes last', () => {
    const jacket = tiedJacket();
    expect(build(jacket).cords).toHaveLength(0);
    expect(build(jacket).flatCorners).toBe(build(jacket).indexBuffer.length);
    const tie = tieOf(jacket);
    setCord(jacket, tie, true);
    const mesh = build(jacket);
    const cord = jacket.panels.indexOf(tie);
    const isOfCord = [...mesh.indexBuffer].map((v) => mesh.panelIds[v] === cord);
    expect(isOfCord.indexOf(true)).toBe(mesh.flatCorners);
    expect(isOfCord.lastIndexOf(false)).toBe(mesh.flatCorners - 1);
    expect(mesh.indexBuffer).toHaveLength(mesh.numFaces * 3);
    const middle = (i: number) =>
      [0, 1, 2].map((k) => (mesh.positions[mesh.cords[i]! * 4 + k]! + mesh.positions[mesh.cords[i + 1]! * 4 + k]!) / 2);
    let total = 0;
    for (let i = 0; i < mesh.cords.length; i += 9) {
      expect([...mesh.cords.subarray(i, i + 8)].every((v) => mesh.panelIds[v] === cord)).toBe(true);
      const [a, b] = [middle(i + 2), middle(i + 4)];
      total += Math.hypot(...a.map((x, k) => x - b[k]!));
    }
    expect(total).toBeCloseTo(0.3, 2);
    expect(new Float32Array(mesh.cords.buffer)[8]).toBeCloseTo(CORD.width / 200);
  });

  it('is sewn on, also where it is thinner than the mesh is fine', () => {
    const jacket = tiedJacket();
    const tie = tieOf(jacket);
    setCord(jacket, tie, true);
    // At 3 cm the ends of a line of 0.5 cm share a corner of the mesh, at 2.2 cm they do not.
    for (const [width, step] of [[CORD.min, 3], [CORD.width, 3], [CORD.width, 2.2]] as const) {
      setTieWidth(jacket, tie, width);
      const mesh = buildGarmentMesh(jacket.panels, jacket.seams, DEFAULT_FABRICS, step);
      const pairs = Array.from({ length: mesh.numStitches }, (_, i) => [0, 1].map((k) => jacket.panels[mesh.panelIds[mesh.stitchesU32[i * 2 + k]!]!]!.name));
      expect(pairs.filter(([a, b]) => a === 'Tie 1' && b === 'Left front').length).toBeGreaterThanOrEqual(2);
    }
  });

  it('loses speed on its own, and is not cut from fabric', () => {
    const jacket = tiedJacket();
    setCord(jacket, tieOf(jacket), true);
    const { velocities, panelIds } = build(jacket);
    panelIds.forEach((piece, v) => expect(velocities[v * 4 + 3]! > 0).toBe(jacket.panels[piece]!.name === 'Tie 1'));
    expect(fabricPieces(jacket).map((p) => p.name)).toEqual(jacket.panels.map((p) => p.name).filter((name) => name !== 'Tie 1'));
  });

  it('is saved, and is flat again once it has another shape', () => {
    const jacket = tiedJacket();
    setCord(jacket, tieOf(jacket), true);
    const loaded = parseProjectJson(serializeProject({ name: 'x', ...jacket, fabrics: DEFAULT_FABRICS, selectedPanelId: null }));
    expect(loaded.panels.map(isCord)).toEqual(jacket.panels.map(isCord));
    const tie = tieOf(jacket);
    tie.points.push({ x: 0, y: 0 });
    expect(isCord(tie)).toBe(false);
  });
});

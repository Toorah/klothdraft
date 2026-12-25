import { describe, expect, it } from 'vitest';
import { DEFAULT_FABRICS } from '../src/fabric/presets';
import { closureState, fastenings, renewButtons, setAllOpen } from '../src/pattern/closures';
import { allPoints } from '../src/pattern/innerLines';
import { innerLinePaths } from '../src/pattern/marks';
import { addTie, NEW_TIE, tieSpot } from '../src/pattern/ties';
import { buildGarmentMesh } from '../src/pattern/triangulate';
import { parseProjectJson, serializeProject } from '../src/project/storage';
import { tiedJacket, wrapJacket } from '../src/pattern/wrapJacket';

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
    expect(tied.numStitches).toBe(open.numStitches + 4);
    expect(open.buttons).toHaveLength(0);
    const kinds = [...tied.buttons].filter((_, i) => i % 3 === 1).map((kind) => kind & 7);
    expect(kinds).toEqual([4, 4, KNOT]);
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

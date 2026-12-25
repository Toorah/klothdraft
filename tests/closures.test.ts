import { describe, expect, it } from 'vitest';
import { DEFAULT_FABRICS } from '../src/fabric/presets';
import { buttonShape, closureState, fastenings, renewButtons, setAllOpen, sliderAt } from '../src/pattern/closures';
import { innerLinePaths } from '../src/pattern/marks';
import { syncTwin } from '../src/pattern/mirrorLink';
import { buildGarmentMesh } from '../src/pattern/triangulate';
import { recenterPanel } from '../src/pattern/turn';
import { parseProjectJson, serializeProject } from '../src/project/storage';
import { buildCollisionMesh } from '../src/sim/clothCollision';
import type { Seam } from '../src/types';
import { buttonedJacket } from '../src/pattern/wrapJacket';

const build = ({ panels, seams }: ReturnType<typeof buttonedJacket>, step = 2.2) =>
  buildGarmentMesh(panels, seams, DEFAULT_FABRICS, step);
const project = (jacket: ReturnType<typeof buttonedJacket>) => ({
  name: 'x', ...jacket, fabrics: DEFAULT_FABRICS, selectedPanelId: null,
});

describe('buttons', () => {
  it('stitch the corner under each button to that of its buttonhole', () => {
    for (const step of [1.8, 2.2, 3]) {
      const jacket = buttonedJacket();
      const mesh = build(jacket, step);
      const plain = build({ ...jacket, panels: jacket.panels.map((p) => ({ ...p, buttons: undefined })) }, step);
      expect(mesh.numStitches).toBe(plain.numStitches + 3 * 4);
      // The stitches of the buttons come last. Both ends start at the same height, the buttonhole in front.
      for (let s = plain.numStitches; s < mesh.numStitches; s += 1) {
        const [a, b] = [mesh.stitchesU32[s * 2]! * 4, mesh.stitchesU32[s * 2 + 1]! * 4];
        expect(mesh.positions[a + 1]).toBeCloseTo(mesh.positions[b + 1]!, 5);
        expect(mesh.positions[b + 2]! - mesh.positions[a + 2]!).toBeGreaterThan(0.004);
      }
      expect(Math.min(...mesh.faceArea) * 1e4).toBeGreaterThan(0.02 * step * step);
    }
  });

  it('put the piece with the buttonholes on top, whatever the order of the pieces', () => {
    const jacket = buttonedJacket();
    jacket.panels.reverse();
    const mesh = build(jacket);
    const last = mesh.numStitches - 1;
    const [button, hole] = [mesh.stitchesU32[last * 2]!, mesh.stitchesU32[last * 2 + 1]!];
    expect(mesh.positions[hole * 4 + 2]!).toBeGreaterThan(mesh.positions[button * 4 + 2]! + 0.004);
  });

  it('keep every corner where it is when they are opened, and let go', () => {
    const jacket = buttonedJacket();
    const closed = build(jacket);
    setAllOpen(jacket, true);
    const open = build(jacket);
    expect(open.positions).toEqual(closed.positions);
    expect(open.facesU32).toEqual(closed.facesU32);
    expect(open.numStitches).toBe(closed.numStitches - 3 * 4);
    expect(closed.buttons.length / 3).toBe(9); // three buttons, buttonholes and marks where the buttons are sewn on
    expect(closed.closureLines.length / 3).toBe(3);
    expect(open.closureLines.length).toBe(0);
    const corners = (mesh: typeof open) => new Set(mesh.buttons.filter((_, i) => i % 3 === 0)).size;
    expect(corners(closed)).toBe(6); // each button lies on its buttonhole
    expect(corners(open)).toBe(6);
    expect(open.buttons.length / 3).toBe(6);
    const sewn = (mesh: typeof open) => new Set(buildCollisionMesh(mesh).weld).size;
    expect(sewn(open)).toBe(sewn(closed) + 3);
  });

  it('hold nothing when they lie outside the piece or in a hole', () => {
    const jacket = buttonedJacket();
    const [first, second] = jacket.panels[1]!.buttons!;
    first!.at = { x: 60, y: 0 };
    const { x, y } = second!.at;
    jacket.panels[1]!.lines = [{
      closed: true, cut: 'hole',
      points: [{ x: x - 1, y: y - 1 }, { x: x + 1, y: y - 1 }, { x: x + 1, y: y + 1 }, { x: x - 1, y: y + 1 }],
    }];
    const mesh = build(jacket);
    expect(mesh.buttons.length / 3).toBe(6 - 2 + 1); // one pair is left, with its mark
  });

  it('come loose when the buttonhole is gone', () => {
    const { panels, seams } = buttonedJacket();
    delete panels[2]!.buttons;
    expect(fastenings(panels)).toEqual([]);
    expect(closureState({ panels, seams })).toBe('none');
  });

  it('get their own ids on a copy, paired only with buttonholes on that copy', () => {
    const { panels } = buttonedJacket();
    const cuff = structuredClone(panels[1]!);
    cuff.buttons!.push({ id: 'own', kind: 'hole', at: { x: 0, y: 0 }, size: 2 });
    cuff.buttons![0]!.hole = 'own';
    let n = 0;
    renewButtons(cuff, () => `new${n++}`);
    expect(cuff.buttons!.map((b) => [b.id, b.hole])).toEqual([['new0', 'new3'], ['new1', undefined], ['new2', undefined], ['new3', undefined]]);
  });

  it('move with the middle of the piece, but are not copied to a linked piece', () => {
    const { panels } = buttonedJacket();
    const [, right, left] = panels;
    const before = right!.buttons![0]!.at;
    recenterPanel(right!, { x: 2, y: 3 });
    expect(right!.buttons![0]!.at).toEqual({ x: before.x - 2, y: before.y - 3 });
    const own = structuredClone(left!.buttons);
    syncTwin(right!, left!);
    expect(left!.buttons).toEqual(own);
  });

  it('are drawn at true size, buttonholes across the grain unless turned', () => {
    const hole = { id: 'h', kind: 'hole' as const, at: { x: 5, y: 5 }, size: 2 };
    const ends = (along: boolean) => buttonShape(hole, Math.PI / 2, along)[0]!.points;
    expect(Math.abs(ends(false)[1]!.x - ends(false)[0]!.x)).toBeCloseTo(2);
    expect(Math.abs(ends(true)[1]!.y - ends(true)[0]!.y)).toBeCloseTo(2);
  });
});

describe('zippers', () => {
  const zipped = (zip: NonNullable<Seam['zip']>, open: boolean) => {
    const jacket = buttonedJacket();
    for (const p of jacket.panels) delete p.buttons;
    const seam = jacket.seams[0]!;
    seam.zip = zip;
    if (open) seam.open = true;
    return { jacket, seam };
  };
  const plain = build(zipped({ from: 'start', opening: 1 }, false).jacket);

  it.each(['start', 'end'] as const)('opened halfway from the %s keep the other half sewn', (from) => {
    const { jacket, seam } = zipped({ from, opening: 0.5 }, true);
    const mesh = build(jacket);
    expect(mesh.positions).toEqual(plain.positions);
    expect(sliderAt(seam)).toBe(0.5);
    const gone = plain.numStitches - mesh.numStitches;
    const all = plain.numStitches - build({ ...jacket, seams: jacket.seams.slice(1) }).numStitches;
    expect(Math.abs(gone - all / 2)).toBeLessThanOrEqual(1);
  });

  it('come apart completely when fully open, and are plain seams when closed', () => {
    const { jacket } = zipped({ from: 'end', opening: 1 }, true);
    expect(closureState(jacket)).toBe('open');
    expect(build(jacket).numStitches).toBe(build({ ...jacket, seams: jacket.seams.slice(1) }).numStitches);
    setAllOpen(jacket, false);
    expect(closureState(jacket)).toBe('closed');
    expect(build(jacket).stitchesU32).toEqual(plain.stitchesU32);
  });
});

describe('pins', () => {
  const pin = (x: number, y: number) => ({ id: `pin${x},${y}`, kind: 'pin' as const, at: { x, y }, size: 1.5 });
  const PIN = 5;

  it('hold their corner where it starts, inside a piece and on its edge', () => {
    const jacket = buttonedJacket();
    const piece = jacket.panels[0]!;
    piece.buttons = [pin(3, 4), pin(0, -28), pin(80, 0)]; // the last one is not on the cloth
    const mesh = build(jacket);
    const held = [...Array(mesh.numVerts).keys()].filter((v) => mesh.pinTargets[v * 4 + 3] === 1);
    expect(held).toHaveLength(2);
    for (const v of held) {
      expect(mesh.panelIds[v]).toBe(0);
      expect(mesh.pinTargets.slice(v * 4, v * 4 + 3)).toEqual(mesh.positions.slice(v * 4, v * 4 + 3));
    }
    const drawn = held.filter((v) => mesh.buttons.some((x, i) => i % 3 === 0 && x === v && mesh.buttons[i + 1] === PIN));
    expect(drawn).toEqual(held);
  });

  it('are not closures and are not printed', () => {
    const { panels } = buttonedJacket();
    const piece = { ...panels[0]!, buttons: [pin(3, 4)] };
    expect(closureState({ panels: [piece], seams: [] })).toBe('none');
    expect(innerLinePaths(piece)).toEqual([]);
  });

  it('are saved, and get their own ids on a copy', () => {
    const jacket = buttonedJacket();
    jacket.panels[0]!.buttons = [pin(3, 4)];
    const read = parseProjectJson(serializeProject(project(jacket)))!;
    expect(read.panels[0]!.buttons).toEqual([pin(3, 4)]);
    renewButtons(read.panels[0]!, () => 'new');
    expect(read.panels[0]!.buttons).toEqual([{ ...pin(3, 4), id: 'new' }]);
  });
});

describe('saving closures', () => {
  it('keeps buttons and zippers', () => {
    const jacket = buttonedJacket();
    jacket.seams[0]!.zip = { from: 'end', opening: 0.4 };
    setAllOpen(jacket, true);
    jacket.panels[2]!.buttons![0]!.along = true;
    const read = parseProjectJson(serializeProject(project(jacket)))!;
    expect(read.seams).toEqual(jacket.seams);
    expect(read.panels.map((p) => p.buttons)).toEqual(jacket.panels.map((p) => p.buttons));
  });

  it('leaves out what it cannot read', () => {
    const doc = JSON.parse(serializeProject(project(buttonedJacket())));
    doc.panels[1].buttons[0].size = 'big';
    doc.seams[0].zip = { from: 'middle' };
    doc.seams[0].open = true;
    const read = parseProjectJson(JSON.stringify(doc))!;
    expect(read.panels[1]!.buttons).toHaveLength(2);
    expect(read.seams[0]).not.toHaveProperty('zip');
    expect(read.seams[0]).not.toHaveProperty('open');
  });
});

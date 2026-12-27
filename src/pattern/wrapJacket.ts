// Sleeveless jackets whose fronts overlap: plain, with a belt, with buttons, and tied. Also the test case for layers of cloth.
import { addTie } from './ties';
import type { PatternPanel, Seam, Vec2 } from '../types';

type Outline = [number, number][];

const RIGHT_FRONT: Outline = [[-28, -28], [12, -28], [12, 3], [-6, 38], [-14, 36.5], [-23, 17]];
const LEFT_FRONT: Outline = [[-12, -28], [28, -28], [23, 17], [14, 36.5], [6, 38], [-12, 3]];
const BACK: Outline = [[-28, -28], [28, -28], [23, 17], [14, 36.5], [6, 38], [-6, 38], [-14, 36.5], [-23, 17]];
const BELT: Outline = [[-20.5, -2], [20.5, -2], [20.5, 2], [-20.5, 2]];

function piece(id: string, outline: Outline, back: boolean, z: number, fabricId: string, tableX: number): PatternPanel {
  return {
    id,
    name: id,
    points: outline.map(([x, y]) => ({ x, y })),
    fabricId,
    canvasOffset: { x: tableX, y: 0 },
    placement: {
      zone: back ? 'back' : 'front',
      position: { x: 0, y: 0, z: back ? -z : z },
      rotationY: back ? Math.PI : 0,
      curvature: 0.16,
    },
  };
}

function seam(panelA: string, edgeA: number, panelB: string, edgeB: number): Seam {
  return { id: `${panelA}-${edgeA}`, panelA, edgeA, panelB, edgeB, reversed: true };
}

export function wrapJacket(belt: boolean): { panels: PatternPanel[]; seams: Seam[] } {
  const panels = [
    piece('Back', BACK, true, 0.145, 'cotton-poplin', 70),
    piece('Right front', RIGHT_FRONT, false, 0.145, 'cotton-poplin', 0),
    piece('Left front', LEFT_FRONT, false, 0.145, 'silk-charmeuse', 140),
  ];
  const seams = [
    seam('Right front', 5, 'Back', 1),
    seam('Right front', 3, 'Back', 3),
    seam('Left front', 1, 'Back', 7),
    seam('Left front', 3, 'Back', 5),
  ];
  if (belt) {
    panels.push(
      piece('Belt front', BELT, false, 0.18, 'raw-indigo-denim', 0),
      piece('Belt back', BELT, true, 0.18, 'raw-indigo-denim', 70),
    );
    panels[3]!.canvasOffset.y = panels[4]!.canvasOffset.y = -50;
    seams.push(seam('Belt front', 1, 'Belt back', 3), seam('Belt front', 3, 'Belt back', 1));
  }
  return { panels, seams };
}

/** The jacket with three buttons on the right front and buttonholes above them on the left front. */
export function buttonedJacket(): ReturnType<typeof wrapJacket> {
  const jacket = wrapJacket(false);
  const [, right, left] = jacket.panels;
  const heights = [-22, -10, 0];
  right!.buttons = heights.map((y, i) => ({ id: `b${i}`, kind: 'button', at: { x: 0, y }, size: 1.5, hole: `h${i}` }));
  left!.buttons = heights.map((y, i) => ({ id: `h${i}`, kind: 'hole', at: { x: 0, y }, size: 1.8 }));
  return jacket;
}

/** The jacket tied at its right side: one tie on the edge of the left front, the other at the side seam. */
export function tiedJacket(): ReturnType<typeof wrapJacket> {
  let garment = wrapJacket(false);
  let ids = 0;
  const ties = ([['Left front', 5, 0.1], ['Right front', 5, 0.4]] as const).map(([id, edge, t]) => {
    const added = addTie(garment, garment.panels.find((p) => p.id === id)!, edge, t, (prefix) => `${prefix}-${ids++}`)!;
    garment = { panels: added.panels, seams: added.seams };
    return added.tie;
  });
  ties.forEach((tie, i) => {
    // Far enough from the end that is sewn on to go around the body without pulling the jacket along (cm)
    const knotAt = 9.5;
    const [a, b, c, d] = tie.points as [Vec2, Vec2, Vec2, Vec2];
    const along = (from: Vec2, to: Vec2): Vec2 => ({ x: from.x + (to.x - from.x) * (knotAt / 30), y: from.y + (to.y - from.y) * (knotAt / 30) });
    const [p, q] = [along(a, d), along(b, c)];
    tie.buttons = [{ id: `knot${i}`, kind: 'knot', at: { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }, size: 3 }];
  });
  ties[0]!.buttons![0]!.hole = 'knot1';
  return garment;
}

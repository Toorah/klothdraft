// A sleeveless jacket whose fronts overlap, held by a belt: the test case for layers of cloth.
import type { PatternPanel, Seam } from '../../src/types';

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

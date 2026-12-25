// Trousers for the standard female body, as a front and a back piece for each leg or as one piece for each leg.
import type { Leg } from '../../src/pattern/onLeg';
import { legPlacement } from '../../src/pattern/onLeg';
import { mirrorEdge, mirrorPoints } from '../../src/pattern/mirrorLink';
import type { PatternPanel, PatternPoint, Seam } from '../../src/types';

type Legs = Record<'left-leg' | 'right-leg', Leg>;

const FRONT: PatternPoint[] = [
  { x: 2, y: -70 }, { x: 21, y: -70 }, { x: 24, y: 0 }, { x: 20, y: 26 }, { x: 0, y: 26 },
  { x: 0, y: 8, outHandle: { x: 0, y: -6 } }, { x: -5, y: 0, inHandle: { x: 3, y: 0.5 } },
];
const BACK: PatternPoint[] = [
  { x: -23, y: -70 }, { x: 1, y: -70 }, { x: 9, y: 0, outHandle: { x: -6, y: 0.5 } }, { x: 0, y: 9, inHandle: { x: 0, y: -7 } },
  { x: -1, y: 28 }, { x: -20, y: 26 }, { x: -26, y: 0 },
];
/** The front lies to the left of the middle and the back to the right, as on the outside of the left leg. */
const WHOLE: PatternPoint[] = [
  { x: -20, y: -70 }, { x: 20, y: -70 }, { x: 33, y: 0, outHandle: { x: -6, y: 0.5 } }, { x: 24, y: 9, inHandle: { x: 0, y: -7 } },
  { x: 20, y: 28 }, { x: -20, y: 26 }, { x: -24, y: 8, outHandle: { x: 0, y: -6 } }, { x: -29, y: 0, inHandle: { x: 3, y: 0.5 } },
];

export function legPiece(id: string, points: PatternPoint[], side: 'left' | 'right'): PatternPanel {
  return {
    id,
    name: id,
    points: side === 'left' ? points : mirrorPoints(points),
    fabricId: 'cotton-poplin',
    canvasOffset: { x: 0, y: 0 },
    placement: { zone: 'front', position: { x: 0, y: 0, z: 0.22 }, rotationY: 0, curvature: 0.18 },
  };
}

/** Pieces that were just drawn, with their seams. */
export function trousers(kind: 'two' | 'one'): { panels: PatternPanel[]; seams: Seam[] } {
  const seams: Seam[] = [];
  const sew = (panelA: string, edgeA: number, panelB: string, edgeB: number) =>
    seams.push({ id: `s${seams.length}`, panelA, edgeA, panelB, edgeB, reversed: true });
  const panels: PatternPanel[] = [];
  for (const side of ['left', 'right'] as const) {
    const edge = (e: number, count: number) => (side === 'left' ? e : mirrorEdge(e, count));
    if (kind === 'two') {
      panels.push(legPiece(`front-${side}`, FRONT, side), legPiece(`back-${side}`, BACK, side));
      for (const [f, b] of [[1, 6], [2, 5], [6, 1]] as const) sew(`front-${side}`, edge(f, 7), `back-${side}`, edge(b, 7));
    } else {
      panels.push(legPiece(`leg-${side}`, WHOLE, side));
      sew(`leg-${side}`, edge(1, 8), `leg-${side}`, edge(7, 8));
    }
  }
  const across = kind === 'two' ? [['front', 4, 7], ['front', 5, 7], ['back', 2, 7], ['back', 3, 7]] as const : [['leg', 2, 8], ['leg', 3, 8], ['leg', 5, 8], ['leg', 6, 8]] as const;
  for (const [piece, e, count] of across) sew(`${piece}-left`, e, `${piece}-right`, mirrorEdge(e, count));
  return { panels, seams };
}

/** Chooses Left leg or Right leg for each piece, the front ones first. */
export function putOnLegs(garment: { panels: PatternPanel[]; seams: Seam[] }, legs: Legs): void {
  for (const panel of garment.panels) {
    const zone = panel.id.endsWith('left') ? 'left-leg' : 'right-leg';
    panel.placement = legPlacement(panel, zone, legs[zone], garment);
  }
}

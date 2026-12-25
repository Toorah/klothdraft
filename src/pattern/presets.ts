// Changed from upstream Atelier 3D: pillow, top with sleeves, shirt, skirt and trousers; the list of presets.
// Built-in 2D pattern presets for Atelier 3D.
//
// All pattern coordinates are centimetres in a y-up drafting space.  The
// bodice waist sits at y = 0, the shoulders around y = +38 and the A-line hem
// at y = -52.  Panels are authored counter-clockwise and placed around a dress
// form in 3D by triangulate.ts using PanelPlacement.

import type {
  PanelPlacement,
  PatternPanel,
  PatternPoint,
  Seam,
  Vec2,
} from '../types';
import { BUTTON_SIZE, HOLE_EXTRA } from './closures';
import type { MarkKind } from './marks';
import { mirrorEdge, mirrorPoints } from './mirrorLink';
import { armPlacement, type Arm } from './onArm';
import { legPlacement, type Leg } from './onLeg';

const DEFAULT_FABRIC_ID = 'cotton-poplin';
const DRESS_FORM_CURVATURE = 0.16;

function pt(x: number, y: number, outHandle?: Vec2, inHandle?: Vec2): PatternPoint {
  const point: PatternPoint = { x, y };
  if (outHandle) point.outHandle = outHandle;
  if (inHandle) point.inHandle = inHandle;
  return point;
}

function v(x: number, y: number): Vec2 {
  return { x, y };
}

function makePlacement(zone: 'front' | 'back', z: number, rotationY: number): PanelPlacement {
  return {
    zone,
    position: { x: 0, y: 0, z },
    rotationY,
    curvature: DRESS_FORM_CURVATURE,
  };
}

/** Front bodice outline for a women's size M (bust ~92cm, waist ~76cm). */
function frontBodicePoints(): PatternPoint[] {
  return [
    // 0/1: waist edge (left -> right)
    pt(-19, 0),
    pt(19, 0),
    // 2: right underarm
    pt(21.5, 17.5, v(0, 8.5)),
    // 3: right shoulder tip, armhole coming from the underarm
    pt(12, 37.5, undefined, v(5, -3.5)),
    // 4: right neck base on the shoulder line
    pt(6, 38, v(-1.5, -5)),
    // 5: centre-front neckline (scooped)
    pt(0, 29, v(-2.5, 0), v(2.5, 0)),
    // 6: left neck base
    pt(-6, 38, undefined, v(1.5, -5)),
    // 7: left shoulder tip, armhole going down to the left underarm
    pt(-12, 37.5, v(-5, -3.5)),
    // 8: left underarm
    pt(-21.5, 17.5, undefined, v(0, 8.5)),
  ];
}

/** Back bodice: higher, shallower neckline than the front. */
function backBodicePoints(): PatternPoint[] {
  return [
    pt(-19, 0),
    pt(19, 0),
    pt(21.5, 17.5, v(0, 8.5)),
    pt(12, 37.5, undefined, v(5, -3.5)),
    pt(6, 38, v(-1.5, -3.5)),
    pt(0, 33.5, v(-2.5, 0), v(2.5, 0)),
    pt(-6, 38, undefined, v(1.5, -3.5)),
    pt(-12, 37.5, v(-5, -3.5)),
    pt(-21.5, 17.5, undefined, v(0, 8.5)),
  ];
}

/** A-line skirt outline: waist half-width 19cm, hem half-width 32cm. */
function skirtPoints(hemHalfWidth: number): PatternPoint[] {
  return [
    // 0: hem left, 1: hem right
    pt(-hemHalfWidth, -52),
    pt(hemHalfWidth, -52),
    // 2: right waist, 3: left waist
    pt(19, 0),
    pt(-19, 0),
  ];
}

function frontBodice(): PatternPanel {
  return {
    id: 'front-bodice',
    name: 'Front Bodice',
    points: frontBodicePoints(),
    fabricId: DEFAULT_FABRIC_ID,
    canvasOffset: { x: 0, y: 0 },
    placement: makePlacement('front', 0.145, 0),
  };
}

function backBodice(): PatternPanel {
  return {
    id: 'back-bodice',
    name: 'Back Bodice',
    points: backBodicePoints(),
    fabricId: DEFAULT_FABRIC_ID,
    canvasOffset: { x: 60, y: 0 },
    placement: makePlacement('back', -0.145, Math.PI),
  };
}

function frontSkirt(): PatternPanel {
  return {
    id: 'front-skirt',
    name: 'Front A-Line Skirt',
    points: skirtPoints(32),
    fabricId: DEFAULT_FABRIC_ID,
    canvasOffset: { x: 0, y: 0 },
    placement: makePlacement('front', 0.145, 0),
  };
}

function backSkirt(): PatternPanel {
  return {
    id: 'back-skirt',
    name: 'Back A-Line Skirt',
    points: skirtPoints(33),
    fabricId: DEFAULT_FABRIC_ID,
    canvasOffset: { x: 60, y: 0 },
    placement: makePlacement('back', -0.145, Math.PI),
  };
}

/**
 * A four-panel A-line dress for a women's size-M dress form.
 *
 * Edges (indices into each panel's `points`):
 *   bodice: 0 waist, 1 right side, 2 right armhole, 3 right shoulder,
 *           4 right neckline, 5 left neckline, 6 left shoulder,
 *           7 left armhole, 8 left side
 *   skirt:  0 hem, 1 right side, 2 waist, 3 left side
 */
export function createBodiceALineDress(): { panels: PatternPanel[]; seams: Seam[] } {
  const panels = [frontBodice(), backBodice(), frontSkirt(), backSkirt()];

  const seams: Seam[] = [
    // Waist seams join bodice to skirt.  The skirt waist runs in the opposite
    // direction to the bodice waist, hence `reversed`.
    {
      id: 'seam-front-waist',
      panelA: 'front-bodice',
      edgeA: 0,
      panelB: 'front-skirt',
      edgeB: 2,
      reversed: true,
    },
    {
      id: 'seam-back-waist',
      panelA: 'back-bodice',
      edgeA: 0,
      panelB: 'back-skirt',
      edgeB: 2,
      reversed: true,
    },
    // Shoulder seams.  The back panel is rotated 180 degrees, so its local
    // left edge (6) meets the front's local right edge (3).
    {
      id: 'seam-shoulder-right',
      panelA: 'front-bodice',
      edgeA: 3,
      panelB: 'back-bodice',
      edgeB: 6,
      reversed: true,
    },
    {
      id: 'seam-shoulder-left',
      panelA: 'front-bodice',
      edgeA: 6,
      panelB: 'back-bodice',
      edgeB: 3,
      reversed: true,
    },
    // Bodice side seams (armhole to waist).
    {
      id: 'seam-bodice-side-right',
      panelA: 'front-bodice',
      edgeA: 1,
      panelB: 'back-bodice',
      edgeB: 8,
      reversed: true,
    },
    {
      id: 'seam-bodice-side-left',
      panelA: 'front-bodice',
      edgeA: 8,
      panelB: 'back-bodice',
      edgeB: 1,
      reversed: true,
    },
    // Skirt side seams (waist to hem).
    {
      id: 'seam-skirt-side-right',
      panelA: 'front-skirt',
      edgeA: 1,
      panelB: 'back-skirt',
      edgeB: 3,
      reversed: true,
    },
    {
      id: 'seam-skirt-side-left',
      panelA: 'front-skirt',
      edgeA: 3,
      panelB: 'back-skirt',
      edgeB: 1,
      reversed: true,
    },
  ];

  return { panels, seams };
}

/** A simple sleeveless top made from the bodice blocks (shoulder + side seams). */
export function createSimpleTop(): { panels: PatternPanel[]; seams: Seam[] } {
  const front: PatternPanel = {
    id: 'front-top',
    name: 'Front Top',
    points: frontBodicePoints(),
    fabricId: DEFAULT_FABRIC_ID,
    canvasOffset: { x: 0, y: 0 },
    placement: makePlacement('front', 0.145, 0),
  };

  const back: PatternPanel = {
    id: 'back-top',
    name: 'Back Top',
    points: backBodicePoints(),
    fabricId: DEFAULT_FABRIC_ID,
    canvasOffset: { x: 55, y: 0 },
    placement: makePlacement('back', -0.145, Math.PI),
  };

  const seams: Seam[] = [
    {
      id: 'seam-top-shoulder-right',
      panelA: front.id,
      edgeA: 3,
      panelB: back.id,
      edgeB: 6,
      reversed: true,
    },
    {
      id: 'seam-top-shoulder-left',
      panelA: front.id,
      edgeA: 6,
      panelB: back.id,
      edgeB: 3,
      reversed: true,
    },
    {
      id: 'seam-top-side-right',
      panelA: front.id,
      edgeA: 1,
      panelB: back.id,
      edgeB: 8,
      reversed: true,
    },
    {
      id: 'seam-top-side-left',
      panelA: front.id,
      edgeA: 8,
      panelB: back.id,
      edgeB: 1,
      reversed: true,
    },
  ];

  return { panels: [front, back], seams };
}

/** Two squares sewn together all the way round, lying on the floor beside the mannequin. */
export function createPillow(): { panels: PatternPanel[]; seams: Seam[] } {
  const side = (id: string, name: string, y: number, rotationX: number, offsetX: number): PatternPanel => ({
    id,
    name,
    points: [pt(-20, -20), pt(20, -20), pt(20, 20), pt(-20, 20)],
    fabricId: DEFAULT_FABRIC_ID,
    canvasOffset: { x: offsetX, y: 0 },
    placement: { zone: 'flat', position: { x: -0.45, y, z: -0.25 }, rotationY: 0, rotationX, curvature: 0, moved: true },
  });
  const panels = [side('pillow-top', 'Pillow Top', -0.79, -Math.PI / 2, 0), side('pillow-bottom', 'Pillow Bottom', -0.85, Math.PI / 2, 50)];
  // The bottom is turned over around the x axis, so its edges 0 and 2 trade places.
  const seams = [[0, 2], [1, 1], [2, 0], [3, 3]].map(([edgeA, edgeB]) => ({
    id: `seam-pillow-${edgeA}`,
    panelA: 'pillow-top',
    edgeA: edgeA!,
    panelB: 'pillow-bottom',
    edgeB: edgeB!,
    reversed: true,
  }));
  return { panels, seams };
}

/** The left arm of the standard female body, which the sleeves are placed around. */
export const STANDARD_ARM: Arm = [[0.1637, 0.3059, -0.0321], [0.3298, 0.1246, -0.028], [0.4454, -0.0022, 0.1142]];

/**
 * A sleeve, sewn to itself under the arm. Edges: 0 hem, 1 underarm seam, 2 cap up to the shoulder, 3 cap down from it,
 * 4 underarm seam.
 */
function sleeve(side: 'left' | 'right', length: number, hemHalfWidth: number, tableX: number): PatternPanel {
  const panel: PatternPanel = {
    id: `${side}-sleeve`,
    name: side === 'left' ? 'Left Sleeve' : 'Right Sleeve',
    points: [
      pt(-hemHalfWidth, 10 - length),
      pt(hemHalfWidth, 10 - length),
      pt(16, 0, v(-6, 1)),
      pt(0, 10, v(-7, 0), v(7, 0)),
      pt(-16, 0, undefined, v(6, 1)),
    ],
    fabricId: DEFAULT_FABRIC_ID,
    canvasOffset: { x: tableX, y: 20 },
    placement: makePlacement('front', 0, 0),
  };
  const arm = STANDARD_ARM.map(([x, y, z]) => [side === 'left' ? x : -x, y, z]) as unknown as Arm;
  panel.placement = armPlacement(panel, `${side}-arm`, arm);
  return panel;
}

/** Joins edge `edgeA` of one piece to `edgeB` of another that runs the other way, as edges side by side on a body do. */
function sew(panelA: string, edgeA: number, panelB: string, edgeB: number): Seam {
  return { id: `seam-${panelA}-${edgeA}`, panelA, edgeA, panelB, edgeB, reversed: true };
}

/** The back of a garment with sleeves, for a bust of 88 cm with 10 cm of ease. Edges are numbered as in the dress. */
function sleevedBack(tableX: number): PatternPanel {
  return {
    id: 'back',
    name: 'Back',
    points: [
      pt(-25.5, -15),
      pt(25.5, -15),
      pt(24.5, 20, v(-5, 0.5)),
      pt(18, 36, undefined, v(-1.5, -8)),
      pt(8, 39.5, v(-2, -2)),
      pt(0, 37, v(-4, 0), v(4, 0)),
      pt(-8, 39.5, undefined, v(2, -2)),
      pt(-18, 36, v(1.5, -8)),
      pt(-24.5, 20, undefined, v(5, 0.5)),
    ],
    fabricId: DEFAULT_FABRIC_ID,
    canvasOffset: { x: tableX, y: 0 },
    placement: makePlacement('back', -0.145, Math.PI),
  };
}

/** A top with long sleeves. Each sleeve is one piece that is sewn to itself and placed around an arm. */
export function createSleevedTop(): { panels: PatternPanel[]; seams: Seam[] } {
  const back = sleevedBack(60);
  const front: PatternPanel = {
    ...back,
    id: 'front',
    name: 'Front',
    points: back.points.map((p, i) => {
      if (i === 4) return { ...p, outHandle: v(-1, -5) };
      if (i === 5) return { ...p, y: 31 };
      return i === 6 ? { ...p, inHandle: v(1, -5) } : p;
    }),
    canvasOffset: { x: 0, y: 0 },
    placement: makePlacement('front', 0.145, 0),
  };
  return {
    panels: [front, back, sleeve('left', 51, 11, 115), sleeve('right', 51, 11, -55)],
    seams: [
      sew('front', 1, 'back', 8),
      sew('front', 8, 'back', 1),
      sew('front', 3, 'back', 6),
      sew('front', 6, 'back', 3),
      sew('left-sleeve', 1, 'left-sleeve', 4),
      sew('left-sleeve', 2, 'back', 7),
      sew('left-sleeve', 3, 'front', 2),
      sew('right-sleeve', 1, 'right-sleeve', 4),
      sew('right-sleeve', 2, 'front', 7),
      sew('right-sleeve', 3, 'back', 2),
    ],
  };
}

/** A shirt with short sleeves. Its fronts overlap at the centre, where the right one buttons over the left one. */
export function createButtonShirt(): { panels: PatternPanel[]; seams: Seam[] } {
  /** How far each front reaches past the centre. */
  const overlap = 2;
  const buttonHeights = [30.5, 22, 13.5, 5, -3.5];
  const left: PatternPanel = {
    id: 'left-front',
    name: 'Left Front',
    // Edges: 0 hem, 1 side, 2 armhole, 3 shoulder, 4 neckline, 5 front edge.
    points: [
      pt(-overlap, -15),
      pt(25.5, -15),
      pt(24.5, 20, v(-5, 0.5)),
      pt(18, 36, undefined, v(-1.5, -8)),
      pt(8, 39.5, v(-1, -5)),
      pt(-overlap, 32, undefined, v(5, 0)),
    ],
    buttons: buttonHeights.map((y, i) => ({ id: `button-${i}`, kind: 'button', at: pt(0, y), size: BUTTON_SIZE, hole: `hole-${i}` })),
    fabricId: DEFAULT_FABRIC_ID,
    canvasOffset: { x: 14, y: 0 },
    placement: makePlacement('front', 0.145, 0),
  };
  const right: PatternPanel = {
    ...left,
    id: 'right-front',
    name: 'Right Front',
    // Edges: 0 hem, 1 front edge, 2 neckline, 3 shoulder, 4 armhole, 5 side.
    points: [
      pt(-25.5, -15),
      pt(overlap, -15),
      pt(overlap, 32, v(-5, 0)),
      pt(-8, 39.5, undefined, v(1, -5)),
      pt(-18, 36, v(1.5, -8)),
      pt(-24.5, 20, undefined, v(5, 0.5)),
    ],
    buttons: buttonHeights.map((y, i) => ({ id: `hole-${i}`, kind: 'hole', at: pt(0, y), size: BUTTON_SIZE + HOLE_EXTRA })),
    canvasOffset: { x: 0, y: 0 },
  };
  return {
    panels: [left, right, sleevedBack(80), sleeve('left', 26, 15, 135), sleeve('right', 26, 15, -55)],
    seams: [
      sew('left-front', 1, 'back', 8),
      sew('left-front', 3, 'back', 6),
      sew('right-front', 5, 'back', 1),
      sew('right-front', 3, 'back', 3),
      sew('left-sleeve', 1, 'left-sleeve', 4),
      sew('left-sleeve', 2, 'back', 7),
      sew('left-sleeve', 3, 'left-front', 2),
      sew('right-sleeve', 1, 'right-sleeve', 4),
      sew('right-sleeve', 2, 'right-front', 4),
      sew('right-sleeve', 3, 'back', 2),
    ],
  };
}

/** A skirt for a waist of 68 cm and hips of 96 cm, with two darts in each piece and a zipper in the left side. */
export function createDartedSkirt(): { panels: PatternPanel[]; seams: Seam[] } {
  const skirt = (id: string, name: string, dartLength: number, tableX: number, placement: PanelPlacement): PatternPanel => {
    const dart = (at: number) => ({ at, width: 3, tip: v(0, -dartLength) });
    const waist = pt(20.5, 6);
    waist.edge = { darts: [dart(0.28), dart(0.72)] };
    return {
      id,
      name,
      // Edges: 0 hem, 1 side below the hip, 2 side above it, 3 waist, 4 and 5 the other side.
      points: [
        pt(-28, -50),
        pt(28, -50),
        pt(25, -14, v(0, 6)),
        { ...waist, inHandle: v(1.5, -8) },
        pt(-20.5, 6, v(-1.5, -8)),
        pt(-25, -14, undefined, v(0, 6)),
      ],
      fabricId: DEFAULT_FABRIC_ID,
      canvasOffset: { x: tableX, y: 0 },
      placement,
    };
  };
  return {
    panels: [
      skirt('front-skirt', 'Skirt Front', 9, 0, makePlacement('front', 0.145, 0)),
      skirt('back-skirt', 'Skirt Back', 12, 65, makePlacement('back', -0.145, Math.PI)),
    ],
    seams: [
      sew('front-skirt', 1, 'back-skirt', 5),
      { ...sew('front-skirt', 2, 'back-skirt', 4), zip: { from: 'end', opening: 1 } },
      sew('front-skirt', 4, 'back-skirt', 2),
      sew('front-skirt', 5, 'back-skirt', 1),
    ],
  };
}

/** The left leg of the standard female body, which the trousers are placed on. */
export const STANDARD_LEG: Leg = [[0.1055, -0.2646, -0.0281], [0.1337, -0.5582, -0.005], [0.1634, -0.9591, -0.0227]];

/** Trousers for a waist of 68 cm and hips of 96 cm, with a front and a back piece for each leg. The right leg mirrors the left one. */
export function createTrousers(): { panels: PatternPanel[]; seams: Seam[] } {
  const waist = (x: number, y: number, dartLength: number, inHandle: Vec2): PatternPoint => ({
    ...pt(x, y, undefined, inHandle),
    edge: { darts: [{ at: 0.5, width: 3, tip: v(0, -dartLength) }] },
  });
  // Edges of the left front: 0 hem, 1 and 2 outside of the leg, 3 waist, 4 crotch curve, 5 inside of the leg.
  const front = [
    pt(-11, -66),
    pt(11, -66),
    pt(16.5, 8, v(0, 6)),
    waist(11.5, 33, 9, v(1.5, -8)),
    pt(-9, 33, v(0, -18)),
    pt(-15, 0, undefined, v(5, 1)),
  ];
  // Edges of the left back: 0 hem, 1 inside of the leg, 2 crotch curve, 3 waist, 4 and 5 outside of the leg.
  const back = [
    pt(-11, -66),
    pt(11, -66),
    pt(18, 0, v(-6, 1)),
    waist(9, 35, 12, v(1, -18)),
    pt(-11.5, 33, v(-1.5, -8)),
    pt(-16.5, 8, undefined, v(0, 6)),
  ];
  const piece = (id: string, name: string, points: PatternPoint[], tableX: number): PatternPanel => ({
    id,
    name,
    points,
    fabricId: DEFAULT_FABRIC_ID,
    canvasOffset: { x: tableX, y: 0 },
    placement: makePlacement('front', 0, 0),
  });
  const panels = [
    piece('front-left', 'Front Left', front, 0),
    piece('back-left', 'Back Left', back, 45),
    piece('front-right', 'Front Right', mirrorPoints(front), -45),
    piece('back-right', 'Back Right', mirrorPoints(back), 90),
  ];
  const mirrored = (edge: number) => mirrorEdge(edge, front.length);
  const seams = [[1, 5], [2, 4], [5, 1]].flatMap(([f, b]) => [
    sew('front-left', f!, 'back-left', b!),
    sew('front-right', mirrored(f!), 'back-right', mirrored(b!)),
  ]);
  seams.push(sew('front-left', 4, 'front-right', mirrored(4)), sew('back-left', 2, 'back-right', mirrored(2)));
  // In this order, because a back piece goes behind the leg once the front piece is there.
  for (const panel of panels) {
    const side = panel.id.endsWith('left') ? 1 : -1;
    const leg = STANDARD_LEG.map(([x, y, z]) => [side * x, y, z]) as unknown as Leg;
    panel.placement = legPlacement(panel, side > 0 ? 'left-leg' : 'right-leg', leg, { panels, seams });
  }
  return { panels, seams };
}

export interface Preset {
  /** Also the name of its 3D picture, public/presets/<id>.webp, which scripts/preset_pictures.mjs makes. */
  id: string;
  name: string;
  create(): { panels: PatternPanel[]; seams: Seam[] };
  /** Pressure inside closed shapes, in pascals. */
  pressure?: number;
  /** Start without the mannequin, for things that are not worn. */
  hideBody?: boolean;
  /** Marks to switch on when it is opened, because they are what it shows. */
  marks?: readonly MarkKind[];
}

/** The presets of the library, in the order it shows them. A first visit opens the first one. */
export const PRESETS: readonly Preset[] = [
  { id: 'dress', name: 'Bodice + A-Line Dress', create: createBodiceALineDress },
  { id: 'top', name: 'Classic Top', create: createSimpleTop },
  { id: 'sleeved-top', name: 'Long-Sleeved Top', create: createSleevedTop },
  { id: 'shirt', name: 'Shirt with Buttons', create: createButtonShirt },
  { id: 'skirt', name: 'Skirt with Zipper and Darts', create: createDartedSkirt, marks: ['darts'] },
  { id: 'trousers', name: 'Trousers', create: createTrousers, marks: ['darts'] },
  { id: 'pillow', name: 'Pillow', create: createPillow, pressure: 10, hideBody: true },
];

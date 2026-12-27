// Linked mirrored pieces: two panels whose outlines are kept as left/right reflections of each other.
// The link is mutual (each panel names the other in `mirrorId`), so a copy or a leftover id never counts as linked.
// Only the shape is linked, with its inner lines, darts, pleats, notches, seam allowance and grain direction: seams, buttons, fabric, placement and how far it is turned belong to each piece.
import { flipPoints, mapLines, setLines } from './innerLines';
import { grainOf, mirrorMarks, setGrain } from './marks';
import type { PanelPlacement, PlacementZone, PatternPanel, PatternPoint } from '../types';
import { bodyOutline, turnPoints } from './turn';

export function findTwin(panels: PatternPanel[], panel: PatternPanel | undefined): PatternPanel | undefined {
  if (!panel?.mirrorId) return undefined;
  return panels.find((p) => p.id === panel.mirrorId && p.mirrorId === panel.id);
}

/** Reflect an outline across x = axisX. The point order is reversed to keep it counter-clockwise. */
export function mirrorPoints(points: PatternPoint[], axisX = 0): PatternPoint[] {
  return points
    .map((source, i) => {
      const point: PatternPoint = { x: 2 * axisX - source.x, y: source.y };
      if (source.inHandle) point.outHandle = { x: -source.inHandle.x, y: source.inHandle.y };
      if (source.outHandle) point.inHandle = { x: -source.outHandle.x, y: source.outHandle.y };
      if (source.handleType) point.handleType = source.handleType;
      // The edge that ended at this point starts here once the order is reversed.
      const edge = points[(i + points.length - 1) % points.length]!.edge;
      if (edge) point.edge = mirrorMarks(edge);
      return point;
    })
    .reverse();
}

/** The number an edge gets when its piece, with `count` outline points, is mirrored (its own inverse). */
export function mirrorEdge(edge: number, count: number): number {
  if (edge >= count) return edge; // inner lines keep their direction
  return (((count - 2 - edge) % count) + count) % count;
}

const OPPOSITE: Partial<Record<PlacementZone, PlacementZone>> = {
  left: 'right',
  right: 'left',
  'left-arm': 'right-arm',
  'right-arm': 'left-arm',
  'left-leg': 'right-leg',
  'right-leg': 'left-leg',
};

/** Reflect a 3D placement across the body's centre plane. */
export function mirrorPlacement(placement: PanelPlacement): PanelPlacement {
  const { zone, position, turn, shift, home } = placement;
  const mirrored: PanelPlacement = {
    ...placement,
    zone: OPPOSITE[zone] ?? zone,
    position: { ...position, x: -position.x },
    rotationY: -placement.rotationY,
    rotationZ: -(placement.rotationZ ?? 0),
  };
  if (placement.bends) mirrored.bends = placement.bends.map((b) => ({ ...b, down: { ...b.down, x: -b.down.x } }));
  if (home) {
    const { position: at, rotationY, rotationZ = 0 } = home;
    mirrored.home = { ...home, position: { ...at, x: -at.x }, rotationY: -rotationY, rotationZ: -rotationZ };
  }
  if (turn) mirrored.turn = -turn;
  if (shift) mirrored.shift = { x: -shift.x, y: shift.y };
  return mirrored;
}

/**
 * Give a new `twin` the mirrored 3D placement of `panel`. A front or back piece sitting on the centre
 * line, not on a leg, is first moved aside, because its twin would otherwise start in exactly the same place.
 */
export function placeTwin(panel: PatternPanel, twin: PatternPanel): void {
  const { placement } = panel;
  const xs = bodyOutline(panel).map((p) => p.x * 0.01);
  const facing = Math.cos(placement.rotationY);
  if (!OPPOSITE[placement.zone] && Math.abs(facing) > 0.5 && Math.abs(placement.position.x) < (Math.max(...xs) - Math.min(...xs)) / 2) {
    // The piece's right-hand edge ends up 1 cm from the centre line, as in the 2D layout.
    const x = -Math.sign(facing) * (Math.max(...xs) + 0.01);
    panel.placement = { ...placement, position: { ...placement.position, x } };
    if (placement.home) panel.placement.home = { ...placement.home, position: { ...placement.home.position, x } };
  }
  twin.placement = mirrorPlacement(panel.placement);
}

/** Copy the mirrored outline of `panel` onto its twin. */
export function syncTwin(panel: PatternPanel, twin: PatternPanel): void {
  twin.points = mirrorPoints(panel.points);
  if (panel.mirrorTurn) twin.points = turnPoints(twin.points, panel.mirrorTurn);
  setLines(twin, mapLines(panel.lines, (points) => turnPoints(flipPoints(points), panel.mirrorTurn ?? 0)));
  setGrain(twin, Math.PI - grainOf(panel) + (panel.mirrorTurn ?? 0));
  if (panel.pinnedEdges) {
    twin.pinnedEdges = panel.pinnedEdges.map((edge) => mirrorEdge(edge, panel.points.length));
  } else {
    delete twin.pinnedEdges;
  }
}

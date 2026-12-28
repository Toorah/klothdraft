// Auto arrange: puts every piece back to its place on the body, whatever was moved by hand in 3D.
import { aroundLimb, handOf, outlinePoints, reachTo, type Arm } from './onArm';
import { crotchLevel, keepLegsApart, legDepth, trouserLeg, type Leg } from './onLeg';
import { hasFlag } from './layers';
import { findTwin, placeTwin } from './mirrorLink';
import { placeOnLines } from './patch';
import { edgeRun, pathOf } from './seamRuns';
import { tubeRadius, wrapOf } from './triangulate';
import { bodyPiece } from './turn';
import type { GarmentProject, PanelPlacement, PatternPanel, PlacementZone, Seam } from '../types';

export interface Limbs {
  arms: Record<'left-arm' | 'right-arm', Arm>;
  legs: Record<'left-leg' | 'right-leg', Leg>;
}

/** Pieces that lie in one place, such as the halves of a cut piece, or a tie and the piece it was sewn to. They stay together. */
type Unit = PatternPanel[];

const zoneOf = (unit: Unit): PlacementZone => unit[0]!.placement.zone;
const onLimb = (zone: PlacementZone): boolean => /-(arm|leg)$/.test(zone);
const isArm = (zone: PlacementZone): zone is 'left-arm' | 'right-arm' => zone.endsWith('-arm');
/** Which way a piece faces: 1 is to the front, -1 to the back. */
const facing = ({ rotationY }: PanelPlacement): number => (Math.cos(rotationY) < 0 ? -1 : 1);

function unitsOf(panels: PatternPanel[]): Unit[] {
  const units = new Map<string, Unit>();
  for (const panel of panels) {
    const { zone, position: { x, y, z }, rotationX = 0, rotationY, rotationZ = 0 } = panel.placement;
    const where = [zone, x, y, z, rotationX, rotationY, rotationZ].join();
    units.set(where, [...(units.get(where) ?? []), panel]);
  }
  return [...units.values()];
}

function heightOf(unit: Unit): number {
  const ys = unit.flatMap(outlinePoints).map((p) => p.y);
  return Math.max(...ys) - Math.min(...ys);
}

/** How much higher (m) edges of `other` are in its piece than the edges of `unit` sewn to them; undefined if none are. */
function seamOffset(unit: Unit, other: Unit, seams: Seam[]): number | undefined {
  const middle = (piece: PatternPanel, edge: number, count?: number): number => {
    const onBody = bodyPiece(piece);
    const ys = edgeRun(onBody, edge, count).flatMap((e) => pathOf(onBody, e).points).map((p) => p.y);
    return ((Math.min(...ys) + Math.max(...ys)) / 2) * 0.01;
  };
  const offsets = seams.flatMap(({ panelA, edgeA, countA, panelB, edgeB, countB }) => {
    for (const [here, edge, count, there, otherEdge, otherCount] of [
      [panelA, edgeA, countA, panelB, edgeB, countB],
      [panelB, edgeB, countB, panelA, edgeA, countA],
    ] as const) {
      const [piece, base] = [unit.find((p) => p.id === here), other.find((p) => p.id === there)];
      if (piece && base) return [middle(base, otherEdge, otherCount) - middle(piece, edge, count)];
    }
    return [];
  }).filter(Number.isFinite);
  return offsets.length > 0 ? offsets.reduce((sum, o) => sum + o, 0) / offsets.length : undefined;
}

/**
 * Puts the pieces of one arm or leg on it: the one that is sewn to the rest of the garment, or else the longest one,
 * as Place on body does, and those sewn to it, such as a cuff, where their seam is.
 */
function arrangeLimb(units: Unit[], all: PatternPanel[], seams: Seam[], limbs: Limbs): void {
  const zone = zoneOf(units[0]!);
  const ids = new Set(units.flat().map((p) => p.id));
  const pieces = new Set(all.map((p) => p.id));
  const sewnOn = (unit: Unit) =>
    unit.some(({ id }) =>
      seams.some(({ panelA, panelB }) => {
        const other = panelA === id ? panelB : panelB === id ? panelA : undefined;
        return other !== undefined && pieces.has(other) && !ids.has(other);
      }),
    );
  const waiting = units
    .map((unit) => ({ unit, sewn: Number(sewnOn(unit)), height: heightOf(unit) }))
    .sort((a, b) => b.sewn - a.sewn || b.height - a.height)
    .map(({ unit }) => unit);
  const placed: Array<{ unit: Unit; level: number }> = [];
  while (waiting.length > 0) {
    let level: number | undefined;
    const next = waiting.findIndex((unit) =>
      placed.some((other) => {
        const offset = seamOffset(unit, other.unit, seams);
        if (offset !== undefined) level = other.level - offset;
        return offset !== undefined;
      }),
    );
    const [unit] = waiting.splice(Math.max(0, next), 1);
    placed.push({ unit: unit!, level: putOnLimb(unit!, zone, seams, limbs, level) });
  }
}

/** Puts pieces that lie in one place on a limb, with `level` (m) at its first joint if given. Returns the level. */
function putOnLimb(unit: Unit, zone: PlacementZone, seams: Seam[], { arms, legs }: Limbs, sewnAt?: number): number {
  // Half of a cut piece goes where the whole one would.
  const whole = unit.map((p) => p.placement.wrap).find((wrap) => wrap?.whole);
  const lead = unit.reduce((a, b) => (heightOf([b]) > heightOf([a]) ? b : a));
  const top = whole?.top ?? Math.max(...outlinePoints(lead).map((p) => p.y)) * 0.01;
  const arm = isArm(zone);
  const leg = arm ? undefined : legs[zone as keyof typeof legs];
  const level = sewnAt ?? (leg ? crotchLevel(whole ? unit : [lead], leg) : top);

  if (leg && !lead.placement.bends) {
    const front = facing(lead.placement);
    for (const panel of unit) {
      panel.placement = {
        ...panel.placement,
        position: { x: 0, y: trouserLeg(leg)[0][1] - level, z: legDepth(leg, front) },
        rotationX: 0,
        rotationY: front > 0 ? 0 : Math.PI,
        rotationZ: 0,
        moved: undefined,
      };
      keepLegsApart(panel, seams, leg);
    }
    const x = unit.map((p) => p.placement.position.x).reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a));
    for (const { placement } of unit) placement.position.x = x;
    return level;
  }

  const radius = whole?.radius ?? tubeRadius(Math.max(reachTo(lead, 1), reachTo(lead, -1)) * 0.01);
  const { position, rotationX, rotationY, rotationZ, bends } = arm
    ? aroundLimb(lead, zone, arms[zone], level, handOf(zone), radius)
    : aroundLimb(lead, zone, trouserLeg(leg!), level, undefined, radius);
  for (const panel of unit) {
    const { wrap, ...placement } = panel.placement;
    panel.placement = { ...placement, position: { ...position }, rotationX, rotationY, rotationZ, bends, moved: true };
    if (wrap?.whole) panel.placement.wrap = wrap;
    if (panel === lead && !wrap?.whole) panel.placement.curvature = radius;
  }
  // A piece further down follows the limb from its first joint, not from its own top.
  if (!whole && level > top + 1e-4) for (const panel of unit) panel.placement.wrap = { ...wrapOf(bodyPiece(panel), seams), top: level };
  return level;
}

/** Where Place on body puts a piece (m, radians), without its height. */
const SIDES: Partial<Record<PlacementZone, { x: number; z: number; rotationY: number }>> = {
  front: { x: 0, z: 0.22, rotationY: 0 },
  back: { x: 0, z: -0.22, rotationY: Math.PI },
  left: { x: 0.26, z: 0, rotationY: -Math.PI / 2 },
  right: { x: -0.26, z: 0, rotationY: Math.PI / 2 },
};

/**
 * Puts all pieces that are not locked where Place on body or the pattern they come from put them, on arms and legs of
 * the mannequin that is there now. The order of the layers is applied later, when the garment is built.
 */
export function autoArrange(project: Pick<GarmentProject, 'panels' | 'seams' | 'groups'>, limbs: Limbs): void {
  const { panels, seams } = project;
  const free = panels.filter((p) => !hasFlag(project, p, 'locked'));
  for (const panel of free) {
    const { home, ...placement } = panel.placement;
    if (home) panel.placement = { ...placement, ...home, position: { ...home.position }, moved: home.moved };
  }

  const units = unitsOf(free);
  for (const zone of new Set(units.map(zoneOf).filter(onLimb))) {
    arrangeLimb(units.filter((unit) => zoneOf(unit) === zone), panels, seams, limbs);
  }

  // Moved by hand before the app kept where they came from: as Place on body does, at the height of what they are sewn to.
  const lost = units.filter((unit) => SIDES[zoneOf(unit)] && unit.every((p) => p.placement.moved));
  const settled = unitsOf(panels.filter((p) => SIDES[p.placement.zone] && !lost.some((unit) => unit.includes(p))));
  while (lost.length > 0) {
    let y: number | undefined;
    const next = lost.findIndex((unit) =>
      settled.some((other) => {
        const offset = seamOffset(unit, other, seams);
        if (offset !== undefined) y = other[0]!.placement.position.y + offset;
        return offset !== undefined;
      }),
    );
    const [unit] = lost.splice(Math.max(0, next), 1);
    const { x, z, rotationY } = SIDES[zoneOf(unit!)]!;
    for (const panel of unit!) {
      const { position } = panel.placement;
      panel.placement = { ...panel.placement, position: { x, y: y ?? position.y, z }, rotationX: 0, rotationY, rotationZ: 0, moved: undefined };
      const twin = findTwin(panels, panel);
      if (twin && free.includes(twin) && settled.some((other) => other.includes(twin))) placeTwin(twin, panel);
    }
    settled.push(unit!);
  }

  // Twice, because a tie can be sewn to a pocket. The list that is returned is in another order, which is up to the user.
  for (let pass = 0; pass < 2; pass += 1) for (const { id } of free) placeOnLines(panels, seams, id);
}

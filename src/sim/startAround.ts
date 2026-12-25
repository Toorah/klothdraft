// Pieces are placed for a standard body. This moves them to start around a body of another size.
import type { GarmentMeshData, PatternPanel } from '../types';
import type { Triple } from '../pattern/placement';
import { foldedShare } from '../pattern/pleats';
import type { LoadedAvatarSdf } from './avatarLoader';
import { distanceToBody } from './bodySdf';
import type { ShapedBody } from './bodyShape';

const STEP = 0.005;
const MAX_SHIFT = 0.15;

/** A garment that starts higher than this hangs from the shoulders (m). */
const ABOVE_BUST = 0.22;

/** Returns how far each piece was moved out of the body (m), by id. */
export function startAround(mesh: GarmentMeshData, panels: readonly PatternPanel[], body: ShapedBody): Map<string, Triple> {
  followShoulders(mesh, panels, body.shoulderRise);
  const moved = clearBody(mesh, panels, body.sdf);
  return new Map([...moved].map(([panel, by]) => [panels[panel]!.id, by]));
}

/**
 * Lifts or lowers garments that hang from the shoulders with them. Below the shoulders, their straps could not be sewn
 * together over them. Sleeves and trouser legs stay, because Place on body puts them on the arms and legs of the body that is there.
 */
function followShoulders(mesh: GarmentMeshData, panels: readonly PatternPanel[], rise: number): void {
  if (Math.abs(rise) < 0.001) return;
  const { positions, pinTargets, panelIds, stitchesU32, numStitches, numVerts } = mesh;
  const garmentOf = panels.map((_, i) => i);
  for (let i = 0; i < numStitches; i++) {
    const a = garmentOf[panelIds[stitchesU32[i * 2]!]!]!;
    const b = garmentOf[panelIds[stitchesU32[i * 2 + 1]!]!]!;
    if (a !== b) garmentOf.forEach((garment, k) => garment === b && (garmentOf[k] = a));
  }
  const hanging = new Set<number>();
  const onLimb = (panel: number) => /-(arm|leg)$/.test(panels[panel]!.placement.zone);
  for (let i = 0; i < numVerts; i++) {
    if (positions[i * 4 + 1]! > ABOVE_BUST && !onLimb(panelIds[i]!)) hanging.add(garmentOf[panelIds[i]!]!);
  }
  for (let i = 0; i < numVerts; i++) {
    const panel = panelIds[i]!;
    if (!hanging.has(garmentOf[panel]!) || onLimb(panel)) continue;
    positions[i * 4 + 1]! += rise;
    pinTargets[i * 4 + 1]! += rise;
  }
}

/**
 * A piece facing the front, back or a side goes straight out until it is clear. All pieces that face the same way move
 * together, so that layers keep their order. Sleeves and other tubes face nowhere and stay, as do pieces lying down.
 */
function clearBody({ positions, pinTargets, panelIds, facesU32, numFaces, numVerts }: GarmentMeshData, pieces: readonly PatternPanel[], sdf: LoadedAvatarSdf): Map<number, Triple> {
  const panels = new Map<number, { verts: number[]; normal: [number, number, number]; area: number; x: number; z: number }>();
  for (let i = 0; i < numVerts; i++) {
    let panel = panels.get(panelIds[i]!);
    if (!panel) panels.set(panelIds[i]!, (panel = { verts: [], normal: [0, 0, 0], area: 0, x: 0, z: 0 }));
    panel.verts.push(i);
    panel.x += positions[i * 4]!;
    panel.z += positions[i * 4 + 2]!;
  }
  for (let f = 0; f < numFaces; f++) {
    const [a, b, c] = [facesU32[f * 4]! * 4, facesU32[f * 4 + 1]! * 4, facesU32[f * 4 + 2]! * 4];
    const u = [0, 1, 2].map((k) => positions[b + k]! - positions[a + k]!) as [number, number, number];
    const v = [0, 1, 2].map((k) => positions[c + k]! - positions[a + k]!) as [number, number, number];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const panel = panels.get(panelIds[facesU32[f * 4]!]!)!;
    n.forEach((value, k) => (panel.normal[k]! += value));
    panel.area += Math.hypot(...n);
  }

  const sides = new Map<string, { dx: number; dz: number; shift: number; verts: number[] }>();
  for (const [piece, { verts, normal, area, x, z }] of panels) {
    // Folded, a piece with pleats has parts that face the other way.
    const facing = area * foldedShare(pieces[piece]!);
    const [nx, ny, nz] = normal.map((value) => Math.abs(value) / facing) as [number, number, number];
    if (Math.max(nx, nz) < 0.5 || ny > Math.max(nx, nz)) continue;
    // Out is away from the middle of the body, whichever side of the fabric faces it.
    const [dx, dz] = nx > nz ? [Math.sign(x), 0] : [0, Math.sign(z)];
    const side = sides.get(`${dx},${dz}`) ?? { dx, dz, shift: 0, verts: [] };
    sides.set(`${dx},${dz}`, side);
    side.verts.push(...verts);
    for (let shift = 0; shift <= MAX_SHIFT; shift += STEP) {
      const inside = verts.some(
        (i) => distanceToBody(sdf, positions[i * 4]! + dx * shift, positions[i * 4 + 1]!, positions[i * 4 + 2]! + dz * shift) < 0,
      );
      if (inside) continue;
      side.shift = Math.max(side.shift, shift);
      break;
    }
  }
  const moved = new Map<number, Triple>();
  for (const { dx, dz, shift, verts } of sides.values()) {
    if (shift === 0) continue;
    for (const i of verts) moved.set(panelIds[i]!, [dx * shift, 0, dz * shift]);
    for (const array of [positions, pinTargets]) {
      for (const i of verts) {
        array[i * 4]! += dx * shift;
        array[i * 4 + 2]! += dz * shift;
      }
    }
  }
  return moved;
}

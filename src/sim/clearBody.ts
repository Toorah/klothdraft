// Moves pieces that would start inside the body out of it, for bodies larger than the pieces were placed for.
import type { GarmentMeshData } from '../types';
import type { LoadedAvatarSdf } from './avatarLoader';
import { distanceToBody } from './bodySdf';

const STEP = 0.005;
const MAX_SHIFT = 0.15;

/**
 * A piece facing the front, back or a side goes straight out until it is clear. All pieces that face the same way move
 * together, so that layers keep their order. Sleeves and other tubes face nowhere and stay, as do pieces lying down.
 */
export function clearBody({ positions, pinTargets, panelIds, facesU32, numFaces, numVerts }: GarmentMeshData, sdf: LoadedAvatarSdf): void {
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
  for (const { verts, normal, area, x, z } of panels.values()) {
    const [nx, ny, nz] = normal.map((value) => Math.abs(value) / area) as [number, number, number];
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
  for (const { dx, dz, shift, verts } of sides.values()) {
    if (shift === 0) continue;
    for (const array of [positions, pinTargets]) {
      for (const i of verts) {
        array[i * 4]! += dx * shift;
        array[i * 4 + 2]! += dz * shift;
      }
    }
  }
}

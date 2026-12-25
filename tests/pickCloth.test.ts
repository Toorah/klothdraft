import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_FABRICS } from '../src/fabric/presets';
import { createBodiceALineDress } from '../src/pattern/presets';
import type { Triple } from '../src/pattern/placement';
import { buildGarmentMesh } from '../src/pattern/triangulate';
import { getDefaultMeasurements } from '../src/sim/avatar';
import { parseAvatar, SKINNED_VERTEX_STRIDE } from '../src/sim/avatarLoader';
import { shapeBody } from '../src/sim/bodyShape';
import type { Ray } from '../src/sim/gizmo';
import { firstHit, pickCloth, type Triangles } from '../src/sim/pickCloth';

/** Two triangles that fill a square around the z axis. */
const square = (z: number, half: number): number[][] => [[-half, -half, z], [half, -half, z], [half, half, z], [-half, half, z]];
const flat = (...squares: number[][][]): Triangles => ({
  positions: new Float32Array(squares.flat(2)),
  stride: 3,
  indices: new Uint32Array(squares.flatMap((_, i) => [0, 1, 2, 0, 2, 3].map((v) => i * 4 + v))),
});
const ahead = (x: number, y: number): Ray => ({ origin: [x, y, 2], dir: [0, 0, -1] });

describe('picking cloth in the 3D view', () => {
  it('takes the piece in front, also when a corner of the one behind is nearer to the pointer', () => {
    const cloth = flat(square(0.1, 0.04), square(-0.1, 0.001));
    expect(pickCloth(ahead(0, 0), cloth, null)!.vertex).toBeLessThan(4);
  });

  it('takes a piece that is pressed just beside its edge, but not further away', () => {
    const cloth = flat(square(0, 0.1));
    expect(pickCloth(ahead(0.12, 0.1), cloth, null)?.vertex).toBe(2);
    expect(pickCloth(ahead(0.2, 0.1), cloth, null)).toBeNull();
  });

  it('does not take cloth behind the body', () => {
    const cloth = flat(square(-0.1, 0.04));
    expect(pickCloth(ahead(0, 0), cloth, flat(square(0, 0.5)))).toBeNull();
    expect(pickCloth(ahead(0, 0), cloth, null)).not.toBeNull();
  });

  it('takes what is seen everywhere on a dress around the mannequin', () => {
    const { panels, seams } = createBodiceALineDress();
    const mesh = buildGarmentMesh(panels, seams, DEFAULT_FABRICS, 3);
    const file = readFileSync('public/avatars/female.bin');
    const bytes = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
    const avatar = parseAvatar('female', bytes, JSON.parse(readFileSync('public/avatars/female.rig.json', 'utf8')));
    const { vertexBytes } = shapeBody(avatar, getDefaultMeasurements('female'));
    const body = { positions: new Float32Array(vertexBytes.slice().buffer), stride: SKINNED_VERTEX_STRIDE / 4, indices: avatar.mesh.indices };
    const cloth = { positions: mesh.positions, stride: 4, indices: mesh.indexBuffer };

    let onCloth = 0;
    let onBody = 0;
    for (let y = -0.8; y < 0.6; y += 0.08) {
      for (let x = -0.4; x < 0.4; x += 0.04) {
        const origin: Triple = [0.7, 0, 2];
        const to = [x - 0.7, y, -2];
        const ray: Ray = { origin, dir: to.map((k) => k / Math.hypot(...to)) as Triple };
        const [seen, skin] = [firstHit(ray, cloth), firstHit(ray, body)];
        const picked = pickCloth(ray, cloth, body);
        if (seen && (!skin || seen.depth < skin.depth)) {
          onCloth++;
          expect(mesh.panelIds[picked!.vertex]).toBe(mesh.panelIds[mesh.indexBuffer[seen.triangle * 3]!]);
        } else if (skin && picked) {
          expect(picked.depth).toBeLessThan(skin.depth + 0.02);
        }
        if (skin && (!seen || seen.depth > skin.depth)) onBody++;
      }
    }
    expect(onCloth).toBeGreaterThan(50);
    expect(onBody).toBeGreaterThan(10);
  });
});

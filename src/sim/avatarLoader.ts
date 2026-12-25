// Changed from upstream Atelier 3D: sizes are applied in bodyShape.ts, and the collision field is made there too.
// Loader for baked CC0 MakeHuman/MPFB2 skinned avatar meshes (.bin) and 23-bone rigs (.rig.json)
import type { AvatarGender } from './avatar';
import type { RigData } from './skeleton';

export const SKINNED_VERTEX_STRIDE = 44; // pos(3f) + norm(3f) + joints(4u8) + weights(4f)

export interface LoadedAvatarMesh {
  numVerts: number;
  vertexBytes: Uint8Array; // numVerts * 44 bytes
  indices: Uint32Array;
  floorY: number;
  headY: number;
}

export interface LoadedAvatarSdf {
  nx: number;
  ny: number;
  nz: number;
  min: [number, number, number];
  max: [number, number, number];
  dataF16: Uint16Array;
}

export interface LoadedAvatar {
  gender: AvatarGender;
  mesh: LoadedAvatarMesh;
  rig: RigData;
}

export const AVATAR_ASSET_VERSION = 'v0.2.1';

export async function loadAvatar(baseUrl: string, gender: AvatarGender): Promise<LoadedAvatar> {
  const q = `?v=${AVATAR_ASSET_VERSION}`;
  const [meshBuf, rig] = await Promise.all([
    fetch(`${baseUrl}avatars/${gender}.bin${q}`).then((r) => {
      if (!r.ok) throw new Error(`Failed to fetch avatars/${gender}.bin (${r.status})`);
      return r.arrayBuffer();
    }),
    fetch(`${baseUrl}avatars/${gender}.rig.json${q}`).then((r) => {
      if (!r.ok) throw new Error(`Failed to fetch avatars/${gender}.rig.json (${r.status})`);
      return r.json() as Promise<RigData>;
    }),
  ]);

  return parseAvatar(gender, meshBuf, rig);
}

export function parseAvatar(gender: AvatarGender, meshBuf: ArrayBuffer, rig: RigData): LoadedAvatar {
  const mU32 = new Uint32Array(meshBuf, 0, 2);
  const mF32 = new Float32Array(meshBuf, 8, 2);
  const numVerts = mU32[0]!;
  const numIndices = mU32[1]!;
  const floorY = mF32[0]!;
  const headY = mF32[1]!;

  const vertByteLen = numVerts * SKINNED_VERTEX_STRIDE;
  const vertexBytes = new Uint8Array(meshBuf, 16, vertByteLen);
  const indices = new Uint32Array(meshBuf, 16 + vertByteLen, numIndices);

  return {
    gender,
    mesh: { numVerts, vertexBytes, indices, floorY, headY },
    rig,
  };
}

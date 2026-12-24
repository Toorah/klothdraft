#!/usr/bin/env node
// Bake CC0 MakeHuman/MPFB2 base.obj + young adult gender targets + game_engine rig/weights into:
//   public/avatars/{female,male}.bin      (skinned smooth-normal indexed mesh: pos3, norm3, joints4u8, weights4f32)
//   public/avatars/{female,male}.rig.json (23-bone humanoid skeleton with exact morphed joint positions)
// Changed from upstream Atelier 3D: the collision field is made in the app, see src/sim/bodySdf.ts.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const SRC_DIR = process.argv[2] || '/Users/raine/.gemini/antigravity-cli/brain/491d4a7b-9591-4c46-8645-ef269151fc36/scratch/mh';
const OUT_DIR = process.argv[3] || '/Users/raine/atelier-3d/public/avatars';
fs.mkdirSync(OUT_DIR, { recursive: true });

// Canonical 23-bone humanoid skeleton (topologically ordered: parent always precedes child)
const BONE_NAMES = [
  'Root',
  'pelvis',
  'spine_01',
  'spine_02',
  'spine_03',
  'neck_01',
  'head',
  'clavicle_l',
  'upperarm_l',
  'lowerarm_l',
  'hand_l',
  'clavicle_r',
  'upperarm_r',
  'lowerarm_r',
  'hand_r',
  'thigh_l',
  'calf_l',
  'foot_l',
  'ball_l',
  'thigh_r',
  'calf_r',
  'foot_r',
  'ball_r',
];
const BONE_INDEX = new Map(BONE_NAMES.map((n, i) => [n, i]));

function mapBoneName(name) {
  if (BONE_INDEX.has(name)) return name;
  if (name.endsWith('_l')) return 'hand_l';
  if (name.endsWith('_r')) return 'hand_r';
  return 'pelvis';
}

function loadBaseObj(objPath) {
  const lines = fs.readFileSync(objPath, 'utf8').split(/\r?\n/);
  const allVerts = [];
  const bodyQuads = [];
  const jointGroups = new Map(); // groupName -> Set<oldVertIdx>
  let curGroup = '';
  for (const line of lines) {
    if (line.startsWith('v ')) {
      const p = line.trim().split(/\s+/);
      allVerts.push([parseFloat(p[1]), parseFloat(p[2]), parseFloat(p[3])]);
    } else if (line.startsWith('g ')) {
      curGroup = line.slice(2).trim();
    } else if (line.startsWith('f ')) {
      const parts = line.trim().split(/\s+/).slice(1);
      const idx = parts.map((s) => parseInt(s.split('/')[0], 10) - 1);
      if (curGroup === 'body') {
        bodyQuads.push(idx);
      } else if (curGroup.startsWith('joint-')) {
        let set = jointGroups.get(curGroup);
        if (!set) { set = new Set(); jointGroups.set(curGroup, set); }
        for (const vi of idx) set.add(vi);
      }
    }
  }
  return { allVerts, bodyQuads, jointGroups };
}

function applyTargets(baseVerts, targetFiles) {
  const verts = baseVerts.map((v) => [v[0], v[1], v[2]]);
  const weight = 1.0 / targetFiles.length;
  for (const file of targetFiles) {
    const raw = zlib.gunzipSync(fs.readFileSync(file)).toString('utf8');
    for (const line of raw.split(/\r?\n/)) {
      if (!line || line.startsWith('#')) continue;
      const p = line.trim().split(/\s+/);
      if (p.length < 4) continue;
      const idx = parseInt(p[0], 10);
      if (idx >= 0 && idx < verts.length) {
        verts[idx][0] += weight * parseFloat(p[1]);
        verts[idx][1] += weight * parseFloat(p[2]);
        verts[idx][2] += weight * parseFloat(p[3]);
      }
    }
  }
  return verts;
}

function buildAvatar(gender, allVerts, bodyQuads, jointGroups, rigDef, weightsDef) {
  const targetFiles = ['african', 'asian', 'caucasian'].map((eth) =>
    path.join(SRC_DIR, `${eth}-${gender}-young.target.gz`),
  );
  const morphed = applyTargets(allVerts, targetFiles);

  // Remap body vertices
  const oldToNew = new Map();
  const posList = [];
  const indices = [];
  const getNew = (oldIdx) => {
    let ni = oldToNew.get(oldIdx);
    if (ni === undefined) {
      ni = posList.length / 3;
      oldToNew.set(oldIdx, ni);
      const v = morphed[oldIdx];
      posList.push(v[0] * 0.1, v[1] * 0.1, v[2] * 0.1);
    }
    return ni;
  };

  for (const q of bodyQuads) {
    if (q.length === 4) {
      const a = getNew(q[0]), b = getNew(q[1]), c = getNew(q[2]), d = getNew(q[3]);
      indices.push(a, b, c, a, c, d);
    } else if (q.length === 3) {
      indices.push(getNew(q[0]), getNew(q[1]), getNew(q[2]));
    }
  }

  const numVerts = posList.length / 3;
  const positions = new Float32Array(posList);

  let minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < numVerts; i++) {
    const y = positions[i * 3 + 1];
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const height = maxY - minY;
  const waistY = minY + height * (gender === 'female' ? 0.61 : 0.59);

  let zMin = Infinity, zMax = -Infinity;
  for (let i = 0; i < numVerts; i++) {
    const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
    if (Math.abs(y - waistY) < 0.04 && Math.abs(x) < 0.18) {
      if (z < zMin) zMin = z;
      if (z > zMax) zMax = z;
    }
  }
  const centerZ = 0.5 * (zMin + zMax);

  for (let i = 0; i < numVerts; i++) {
    positions[i * 3 + 1] -= waistY;
    positions[i * 3 + 2] -= centerZ;
  }
  const floorY = minY - waistY;
  const headY = maxY - waistY;

  // Compute morphed joint cube centroids (in waist-centered meters)
  const cubeCenter = (cubeName) => {
    const set = jointGroups.get(cubeName);
    if (!set || set.size === 0) return null;
    let sx = 0, sy = 0, sz = 0;
    for (const vi of set) {
      const v = morphed[vi];
      sx += v[0] * 0.1;
      sy += v[1] * 0.1 - waistY;
      sz += v[2] * 0.1 - centerZ;
    }
    const n = set.size;
    return [sx / n, sy / n, sz / n];
  };

  // Build 23-bone rig JSON
  const bones = BONE_NAMES.map((name) => {
    const def = rigDef[name];
    const parentName = def?.parent && BONE_INDEX.has(def.parent) ? def.parent : null;
    const parent = parentName ? BONE_INDEX.get(parentName) : -1;
    const head = (def?.head?.cube_name && cubeCenter(def.head.cube_name)) || [0, floorY, 0];
    const tail = (def?.tail?.cube_name && cubeCenter(def.tail.cube_name)) || [head[0], head[1] + 0.08, head[2]];
    return { name, parent, head, tail };
  });
  // Root sits on the floor at (0, floorY, 0)
  bones[0].head = [0, floorY, 0];
  bones[0].tail = [0, floorY + 0.15, 0];

  // Accumulate per-vertex skin weights mapped to the 23 bones
  const vertInfluences = Array.from({ length: numVerts }, () => new Map());
  for (const [rawBone, pairs] of Object.entries(weightsDef.weights)) {
    const mapped = mapBoneName(rawBone);
    const bIdx = BONE_INDEX.get(mapped);
    for (const [oldV, w] of pairs) {
      const newV = oldToNew.get(oldV);
      if (newV === undefined || w <= 1e-5) continue;
      const m = vertInfluences[newV];
      m.set(bIdx, (m.get(bIdx) || 0) + w);
    }
  }

  // Smooth vertex normals
  const normals = new Float32Array(numVerts * 3);
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] * 3, b = indices[t + 1] * 3, c = indices[t + 2] * 3;
    const abx = positions[b] - positions[a], aby = positions[b + 1] - positions[a + 1], abz = positions[b + 2] - positions[a + 2];
    const acx = positions[c] - positions[a], acy = positions[c + 1] - positions[a + 1], acz = positions[c + 2] - positions[a + 2];
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    normals[a] += nx; normals[a + 1] += ny; normals[a + 2] += nz;
    normals[b] += nx; normals[b + 1] += ny; normals[b + 2] += nz;
    normals[c] += nx; normals[c + 1] += ny; normals[c + 2] += nz;
  }
  for (let i = 0; i < numVerts; i++) {
    const off = i * 3;
    const len = Math.hypot(normals[off], normals[off + 1], normals[off + 2]) || 1;
    normals[off] /= len; normals[off + 1] /= len; normals[off + 2] /= len;
  }

  // Pack skinned vertex buffer: 44 bytes/vertex = pos(3f) + norm(3f) + joints(4u8) + weights(4f)
  const headerBuf = new ArrayBuffer(16);
  new Uint32Array(headerBuf, 0, 2).set([numVerts, indices.length]);
  new Float32Array(headerBuf, 8, 2).set([floorY, headY]);

  const vertBuf = new ArrayBuffer(numVerts * 44);
  const f32 = new Float32Array(vertBuf);
  const u8 = new Uint8Array(vertBuf);

  for (let i = 0; i < numVerts; i++) {
    const fo = i * 11;
    f32[fo + 0] = positions[i * 3 + 0];
    f32[fo + 1] = positions[i * 3 + 1];
    f32[fo + 2] = positions[i * 3 + 2];
    f32[fo + 3] = normals[i * 3 + 0];
    f32[fo + 4] = normals[i * 3 + 1];
    f32[fo + 5] = normals[i * 3 + 2];

    const entries = Array.from(vertInfluences[i].entries()).sort((a, b) => b[1] - a[1]).slice(0, 4);
    if (entries.length === 0) entries.push([1, 1.0]); // fallback to pelvis
    let sum = 0;
    for (const e of entries) sum += e[1];
    const bo = i * 44 + 24;
    for (let k = 0; k < 4; k++) {
      const e = entries[k];
      u8[bo + k] = e ? e[0] : 0;
      f32[fo + 7 + k] = e ? e[1] / sum : 0;
    }
  }

  const idxBuf = new Uint32Array(indices);
  const meshPath = path.join(OUT_DIR, `${gender}.bin`);
  fs.writeFileSync(meshPath, Buffer.concat([
    Buffer.from(headerBuf),
    Buffer.from(vertBuf),
    Buffer.from(idxBuf.buffer),
  ]));

  const rigPath = path.join(OUT_DIR, `${gender}.rig.json`);
  fs.writeFileSync(rigPath, JSON.stringify({ gender, floorY, headY, bones }, null, 2) + '\n');

  console.log(`${gender}: ${numVerts} skinned verts, ${bones.length} bones, mesh=${(fs.statSync(meshPath).size / 1024).toFixed(0)}KB`);
}

const { allVerts, bodyQuads, jointGroups } = loadBaseObj(path.join(SRC_DIR, 'base.obj'));
const rigDef = JSON.parse(fs.readFileSync(path.join(SRC_DIR, 'rig.game_engine.json'), 'utf8'));
const weightsDef = JSON.parse(fs.readFileSync(path.join(SRC_DIR, 'weights.game_engine.json'), 'utf8'));
buildAvatar('female', allVerts, bodyQuads, jointGroups, rigDef, weightsDef);
buildAvatar('male', allVerts, bodyQuads, jointGroups, rigDef, weightsDef);

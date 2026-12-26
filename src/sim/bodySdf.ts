// Distance from the surface of a body on a grid, for the collision of cloth with it. Moved here from the upstream script
// scripts/bake_avatars.mjs, so that it is made for the body that is shown.
import type { Triple } from '../pattern/placement';
import type { LoadedAvatarSdf } from './avatarLoader';

// IEEE 754 float32 -> float16 encoder
const f32View = new Float32Array(1);
const u32View = new Uint32Array(f32View.buffer);
export function f32ToF16(val: number): number {
  f32View[0] = val;
  const x = u32View[0]!;
  const sign = (x >> 16) & 0x8000;
  let exp = ((x >> 23) & 0xff) - 127 + 15;
  let mant = x & 0x007fffff;
  if (exp <= 0) {
    if (exp < -10) return sign;
    mant = (mant | 0x00800000) >> (1 - exp);
    return sign | ((mant + 0x00001000) >> 13);
  }
  if (exp >= 31) return sign | 0x7bff;
  return sign | ((exp << 10) + ((mant + 0x00001000) >> 13)); // added, so that rounding up can carry into the exponent
}

function pointTriDistSq(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
): number {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const acx = cx - ax, acy = cy - ay, acz = cz - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;

  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) return apx * apx + apy * apy + apz * apz;

  const bpx = px - bx, bpy = py - by, bpz = pz - bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return bpx * bpx + bpy * bpy + bpz * bpz;

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    const dx = px - (ax + v * abx), dy = py - (ay + v * aby), dz = pz - (az + v * abz);
    return dx * dx + dy * dy + dz * dz;
  }

  const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return cpx * cpx + cpy * cpy + cpz * cpz;

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    const dx = px - (ax + w * acx), dy = py - (ay + w * acy), dz = pz - (az + w * acz);
    return dx * dx + dy * dy + dz * dz;
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) {
    const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
    const dx = px - (bx + w * (cx - bx)), dy = py - (by + w * (cy - by)), dz = pz - (bz + w * (cz - bz));
    return dx * dx + dy * dy + dz * dz;
  }

  const denom = 1.0 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  const dx = px - (ax + abx * v + acx * w);
  const dy = py - (ay + aby * v + acy * w);
  const dz = pz - (az + abz * v + acz * w);
  return dx * dx + dy * dy + dz * dz;
}

function edt1d(f: Float64Array, n: number, stepSq: number, out: Float64Array, vBuf: Int32Array, zBuf: Float64Array): void {
  let k = 0;
  vBuf[0] = 0;
  zBuf[0] = -Infinity;
  zBuf[1] = Infinity;
  for (let q = 1; q < n; q++) {
    const fq = f[q]!;
    if (fq >= 1e29) continue;
    let s;
    while (true) {
      const r = vBuf[k]!;
      s = ((fq + q * q * stepSq) - (f[r]! + r * r * stepSq)) / (2 * (q - r) * stepSq);
      if (s <= zBuf[k]!) {
        k--;
        if (k < 0) { k = 0; break; }
      } else {
        break;
      }
    }
    k++;
    vBuf[k] = q;
    zBuf[k] = s;
    zBuf[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (zBuf[k + 1]! < q) k++;
    const r = vBuf[k]!;
    const dq = q - r;
    out[q] = dq * dq * stepSq + f[r]!;
  }
}

/** The grid has cells of 6 to 11 mm. With cells twice as wide, fingers were too thin in it and came through sleeves. */
export function bakeSdf(positions: Float32Array, indices: Uint32Array, nx = 128, ny = 224, nz = 96): LoadedAvatarSdf {
  const numVerts = positions.length / 3;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < numVerts; i++) {
    const x = positions[i * 3]!, y = positions[i * 3 + 1]!, z = positions[i * 3 + 2]!;
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const pad = 0.08;
  minX -= pad; minY -= pad; minZ -= pad;
  maxX += pad; maxY += pad; maxZ += pad;

  const dx = (maxX - minX) / (nx - 1);
  const dy = (maxY - minY) / (ny - 1);
  const dz = (maxZ - minZ) / (nz - 1);

  const total = nx * ny * nz;
  const distSq = new Float32Array(total);
  distSq.fill(1e30);

  const xyBins = Array.from({ length: nx * ny }, (): number[] => []);
  const numTris = indices.length / 3;

  for (let t = 0; t < numTris; t++) {
    const i0 = indices[t * 3]! * 3, i1 = indices[t * 3 + 1]! * 3, i2 = indices[t * 3 + 2]! * 3;
    const ax = positions[i0]!, ay = positions[i0 + 1]!, az = positions[i0 + 2]!;
    const bx = positions[i1]!, by = positions[i1 + 1]!, bz = positions[i1 + 2]!;
    const cx = positions[i2]!, cy = positions[i2 + 1]!, cz = positions[i2 + 2]!;

    const tMinX = Math.min(ax, bx, cx), tMaxX = Math.max(ax, bx, cx);
    const tMinY = Math.min(ay, by, cy), tMaxY = Math.max(ay, by, cy);
    const tMinZ = Math.min(az, bz, cz), tMaxZ = Math.max(az, bz, cz);

    const bx0 = Math.max(0, Math.floor((tMinX - minX) / dx));
    const bx1 = Math.min(nx - 1, Math.ceil((tMaxX - minX) / dx));
    const by0 = Math.max(0, Math.floor((tMinY - minY) / dy));
    const by1 = Math.min(ny - 1, Math.ceil((tMaxY - minY) / dy));
    for (let iy = by0; iy <= by1; iy++) {
      for (let ix = bx0; ix <= bx1; ix++) xyBins[iy * nx + ix]!.push(t);
    }

    const ix0 = Math.max(0, Math.floor((tMinX - minX) / dx) - 2);
    const ix1 = Math.min(nx - 1, Math.ceil((tMaxX - minX) / dx) + 2);
    const iy0 = Math.max(0, Math.floor((tMinY - minY) / dy) - 2);
    const iy1 = Math.min(ny - 1, Math.ceil((tMaxY - minY) / dy) + 2);
    const iz0 = Math.max(0, Math.floor((tMinZ - minZ) / dz) - 2);
    const iz1 = Math.min(nz - 1, Math.ceil((tMaxZ - minZ) / dz) + 2);

    for (let iz = iz0; iz <= iz1; iz++) {
      const pz = minZ + iz * dz;
      const zOff = iz * nx * ny;
      for (let iy = iy0; iy <= iy1; iy++) {
        const py = minY + iy * dy;
        const yOff = zOff + iy * nx;
        for (let ix = ix0; ix <= ix1; ix++) {
          const px = minX + ix * dx;
          const d2 = pointTriDistSq(px, py, pz, ax, ay, az, bx, by, bz, cx, cy, cz);
          const idx = yOff + ix;
          if (d2 < distSq[idx]!) distSq[idx] = d2;
        }
      }
    }
  }

  const maxN = Math.max(nx, ny, nz);
  const fBuf = new Float64Array(maxN);
  const oBuf = new Float64Array(maxN);
  const vBuf = new Int32Array(maxN);
  const zBuf = new Float64Array(maxN + 1);

  for (let iz = 0; iz < nz; iz++) {
    for (let iy = 0; iy < ny; iy++) {
      const off = (iz * ny + iy) * nx;
      for (let ix = 0; ix < nx; ix++) fBuf[ix] = distSq[off + ix]!;
      edt1d(fBuf, nx, dx * dx, oBuf, vBuf, zBuf);
      for (let ix = 0; ix < nx; ix++) distSq[off + ix] = oBuf[ix]!;
    }
  }
  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) {
      const zOff = iz * ny * nx + ix;
      for (let iy = 0; iy < ny; iy++) fBuf[iy] = distSq[zOff + iy * nx]!;
      edt1d(fBuf, ny, dy * dy, oBuf, vBuf, zBuf);
      for (let iy = 0; iy < ny; iy++) distSq[zOff + iy * nx] = oBuf[iy]!;
    }
  }
  for (let iy = 0; iy < ny; iy++) {
    for (let ix = 0; ix < nx; ix++) {
      const xyOff = iy * nx + ix;
      for (let iz = 0; iz < nz; iz++) fBuf[iz] = distSq[iz * ny * nx + xyOff]!;
      edt1d(fBuf, nz, dz * dz, oBuf, vBuf, zBuf);
      for (let iz = 0; iz < nz; iz++) distSq[iz * ny * nx + xyOff] = oBuf[iz]!;
    }
  }

  const sdfF16 = new Uint16Array(total);
  const hits: Array<{ z: number; enters: number }> = [];
  for (let iy = 0; iy < ny; iy++) {
    const py = minY + iy * dy + 1e-6;
    for (let ix = 0; ix < nx; ix++) {
      const px = minX + ix * dx + 1.3e-6;
      const tris = xyBins[iy * nx + ix]!;
      hits.length = 0;
      for (let k = 0; k < tris.length; k++) {
        const t = tris[k]!;
        const i0 = indices[t * 3]! * 3, i1 = indices[t * 3 + 1]! * 3, i2 = indices[t * 3 + 2]! * 3;
        const ax = positions[i0]!, ay = positions[i0 + 1]!, az = positions[i0 + 2]!;
        const bx = positions[i1]!, by = positions[i1 + 1]!, bz = positions[i1 + 2]!;
        const cx = positions[i2]!, cy = positions[i2 + 1]!, cz = positions[i2 + 2]!;
        const v0x = bx - ax, v0y = by - ay;
        const v1x = cx - ax, v1y = cy - ay;
        const det = v0x * v1y - v0y * v1x;
        if (Math.abs(det) < 1e-12) continue;
        const pxa = px - ax, pya = py - ay;
        const u = (pxa * v1y - pya * v1x) / det;
        const v = (v0x * pya - v0y * pxa) / det;
        if (u >= 0 && v >= 0 && u + v <= 1) {
          hits.push({ z: az + u * (bz - az) + v * (cz - az), enters: det < 0 ? 1 : -1 });
        }
      }
      hits.sort((a, b) => a.z - b.z);
      let hIdx = 0;
      // Counted rather than switched, because an arm can overlap the trunk.
      let layers = 0;
      const xyOff = iy * nx + ix;
      for (let iz = 0; iz < nz; iz++) {
        const pz = minZ + iz * dz;
        while (hIdx < hits.length && hits[hIdx]!.z < pz) {
          layers += hits[hIdx]!.enters;
          hIdx++;
        }
        const idx = iz * ny * nx + xyOff;
        const d = Math.sqrt(Math.max(0, distSq[idx]!)) * (layers > 0 ? -1 : 1);
        sdfF16[idx] = f32ToF16(d);
      }
    }
  }
  return { nx, ny, nz, min: [minX, minY, minZ], max: [maxX, maxY, maxZ], dataF16: sdfF16 };
}

/** Adds flat triangles, `thickness` (m) thick to either side, to the field. Cloth stays out of them, but they are not drawn. */
export function addWebs(sdf: LoadedAvatarSdf, webs: ReadonlyArray<readonly [Triple, Triple, Triple]>, thickness: number): void {
  const { min, max, dataF16 } = sdf;
  const size = [sdf.nx, sdf.ny, sdf.nz] as const;
  const step = size.map((n, axis) => (max[axis]! - min[axis]!) / (n - 1));
  // Far enough for all cloth that touches a web.
  const margin = thickness + 0.04;
  for (const [a, b, c] of webs) {
    const from = step.map((d, axis) => Math.max(0, Math.floor((Math.min(a[axis]!, b[axis]!, c[axis]!) - margin - min[axis]!) / d)));
    const to = step.map((d, axis) => Math.min(size[axis]! - 1, Math.ceil((Math.max(a[axis]!, b[axis]!, c[axis]!) + margin - min[axis]!) / d)));
    for (let iz = from[2]!; iz <= to[2]!; iz++) {
      for (let iy = from[1]!; iy <= to[1]!; iy++) {
        for (let ix = from[0]!; ix <= to[0]!; ix++) {
          const [x, y, z] = [min[0] + ix * step[0]!, min[1] + iy * step[1]!, min[2] + iz * step[2]!];
          const distance = Math.sqrt(pointTriDistSq(x, y, z, ...a, ...b, ...c)) - thickness;
          const cell = (iz * sdf.ny + iy) * sdf.nx + ix;
          if (distance < f16ToF32(dataF16[cell]!)) dataF16[cell] = f32ToF16(distance);
        }
      }
    }
  }
}

function f16ToF32(half: number): number {
  const exponent = (half >> 10) & 31;
  const fraction = (half & 1023) / 1024;
  return (half & 0x8000 ? -1 : 1) * (exponent ? (1 + fraction) * 2 ** (exponent - 15) : fraction * 2 ** -14);
}

/** Distance from a point to the surface, negative inside the body (m). The same as in physics.wgsl. */
export function distanceToBody(sdf: LoadedAvatarSdf, x: number, y: number, z: number): number {
  const { min, max } = sdf;
  const size = [sdf.nx, sdf.ny, sdf.nz] as const;
  const low = [0, 0, 0];
  const part = [0, 0, 0];
  let outside = 0;
  [x, y, z].forEach((value, axis) => {
    const held = Math.max(min[axis]!, Math.min(max[axis]!, value));
    outside += (value - held) ** 2;
    const at = ((held - min[axis]!) / (max[axis]! - min[axis]!)) * (size[axis]! - 1);
    low[axis] = Math.min(size[axis]! - 2, Math.floor(at));
    part[axis] = at - low[axis]!;
  });
  let distance = Math.sqrt(outside);
  for (let corner = 0; corner < 8; corner++) {
    const step = [corner & 1, (corner >> 1) & 1, corner >> 2] as const;
    const weight = step.reduce<number>((w, up, axis) => w * (up ? part[axis]! : 1 - part[axis]!), 1);
    const cell = ((low[2]! + step[2]) * sdf.ny + low[1]! + step[1]) * sdf.nx + low[0]! + step[0];
    distance += weight * f16ToF32(sdf.dataF16[cell]!);
  }
  return distance;
}

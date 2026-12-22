/** One colour per seam (by index in the project's seam list), shared by the 2D editor and the 3D view. */
export const SEAM_COLORS = [
  '#ff7b72',
  '#64d2ff',
  '#ffd166',
  '#b79cff',
  '#5fe3a1',
  '#ff91d4',
  '#f2a760',
  '#8fb4ff',
];

export function seamColor(seamIndex: number): string {
  return SEAM_COLORS[seamIndex % SEAM_COLORS.length]!;
}

/** Seam colour packed for a little-endian `unorm8x4` vertex attribute. */
export function seamColorRgba8(seamIndex: number): number {
  const rgb = parseInt(seamColor(seamIndex).slice(1), 16);
  return ((0xff << 24) | ((rgb & 0xff) << 16) | (rgb & 0xff00) | (rgb >> 16)) >>> 0;
}

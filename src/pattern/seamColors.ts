/** One colour per seam (by index in the project's seam list), shared by the 2D editor and the 3D view. */
const ON_DARK = [
  '#ff7b72',
  '#64d2ff',
  '#ffd166',
  '#b79cff',
  '#5fe3a1',
  '#ff91d4',
  '#f2a760',
  '#8fb4ff',
];
/** The same hues, dark enough for a light drafting background. */
const ON_LIGHT = [
  '#d1352b',
  '#0b7fb0',
  '#946600',
  '#7a52e0',
  '#0f8a50',
  '#c2388f',
  '#b05a10',
  '#3d66d6',
];
let colors = ON_DARK;

export function useLightSeamColors(light: boolean): void {
  colors = light ? ON_LIGHT : ON_DARK;
}

export function seamColor(seamIndex: number): string {
  return colors[seamIndex % colors.length]!;
}

/** Seam colour packed for a little-endian `unorm8x4` attribute; alpha carries the relative line width (0..1). */
export function seamColorRgba8(seamIndex: number, width = 1): number {
  const rgb = parseInt(seamColor(seamIndex).slice(1), 16);
  return ((Math.round(width * 255) << 24) | ((rgb & 0xff) << 16) | (rgb & 0xff00) | (rgb >> 16)) >>> 0;
}

/** Repaint packed seam lines (vA, vB, colour) in the colours now in use. */
export function recolorSeamLines(lines: Uint32Array): void {
  const indexOf = new Map<number, number>();
  for (const list of [ON_DARK, ON_LIGHT]) {
    list.forEach((hex, index) => {
      const rgb = parseInt(hex.slice(1), 16);
      indexOf.set(((rgb & 0xff) << 16) | (rgb & 0xff00) | (rgb >> 16), index);
    });
  }
  for (let i = 2; i < lines.length; i += 3) {
    const packed = lines[i]!;
    lines[i] = seamColorRgba8(indexOf.get(packed & 0xffffff)!, (packed >>> 24) / 255);
  }
}

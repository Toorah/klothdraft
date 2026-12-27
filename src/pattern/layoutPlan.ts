// What is drawn of a layout on fabric, on screen and in the plan to print: one A4 page, to scale but not at full size.
import type { SavedLayout, Vec2 } from '../types';
import type { FabricLayout, PlacedPiece } from './fabricLayout';
import { polygonCentroid } from './curve';
import { linePolygon } from './holes';
import { innerLinePaths, markLines, type MarkKind, type MarkLine } from './marks';
import { buildPdf, escapePdfText, fmt, pt } from './pdfExport';

const MARKS: ReadonlySet<MarkKind> = new Set(['darts', 'pleats', 'notches', 'grain']);
/** Between the lengths written along the roll (cm). */
const SCALE_STEP = 50;
const PAGE = { width: 29.7, height: 21, margin: 1.2 };

/** The seam lines and marks of a piece, on the fabric. Those of a piece on the fold go on below 0. */
export function pieceLines({ panels: [panel], toFabric }: PlacedPiece): Array<Pick<MarkLine, 'points' | 'closed'>> {
  return [
    { points: linePolygon(panel!), closed: true },
    ...innerLinePaths(panel!),
    ...markLines(panel!, MARKS),
  ].map(({ points, closed }) => ({ points: points.map(toFabric), closed }));
}

const HOW_CUT: Partial<Record<PlacedPiece['way'], string>> = { fold: ', on the fold', single: ', one layer' };
export const pieceLabel = ({ name, way }: PlacedPiece): string => name + (HOW_CUT[way] ?? '');

/** Where the label goes, and its size: `font` or as much smaller as the piece needs. */
export function labelSpot(piece: PlacedPiece, font: number): { at: Vec2; size: number } {
  const xs = piece.outline.map((p) => p.x);
  const size = Math.min(font, ((Math.max(...xs) - Math.min(...xs)) / Math.max(pieceLabel(piece).length, 1)) * 1.6);
  const { x, y } = polygonCentroid(piece.outline);
  return { at: { x, y: y + size / 2 }, size }; // above the grainline
}

/** Lines where the pattern of the fabric repeats. */
export function repeatLines({ width }: FabricLayout, { match, along, across }: SavedLayout, shown: number): Vec2[][] {
  if (!match) return [];
  const lines: Vec2[][] = [];
  if (along) for (let x = 0; x <= shown; x += along) lines.push([{ x, y: 0 }, { x, y: width }]);
  if (across) for (let y = 0; y <= width; y += across) lines.push([{ x: 0, y }, { x: shown, y }]);
  return lines;
}

export function scaleMarks(shown: number): number[] {
  return Array.from({ length: Math.floor(shown / SCALE_STEP) + 1 }, (_, i) => i * SCALE_STEP);
}

export function layoutPlanPdf(layout: FabricLayout, settings: SavedLayout, projectName: string, fabricName: string): Uint8Array {
  const { width, length, folded, placed } = layout;
  const shown = Math.max(length, settings.length ?? 0);
  const { margin } = PAGE;
  const [roomX, roomY] = [PAGE.width - 2 * margin, PAGE.height - 2 * margin - 2.2]; // the text above and the scale below
  const scale = Math.min(roomX / shown, roomY / width);
  const x = (cm: number) => fmt(pt(margin + cm * scale));
  const y = (cm: number) => fmt(pt(margin + 0.7 + cm * scale));
  const cmds: string[] = [];
  const line = (points: Vec2[], closed = false) => {
    points.forEach((p, i) => cmds.push(`${x(p.x)} ${y(p.y)} ${i ? 'l' : 'm'}`));
    cmds.push(closed ? 'h S' : 'S');
  };
  const text = (left: string, bottom: string, size: number, value: string) =>
    cmds.push(`BT /F1 ${fmt(size)} Tf 0.1 0.1 0.12 rg ${left} ${bottom} Td (${escapePdfText(value)}) Tj ET`);

  const fabric = `${settings.width} cm wide${folded ? `, folded to ${width} cm` : ''}`;
  text(x(0), fmt(pt(PAGE.height - margin - 0.4)), 12, `${projectName}: ${fabricName}, ${fabric}`);
  const repeats = settings.match
    ? [settings.along && `${settings.along} cm along the length`, settings.across && `${settings.across} cm across the width`].filter(Boolean)
    : [];
  text(x(0), fmt(pt(PAGE.height - margin - 1)), 9,
    `The pieces take ${Math.ceil(length - 1e-6)} cm of the length. Drawn at 1 to ${(1 / scale).toFixed(1)}.${repeats.length ? ` The fabric repeats every ${repeats.join(' and ')}.` : ''}`);

  const rect = (to: number) => `${x(0)} ${y(0)} ${fmt(pt(to * scale))} ${fmt(pt(width * scale))} re`;
  cmds.push(`0.6 0.6 0.62 RG 0.75 w ${rect(settings.length ?? length)} S`);
  cmds.push('0.75 0.8 0.9 RG 0.4 w');
  for (const points of repeatLines(layout, settings, shown)) line(points);
  cmds.push(`q ${rect(shown)} W n 0.45 0.45 0.48 RG 0.4 w`); // of a piece on the fold only half is drawn
  for (const piece of placed) for (const { points, closed } of pieceLines(piece)) line(points, closed);
  cmds.push('Q 0.08 0.08 0.1 RG 1 w');
  for (const { outline } of placed) line(outline, true);
  for (const piece of placed) {
    const { at, size } = labelSpot(piece, 9 / (scale * pt(1)));
    const points = size * scale * pt(1);
    const label = pieceLabel(piece);
    text(fmt(pt(margin + at.x * scale) - label.length * points * 0.25), y(at.y), points, label);
  }
  for (const at of scaleMarks(shown)) text(x(at), fmt(pt(margin + 0.2)), 8, `${at} cm`);
  if (folded) text(fmt(pt(PAGE.width - margin) - 60), fmt(pt(margin + 0.2)), 8, 'Fold at this side');
  return buildPdf([cmds.join('\n')], pt(PAGE.width), pt(PAGE.height));
}

// 1:1 Physical Scale Pattern PDF Exporter (Tiled US Letter / A4 & Single-Sheet A0 Plotter)
// Pure TypeScript PDF 1.4 vector generator — zero external dependencies, exact 1 cm = 72/2.54 pt.

// Changed from upstream Atelier 3D: draws each piece's own seam allowance, darts, pleats, notches and grainline, and lines inside it;
// curves with a single handle print as drawn; pages can overlap; buildPdf is shared; names round cords.
import type { PatternPanel } from '../types';
import { edgeCurve } from './curve';
import { allowanceOf, innerLinePaths, markLines, maxAllowance, type MarkKind } from './marks';
import { isCord } from './ties';

export type PaperFormat = 'letter' | 'a4' | 'a0';

export interface PaperSpec {
  id: PaperFormat;
  label: string;
  widthCm: number;
  heightCm: number;
  marginCm: number;
}

export const PAPER_SPECS: Record<PaperFormat, PaperSpec> = {
  letter: {
    id: 'letter',
    label: 'US Letter (8.5 × 11 in — Tiled)',
    widthCm: 21.59,
    heightCm: 27.94,
    marginCm: 1.2,
  },
  a4: {
    id: 'a4',
    label: 'A4 (210 × 297 mm — Tiled)',
    widthCm: 21.0,
    heightCm: 29.7,
    marginCm: 1.2,
  },
  a0: {
    id: 'a0',
    label: 'A0 Plotter (841 × 1189 mm)',
    widthCm: 84.1,
    heightCm: 118.9,
    marginCm: 1.5,
  },
};

export interface PdfExportOptions {
  projectName: string;
  paper: PaperFormat;
  /** Sewing marks to print. */
  marks: ReadonlySet<MarkKind>;
  /** How much of the pattern neighbouring pages both show, for gluing. */
  overlapCm: number;
}

function padFor(panels: PatternPanel[], marks: ReadonlySet<MarkKind>): number {
  return (marks.has('allowance') ? maxAllowance(panels) : 0) + 1.0;
}

export interface PdfTilePlan {
  cols: number;
  rows: number;
  totalPages: number;
  /** Strip on the right and at the bottom of every page that the next page repeats. 0 where one page is enough. */
  overlapX: number;
  overlapY: number;
  /** The part of the pattern that each page adds, without the strips. */
  nonEmptyTiles: Array<{ col: number; row: number; xMin: number; yMin: number; xMax: number; yMax: number }>;
  patternWidthCm: number;
  patternHeightCm: number;
}

const PT_PER_CM = 72 / 2.54;

export function pt(cm: number): number {
  return cm * PT_PER_CM;
}

export function fmt(n: number): string {
  const r = Math.abs(n) < 1e-6 ? 0 : n;
  return r.toFixed(2).replace(/\.?0+$/, '') || '0';
}

export function escapePdfText(s: string): string {
  // Keep printable ASCII so standard Helvetica encodes cleanly without CID font tables
  const clean = s.replace(/[^\x20-\x7E]/g, ' ');
  return clean.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

interface BBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function panelWorldBBox(panel: PatternPanel, padCm: number): BBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const ox = panel.canvasOffset.x;
  const oy = panel.canvasOffset.y;
  for (const p of panel.points) {
    const x = p.x + ox;
    const y = p.y + oy;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (p.inHandle) {
      const hx = x + p.inHandle.x;
      const hy = y + p.inHandle.y;
      if (hx < minX) minX = hx;
      if (hy < minY) minY = hy;
      if (hx > maxX) maxX = hx;
      if (hy > maxY) maxY = hy;
    }
    if (p.outHandle) {
      const hx = x + p.outHandle.x;
      const hy = y + p.outHandle.y;
      if (hx < minX) minX = hx;
      if (hy < minY) minY = hy;
      if (hx > maxX) maxX = hx;
      if (hy > maxY) maxY = hy;
    }
  }
  return {
    minX: minX - padCm,
    minY: minY - padCm,
    maxX: maxX + padCm,
    maxY: maxY + padCm,
  };
}

export function planPdfTiles(
  panels: PatternPanel[],
  paper: PaperFormat,
  marks: ReadonlySet<MarkKind>,
  overlapCm: number,
): PdfTilePlan {
  const spec = PAPER_SPECS[paper];
  const validPanels = panels.filter((p) => p.points.length >= 3);
  if (validPanels.length === 0) {
    return { cols: 1, rows: 1, totalPages: 0, overlapX: 0, overlapY: 0, nonEmptyTiles: [], patternWidthCm: 0, patternHeightCm: 0 };
  }

  const pad = padFor(validPanels, marks);
  const boxes = validPanels.map((p) => panelWorldBBox(p, pad));
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const b of boxes) {
    if (b.minX < minX) minX = b.minX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
  }

  const patternWidthCm = Math.max(0.1, maxX - minX);
  const patternHeightCm = Math.max(0.1, maxY - minY);
  const printW = spec.widthCm - 2 * spec.marginCm;
  const printH = spec.heightCm - 2 * spec.marginCm;
  const overlapX = patternWidthCm > printW ? overlapCm : 0;
  const overlapY = patternHeightCm > printH ? overlapCm : 0;
  const tileW = printW - overlapX;
  const tileH = printH - overlapY;

  const cols = Math.max(1, Math.ceil(patternWidthCm / tileW));
  const rows = Math.max(1, Math.ceil(patternHeightCm / tileH));

  // Center the pattern within the full tile grid
  const gridW = cols * tileW;
  const gridH = rows * tileH;
  const originX = minX - (gridW - patternWidthCm) * 0.5;
  const originTopY = maxY + (gridH - patternHeightCm) * 0.5;

  const nonEmptyTiles: PdfTilePlan['nonEmptyTiles'] = [];
  for (let row = 0; row < rows; row++) {
    const yMax = originTopY - row * tileH;
    const yMin = yMax - tileH;
    for (let col = 0; col < cols; col++) {
      const xMin = originX + col * tileW;
      const xMax = xMin + tileW;
      const intersects = boxes.some(
        (b) => b.maxX >= xMin && b.minX <= xMax && b.maxY >= yMin && b.minY <= yMax,
      );
      if (intersects || (cols === 1 && rows === 1)) {
        nonEmptyTiles.push({ col, row, xMin, yMin, xMax, yMax });
      }
    }
  }

  return {
    cols,
    rows,
    totalPages: nonEmptyTiles.length,
    overlapX,
    overlapY,
    nonEmptyTiles,
    patternWidthCm,
    patternHeightCm,
  };
}

function buildPageStream(
  panels: PatternPanel[],
  panelBoxes: BBox[],
  tile: PdfTilePlan['nonEmptyTiles'][number],
  { overlapX, overlapY }: PdfTilePlan,
  pageIndex: number,
  totalPages: number,
  spec: PaperSpec,
  opts: PdfExportOptions,
): string {
  const cmds: string[] = [];
  const pageW = pt(spec.widthCm);
  const pageH = pt(spec.heightCm);
  const m = pt(spec.marginCm);
  const innerW = pageW - 2 * m;
  const innerH = pageH - 2 * m;

  // The tile sits at the top left of the printable area, with the overlap to its right and below it
  const left = m;
  const right = pageW - m - pt(overlapX);
  const top = pageH - m;
  const bottom = m + pt(overlapY);

  // Map world cm -> page PDF points (Y-up!)
  const toX = (wx: number) => left + pt(wx - tile.xMin);
  const toY = (wy: number) => bottom + pt(wy - tile.yMin);

  // 1. Tile border (subtle dashed light grey) + corner registration crosshairs
  cmds.push('q');
  cmds.push('0.72 0.72 0.72 RG 0.5 w [3 3] 0 d');
  cmds.push(`${fmt(left)} ${fmt(bottom)} ${fmt(right - left)} ${fmt(top - bottom)} re S`);
  cmds.push('[] 0 d 0.25 0.25 0.25 RG 0.6 w');
  const corners: Array<[number, number]> = [
    [left, bottom],
    [right, bottom],
    [left, top],
    [right, top],
  ];
  const tick = 8;
  for (const [cx, cy] of corners) {
    cmds.push(`${fmt(cx - tick)} ${fmt(cy)} m ${fmt(cx + tick)} ${fmt(cy)} l S`);
    cmds.push(`${fmt(cx)} ${fmt(cy - tick)} m ${fmt(cx)} ${fmt(cy + tick)} l S`);
  }
  cmds.push('Q');

  // 2. Page header (outside printable area, top margin)
  const headerText = `${import.meta.env.VITE_APP_NAME}  |  ${opts.projectName}  |  Page ${pageIndex + 1}/${totalPages} (Row ${tile.row + 1}, Col ${tile.col + 1})  |  1:1 Actual Size (Print at 100%)`;
  cmds.push('BT');
  cmds.push('/F1 8 Tf 0.35 0.35 0.35 rg');
  cmds.push(`${fmt(m)} ${fmt(pageH - m + 8)} Td`);
  cmds.push(`(${escapePdfText(headerText)}) Tj`);
  cmds.push('ET');

  // Gluing instruction in the bottom margin, on pages that lie over another one
  const cutSides = [overlapX > 0 && tile.col > 0 && 'left', overlapY > 0 && tile.row > 0 && 'top'].filter(Boolean);
  if (cutSides.length > 0) {
    const glueText = `Cut off the ${cutSides.join(' and ')} margin along the dashed frame, then glue this page over its neighbour, corner crosses on corner crosses.`;
    cmds.push(`BT /F1 8 Tf 0.35 0.35 0.35 rg ${fmt(m)} ${fmt(m - 14)} Td (${escapePdfText(glueText)}) Tj ET`);
  }

  // 3. Page 1 calibration square (exact 5.0 cm x 5.0 cm) in top-right of the tile
  if (pageIndex === 0) {
    const sqSize = pt(5.0);
    const sqX = right - sqSize - pt(0.5);
    const sqY = top - sqSize - pt(0.5);
    cmds.push('q');
    cmds.push('0.2 0.2 0.2 RG 0.75 w [] 0 d');
    cmds.push(`${fmt(sqX)} ${fmt(sqY)} ${fmt(sqSize)} ${fmt(sqSize)} re S`);
    // Inner 1cm cross ticks
    cmds.push('0.6 0.6 0.6 RG 0.4 w');
    cmds.push(`${fmt(sqX)} ${fmt(sqY + sqSize * 0.5)} m ${fmt(sqX + sqSize)} ${fmt(sqY + sqSize * 0.5)} l S`);
    cmds.push(`${fmt(sqX + sqSize * 0.5)} ${fmt(sqY)} m ${fmt(sqX + sqSize * 0.5)} ${fmt(sqY + sqSize)} l S`);
    cmds.push('BT /F1 7.5 Tf 0.2 0.2 0.2 rg');
    cmds.push(`${fmt(sqX + 6)} ${fmt(sqY + sqSize - 14)} Td (5.0 cm x 5.0 cm) Tj`);
    cmds.push(`0 -10 Td (100% Scale Check) Tj`);
    cmds.push('ET');
    cmds.push('Q');
  }

  // 4. Clipped 1:1 pattern vector geometry
  cmds.push('q');
  cmds.push(`${fmt(m)} ${fmt(m)} ${fmt(innerW)} ${fmt(innerH)} re W n`);

  for (let pi = 0; pi < panels.length; pi++) {
    const panel = panels[pi]!;
    const box = panelBoxes[pi]!;
    if (box.maxX < tile.xMin || box.minX > tile.xMax + overlapX || box.maxY < tile.yMin - overlapY || box.minY > tile.yMax) {
      continue;
    }

    const ox = panel.canvasOffset.x;
    const oy = panel.canvasOffset.y;
    const n = panel.points.length;

    // Outline (solid crisp black with true cubic Bezier curves)
    cmds.push('0.08 0.08 0.10 RG 1.0 w [] 0 d 1 J 1 j');
    const first = panel.points[0]!;
    cmds.push(`${fmt(toX(first.x + ox))} ${fmt(toY(first.y + oy))} m`);
    for (let i = 0; i < n; i++) {
      const a = panel.points[i]!;
      const b = panel.points[(i + 1) % n]!;
      const { c1, c2, p1, curved } = edgeCurve(a, b);
      if (curved) {
        cmds.push(
          [c1, c2, p1].map((p) => `${fmt(toX(p.x + ox))} ${fmt(toY(p.y + oy))}`).join(' ') + ' c',
        );
      } else {
        cmds.push(`${fmt(toX(p1.x + ox))} ${fmt(toY(p1.y + oy))} l`);
      }
    }
    cmds.push('h S');

    // Inner lines and sewing marks: seam allowance in red, the rest in dark grey
    for (const { kind, points, dashed, closed } of [...innerLinePaths(panel), ...markLines(panel, opts.marks)]) {
      cmds.push(kind === 'allowance' ? '0.85 0.14 0.24 RG 0.65 w' : '0.3 0.3 0.33 RG 0.7 w');
      cmds.push(dashed ? '[5 3] 0 d' : '[] 0 d');
      points.forEach((p, k) => cmds.push(`${fmt(toX(p.x + ox))} ${fmt(toY(p.y + oy))} ${k ? 'l' : 'm'}`));
      cmds.push(closed ? 'h S' : 'S');
    }

    // Panel name centered in panel bbox
    const cx = (box.minX + box.maxX) * 0.5;
    const cy = (box.minY + box.maxY) * 0.5;
    const allowances = opts.marks.has('allowance') ? [...new Set(panel.points.map(allowanceOf))] : [0];
    const allowanceText = allowances.length > 1 ? 'varying' : `${allowances[0]!.toFixed(1)}cm`;
    const label = `${panel.name}${isCord(panel) ? ', round cord' : ''}${Math.max(...allowances) > 0 ? ` (+${allowanceText} SA)` : ''}`;
    cmds.push('BT /F1 10 Tf 0.12 0.12 0.14 rg');
    cmds.push(`${fmt(toX(cx) - label.length * 2.6)} ${fmt(toY(cy) + 6)} Td`);
    cmds.push(`(${escapePdfText(label)}) Tj`);
    cmds.push('ET');
  }

  cmds.push('Q');
  return cmds.join('\n');
}

/**
 * Generate a real 1:1 physical-scale vector PDF 1.4 binary for home (Letter/A4 tiled)
 * or copy-shop (A0 plotter) printing.
 */
export function exportPanelsToPdf(panels: PatternPanel[], opts: PdfExportOptions): Uint8Array {
  const validPanels = panels.filter((p) => p.points.length >= 3);
  const spec = PAPER_SPECS[opts.paper];
  const plan = planPdfTiles(validPanels, opts.paper, opts.marks, opts.overlapCm);
  const pad = padFor(validPanels, opts.marks);
  const panelBoxes = validPanels.map((p) => panelWorldBBox(p, pad));

  const tiles =
    plan.nonEmptyTiles.length > 0
      ? plan.nonEmptyTiles
      : [{ col: 0, row: 0, xMin: 0, yMin: 0, xMax: spec.widthCm - 2 * spec.marginCm, yMax: spec.heightCm - 2 * spec.marginCm }];

  return buildPdf(
    tiles.map((tile, i) => buildPageStream(validPanels, panelBoxes, tile, plan, i, tiles.length, spec, opts)),
    pt(spec.widthCm),
    pt(spec.heightCm),
  );
}

/** A PDF of pages of one size, in points, from their drawing commands. Text can use the font /F1. */
export function buildPdf(streams: string[], pageW: number, pageH: number): Uint8Array {
  // Assemble PDF objects:
  // 1 = Catalog, 2 = Pages, 3 = Font (Helvetica), then pairs (Page, ContentStream)
  const objects: string[] = [];
  const pageObjNums: number[] = [];

  // Placeholder slots for 1, 2, 3
  objects.push(''); // obj 1
  objects.push(''); // obj 2
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'); // obj 3

  for (const stream of streams) {
    const contentObjNum = objects.length + 1;
    objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);

    const pageObjNum = objects.length + 1;
    pageObjNums.push(pageObjNum);
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${fmt(pageW)} ${fmt(pageH)}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObjNum} 0 R >>`,
    );
  }

  objects[0] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[1] = `<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageObjNums.length} >>`;

  // Serialize with exact byte offsets for xref table
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let byteOffset = 0;

  const pushStr = (s: string) => {
    const b = encoder.encode(s);
    chunks.push(b);
    byteOffset += b.byteLength;
  };

  pushStr('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');

  for (let i = 0; i < objects.length; i++) {
    offsets.push(byteOffset);
    pushStr(`${i + 1} 0 obj\n${objects[i]}\nendobj\n`);
  }

  const xrefOffset = byteOffset;
  pushStr(`xref\n0 ${objects.length + 1}\n`);
  pushStr('0000000000 65535 f \n');
  for (const off of offsets) {
    pushStr(`${String(off).padStart(10, '0')} 00000 n \n`);
  }
  pushStr(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  const totalLen = chunks.reduce((acc, c) => acc + c.byteLength, 0);
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.byteLength;
  }
  return out;
}

import { describe, expect, it } from 'vitest';
import { createBodiceALineDress, createSimpleTop } from '../src/pattern/presets';
import { MARK_KINDS } from '../src/pattern/marks';
import { exportPanelsToPdf, planPdfTiles } from '../src/pattern/pdfExport';

const marks = new Set(MARK_KINDS);

describe('1:1 Pattern PDF Export', () => {
  it('plans multi-page tiles for US Letter / A4 and fewer sheets for A0', () => {
    const { panels } = createBodiceALineDress();
    const letter = planPdfTiles(panels, 'letter', marks, 0);
    const a4 = planPdfTiles(panels, 'a4', marks, 0);
    const a0 = planPdfTiles(panels, 'a0', marks, 0);

    expect(letter.totalPages).toBeGreaterThan(1);
    expect(a4.totalPages).toBeGreaterThan(1);
    expect(a0.totalPages).toBeGreaterThanOrEqual(1);
    expect(a0.totalPages).toBeLessThan(letter.totalPages);
  });

  it('produces a valid PDF 1.4 binary with exact MediaBox, 5cm scale check, and xref', () => {
    const { panels } = createSimpleTop();
    const bytes = exportPanelsToPdf(panels, {
      projectName: 'Classic Top',
      paper: 'letter',
      marks,
      overlapCm: 1,
    });
    const text = new TextDecoder('latin1').decode(bytes);

    expect(text.startsWith('%PDF-1.4\n')).toBe(true);
    expect(text).toContain('/MediaBox [0 0 612 792]');
    expect(text).toContain('5.0 cm x 5.0 cm');
    expect(text).toContain('100% Scale Check');
    expect(text).toContain('xref\n');
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
  });

  it('repeats a strip on neighbouring pages, but only in directions with several pages', () => {
    const { panels } = createBodiceALineDress();
    const { overlapX, overlapY, nonEmptyTiles } = planPdfTiles(panels, 'a4', marks, 1.5);
    expect([overlapX, overlapY]).toEqual([1.5, 1.5]);
    for (const tile of nonEmptyTiles) {
      expect(tile.xMax - tile.xMin).toBeCloseTo(21 - 2.4 - 1.5);
      expect(tile.yMax - tile.yMin).toBeCloseTo(29.7 - 2.4 - 1.5);
    }

    const small = [{ ...panels[0]!, points: [{ x: 0, y: 0 }, { x: 16, y: 0 }, { x: 16, y: 40 }] }];
    const column = planPdfTiles(small, 'a4', new Set(), 1.5);
    expect([column.cols, column.rows, column.overlapX, column.overlapY]).toEqual([1, 2, 0, 1.5]);
  });
});

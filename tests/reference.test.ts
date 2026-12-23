import { describe, expect, it } from 'vitest';
import { scaleSheetToLine, sheetSize } from '../src/pattern/reference';
import { parseProjectJson, serializeProject } from '../src/project/storage';
import { paperToOverlay } from '../src/ui/SheetLayer';
import type { GarmentProject, SheetReference } from '../src/types';

const sheet: SheetReference = {
  fileId: 'pdf-1',
  name: 'pattern.pdf',
  page: 1,
  pageCount: 1,
  pageWidth: 20,
  pageHeight: 30,
  scale: 1,
  x: 100,
  y: 50,
  hidden: false,
};

function project(reference?: SheetReference, referenceFile?: string): GarmentProject {
  return { name: 'P', panels: [], seams: [], fabrics: [], selectedPanelId: null, reference, referenceFile };
}

describe('reference sheet', () => {
  it('makes the drawn line as long as asked and keeps its start in place', () => {
    const a = { x: 104, y: 48 };
    const scaled = scaleSheetToLine(sheet, a, { x: 107, y: 44 }, 10)!; // the line is 5 cm long
    expect(scaled.scale).toBeCloseTo(2);
    expect(sheetSize(scaled)).toEqual({ width: 40, height: 60 });
    // The same spot of the page is still under `a`.
    expect((a.x - scaled.x) / scaled.scale).toBeCloseTo(a.x - sheet.x);
    expect((a.y - scaled.y) / scaled.scale).toBeCloseTo(a.y - sheet.y);
  });

  it('refuses lines and lengths without a usable size', () => {
    const a = { x: 0, y: 0 };
    expect(scaleSheetToLine(sheet, a, a, 10)).toBeNull();
    expect(scaleSheetToLine(sheet, a, { x: 1, y: 0 }, 0)).toBeNull();
    expect(scaleSheetToLine(sheet, a, { x: 1, y: 0 }, -5)).toBeNull();
    expect(scaleSheetToLine(sheet, a, { x: 1, y: 0 }, Number.NaN)).toBeNull();
  });

  it('is saved with the project, with its file only when that is passed in', () => {
    expect(parseProjectJson(serializeProject(project(sheet)))!.reference).toEqual(sheet);
    expect(parseProjectJson(serializeProject(project(sheet)))!.referenceFile).toBeUndefined();
    const file = 'data:application/pdf;base64,JVBERg==';
    expect(parseProjectJson(serializeProject(project(sheet, file)))!.referenceFile).toBe(file);
  });

  it('is dropped when damaged, without losing the project', () => {
    const restored = parseProjectJson(serializeProject(project({ ...sheet, scale: 0 })));
    expect(restored).not.toBeNull();
    expect(restored!.reference).toBeUndefined();
  });

  it('turns paper black and ink light, and keeps red red', () => {
    const pixels = new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255, 255, 0, 0, 255]);
    paperToOverlay(pixels);
    expect([...pixels]).toEqual([0, 0, 0, 255, 255, 255, 255, 255, 255, 0, 0, 255]);
  });
});

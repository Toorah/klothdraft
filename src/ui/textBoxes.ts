// Text boxes on the drafting table: where their lines break, their size, and how they are drawn. Text is in the size
// of the table (cm), so a box keeps its place beside the pieces at any zoom.
import type { TextBox, Vec2 } from '../types';
import { themeFont, themeValue } from './theme';

/** All relative to the size of the text. */
const LINE_HEIGHT = 1.35;
const PADDING = 0.6;
const MAX_WIDTH = 18;
/** Text is measured at this size (px). */
const MEASURE_SIZE = 100;

/** Lines of at most `maxWidth`, broken at spaces, or inside a word that is longer than a line. */
export function wrapText(text: string, maxWidth: number, measure: (text: string) => number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line: string | null = null;
    for (const word of paragraph.split(' ')) {
      const longer: string = line === null ? word : `${line} ${word}`;
      if (measure(longer) <= maxWidth) {
        line = longer;
        continue;
      }
      if (line !== null) lines.push(line);
      line = '';
      for (const char of word) {
        if (line && measure(line + char) > maxWidth) {
          lines.push(line);
          line = '';
        }
        line += char;
      }
    }
    lines.push(line ?? '');
  }
  return lines;
}

interface Layout {
  lines: string[];
  /** Of the whole box (cm). */
  width: number;
  height: number;
}

export class TextBoxes {
  private layouts = new WeakMap<TextBox, Layout>();

  constructor(private readonly ctx: CanvasRenderingContext2D) {}

  /** The font changed, so lines may break elsewhere. */
  measureAgain(): void {
    this.layouts = new WeakMap();
  }

  layout(box: TextBox): Layout {
    let layout = this.layouts.get(box);
    if (!layout) {
      const { ctx } = this;
      ctx.save();
      ctx.font = `400 ${MEASURE_SIZE}px ${themeFont()}`;
      const measure = (text: string) => ctx.measureText(text).width / MEASURE_SIZE;
      const lines = wrapText(box.text, MAX_WIDTH, measure);
      const width = Math.max(1, ...lines.map(measure));
      ctx.restore();
      layout = {
        lines,
        width: (width + 2 * PADDING) * box.size,
        height: (lines.length * LINE_HEIGHT + 2 * PADDING) * box.size,
      };
      this.layouts.set(box, layout);
    }
    return layout;
  }

  /** `at` is the top left corner on screen and `scale` the pixels per cm. */
  draw(box: TextBox, at: Vec2, scale: number, selected: boolean): void {
    const { ctx } = this;
    const { lines, width, height } = this.layout(box);
    const size = box.size * scale;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(at.x, at.y, width * scale, height * scale, Math.min(6, size * 0.4));
    ctx.fillStyle = themeValue('draft-label-bg');
    ctx.fill();
    ctx.strokeStyle = themeValue(selected ? 'draft-point-active' : 'draft-label-border');
    ctx.lineWidth = selected ? 2 : 1;
    ctx.stroke();
    ctx.font = `400 ${size}px ${themeFont()}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = themeValue('draft-label-text');
    lines.forEach((line, i) => {
      ctx.fillText(line, at.x + PADDING * size, at.y + (PADDING + (i + 0.5) * LINE_HEIGHT) * size);
    });
    ctx.restore();
  }

  /** Lays the field in which the text is typed over its box. */
  placeEditor(field: HTMLTextAreaElement, at: Vec2, size: number): void {
    Object.assign(field.style, {
      left: `${at.x}px`,
      top: `${at.y}px`,
      width: `${(MAX_WIDTH + 2 * PADDING) * size + 2}px`,
      padding: `${PADDING * size}px`,
      font: `400 ${size}px/${LINE_HEIGHT} ${themeFont()}`,
      height: 'auto',
    });
    field.style.height = `${field.scrollHeight + 2}px`;
  }
}

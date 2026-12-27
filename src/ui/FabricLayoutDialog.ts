// File > Lay out on fabric: the pieces of one fabric on a roll, and the length they need or whether they fit.
import { polygonCentroid } from '../pattern/curve';
import { layOnFabric, type FabricLayout } from '../pattern/fabricLayout';
import { wornPieces } from '../pattern/layers';
import { isCord } from '../pattern/ties';
import { innerLinePaths, markLines, type MarkKind } from '../pattern/marks';
import { linePolygon } from '../pattern/holes';
import type { GarmentProject, Vec2 } from '../types';

const MARKS: ReadonlySet<MarkKind> = new Set(['darts', 'pleats', 'notches', 'grain']);
/** Between the lengths written along the roll (cm). */
const SCALE_STEP = 50;

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** The start of the roll is on the left. `rollLength` is the length of the user's fabric, if it was entered. */
function layoutPicture({ placed, length }: FabricLayout, width: number, rollLength: number | null): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const add = (tag: string, attributes: Record<string, string | number>, text = '') => {
    const el = document.createElementNS(ns, tag);
    for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, String(value));
    el.textContent = text;
    svg.append(el);
  };
  const path = (points: Vec2[], className: string, closed = false) =>
    add('path', { class: className, d: `M ${points.map((p) => `${p.x} ${width - p.y}`).join(' L ')}${closed ? ' Z' : ''}` });

  const shown = Math.max(length, rollLength ?? 0);
  const font = Math.max(shown / 60, width / 30);
  svg.setAttribute('viewBox', `${-font} ${-font / 2} ${shown + 2 * font} ${width + 2.5 * font}`);
  add('rect', { class: 'fabric', width: rollLength ?? length, height: width });
  for (const { panel, outline, toFabric } of placed) {
    path(outline, 'cut', true);
    path(linePolygon(panel).map(toFabric), 'sew', true);
    for (const line of [...innerLinePaths(panel), ...markLines(panel, MARKS)]) path(line.points.map(toFabric), 'sew', line.closed);
  }
  for (const { panel, outline } of placed) {
    const xs = outline.map((p) => p.x);
    const size = Math.min(font, ((Math.max(...xs) - Math.min(...xs)) / Math.max(panel.name.length, 1)) * 1.6);
    const { x, y } = polygonCentroid(outline);
    add('text', { x, y: width - y - size / 2, 'font-size': size }, panel.name); // above the grainline
  }
  if (rollLength !== null) path([{ x: rollLength, y: 0 }, { x: rollLength, y: width }], 'end');
  for (let at = 0; at <= shown; at += SCALE_STEP) add('text', { class: 'scale', x: at, y: width + 1.4 * font, 'font-size': font }, `${at}`);
  return svg;
}

export function initFabricLayout(closeMenus: () => void, getProject: () => GarmentProject): void {
  const modal = byId('layout-modal');
  const fabricSelect = byId<HTMLSelectElement>('layout-fabric');
  const widthInput = byId<HTMLInputElement>('layout-width');
  const lengthInput = byId<HTMLInputElement>('layout-length');
  const turnInput = byId<HTMLInputElement>('layout-turn');
  const result = byId('layout-result');
  const picture = byId('layout-picture');

  const update = () => {
    const show = (text: string, isShort = false) => {
      result.textContent = text;
      result.classList.toggle('short', isShort);
    };
    picture.replaceChildren();
    const panels = wornPieces(getProject()).filter((p) => p.points.length >= 3 && !isCord(p) && p.fabricId === fabricSelect.value);
    if (panels.length === 0) return show('There are no pieces to lay out.');
    if (!widthInput.value || !widthInput.checkValidity()) return show('Enter the width of the fabric, from 1 to 500 cm.');
    if (!lengthInput.checkValidity()) return show('Enter a length from 1 to 10000 cm, or leave it empty.');

    const width = Number(widthInput.value);
    const rollLength = lengthInput.value ? Number(lengthInput.value) : null;
    const layout = layOnFabric(panels, width, turnInput.checked);
    const { length, placed, tooWide } = layout;
    const over = rollLength === null ? 0 : length - rollLength;
    const sentences: string[] = [];
    if (tooWide.length > 0) {
      sentences.push(`Too wide for this fabric: ${tooWide.map((p) => `${p.panel.name} (${Math.ceil(p.width)} cm)`).join(', ')}.`);
    }
    if (placed.length > 0) {
      const several = placed.length > 1;
      const what = `The ${tooWide.length > 0 ? 'other ' : ''}${several ? 'pieces need' : 'piece needs'}`;
      const needs = `${what} ${Math.ceil(length - 1e-6)} cm of fabric`;
      if (rollLength === null) sentences.push(`${needs}.`);
      else if (over > 1e-6) sentences.push(`${needs} in this layout, ${Math.ceil(over)} cm more than you have.`);
      else sentences.push(`${needs}, so ${several ? 'they fit' : 'it fits'}.`);
      picture.append(layoutPicture(layout, width, rollLength));
    }
    show(sentences.join(' '), over > 1e-6 || tooWide.length > 0);
  };

  byId('mi-fabric-layout').addEventListener('click', () => {
    closeMenus();
    const project = getProject();
    const used = new Set(wornPieces(project).filter((p) => !isCord(p)).map((p) => p.fabricId));
    const before = fabricSelect.value;
    fabricSelect.replaceChildren(...project.fabrics.filter((f) => used.has(f.id)).map((f) => new Option(f.name, f.id)));
    if (used.has(before)) fabricSelect.value = before;
    modal.hidden = false;
    update();
    widthInput.focus(); // keys must not reach the pieces behind the dialog
  });
  fabricSelect.addEventListener('change', update);
  for (const input of [widthInput, lengthInput, turnInput]) input.addEventListener('input', update);
  byId('btn-layout-close').addEventListener('click', () => (modal.hidden = true));
  modal.addEventListener('click', (e) => {
    if (e.target === modal) modal.hidden = true;
  });
}

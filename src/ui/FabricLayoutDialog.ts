// File > Lay out on fabric: the pieces of one fabric on a roll, and the length they need or whether they fit. Pieces
// can be dragged. The settings and places are kept in the project, by fabric.
import { layOnFabric, type FabricLayout, type PlacedPiece } from '../pattern/fabricLayout';
import { wornPieces } from '../pattern/layers';
import { labelSpot, layoutPlanPdf, pieceLabel, pieceLines, repeatLines, scaleMarks } from '../pattern/layoutPlan';
import type { GarmentProject, LayoutSpot, SavedLayout, Vec2 } from '../types';

export interface FabricLayoutCallbacks {
  getProject(): GarmentProject;
  /** The layout kept in the project has changed. */
  onChange(): void;
  onSavePlan(projectName: string, pdf: Uint8Array): void;
}

const NS = 'http://www.w3.org/2000/svg';
const DEFAULT_WIDTH = 140;

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** The start of the roll is on the left. Each piece is a group with its id in data-piece. */
function layoutPicture(layout: FabricLayout, settings: SavedLayout, chosen: string | null): SVGSVGElement {
  const { placed, length, width, folded, overlaps } = layout;
  const svg = document.createElementNS(NS, 'svg');
  const add = (parent: Element, tag: string, attributes: Record<string, string | number>, text = '') => {
    const el = document.createElementNS(NS, tag);
    for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, String(value));
    if (text) el.textContent = text;
    parent.append(el);
    return el;
  };
  const path = (parent: Element, points: Vec2[], className: string, closed = false) =>
    add(parent, 'path', { class: className, d: `M ${points.map((p) => `${p.x} ${width - p.y}`).join(' L ')}${closed ? ' Z' : ''}` });

  const rollLength = settings.length;
  const shown = Math.max(length, rollLength ?? 0);
  const font = Math.max(shown / 60, width / 30);
  svg.setAttribute('viewBox', `${-font} ${-font / 2} ${shown + 2 * font} ${width + 2.5 * font}`);
  add(svg, 'rect', { class: 'fabric', width: rollLength ?? length, height: width });
  // Of a piece on the fold only the half above it is drawn.
  add(add(svg, 'clipPath', { id: 'layout-fold' }), 'rect', { x: -1e5, y: -1e5, width: 2e5, height: 1e5 + width });
  const bad = new Set(overlaps.flat());
  for (const piece of placed) {
    const className = `piece${piece.id === chosen ? ' chosen' : ''}${bad.has(piece) ? ' overlaps' : ''}`;
    const group = add(svg, 'g', { class: className, 'data-piece': piece.id });
    path(group, piece.outline, 'cut', true);
    const inner = add(group, 'g', piece.way === 'fold' ? { 'clip-path': 'url(#layout-fold)' } : {});
    for (const { points, closed } of pieceLines(piece)) path(inner, points, 'sew', closed);
    const { at, size } = labelSpot(piece, font);
    add(group, 'text', { x: at.x, y: width - at.y, 'font-size': size }, pieceLabel(piece));
  }
  for (const line of repeatLines(layout, settings, shown)) path(svg, line, 'repeat');
  if (rollLength) path(svg, [{ x: rollLength, y: 0 }, { x: rollLength, y: width }], 'end');
  for (const at of scaleMarks(shown)) add(svg, 'text', { class: 'scale', x: at, y: width + 1.4 * font, 'font-size': font }, `${at}`);
  if (folded) add(svg, 'text', { class: 'scale', x: 25, y: width + 1.4 * font, 'font-size': font }, 'Fold');
  return svg;
}

export function initFabricLayout(closeMenus: () => void, { getProject, onChange, onSavePlan }: FabricLayoutCallbacks): void {
  const modal = byId('layout-modal');
  const fabricSelect = byId<HTMLSelectElement>('layout-fabric');
  const [widthInput, lengthInput, alongInput, acrossInput] = ['width', 'length', 'along', 'across'].map((name) =>
    byId<HTMLInputElement>(`layout-${name}`),
  ) as [HTMLInputElement, HTMLInputElement, HTMLInputElement, HTMLInputElement];
  const [foldedInput, turnInput, matchInput] = ['folded', 'turn', 'match'].map((name) =>
    byId<HTMLInputElement>(`layout-${name}`),
  ) as [HTMLInputElement, HTMLInputElement, HTMLInputElement];
  const result = byId('layout-result');
  const picture = byId('layout-picture');
  const note = byId('layout-note');
  const turnBtn = byId<HTMLButtonElement>('btn-layout-turn');
  const autoBtn = byId<HTMLButtonElement>('btn-layout-auto');
  const planBtn = byId<HTMLButtonElement>('btn-layout-plan');
  let chosen: string | null = null;
  let layout: FabricLayout | null = null;

  const settingsOf = (): SavedLayout => getProject().layouts?.[fabricSelect.value] ?? { width: DEFAULT_WIDTH };
  const store = (settings: SavedLayout) => {
    const project = getProject();
    project.layouts = { ...project.layouts, [fabricSelect.value]: settings };
    onChange();
  };

  /** Shows the stored settings of the fabric in the fields. */
  const fill = () => {
    const settings = settingsOf();
    widthInput.value = String(settings.width);
    lengthInput.value = String(settings.length ?? '');
    alongInput.value = String(settings.along ?? '');
    acrossInput.value = String(settings.across ?? '');
    foldedInput.checked = !!settings.folded;
    turnInput.checked = !!settings.turn;
    matchInput.checked = !!settings.match;
  };

  /** What is wrong with the fields, if anything. */
  const problem = (): string => {
    if (!widthInput.value || !widthInput.checkValidity()) return 'Enter the width of the fabric, from 1 to 500 cm.';
    if (!lengthInput.checkValidity()) return 'Enter a length from 1 to 10000 cm, or leave it empty.';
    if (!matchInput.checked) return '';
    if (!alongInput.checkValidity() || !acrossInput.checkValidity()) return 'Enter repeats from 0.5 to 500 cm.';
    return alongInput.value || acrossInput.value ? '' : 'Enter how often the stripes or checks repeat. For stripes, one of the two is enough.';
  };

  const describe = ({ length, placed, tooWide, unmatched, overlaps }: FabricLayout, rollLength?: number): string => {
    const sentences: string[] = [];
    if (overlaps.length > 0) {
      sentences.push(`Pieces overlap: ${overlaps.map(([a, b]) => `${a.name} and ${b.name}`).join(', ')}.`);
    }
    if (tooWide.length > 0) {
      sentences.push(`Too wide for this fabric: ${tooWide.map((p) => `${p.name} (${Math.ceil(p.width)} cm)`).join(', ')}.`);
    }
    if (unmatched.length > 0) {
      sentences.push(`Too wide to match across the fabric: ${unmatched.map((p) => p.name).join(', ')}.`);
    }
    if (placed.length > 0) {
      const several = placed.length > 1 || placed[0]!.panels.length > 1;
      const what = `The ${tooWide.length > 0 ? 'other ' : ''}${several ? 'pieces need' : 'piece needs'}`;
      const needs = `${what} ${Math.ceil(length - 1e-6)} cm of fabric`;
      const over = rollLength ? length - rollLength : 0;
      if (!rollLength) sentences.push(`${needs}.`);
      else if (over > 1e-6) sentences.push(`${needs} in this layout, ${Math.ceil(over)} cm more than you have.`);
      else sentences.push(`${needs}, so ${several ? 'they fit' : 'it fits'}.`);
    }
    return sentences.join(' ');
  };

  const update = () => {
    const settings = settingsOf();
    const match = matchInput.checked;
    byId('layout-repeats').hidden = !match;
    foldedInput.disabled = turnInput.disabled = match;
    const project = getProject();
    const panels = wornPieces(project).filter((p) => p.points.length >= 3 && p.fabricId === fabricSelect.value);
    const wrong = panels.length === 0 ? 'There are no pieces to lay out.' : problem();
    layout = wrong ? null : layOnFabric(panels, project.seams, settings, settings.spots);
    picture.replaceChildren();
    if (layout && layout.placed.length > 0) picture.append(layoutPicture(layout, settings, chosen));
    const rollLength = settings.length;
    result.textContent = layout ? describe(layout, rollLength) : wrong;
    const isShort = !!layout && !!rollLength && layout.length > rollLength + 1e-6;
    result.classList.toggle('short', !!layout && (isShort || layout.tooWide.length > 0 || layout.overlaps.length > 0));
    note.textContent = [
      settings.folded && !match
        ? 'Pieces that mirror each other are cut together, through both layers. A piece with two equal halves is cut on the fold. “One layer” means that the piece is cut from only one of the two.'
        : 'Every piece is cut once, from a single layer.',
      match
        ? 'The lines show where the pattern repeats. Seams along the grain match from their lower end, others in the middle. A piece with several seams can only match at one or some of them. Matching needs flat fabric and all pieces the same way up.'
        : 'Keep pieces the same way up for velvet and for prints with a direction.',
      'Drag a piece to move it. The grain runs along the length, and seam allowance is included. A shorter layout may exist.',
    ].join(' ');
    const isChosen = !!layout?.placed.some((p) => p.id === chosen);
    turnBtn.hidden = match || !turnInput.checked;
    turnBtn.disabled = !isChosen;
    autoBtn.hidden = !layout?.byHand;
    planBtn.disabled = !layout || layout.placed.length === 0;
  };

  /** Keeps the places of all pieces, with one of them changed. */
  const place = (piece: PlacedPiece, at: Vec2, turned: boolean) => {
    const spots = layout!.placed.map((p): LayoutSpot => {
      const spot = p === piece ? { ...at, turned } : p;
      return { id: p.id, x: spot.x, y: spot.y, ...(spot.turned && { turned: true as const }) };
    });
    store({ ...settingsOf(), spots });
    update();
  };

  picture.addEventListener('pointerdown', (e) => {
    const group = (e.target as Element).closest<SVGGElement>('.piece');
    const svg = picture.querySelector('svg');
    const piece = layout?.placed.find((p) => p.id === group?.dataset.piece);
    if (!group || !svg || !piece || e.button !== 0) return;
    e.preventDefault();
    chosen = piece.id;
    for (const el of svg.querySelectorAll('.piece')) el.classList.toggle('chosen', el === group);
    // Draw it over the others. A touch ends if its own element is moved, so the others go under it.
    for (const el of svg.querySelectorAll('.piece')) if (el !== group) group.before(el);
    turnBtn.disabled = false;
    const toCm = svg.getScreenCTM()!.inverse();
    let at: Vec2 = piece;
    group.setPointerCapture(e.pointerId);
    const move = (to: PointerEvent) => {
      if (to.pointerId !== e.pointerId) return;
      at = piece.snap({ x: piece.x + (to.clientX - e.clientX) * toCm.a, y: piece.y - (to.clientY - e.clientY) * toCm.d });
      group.setAttribute('transform', `translate(${at.x - piece.x} ${piece.y - at.y})`);
    };
    const stop = (to: PointerEvent) => {
      if (to.pointerId !== e.pointerId) return;
      for (const [type, listener] of listeners) group.removeEventListener(type, listener);
      if (to.type === 'pointerup' && (at.x !== piece.x || at.y !== piece.y)) place(piece, at, piece.turned);
      else group.removeAttribute('transform');
    };
    const listeners = [['pointermove', move], ['pointerup', stop], ['pointercancel', stop]] as const;
    for (const [type, listener] of listeners) group.addEventListener(type, listener);
  });
  // A finger on a piece moves it instead of scrolling the window; touch-action does not work inside a drawing.
  picture.addEventListener('touchstart', (e) => {
    if ((e.target as Element).closest('.piece')) e.preventDefault();
  }, { passive: false });
  turnBtn.addEventListener('click', () => {
    const piece = layout?.placed.find((p) => p.id === chosen);
    if (piece) place(piece, piece, !piece.turned);
  });
  autoBtn.addEventListener('click', () => {
    const { spots: _, ...settings } = settingsOf();
    store(settings);
    update();
  });
  planBtn.addEventListener('click', () => {
    if (layout) onSavePlan(getProject().name, layoutPlanPdf(layout, settingsOf(), getProject().name, fabricSelect.selectedOptions[0]!.text));
  });

  /** Reads the fields. Pieces moved by hand stay where they are if only the length of the roll changes. */
  const read = (e: Event) => {
    if (!problem()) {
      const cm = (input: HTMLInputElement) => (input.value ? Number(input.value) : undefined);
      const { spots } = settingsOf();
      const settings: SavedLayout = { width: Number(widthInput.value) };
      for (const [key, input] of [['length', lengthInput], ['along', alongInput], ['across', acrossInput]] as const) {
        const value = input.checkValidity() ? cm(input) : undefined;
        if (value) settings[key] = value;
      }
      for (const [key, input] of [['folded', foldedInput], ['turn', turnInput], ['match', matchInput]] as const) {
        if (input.checked) settings[key] = true;
      }
      if (spots && e.target === lengthInput) settings.spots = spots;
      store(settings);
    }
    update();
  };
  for (const input of [widthInput, lengthInput, alongInput, acrossInput, foldedInput, turnInput, matchInput]) input.addEventListener('input', read);
  fabricSelect.addEventListener('change', () => {
    chosen = null;
    fill();
    update();
  });

  byId('mi-fabric-layout').addEventListener('click', () => {
    closeMenus();
    const project = getProject();
    const used = new Set(wornPieces(project).map((p) => p.fabricId));
    const before = fabricSelect.value;
    fabricSelect.replaceChildren(...project.fabrics.filter((f) => used.has(f.id)).map((f) => new Option(f.name, f.id)));
    if (used.has(before)) fabricSelect.value = before;
    chosen = null;
    fill();
    modal.hidden = false;
    update();
    fabricSelect.focus(); // keys must not reach the pieces behind the dialog
  });
  byId('btn-layout-close').addEventListener('click', () => (modal.hidden = true));
  modal.addEventListener('click', (e) => {
    if (e.target === modal) modal.hidden = true;
  });
}

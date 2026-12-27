// Changed from upstream Atelier 3D: rewritten as a fabric manager with a list view and an edit view; pictures of the fabrics.
// It is the panel of the Fabrics page, where FabricSheet shows the fabric picked here.
import type { FabricPreset } from '../types';
import { hexToRgb, isBuiltInFabric, rgbToHex } from '../fabric/presets';

export interface FabricPanelCallbacks {
  /** Put a fabric on the selected piece, or on every piece when none is selected. */
  onUse(fabricId: string): void;
  /** Add a fabric, copied from `source` if given. Returns its id. */
  onCreate(source: FabricPreset | null): string;
  /** `physical` is true when the cloth has to be simulated again. */
  onEdit(fabric: FabricPreset, physical: boolean): void;
  onDelete(fabric: FabricPreset): void;
  onError(message: string): void;
}

/** A picture of a fabric as a data URL, or undefined while there is none; see FabricPictures. */
export type PictureOf = (fabric: FabricPreset) => string | undefined;

/** Headings of the built-in fabrics. */
const GROUPS: ReadonlyArray<[FabricPreset['category'], string]> = [
  ['sheer', 'Light and sheer'],
  ['woven', 'Woven'],
  ['knit', 'Knits'],
  ['heavy', 'Heavy'],
];

/** All fabrics under their headings. */
export function groupFabrics(fabrics: FabricPreset[]): Array<[string, FabricPreset[]]> {
  const groups: Array<[string, FabricPreset[]]> = [['Your fabrics', fabrics.filter((f) => !isBuiltInFabric(f.id))]];
  for (const [category, heading] of GROUPS) {
    groups.push([heading, fabrics.filter((f) => isBuiltInFabric(f.id) && f.category === category)]);
  }
  return groups.filter(([, members]) => members.length > 0);
}

const WEIGHT_MIN = 20;
const WEIGHT_MAX = 600;
/** Photos are only shown as small swatches, and browser storage holds about 5 MB in all. */
const PHOTO_PX = 256;

/** The properties set by feel: a 0 to 100 position between two words. */
interface FeelSpec {
  key: 'stretch' | 'stiffness' | 'shine';
  label: string;
  low: string;
  high: string;
  physical: boolean;
  get(fabric: FabricPreset): number;
  set(fabric: FabricPreset, position: number): void;
}

/** Slider position (0 to 100) of a value on a logarithmic scale, and back. */
const toPosition = (value: number, min: number, max: number) =>
  Math.min(100, Math.max(0, Math.round((100 * Math.log(value / min)) / Math.log(max / min))));
const fromPosition = (position: number, min: number, max: number) => min * (max / min) ** (position / 100);

const FEEL: readonly FeelSpec[] = [
  {
    key: 'stretch',
    label: 'Stretch',
    low: 'Firm',
    high: 'Stretchy',
    physical: true,
    get: (f) => 100 - toPosition(f.triKe, 1, 40),
    set: (f, position) => {
      const next = fromPosition(100 - position, 1, 40);
      f.triKa *= next / f.triKe; // resistance to shearing follows, as in the built-in fabrics
      f.triKe = next;
    },
  },
  {
    key: 'stiffness',
    label: 'Stiffness',
    low: 'Soft',
    high: 'Stiff',
    physical: true,
    get: (f) => toPosition(f.edgeKe, 0.00005, 0.012),
    set: (f, position) => {
      f.edgeKe = fromPosition(position, 0.00005, 0.012);
    },
  },
  {
    key: 'shine',
    label: 'Shine',
    low: 'Matte',
    high: 'Shiny',
    physical: false,
    get: (f) => Math.round(f.sheen * 100),
    set: (f, position) => {
      f.sheen = position / 100;
    },
  },
];

const HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => HTML_ESCAPES[character] ?? character);
}

export function weightOf(fabric: FabricPreset): number {
  return Math.round(fabric.density * 1000);
}

/** Its photo, or else its picture in 3D, on its colour. */
export function chipStyle(fabric: FabricPreset, picture?: string): string {
  const url = fabric.textureUrl ?? picture;
  const photo = url ? `;background-image:url("${encodeURI(url)}")` : '';
  return `background-color:${rgbToHex(fabric.color)}${photo}`;
}

async function shrinkPhoto(file: File): Promise<string> {
  const image = await createImageBitmap(file);
  const side = Math.min(image.width, image.height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = Math.min(PHOTO_PX, side);
  canvas
    .getContext('2d')!
    .drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
  image.close();
  return canvas.toDataURL('image/jpeg', 0.8);
}

export class FabricPanel {
  private fabrics: FabricPreset[] = [];
  private worn: ReadonlySet<string> = new Set();
  private pieceName: string | null = null;
  private pieceCount = 0;
  /** The fabric open in the edit view, or null for the list. */
  private openId: string | null = null;
  /** The fabric on the sheet: the open one, or the one picked in the list. */
  private shownId = '';
  private listScroll = 0;
  private shownHtml = '';
  /** Missing until the 3D view has started, and where there is none. */
  private pictureOf: PictureOf = () => undefined;

  constructor(
    private readonly container: HTMLElement,
    private readonly callbacks: FabricPanelCallbacks,
  ) {
    container.addEventListener('click', (e) => this.handleClick(e));
    container.addEventListener('input', (e) => this.handleInput(e));
    container.addEventListener('change', (e) => this.handleChange(e));
  }

  /** `worn` holds the fabrics of the selected piece, or of all pieces when none is selected. */
  render(fabrics: FabricPreset[], worn: ReadonlySet<string>, pieceName: string | null, pieceCount: number): void {
    this.fabrics = fabrics;
    this.worn = worn;
    this.pieceName = pieceName;
    this.pieceCount = pieceCount;
    if (this.openId && !this.openFabric()) this.show(null);
    else if (this.openId) this.syncUseRow();
    else this.renderList();
  }

  setPictures(pictureOf: PictureOf): void {
    this.pictureOf = pictureOf;
    this.renderList();
  }

  /** New pictures are there, they have to be made again for another light, or the page was opened. */
  picturesReady(): void {
    if (!this.openId) this.renderList();
  }

  /** The fabric that the sheet is made of: until one is picked, one that is used on the garment. */
  get shown(): FabricPreset {
    return this.fabrics.find((f) => f.id === this.shownId) ?? this.fabrics.find((f) => this.worn.has(f.id)) ?? this.fabrics[0]!;
  }

  private openFabric(): FabricPreset | undefined {
    return this.fabrics.find((f) => f.id === this.openId);
  }

  private targetText(): string {
    if (this.pieceCount === 0) return '';
    return this.pieceName ?? 'every piece';
  }

  /** Switch between the list (null) and the edit view, keeping keyboard focus and the list's scroll position. */
  private show(id: string | null): void {
    const scroller = this.container.closest<HTMLElement>('.setup-panel');
    const previous = this.openId;
    if (!previous && scroller) this.listScroll = scroller.scrollTop;
    this.openId = id;
    const fabric = this.openFabric();
    if (fabric) {
      this.shownId = fabric.id;
      this.shownHtml = '';
      this.container.innerHTML = this.editMarkup(fabric);
      this.syncUseRow();
      this.container.querySelector<HTMLElement>('[data-action="back"]')?.focus({ preventScroll: true });
    } else {
      this.renderList();
      const row = this.container.querySelector<HTMLElement>(`[data-id="${CSS.escape(previous ?? '')}"] [data-action="open"]`);
      (row ?? this.container.querySelector<HTMLElement>('[data-action="new"]'))?.focus({ preventScroll: true });
    }
    if (scroller) scroller.scrollTop = fabric ? 0 : this.listScroll;
  }

  private renderList(): void {
    if (this.container.closest('[hidden]')) return; // opening the page does it, so no pictures are made for nothing
    const html = `
      <div class="fabric-head">
        <button type="button" class="btn" data-action="new" aria-label="New fabric"><svg><use href="#i-plus" /></svg>New fabric</button>
      </div>
      ${groupFabrics(this.fabrics)
        .map(([heading, members]) => `<h3>${heading}</h3><ul class="fabric-list">${members.map((f) => this.rowMarkup(f)).join('')}</ul>`)
        .join('')}`;
    if (html === this.shownHtml) return;

    const focused = document.activeElement instanceof HTMLElement && this.container.contains(document.activeElement)
      ? document.activeElement
      : null;
    const focusId = focused?.closest<HTMLElement>('[data-id]')?.dataset.id;
    this.shownHtml = html;
    this.container.innerHTML = html;
    if (focusId) {
      this.container
        .querySelector<HTMLElement>(`[data-id="${CSS.escape(focusId)}"] [data-action="${focused!.dataset.action}"]`)
        ?.focus({ preventScroll: true });
    }
  }

  private rowMarkup(fabric: FabricPreset): string {
    const shown = fabric === this.shown;
    const name = escapeHtml(fabric.name);
    const verb = isBuiltInFabric(fabric.id) ? 'View' : 'Edit';
    return `<li class="fabric-row${shown ? ' picked' : ''}" data-id="${escapeHtml(fabric.id)}">
      <button type="button" class="fabric-use" data-action="pick" aria-pressed="${shown}">
        <span class="fabric-chip" style="${escapeHtml(chipStyle(fabric, this.pictureOf(fabric)))}"></span>
        <span class="fabric-text"><span class="fabric-name">${name}</span><span class="fabric-sub">${weightOf(fabric)} g/m²</span></span>
      </button>
      <button type="button" class="btn quiet" data-action="open" aria-label="${verb}: ${name}">${verb}</button>
    </li>`;
  }

  private editMarkup(fabric: FabricPreset): string {
    const builtIn = isBuiltInFabric(fabric.id);
    const weight = weightOf(fabric);
    const feel = FEEL.map((spec) => {
      const position = spec.get(fabric);
      return `<div>
        <div class="fabric-feel"><label for="fabric-${spec.key}">${spec.label}</label><output data-out="${spec.key}">${position}</output></div>
        <input id="fabric-${spec.key}" data-feel="${spec.key}" type="range" min="0" max="100" step="1" value="${position}" />
        <div class="fabric-ends"><span>${spec.low}</span><span>${spec.high}</span></div>
      </div>`;
    }).join('');

    return `
      <div class="fabric-head">
        <button type="button" class="btn" data-action="back"><svg><use href="#i-back" /></svg>All fabrics</button>
      </div>
      <h2 class="fabric-title" data-role="title">${escapeHtml(fabric.name)}</h2>
      ${
        builtIn
          ? `<p class="fabric-hint">${escapeHtml(fabric.description)}</p>
             <p class="fabric-hint">Built-in fabrics stay as they are. Make a copy to change the colour or feel. Their weight, stretch and stiffness are estimates, not measurements.</p>
             <button type="button" class="btn primary" data-action="copy">Copy and edit</button>`
          : ''
      }
      <div class="fabric-use-row" data-role="use-row"></div>
      <fieldset class="fabric-form"${builtIn ? ' disabled' : ''}>
        ${
          builtIn
            ? ''
            : `<div class="field"><label for="fabric-name">Name</label>
                 <input id="fabric-name" data-prop="name" type="text" maxlength="60" autocomplete="off" value="${escapeHtml(fabric.name)}" /></div>`
        }
        <div class="field"><label for="fabric-color">Colour</label>
          <input id="fabric-color" data-prop="color" type="color" value="${rgbToHex(fabric.color)}" /></div>
        ${builtIn ? '' : `<div data-role="photo">${this.photoMarkup(fabric)}</div>`}
        <div>
          <div class="field"><label for="fabric-weight">Weight (g/m²)</label>
            <input id="fabric-weight" data-prop="weight" type="number" inputmode="numeric" min="${WEIGHT_MIN}" max="${WEIGHT_MAX}" step="5" value="${weight}" /></div>
          <input data-prop="weight-range" type="range" aria-label="Weight" min="${WEIGHT_MIN}" max="${WEIGHT_MAX}" step="5" value="${weight}" />
          <p class="measure-note" data-role="weight-note" role="status"></p>
        </div>
        ${feel}
      </fieldset>
      ${
        builtIn
          ? ''
          : `<p class="fabric-hint">Weight is usually given by the shop. Set stretch and stiffness by feel, next to a built-in fabric you know.</p>
             <div class="fabric-end-actions">
               <button type="button" class="btn" data-action="copy">Make a copy</button>
               <button type="button" class="btn danger" data-action="delete">Delete fabric</button>
             </div>`
      }`;
  }

  private photoMarkup(fabric: FabricPreset): string {
    return `<div class="field"><span>Photo</span>
        <span class="fabric-photo">
          ${fabric.textureUrl ? `<span class="fabric-chip" style="${escapeHtml(chipStyle(fabric))}"></span>` : ''}
          <input class="fabric-file" id="fabric-photo" data-prop="photo" type="file" accept="image/*" aria-label="Fabric photo" />
          <label class="btn" for="fabric-photo">${fabric.textureUrl ? 'Change' : 'Add photo'}</label>
          ${fabric.textureUrl ? '<button type="button" class="btn quiet" data-action="remove-photo">Remove</button>' : ''}
        </span></div>
      <p class="fabric-hint">Shown in the list only. The garment uses the colour.</p>`;
  }

  private syncUseRow(): void {
    const row = this.container.querySelector<HTMLElement>('[data-role="use-row"]');
    if (!row) return;
    const target = this.targetText();
    // With several fabrics worn, "every piece" still has pieces left to change.
    const done = this.worn.size === 1 && this.worn.has(this.openId!);
    const html = !target
      ? ''
      : done
        ? `<svg class="fabric-check"><use href="#i-check" /></svg><span>Used on ${escapeHtml(target)}</span>`
        : `<button type="button" class="btn" data-action="use">Use on ${escapeHtml(target)}</button>`;
    if (row.dataset.shown === html) return;
    row.dataset.shown = html;
    row.innerHTML = html;
  }

  private handleClick(e: Event): void {
    const button = (e.target as HTMLElement).closest<HTMLElement>('[data-action]');
    if (!button) return;
    const id = button.closest<HTMLElement>('[data-id]')?.dataset.id ?? this.openId;
    const fabric = this.fabrics.find((f) => f.id === id);
    switch (button.dataset.action) {
      case 'new':
        this.show(this.callbacks.onCreate(null));
        break;
      case 'back':
        this.show(null);
        break;
      case 'open':
        if (fabric) this.show(fabric.id);
        break;
      case 'pick':
        if (fabric) this.shownId = fabric.id;
        this.renderList();
        break;
      case 'use':
        if (fabric) this.callbacks.onUse(fabric.id);
        break;
      case 'copy':
        if (fabric) this.show(this.callbacks.onCreate(fabric));
        break;
      case 'delete':
        if (fabric) this.callbacks.onDelete(fabric);
        break;
      case 'remove-photo':
        if (fabric) this.setPhoto(fabric, undefined);
        break;
    }
  }

  /** Live changes while a slider or the colour picker moves. */
  private handleInput(e: Event): void {
    const input = e.target as HTMLInputElement;
    const fabric = this.openFabric();
    if (!fabric || isBuiltInFabric(fabric.id)) return;

    const spec = FEEL.find((f) => f.key === input.dataset.feel);
    if (spec) {
      spec.set(fabric, Number(input.value));
      this.container.querySelector(`[data-out="${spec.key}"]`)!.textContent = input.value;
      this.callbacks.onEdit(fabric, spec.physical);
    } else if (input.dataset.prop === 'color') {
      fabric.color = hexToRgb(input.value);
      this.callbacks.onEdit(fabric, false);
    } else if (input.dataset.prop === 'weight-range') {
      this.setWeight(fabric, Number(input.value));
    }
  }

  /** Changes that wait until typing or picking a file is finished. */
  private handleChange(e: Event): void {
    const input = e.target as HTMLInputElement;
    const fabric = this.openFabric();
    if (!fabric || isBuiltInFabric(fabric.id)) return;

    if (input.dataset.prop === 'name') {
      const name = input.value.trim();
      if (name && name !== fabric.name) {
        fabric.name = name;
        this.container.querySelector('[data-role="title"]')!.textContent = name;
        this.callbacks.onEdit(fabric, false);
      }
      input.value = fabric.name;
    } else if (input.dataset.prop === 'weight') {
      this.setWeight(fabric, input.valueAsNumber);
    } else if (input.dataset.prop === 'photo' && input.files?.[0]) {
      shrinkPhoto(input.files[0]).then(
        (url) => this.setPhoto(fabric, url),
        () => this.callbacks.onError('That file could not be read as a picture.'),
      );
      input.value = '';
    }
  }

  private setWeight(fabric: FabricPreset, typed: number): void {
    const weight = Number.isFinite(typed) ? Math.min(WEIGHT_MAX, Math.max(WEIGHT_MIN, typed)) : weightOf(fabric);
    const changed = weight !== weightOf(fabric);
    fabric.density = weight / 1000;
    this.container.querySelector<HTMLInputElement>('[data-prop="weight"]')!.value = String(weight);
    this.container.querySelector<HTMLInputElement>('[data-prop="weight-range"]')!.value = String(weight);
    this.container.querySelector('[data-role="weight-note"]')!.textContent =
      Number.isFinite(typed) && weight !== typed
        ? `The simulation handles ${WEIGHT_MIN} to ${WEIGHT_MAX} g/m², so ${weight} is used.`
        : '';
    if (changed) this.callbacks.onEdit(fabric, true);
  }

  private setPhoto(fabric: FabricPreset, url: string | undefined): void {
    fabric.textureUrl = url;
    if (this.openId === fabric.id) {
      this.container.querySelector('[data-role="photo"]')!.innerHTML = this.photoMarkup(fabric);
    }
    this.callbacks.onEdit(fabric, false);
  }
}

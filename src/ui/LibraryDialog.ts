// File > New project: the built-in presets and the user's own patterns as cards. File > Save to library adds to the latter.
import { wornPieces } from '../pattern/layers';
import { innerLinePaths, markLines } from '../pattern/marks';
import { PRESETS, type Preset } from '../pattern/presets';
import { panelOutlinePath } from '../pattern/svgIO';
import { deleteOwnPattern, listOwnPatterns, putOwnPattern, type OwnPattern } from '../project/ownPatterns';
import { parseProjectJson } from '../project/storage';
import type { PatternPanel } from '../types';

export interface LibraryDialogCallbacks {
  /** `null` is a blank pattern. */
  onPreset(preset: Preset | null): void;
  /** Opens a copy of an own pattern from the text of its project file. */
  onOwn(project: string): void;
  projectName(): string;
  /** Whether the garment has been sewn, so that a picture of it is worth taking. */
  isDraped(): boolean;
  /** Names the open pattern and returns what the library stores. */
  onSave(name: string): Promise<OwnPattern>;
  onSaved(name: string): void;
}

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** The pieces as they lie in the 2D view. */
function patternPicture(panels: PatternPanel[]): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const add = (d: string, className = '') => {
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', d);
    path.setAttribute('class', className);
    svg.append(path);
  };
  for (const panel of panels) {
    const { x, y } = panel.canvasOffset;
    add(panelOutlinePath(panel));
    for (const { points } of [...innerLinePaths(panel), ...markLines(panel, new Set(['darts', 'pleats']))]) {
      add(`M ${points.map((p) => `${p.x + x} ${-(p.y + y)}`).join(' L ')}`, 'inner');
    }
  }
  return svg;
}

/** Zooms to the pieces. Only works once the picture is on the page. */
function fitPicture(svg: SVGSVGElement): void {
  const { x, y, width, height } = svg.getBBox();
  const margin = Math.max(width, height, 1) * 0.06;
  svg.setAttribute('viewBox', `${x - margin} ${y - margin} ${width + 2 * margin} ${height + 2 * margin}`);
}

function button(text: string, className: string, onClick: () => void): HTMLButtonElement {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = className;
  el.textContent = text;
  el.addEventListener('click', onClick);
  return el;
}

export class LibraryDialog {
  private modal = byId('library-modal');
  private saveModal = byId('save-library-modal');
  private note = byId('library-note');
  private nameInput = byId<HTMLInputElement>('library-name');
  private saveBtn = byId<HTMLButtonElement>('btn-save-library');
  private status = byId('save-library-status');
  private ownNames = new Set<string>();

  constructor(closeMenus: () => void, private callbacks: LibraryDialogCallbacks) {
    byId('mi-new-project').addEventListener('click', () => {
      closeMenus();
      void this.open();
    });
    byId('mi-save-library').addEventListener('click', () => {
      closeMenus();
      void this.openSave();
    });
    for (const [modal, close] of [[this.modal, 'btn-library-close'], [this.saveModal, 'btn-save-library-close']] as const) {
      byId(close).addEventListener('click', () => (modal.hidden = true));
      modal.addEventListener('click', (e) => {
        if (e.target === modal) modal.hidden = true;
      });
    }
    this.nameInput.addEventListener('input', () => this.syncSave());
    byId('save-library-form').addEventListener('submit', (e) => {
      e.preventDefault();
      void this.save();
    });
  }

  private async open(): Promise<void> {
    const blank = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    blank.setAttribute('class', 'blank');
    blank.innerHTML = '<use href="#i-plus" />';
    byId('library-presets').replaceChildren(
      this.card('Blank pattern', [blank], () => this.callbacks.onPreset(null)),
      ...PRESETS.map((preset) =>
        this.card(
          preset.name,
          [patternPicture(preset.create().panels), this.photo(`${import.meta.env.BASE_URL}presets/${preset.id}.webp`)],
          () => this.callbacks.onPreset(preset),
        ),
      ),
    );
    byId('library-own').replaceChildren();
    this.note.textContent = '';
    this.modal.hidden = false;
    this.fitPictures();
    byId('library-list').focus(); // so that arrow keys scroll it, and keys do not reach the pieces behind the dialog

    try {
      const own = await listOwnPatterns();
      byId('library-own').replaceChildren(...own.map((pattern) => this.ownCard(pattern)));
      this.note.textContent =
        own.length === 0
          ? 'None yet. Save to library in the File menu adds the open pattern.'
          : 'Kept in this browser only. Use Save project for a copy that lasts.';
      this.fitPictures();
    } catch (err) {
      console.error('Library:', err);
      this.note.textContent = 'This browser does not let the app store patterns, so there are none here.';
    }
  }

  private fitPictures(): void {
    for (const svg of this.modal.querySelectorAll<SVGSVGElement>('.library-pictures svg:not(.blank, [viewBox])')) fitPicture(svg);
  }

  private photo(src: string): HTMLImageElement {
    const img = document.createElement('img');
    img.alt = '';
    img.src = src;
    return img;
  }

  private card(name: string, pictures: Element[], onOpen: () => void): HTMLElement {
    const item = document.createElement('div');
    item.className = 'library-item';
    const open = button('', 'library-open', () => {
      this.modal.hidden = true;
      onOpen();
    });
    const row = document.createElement('span');
    row.className = 'library-pictures';
    row.setAttribute('aria-hidden', 'true');
    row.append(...pictures);
    const label = document.createElement('span');
    label.className = 'library-name';
    label.textContent = name;
    open.append(row, label);
    item.append(open);
    return item;
  }

  private ownCard(pattern: OwnPattern): HTMLElement {
    const { name, project, picture } = pattern;
    const saved = parseProjectJson(project);
    const pictures: Element[] = [patternPicture(saved ? wornPieces(saved) : [])];
    if (picture) pictures.push(this.photo(picture));
    const item = this.card(name, pictures, () => this.callbacks.onOwn(project));
    const remove = button('Delete', 'btn library-delete', async () => {
      try {
        await deleteOwnPattern(name);
      } catch (err) {
        console.error('Library:', err);
        this.note.textContent = `${name} could not be deleted.`;
        return;
      }
      const gone = document.createElement('div');
      gone.className = 'library-deleted';
      const undo = button('Undo', 'btn', async () => {
        try {
          await putOwnPattern(pattern);
          gone.replaceWith(item);
        } catch (err) {
          console.error('Library:', err);
          this.note.textContent = `${name} could not be put back.`;
        }
      });
      gone.append(`Deleted ${name}.`, undo);
      item.replaceWith(gone);
      undo.focus();
    });
    remove.setAttribute('aria-label', `Delete ${name}`);
    item.append(remove);
    return item;
  }

  private async openSave(): Promise<void> {
    this.nameInput.value = this.callbacks.projectName();
    byId('save-library-picture').textContent = this.callbacks.isDraped()
      ? 'The card shows the pieces and the garment as it hangs now.'
      : 'The card shows only the pieces. For a picture of the garment too, press Simulate first and let it settle.';
    this.ownNames.clear();
    this.syncSave();
    this.saveModal.hidden = false;
    this.nameInput.select();
    try {
      this.ownNames = new Set((await listOwnPatterns()).map((pattern) => pattern.name));
      this.syncSave();
    } catch (err) {
      console.error('Library:', err); // saving will say so
    }
  }

  private syncSave(): void {
    const taken = this.ownNames.has(this.nameInput.value.trim());
    this.saveBtn.textContent = taken ? 'Replace' : 'Save';
    this.status.textContent = taken ? 'The library has a pattern with this name. Saving replaces it.' : '';
  }

  private async save(): Promise<void> {
    const name = this.nameInput.value.trim();
    if (!name) return;
    this.saveBtn.disabled = true;
    try {
      await putOwnPattern(await this.callbacks.onSave(name));
      this.saveModal.hidden = true;
      this.callbacks.onSaved(name);
    } catch (err) {
      console.error('Library:', err);
      this.status.textContent = 'This browser could not store the pattern. Its storage may be full. Use Save project instead.';
    } finally {
      this.saveBtn.disabled = false;
    }
  }
}

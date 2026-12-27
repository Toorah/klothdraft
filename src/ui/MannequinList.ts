// The saved mannequins on the Mannequin page: load one into the open pattern, save the one shown, or delete one.
import { deleteMannequin, listMannequins, putMannequin, sameMannequin, type SavedMannequin } from '../project/mannequins';

export interface MannequinListCallbacks {
  /** Gives the open pattern a copy of the sizes. */
  onLoad(mannequin: SavedMannequin): void;
  onDeleted(mannequin: SavedMannequin, undo: () => void): void;
  onError(message: string): void;
}

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export class MannequinList {
  private list = byId('mannequin-list');
  private nameInput = byId<HTMLInputElement>('mannequin-name');
  private saveBtn = byId<HTMLButtonElement>('btn-save-mannequin');
  private shown: Omit<SavedMannequin, 'name'> | null = null;

  constructor(private callbacks: MannequinListCallbacks) {
    this.nameInput.addEventListener('input', () => this.syncSave());
    byId('mannequin-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const name = this.nameInput.value.trim();
      if (name && this.shown) this.put({ name, ...this.shown });
    });
  }

  /** `shown` is the mannequin of the open pattern. */
  render(shown: Omit<SavedMannequin, 'name'>): void {
    this.shown = shown;
    this.list.replaceChildren(...listMannequins().map((m) => this.row(m, sameMannequin(m, shown))));
    this.syncSave();
  }

  private row(mannequin: SavedMannequin, isShown: boolean): HTMLElement {
    const { name } = mannequin;
    const row = document.createElement('li');
    row.className = `fabric-row${isShown ? ' picked' : ''}`;
    const load = document.createElement('button');
    load.type = 'button';
    load.className = 'fabric-use';
    load.textContent = name;
    load.setAttribute('aria-pressed', String(isShown));
    load.addEventListener('click', () => {
      this.nameInput.value = name; // so that Replace saves changes to it
      this.callbacks.onLoad(mannequin);
    });
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'btn quiet';
    remove.textContent = 'Delete';
    remove.setAttribute('aria-label', `Delete ${name}`);
    remove.addEventListener('click', () => {
      if (!deleteMannequin(name)) {
        this.callbacks.onError(`${name} could not be deleted.`);
        return;
      }
      this.render(this.shown!);
      this.callbacks.onDeleted(mannequin, () => this.put(mannequin));
    });
    row.append(load, remove);
    return row;
  }

  private put(mannequin: SavedMannequin): void {
    if (putMannequin(mannequin)) this.render(this.shown!);
    else this.callbacks.onError('This device could not store the mannequin. Its browser storage may be full.');
  }

  private syncSave(): void {
    const name = this.nameInput.value.trim();
    this.saveBtn.textContent = listMannequins().some((m) => m.name === name) ? 'Replace' : 'Save';
  }
}

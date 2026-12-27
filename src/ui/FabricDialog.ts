// The fabric browser: puts a fabric on the selected piece, or on every piece when none is selected.
import type { FabricPreset } from '../types';
import { chipStyle, escapeHtml, groupFabrics, weightOf, type PictureOf } from './FabricPanel';

const byId = (id: string) => document.getElementById(id)!;

export class FabricDialog {
  private modal = byId('fabric-modal');
  private list = byId('fabric-choices');
  private fabrics: FabricPreset[] = [];
  private worn: ReadonlySet<string> = new Set();

  constructor(
    private readonly pictureOf: PictureOf,
    onUse: (fabricId: string) => void,
    onOpenPage: () => void,
  ) {
    const close = () => (this.modal.hidden = true);
    byId('btn-fabric-close').addEventListener('click', close);
    this.modal.addEventListener('click', (e) => {
      if (e.target === this.modal) close();
    });
    this.list.addEventListener('click', (e) => {
      const id = (e.target as HTMLElement).closest<HTMLElement>('[data-id]')?.dataset.id;
      if (!id) return;
      close();
      onUse(id);
    });
    byId('btn-fabrics-page').addEventListener('click', () => {
      close();
      onOpenPage();
    });
  }

  /** `worn` holds the fabrics that `target` has now. */
  open(fabrics: FabricPreset[], worn: ReadonlySet<string>, target: string): void {
    this.fabrics = fabrics;
    this.worn = worn;
    byId('fabric-modal-title').textContent = `Fabric for ${target}`;
    this.modal.hidden = false;
    this.render();
    this.list.focus(); // so that arrow keys scroll it, and keys do not reach the pieces behind the dialog
    this.list.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest' });
  }

  /** New pictures are there. */
  picturesReady(): void {
    if (this.modal.hidden) return;
    for (const fabric of this.fabrics) {
      this.list.querySelector(`[data-id="${CSS.escape(fabric.id)}"] .fabric-chip`)?.setAttribute('style', chipStyle(fabric, this.pictureOf(fabric)));
    }
  }

  private render(): void {
    this.list.innerHTML = groupFabrics(this.fabrics)
      .map(([heading, members]) => `<h3>${heading}</h3><div class="library-grid">${members.map((f) => this.cardMarkup(f)).join('')}</div>`)
      .join('');
  }

  private cardMarkup(fabric: FabricPreset): string {
    return `<button type="button" class="library-open" data-id="${escapeHtml(fabric.id)}" aria-pressed="${this.worn.has(fabric.id)}">
      <span class="fabric-chip" style="${escapeHtml(chipStyle(fabric, this.pictureOf(fabric)))}"></span>
      <span class="fabric-text"><span class="fabric-name">${escapeHtml(fabric.name)}</span><span class="fabric-sub">${weightOf(fabric)} g/m²</span></span>
    </button>`;
  }
}

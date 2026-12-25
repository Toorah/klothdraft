// The Layers tab: every piece as a layer, the outermost on top, in groups that can be moved as one.
import type { GarmentProject } from '../types';
import { groupHasFlag, layerTree, stepSpot, type LayerFlag, type LayerNode, type LayerSpot } from '../pattern/layers';

export interface LayersPanelCallbacks {
  onSelect(panelId: string): void;
  onMove(id: string, spot: LayerSpot): void;
  /** Without an id: the selected piece, and those chosen with it. */
  onGroup(groupId: string | null): void;
  onUngroup(groupId: string): void;
  onRename(groupId: string, name: string): void;
  onSwitch(id: string, flag: LayerFlag): void;
}

/** How far a mouse or pen has to move before a press on a name becomes a drag (px). */
const DRAG_START = 5;

const SWITCHES: ReadonlyArray<{ flag: LayerFlag; on: string; off: string; label: string; title: string }> = [
  { flag: 'hidden', on: 'i-eye-off', off: 'i-eye', label: 'Hide', title: 'Hide in 3D. It is still simulated.' },
  { flag: 'locked', on: 'i-lock', off: 'i-unlock', label: 'Lock', title: 'Lock: the order of the layers does not move it in 3D' },
  { flag: 'off', on: 'i-power-off', off: 'i-power', label: 'Turn off', title: 'Turn off: take it out of the garment and the pattern' },
];

function make<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  return el;
}

function setIcon(button: HTMLElement, icon: string): void {
  button.innerHTML = `<svg><use href="#${icon}" /></svg>`;
}

export class LayersPanel {
  private project: GarmentProject = { name: '', panels: [], seams: [], fabrics: [], selectedPanelId: null };
  /** A group picked in the list; the selected piece belongs to the project. */
  private groupId: string | null = null;
  private readonly folded = new Set<string>();
  private readonly list: HTMLElement;
  private readonly name: HTMLInputElement;
  private readonly button = (id: string) => this.host.querySelector<HTMLButtonElement>(`#${id}`)!;
  private dropSpot: LayerSpot | null = null;

  constructor(private readonly host: HTMLElement, private readonly callbacks: LayersPanelCallbacks) {
    this.list = host.querySelector('.layer-list')!;
    this.name = host.querySelector('#layer-group-name')!;
    this.button('btn-layer-group').addEventListener('click', () => callbacks.onGroup(this.groupId));
    this.button('btn-layer-ungroup').addEventListener('click', () => callbacks.onUngroup(this.groupId!));
    this.button('btn-layer-up').addEventListener('click', () => this.step(true));
    this.button('btn-layer-down').addEventListener('click', () => this.step(false));
    this.name.addEventListener('change', () => {
      const name = this.name.value.trim();
      if (name && this.groupId) callbacks.onRename(this.groupId, name);
      else this.draw();
    });
  }

  /** Pick a group, or go back to the selected piece. */
  pickGroup(id: string | null): void {
    this.groupId = id;
    this.draw();
  }

  render(project: GarmentProject): void {
    // Selecting a piece elsewhere takes over from a group picked here.
    if (project !== this.project || project.selectedPanelId !== this.shownSelection) this.groupId = null;
    this.project = project;
    this.draw();
  }

  private shownSelection: string | null = null;

  private get pickedId(): string | null {
    return this.groupId ?? this.project.selectedPanelId;
  }

  private isOpen = (group: string): boolean => !this.folded.has(group);

  private step(up: boolean): void {
    const spot = this.pickedId && stepSpot(this.project, this.pickedId, up, this.isOpen);
    if (spot) this.callbacks.onMove(this.pickedId!, spot);
  }

  private draw(): void {
    const { project } = this;
    if (!project.groups?.some((g) => g.id === this.groupId)) this.groupId = null;
    this.shownSelection = project.selectedPanelId;
    const focused = this.list.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.key : undefined;
    this.list.textContent = '';
    const add = (nodes: LayerNode[], depth: number) => {
      for (const node of [...nodes].reverse()) {
        this.list.append(this.row(node, depth));
        if (node.children && this.isOpen(node.id)) add(node.children, depth + 1);
      }
    };
    add(layerTree(project), 0);
    if (project.panels.length === 0) this.list.append(make('li', 'details-note', 'No pieces yet. Draw one in the pattern.'));
    if (focused) this.list.querySelector<HTMLElement>(`[data-key="${CSS.escape(focused)}"]`)?.focus();

    const picked = this.pickedId;
    this.button('btn-layer-group').disabled = !picked;
    this.button('btn-layer-ungroup').disabled = !this.groupId;
    this.button('btn-layer-up').disabled = !picked || !stepSpot(project, picked, true, this.isOpen);
    this.button('btn-layer-down').disabled = !picked || !stepSpot(project, picked, false, this.isOpen);
    this.name.parentElement!.hidden = !this.groupId;
    this.name.value = project.groups?.find((g) => g.id === this.groupId)?.name ?? '';
  }

  private row(node: LayerNode, depth: number): HTMLElement {
    const { id, item } = node;
    const { children } = node;
    const row = make('li', 'layer-row');
    row.dataset.id = id;
    row.style.setProperty('--depth', String(depth));
    const inherited = (flag: LayerFlag): boolean => groupHasFlag(this.project, children ? node.item.parent : node.item.group, flag);
    row.classList.toggle('picked', id === this.pickedId);
    row.classList.toggle('dimmed', !!item.off || inherited('off'));

    const grip = make('button', 'layer-grip');
    setIcon(grip, 'i-grip');
    grip.tabIndex = -1; // the arrow buttons do the same
    grip.setAttribute('aria-label', `Drag ${item.name}`);
    grip.title = 'Drag to another place';
    row.append(grip);

    if (children) {
      const fold = make('button', 'layer-fold');
      setIcon(fold, 'i-down');
      fold.dataset.key = `fold ${id}`;
      fold.setAttribute('aria-expanded', String(this.isOpen(id)));
      fold.setAttribute('aria-label', `Layers in ${item.name}`);
      fold.addEventListener('click', () => {
        if (!this.folded.delete(id)) this.folded.add(id);
        this.draw();
      });
      row.append(fold);
    }

    const name = make('button', 'layer-name', item.name);
    name.dataset.key = `name ${id}`;
    name.title = item.name;
    name.setAttribute('aria-pressed', String(id === this.pickedId));
    // A piece that is turned off is not in the pattern, so there is nothing to select.
    name.disabled = !children && (!!item.off || inherited('off'));
    name.addEventListener('click', () => {
      if (children) {
        this.pickGroup(id);
        return;
      }
      this.groupId = null;
      this.callbacks.onSelect(id);
    });
    row.append(name);
    for (const el of [grip, name]) el.addEventListener('pointerdown', (e) => this.startDrag(e, el, row, id));

    for (const { flag, on, off, label, title } of SWITCHES) {
      const button = make('button', 'layer-switch');
      const own = !!item[flag];
      setIcon(button, own || inherited(flag) ? on : off);
      button.dataset.key = `${flag} ${id}`;
      button.classList.toggle('on', own);
      button.setAttribute('aria-pressed', String(own));
      button.setAttribute('aria-label', `${label} ${item.name}`);
      button.disabled = inherited(flag);
      button.title = inherited(flag) ? 'Set by its group' : title;
      button.addEventListener('click', () => this.callbacks.onSwitch(id, flag));
      row.append(button);
    }
    return row;
  }

  /** A finger drags by the grip only, so that it can scroll the list; a mouse or pen also by the name. */
  private startDrag(down: PointerEvent, el: HTMLElement, row: HTMLElement, id: string): void {
    const onGrip = el.classList.contains('layer-grip');
    if (down.button !== 0 || (!onGrip && down.pointerType === 'touch')) return;
    let dragging = false;
    // From the start: a quick drag can leave the grip before it has moved far enough to count.
    el.setPointerCapture(down.pointerId);
    const move = (e: PointerEvent) => {
      if (!dragging && Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < DRAG_START) return;
      dragging = true;
      row.classList.add('dragged');
      this.showDrop(id, e.clientY);
    };
    const end = (e: PointerEvent) => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
      if (!dragging) return;
      const spot = this.dropSpot;
      // The release also counts as a click on the name, which should not select it.
      el.addEventListener('click', (click) => click.stopImmediatePropagation(), { capture: true, once: true });
      this.markDrop(null);
      row.classList.remove('dragged');
      if (spot && e.type === 'pointerup') setTimeout(() => this.callbacks.onMove(id, spot));
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }

  /** Finds where a layer dropped at this height goes: beside the row there, or into it if that is a group. */
  private showDrop(id: string, y: number): void {
    const rows = Array.from(this.list.querySelectorAll<HTMLElement>('.layer-row'));
    const row = rows.find((r) => y < r.getBoundingClientRect().bottom);
    if (!row) {
      this.markDrop({ at: 'bottom' }, rows.at(-1));
      return;
    }
    const { top, height } = row.getBoundingClientRect();
    const target = row.dataset.id!;
    const isGroup = !!this.project.groups?.some((g) => g.id === target);
    const at = (y - top) / height < (isGroup ? 0.3 : 0.5) ? 'above' : isGroup ? 'in' : 'below';
    this.markDrop(this.isInside(target, id) ? null : { at, id: target }, row);
  }

  /** Whether a layer is the group `id`, or in it. */
  private isInside(layer: string, id: string): boolean {
    const has = (nodes: LayerNode[], within: boolean): boolean =>
      nodes.some((node) => {
        const here = within || node.id === id;
        return (here && node.id === layer) || (!!node.children && has(node.children, here));
      });
    return has(layerTree(this.project), false);
  }

  private markDrop(spot: LayerSpot | null, row?: HTMLElement): void {
    this.dropSpot = spot;
    for (const marked of this.list.querySelectorAll<HTMLElement>('[data-drop]')) delete marked.dataset.drop;
    if (spot && row) row.dataset.drop = spot.at;
  }
}

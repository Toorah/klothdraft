// Buttons for whatever is picked in the 2D editor, so every step works by pen or finger
// without double-clicks, right-clicks or keys.
import type { PlacementZone } from '../types';
import type { EditorContext, PatternEditor2D } from './PatternEditor2D';

export interface ActionBarCallbacks {
  onPlace(zone: PlacementZone): void;
  onDuplicate(): void;
}

const ZONES: ReadonlyArray<[PlacementZone, string]> = [
  ['front', 'Body front'],
  ['back', 'Body back'],
  ['left', 'Body left'],
  ['right', 'Body right'],
];

interface ButtonOptions {
  title?: string;
  disabled?: boolean;
  primary?: boolean;
  pressed?: boolean;
}

export class ActionBar {
  private shown = '';

  constructor(
    private readonly host: HTMLElement,
    private readonly editor: PatternEditor2D,
    private readonly callbacks: ActionBarCallbacks,
  ) {}

  render(context: EditorContext): void {
    const key = JSON.stringify(context);
    if (key === this.shown) return;
    this.shown = key;
    this.host.replaceChildren();

    if (context.tool === 'draw') this.renderDraw(context);
    else if (context.tool === 'seam') this.renderSeam(context);
    else this.renderSelection(context);
  }

  private renderDraw({ draftPoints, canFinish }: EditorContext): void {
    const { editor } = this;
    if (draftPoints === 0) {
      this.text('Place points to draw the outline of a piece.');
      return;
    }
    this.text(draftPoints === 1 ? '1 point' : `${draftPoints} points`);
    this.button('Finish piece', () => editor.finishDraft(), {
      primary: true,
      disabled: !canFinish,
      title: 'Join the last point to the first (Enter)',
    });
    this.button('Undo point', () => editor.undoDraftPoint(), { title: 'Remove the last point (Backspace)' });
    this.button('Cancel', () => editor.cancel(), { title: 'Discard this outline (Esc)' });
  }

  private renderSeam({ seam }: EditorContext): void {
    const { editor } = this;
    if (seam.picked === 0) this.text('Choose an edge, then the edge it is sewn to.');
    else if (seam.other > 0) this.text(`${seam.picked} and ${seam.other} edges`);
    else if (seam.picked > 1) this.text(`${seam.picked} edges, now choose the other piece`);
    else this.text(seam.sewn ? 'Sewn edge' : 'Now choose the edge it is sewn to.');

    if (seam.other > 0) {
      this.button('Sew edges', () => editor.sewPickedEdges(), {
        primary: true,
        disabled: seam.picked !== seam.other,
        title: seam.picked === seam.other ? 'Sew (Enter)' : 'Choose the same number of edges on both pieces',
      });
    }
    if (seam.sewn) {
      this.button('Reverse direction', () => editor.reversePickedSeams(), {
        title: 'Swap which ends of the two edges meet',
      });
      this.button('Remove seam', () => editor.removePickedSeams());
    }
    this.button('Several edges', () => editor.setMultiEdge(!seam.multi), {
      pressed: seam.multi,
      title: 'Choose more than one edge per piece (Shift)',
    });
    if (seam.picked > 0) this.button('Cancel', () => editor.cancel(), { title: 'Choose nothing (Esc)' });
  }

  private renderSelection({ piece, point, edge }: EditorContext): void {
    const { editor } = this;
    if (!piece) {
      this.text('Choose a piece to edit it.');
    } else if (point) {
      this.text('Point');
      this.button(point.curved ? 'Make corner' : 'Make curve', () => editor.toggleSelectedCurve(), {
        title: 'Double-click the point',
      });
      this.button('Delete point', () => editor.deleteSelectedPoint(), {
        disabled: !point.canDelete,
        title: point.canDelete ? 'Backspace' : 'A piece needs at least three points',
      });
    } else if (edge) {
      this.text(`Edge, ${edge.length} cm`);
      this.button('Set length', () => editor.editSelectedEdgeLength());
      this.button('Add point', () => editor.addPointToSelectedEdge(), { title: 'Double-click the edge' });
      this.button(edge.curved ? 'Straighten' : 'Make curve', () => editor.toggleSelectedCurve(), {
        title: 'Right-click the edge',
      });
    } else {
      this.text(piece.name);
      this.placementSelect(piece.zone);
      this.button('Duplicate', () => this.callbacks.onDuplicate(), { title: 'Separate copy, not linked' });
      this.button('Flip', () => editor.mirrorSelectedPanel(), { title: 'Turn this piece over, left to right' });
      if (piece.linked) {
        this.button('Unlink mirror', () => editor.breakMirrorLink(), {
          title: 'Keep both pieces, but edit them separately from now on',
        });
      } else {
        this.button('Add mirror', () => editor.addLinkedMirror(), {
          title: 'Add a mirrored piece whose shape follows this one. Seams, fabric and 3D position stay separate',
        });
      }
      this.button('Delete', () => editor.deleteSelectedPanel());
    }
  }

  private text(content: string): void {
    const el = document.createElement('span');
    el.className = 'action-label';
    el.textContent = content;
    this.host.append(el);
  }

  private button(label: string, run: () => void, options: ButtonOptions = {}): void {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = `btn${options.primary ? ' primary' : ''}${options.pressed ? ' active' : ''}`;
    el.textContent = label;
    el.title = options.title ?? '';
    el.disabled = options.disabled ?? false;
    if (options.pressed !== undefined) el.setAttribute('aria-pressed', String(options.pressed));
    el.addEventListener('click', () => {
      // Focus first: some actions open their own input. Keys such as Backspace act on the canvas.
      this.editor.focus();
      run();
    });
    this.host.append(el);
  }

  private placementSelect(zone: PlacementZone): void {
    const select = document.createElement('select');
    select.setAttribute('aria-label', 'Place on body');
    select.title = 'Where the piece sits on the body';
    for (const [value, label] of ZONES) select.add(new Option(label, value));
    select.value = zone === 'flat' ? 'front' : zone;
    select.addEventListener('change', () => this.callbacks.onPlace(select.value as PlacementZone));
    this.host.append(select);
  }
}

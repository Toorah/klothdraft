// Buttons for whatever is picked in the 2D editor, so every step works by pen or finger
// without double-clicks, right-clicks or keys. In the desktop layout the actions for a selection are in a menu instead,
// which shows their shortcuts.
import type { PlacementZone } from '../types';
import type { PointType } from '../pattern/pointType';
import type { MarkKind } from '../pattern/marks';
import type { EditorContext, PatternEditor2D } from './PatternEditor2D';
import { attachKeys } from './shortcuts';
import { isDesktopLayout } from './theme';

export interface ActionBarCallbacks {
  onPlace(zone: PlacementZone): void;
  onDuplicate(): void;
  /** Turn the picked edge into a curve with the Curve tool. */
  onFitCurve(edgeIndex: number): void;
  onSheetPage(page: number): void;
  onSheetHidden(hidden: boolean): void;
  onSheetRemove(): void;
  onSheetSizeRejected(): void;
}

const ZONES: ReadonlyArray<[PlacementZone, string]> = [
  ['front', 'Body front'],
  ['back', 'Body back'],
  ['left', 'Body left'],
  ['right', 'Body right'],
];

const POINT_TYPES: ReadonlyArray<[PointType, string, string]> = [
  ['corner', 'Corner', 'No handles (double-click the point)'],
  ['free', 'Free', 'Each handle moves on its own'],
  ['smooth', 'Smooth', 'Handles stay in one line, each with its own length'],
  ['symmetric', 'Symmetric', 'Handles stay in one line and equally long'],
];

const UNITS = { mm: 0.1, cm: 1, in: 2.54 } as const;
type Unit = keyof typeof UNITS;

interface ButtonOptions {
  title?: string;
  disabled?: boolean;
  primary?: boolean;
  pressed?: boolean;
  /** False where the key of this action does something else. */
  showKey?: boolean;
}

export class ActionBar {
  private shown = '';
  private context: EditorContext | null = null;
  private unit: Unit = 'cm';

  constructor(
    private readonly host: HTMLElement,
    private readonly menu: HTMLElement,
    private readonly editor: PatternEditor2D,
    private readonly callbacks: ActionBarCallbacks,
  ) {}

  render(context: EditorContext): void {
    const key = JSON.stringify(context);
    if (key === this.shown) return;
    this.shown = key;
    this.context = context;
    this.redraw();
  }

  redraw(): void {
    const { context } = this;
    if (!context) return;
    this.host.replaceChildren();
    this.menu.replaceChildren();

    if (context.tool === 'draw') this.renderDraw(context);
    else if (context.tool === 'line') this.renderLine(context);
    else if (context.tool === 'seam') this.renderSeam(context);
    else if (context.tool === 'button') this.renderButton(context);
    else if (context.tool === 'curve') this.renderCurve(context);
    else if (context.tool === 'sheet') this.renderSheet(context);
    else this.renderSelection(context);
    this.menu.parentElement!.hidden = this.menu.childElementCount === 0;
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
      title: 'Join the last point to the first',
    });
    this.button('Undo point', () => editor.undoDraftPoint(), { title: 'Remove the last point' });
    this.button('Cancel', () => editor.cancel(), { title: 'Discard this outline' });
  }

  private renderLine({ draftPoints, canFinish }: EditorContext): void {
    const { editor } = this;
    if (draftPoints === 0) {
      this.text('Place points inside a piece to draw a line that edges can be sewn to.', true);
      return;
    }
    this.text(draftPoints === 1 ? '1 point' : `${draftPoints} points`);
    if (draftPoints >= 3) this.text('Tap the first point to close the shape.', true);
    this.button('Finish line', () => editor.finishDraft(), {
      primary: true,
      disabled: !canFinish,
      title: 'End the line at the last point',
    });
    this.button('Undo point', () => editor.undoDraftPoint(), { title: 'Remove the last point' });
    this.button('Cancel', () => editor.cancel(), { title: 'Discard this line' });
  }

  private renderButton({ buttonStart }: EditorContext): void {
    if (!buttonStart) this.text('Tap where a button goes, or a button to pair it again.', true);
    else {
      this.text(`Now tap where its ${buttonStart === 'button' ? 'buttonhole' : 'button'} goes.`, true);
      this.button('Cancel', () => this.editor.cancel(), { title: 'Discard this one' });
    }
  }

  private renderSeam({ seam, zip }: EditorContext): void {
    const { editor } = this;
    if (seam.picked === 0) this.text('Choose an edge, then the edge it is sewn to.');
    else if (seam.other > 0) this.text(`${seam.picked} and ${seam.other} edges`);
    else if (seam.picked > 1) this.text(`${seam.picked} edges, now choose the other piece`);
    else this.text(seam.sewn ? 'Sewn edge' : 'Now choose the edge it is sewn to.');

    if (seam.other > 0) {
      this.button('Sew edges', () => editor.sewPickedEdges(), {
        primary: true,
        disabled: seam.picked !== seam.other,
        title: seam.picked === seam.other ? undefined : 'Choose the same number of edges on both pieces',
      });
    }
    if (seam.sewn) {
      this.button('Reverse direction', () => editor.reversePickedSeams(), {
        title: 'Swap which ends of the two edges meet',
      });
      this.button('Zipper', () => editor.toggleZip(), { pressed: !!zip, title: 'Make this seam a zipper that can be opened' });
      if (zip) this.zipButtons(zip);
      this.button('Remove seam', () => editor.removePickedSeams());
    }
    this.button('Several edges', () => editor.setMultiEdge(!seam.multi), {
      pressed: seam.multi,
      title: 'Choose more than one edge per piece',
    });
    if (seam.picked > 0) this.button('Cancel', () => editor.cancel(), { title: 'Choose nothing' });
  }

  private renderCurve({ curve }: EditorContext): void {
    const { editor } = this;
    if (!curve) {
      this.text('Choose the edge to turn into a curve.', true);
      return;
    }
    if (curve.samples === 0) this.text('Tap points along the curve it should follow.', true);
    else {
      this.text(`Curve, ${curve.length} cm`);
      if (curve.missed) this.text(`Warning: up to ${curve.miss} mm away from your points.`, true);
      else this.text(`Within ${curve.miss} mm of your points`);
    }
    if (curve.losesSeam) this.text('Splitting removes the seam on this edge.', true);
    this.button('Finish curve', () => editor.finishCurve(), {
      primary: true,
      disabled: curve.samples === 0,
    });
    this.button('Delete point', () => editor.deleteSample(), {
      disabled: !curve.samplePicked,
      title: 'Remove the chosen point',
    });
    if (curve.split || curve.parts > 1) {
      this.button(curve.parts > 1 ? `Split into ${curve.parts}` : 'Split', () => editor.setCurveSplit(!curve.split), {
        pressed: curve.split,
        title: 'Follow the points more closely by dividing the edge',
      });
    }
    this.button('Cancel', () => editor.cancel(), { title: 'Discard this curve' });
  }

  private renderSheet({ sheet }: EditorContext): void {
    const { editor, callbacks } = this;
    if (!sheet) return;
    if (sheet.line !== null) {
      this.sheetLengthForm(sheet.line);
      return;
    }
    if (sheet.started) {
      this.text('Now choose the other end.', true);
      this.button('Cancel', () => editor.cancel(), { title: 'Discard this line' });
      return;
    }
    if (sheet.picked !== null) {
      this.text('Tap the outlines to turn into pieces.', true);
      const what = sheet.picked === 1 ? '1 piece' : `${sheet.picked} pieces`;
      this.button(sheet.picked === 0 ? 'Make pieces' : `Make ${what}`, () => editor.makePiecesFromOutlines(), {
        primary: true,
        disabled: sheet.picked === 0,
      });
      this.button('Cancel', () => editor.cancel(), { title: 'Stop choosing outlines' });
      return;
    }
    if (!sheet.hidden) this.text(`Reference is ${sheet.size}. To correct that, draw a line over a known length.`, true);
    if (sheet.pageCount > 1) {
      this.button('Previous page', () => callbacks.onSheetPage(sheet.page - 1), { disabled: sheet.page === 1 });
      this.text(`Page ${sheet.page} of ${sheet.pageCount}`);
      this.button('Next page', () => callbacks.onSheetPage(sheet.page + 1), { disabled: sheet.page === sheet.pageCount });
    }
    if (sheet.hasLines && !sheet.hidden) {
      this.button('Make pieces', () => void editor.startPicking(), { title: 'Turn outlines in the reference into pieces' });
    }
    this.button(sheet.hidden ? 'Show reference' : 'Hide reference', () => callbacks.onSheetHidden(!sheet.hidden));
    this.button('Remove reference', () => callbacks.onSheetRemove());
  }

  /** Asks for the real length of the reference line, starting from its present length. */
  private sheetLengthForm(lineCm: number): void {
    this.text('Real length of this line', true);
    const input = document.createElement('input');
    input.type = 'text';
    input.inputMode = 'decimal';
    input.className = 'length-input';
    input.setAttribute('aria-label', 'Real length of this line');
    const unit = document.createElement('select');
    unit.setAttribute('aria-label', 'Unit');
    for (const name of Object.keys(UNITS)) unit.add(new Option(name, name));
    unit.value = this.unit;
    let typed = false;
    const suggest = () => {
      if (!typed) input.value = (lineCm / UNITS[this.unit]).toFixed(1);
    };
    const apply = () => {
      const length = Number(input.value.trim().replace(',', '.')) * UNITS[this.unit];
      if (length > 0 && this.editor.setSheetLineLength(length)) this.editor.focus();
      else this.callbacks.onSheetSizeRejected();
    };
    input.addEventListener('input', () => {
      typed = true;
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') apply();
      else if (event.key === 'Escape') {
        this.editor.focus();
        this.editor.cancel();
      }
    });
    unit.addEventListener('change', () => {
      this.unit = unit.value as Unit;
      suggest();
    });
    suggest();
    this.host.append(input, unit);
    this.button('Set size', apply, { primary: true, title: 'Resize the reference to match' });
    this.button('Cancel', () => this.editor.cancel(), { title: 'Discard this line' });
    input.focus();
    input.select();
  }

  private renderSelection({ piece, point, edge, shape, mark, shownMarks, group, button, zip }: EditorContext): void {
    const { editor } = this;
    const shown = (kind: MarkKind) => shownMarks.includes(kind);
    if (group !== null) {
      if (group === 0) this.text('Tap the pieces to move, rotate or scale together.', true);
      else {
        this.text(group === 1 ? '1 piece' : `${group} pieces`);
        this.transformButtons();
        if (shown('allowance')) this.allowanceButton('every edge of these pieces');
      }
      this.severalButton(true);
      if (group > 0) this.text('Tap an edge length to scale everything to it.', true);
    } else if (!piece) {
      this.text('Choose a piece to edit it.');
      this.severalButton(false);
    } else if (point) {
      this.text(point.inner ? 'Point of a line' : 'Point');
      for (const [type, label, title] of point.end ? [] : POINT_TYPES) {
        this.button(label, () => editor.setSelectedPointType(type), { title, pressed: point.type === type });
      }
      this.button('Delete point', () => editor.deleteSelectedPoint(), {
        disabled: !point.canDelete,
        title: point.canDelete ? undefined : `A ${point.inner ? 'line this short' : 'piece with three points'} can only be deleted as a whole`,
      });
      if (point.inner) this.deleteLineButton(false); // here Backspace deletes the point
    } else if (button) {
      const what = button.kind === 'button' ? 'Button' : 'Buttonhole';
      this.text(`${what}, ${button.size} cm. Drag it to move it.`, true);
      if (button.outside) this.text('Not on the cloth, so it holds nothing.', true);
      if (button.open === null) {
        this.text(`Not paired. Use the Button tool to give it a ${button.kind === 'button' ? 'buttonhole' : 'button'}.`, true);
      } else this.openButton(button.open);
      this.button('Set size', () => editor.editButtonSize());
      if (button.kind === 'hole') {
        this.button('Along grain', () => editor.turnButtonhole(), {
          pressed: button.along,
          title: 'Turn the buttonhole along the grain instead of across it',
        });
      }
      this.button('Delete button', () => editor.deleteSelectedButton(), { title: 'Also deletes its other half' });
    } else if (mark) {
      const place = `${mark.distance} cm from the end`;
      if (mark.kind === 'notch') this.text(`Notch, ${place}`, true);
      else {
        const [a, b] = mark.legs;
        this.text(`Dart, ${mark.width} cm wide, sides ${a === b ? a : `${a} and ${b}`} cm, ${place}`, true);
        this.button('Set width', () => editor.editDartWidth());
        this.button('Set length', () => editor.editDartLength());
      }
      this.button('Set position', () => editor.editMarkPosition(), {
        title: 'Enter the distance from the highlighted end of the edge',
      });
      this.button(mark.kind === 'notch' ? 'Delete notch' : 'Delete dart', () => editor.deleteSelectedMark());
    } else if (edge?.inner) {
      if (shape?.cut === 'dart') this.text(`Dart, ${shape.width} cm wide, ${shape.length} cm long. Drag it to move it.`, true);
      else this.text(`${shape?.cut ? 'Hole, edge' : 'Line,'} ${edge.length} cm. Drag it to move it.`, true);
      if (shape?.blocked) {
        this.text('Not cut out: it must be 0.5 cm clear of the edge of the piece and of other holes, and not cross itself.', true);
      }
      if (shape) {
        this.button('Cut out', () => editor.setShapeCut(shape.cut === 'hole' ? null : 'hole'), {
          pressed: shape.cut === 'hole',
          title: 'Make this shape a hole in the piece',
        });
        this.button('Dart', () => editor.setShapeCut(shape.cut === 'dart' ? null : 'dart'), {
          pressed: shape.cut === 'dart',
          disabled: !shape.canSew,
          title: shape.canSew
            ? 'Cut this shape out and sew its two sides together'
            : 'A dart needs an even number of points, at least four',
        });
      }
      if (shape?.cut === 'dart') {
        this.button('Set width', () => editor.editInnerDart('width'));
        this.button('Set length', () => editor.editInnerDart('length'));
        this.curveButton(edge);
      } else {
        if (zip) this.text('Zipper');
        if (zip) this.zipButtons(zip);
        this.edgeButtons(edge);
      }
      this.deleteLineButton();
    } else if (edge) {
      this.text(`Edge, ${edge.length} cm${edge.sewn ? `, ${edge.sewn} cm with darts closed` : ''}`, true);
      if (zip) this.text('Zipper');
      if (zip) this.zipButtons(zip);
      if (shown('allowance')) this.allowanceButton('this edge');
      if (shown('darts')) {
        this.button('Add dart', () => editor.addMark('dart'), { title: 'Add a dart where you chose the edge' });
      }
      if (shown('notches')) {
        this.button('Add notch', () => editor.addMark('notch'), { title: 'Add a notch where you chose the edge' });
        if (edge.canMatch) {
          this.button('Copy notches to sewn edge', () => editor.matchNotches(), {
            title: 'Replace the notches of the edge this one is sewn to, so that they meet',
          });
        }
      }
      if (shown('grain')) {
        this.button('Grain along edge', () => editor.grainAlongEdge(), {
          title: 'Turn the grainline of this piece parallel to this edge',
        });
      }
      this.button('Scale to length', () => editor.editScaleToEdge(), {
        title: 'Enter the length of this edge and scale the whole piece to match',
      });
      this.button('Level edge', () => editor.levelSelectedEdge(), {
        disabled: edge.level,
        title: edge.level
          ? 'This edge is already level or upright'
          : 'Rotate the piece as little as needed to make this edge level or upright',
      });
      this.edgeButtons(edge);
    } else {
      this.text(piece.name);
      this.placementSelect(piece.zone);
      if (shown('allowance')) this.allowanceButton('every edge of this piece');
      if (shown('grain')) {
        this.button('Set grain', () => editor.editGrain(), { title: 'Enter the direction of the grainline' });
      }
      if (shown('darts')) {
        this.button('Add waist dart', () => editor.addInnerDart(), { title: 'Add a dart with a point at both ends' });
      }
      this.button('Duplicate', () => this.callbacks.onDuplicate(), { title: 'Separate copy, not linked' });
      this.transformButtons();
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
      this.severalButton(false);
      this.button('Delete', () => editor.deleteSelectedPanel());
    }
  }

  private openButton(open: boolean): void {
    this.button('Open', () => this.editor.toggleOpen(), { pressed: open, title: 'Open or close this closure on the body' });
  }

  private zipButtons({ open, opening }: NonNullable<EditorContext['zip']>): void {
    this.text(open ? `Open ${opening} cm` : 'Closed');
    this.openButton(open);
    this.button('Set opening', () => this.editor.editZipOpening(), { title: 'Enter how far the zipper is open' });
    this.button('Open from other end', () => this.editor.turnZip());
  }

  /** Actions for an edge of the outline or of a line inside. */
  private edgeButtons({ curved }: { curved: boolean }): void {
    const { editor } = this;
    this.button('Set length', () => editor.editSelectedEdgeLength(), {
      title: 'Move one end of this edge; the other points stay where they are',
    });
    this.button('Add point', () => editor.addPointToSelectedEdge(), { title: 'Double-click the edge' });
    this.curveButton({ curved });
    this.button('Fit curve', () => this.callbacks.onFitCurve(editor.selectedEdgeIndex!), {
      title: 'Make this edge follow a curve by tapping points along it',
    });
  }

  private curveButton({ curved }: { curved: boolean }): void {
    this.button(curved ? 'Straighten' : 'Make curve', () => this.editor.toggleSelectedCurve(), {
      title: 'Right-click the edge',
    });
  }

  private deleteLineButton(showKey = true): void {
    this.button('Delete line', () => this.editor.deleteInnerLine(), {
      title: 'Delete the whole line and its seams',
      showKey,
    });
  }

  private allowanceButton(target: string): void {
    this.button('Seam allowance', () => this.editor.editAllowance(), { title: `Seam allowance of ${target}` });
  }

  private transformButtons(): void {
    const { editor } = this;
    this.button('Rotate 90°', () => editor.rotateSelection(90), { title: 'Rotate a quarter turn clockwise' });
    this.button('Rotate by', () => editor.editRotation(), { title: 'Enter an angle in degrees' });
    this.button('Scale by', () => editor.editScale(), { title: 'Enter a size in percent' });
  }

  private severalButton(pressed: boolean): void {
    this.button('Several pieces', () => this.editor.setMultiPiece(!pressed), {
      pressed,
      title: 'Choose more than one piece',
    });
  }

  /** `hint` text is shown in full instead of being shortened. */
  private text(content: string, hint = false): void {
    const el = document.createElement('span');
    el.className = `action-label${hint ? ' hint' : ''}`;
    el.textContent = content;
    this.host.append(el);
  }

  private button(label: string, run: () => void, options: ButtonOptions = {}): void {
    const el = document.createElement('button');
    const inMenu = isDesktopLayout() && this.context!.tool === 'select';
    el.type = 'button';
    el.className = `${inMenu ? 'menu-item' : 'btn'}${options.primary ? ' primary' : ''}${options.pressed ? ' active' : ''}`;
    el.textContent = label;
    el.title = options.title ?? '';
    if (options.showKey !== false) attachKeys(el);
    el.disabled = options.disabled ?? false;
    if (options.pressed !== undefined) el.setAttribute('aria-pressed', String(options.pressed));
    el.addEventListener('click', () => {
      // Focus first: some actions open their own input. Keys such as Backspace act on the canvas.
      this.editor.focus();
      run();
    });
    (inMenu ? this.menu : this.host).append(el);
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

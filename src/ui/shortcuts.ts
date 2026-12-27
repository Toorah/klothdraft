// Every keyboard shortcut of the app, in one table: it puts keys in tooltips and menus, runs them, and fills the
// shortcut list. "Mod" is Cmd on a Mac and Ctrl elsewhere.

export interface Shortcut {
  /** What it does. For buttons in ActionBar.ts this is the text of the button; several texts share one key. */
  label: string | string[];
  /** One key, or a mouse action, which is only listed. */
  keys: string;
  /** Selector of the button it presses, unless ActionBar.ts makes that button. */
  button?: string;
}

/** The 2D editor handles these itself. */
export const EDITOR_KEYS: readonly string[] = ['Enter', 'Backspace', 'Escape'];

export const SHORTCUTS: ReadonlyArray<{ title: string; items: readonly Shortcut[] }> = [
  {
    title: 'General',
    items: [
      { label: '2D fullscreen', keys: '1', button: '[data-fullscreen="2d"]' },
      { label: '3D fullscreen', keys: '2', button: '[data-fullscreen="3d"]' },
      { label: 'Side panel', keys: '3', button: '#btn-panel' },
      { label: 'Mannequin', keys: 'F8', button: '#mi-page-mannequin' },
      { label: 'Fabrics', keys: 'F9', button: '#mi-page-fabrics' },
      { label: 'Undo', keys: 'Mod+Z', button: '#mi-undo' },
      { label: 'Redo', keys: 'Shift+Mod+Z', button: '#mi-redo' },
      { label: 'Open project', keys: 'Mod+O', button: '#mi-open-proj' },
      { label: 'Save project', keys: 'Mod+S', button: '#mi-save-proj' },
      { label: 'Print', keys: 'Mod+P', button: '#mi-print-pdf' },
      { label: 'Keyboard shortcuts', keys: '?', button: '#btn-shortcuts' },
    ],
  },
  {
    title: 'Tools',
    items: [
      { label: 'Select', keys: 'V', button: '[data-tool="select"]' },
      { label: 'Draw', keys: 'P', button: '[data-tool="draw"]' },
      { label: 'Inner line', keys: 'B', button: '[data-tool="line"]' },
      { label: 'Sew', keys: 'S', button: '[data-tool="seam"]' },
      { label: 'Button', keys: 'Y', button: '[data-tool="button"]' },
      { label: 'Knot', keys: 'Shift+J', button: '[data-tool="knot"]' },
      { label: 'Pin', keys: 'Shift+N', button: '[data-tool="pin"]' },
      { label: 'Text', keys: '/', button: '[data-tool="text"]' },
      { label: 'Curve', keys: 'C', button: '[data-tool="curve"]' },
      { label: 'Reference', keys: 'R', button: '[data-tool="sheet"]' },
      { label: 'Edit points', keys: 'Shift+V', button: '#btn-points' },
      { label: 'Symmetry', keys: 'M', button: '#btn-symmetry' },
      { label: 'Mirror pair', keys: 'L', button: '#btn-mirror-pair' },
      { label: 'Snap', keys: 'N', button: '#btn-snap' },
      { label: 'Zoom in', keys: '+', button: '#btn-zoom-in' },
      { label: 'Zoom out', keys: '-', button: '#btn-zoom-out' },
      { label: 'Show all pieces', keys: 'F', button: '#mi-fit2d' },
    ],
  },
  {
    title: 'Piece',
    items: [
      { label: 'Rename', keys: 'F2' },
      { label: 'Duplicate', keys: 'Mod+D' },
      { label: 'Copy', keys: 'Mod+C', button: '#mi-copy' },
      { label: 'Paste', keys: 'Mod+V', button: '#mi-paste' },
      { label: 'Rotate by', keys: 'T' },
      { label: 'Rotate 90°', keys: 'Shift+T' },
      { label: 'Scale by', keys: 'K' },
      { label: 'Flip', keys: 'H' },
      { label: ['Add mirror', 'Unlink mirror'], keys: 'Shift+L' },
      { label: 'Seam allowance', keys: 'A' },
      { label: 'Set grain', keys: 'G' },
      { label: 'Round cord', keys: 'F4' },
      { label: 'Set thickness', keys: 'Shift+F4' },
      { label: 'Several pieces', keys: 'Shift+click' },
      { label: 'Delete', keys: 'Shift+Backspace' },
    ],
  },
  {
    title: 'Layers tab',
    items: [
      { label: 'Move layer up', keys: ']', button: '#btn-layer-up' },
      { label: 'Move layer down', keys: '[', button: '#btn-layer-down' },
      { label: 'Group', keys: 'Mod+G', button: '#btn-layer-group' },
      { label: 'Ungroup', keys: 'Shift+Mod+G', button: '#btn-layer-ungroup' },
    ],
  },
  {
    title: 'Edge',
    items: [
      { label: 'Set length', keys: 'E' },
      { label: 'Scale to length', keys: 'Shift+K' },
      { label: 'Add point', keys: 'O' },
      { label: ['Make curve', 'Straighten'], keys: 'U' },
      { label: 'Fit curve', keys: 'Shift+C' },
      { label: 'Level edge', keys: 'J' },
      { label: 'Add dart', keys: 'D' },
      { label: 'Add pleat', keys: 'Shift+Q' },
      { label: 'Add notch', keys: 'I' },
      { label: 'Add tie', keys: 'Shift+U' },
      { label: 'Copy notches to sewn edge', keys: 'Shift+I' },
      { label: 'Grain along edge', keys: 'Shift+G' },
    ],
  },
  {
    title: 'Point, line, notch, dart and pleat',
    items: [
      { label: ['Corner', 'Knife'], keys: '5' },
      { label: ['Free', 'Box'], keys: '6' },
      { label: ['Smooth', 'Inverted box'], keys: '7' },
      { label: 'Symmetric', keys: '8' },
      { label: 'Set position', keys: 'Q' },
      { label: ['Set width', 'Set depth'], keys: 'W' },
      { label: 'Set depth at other end', keys: ',' },
      { label: 'Set number', keys: '9' },
      { label: 'Set spacing', keys: '0' },
      { label: ['Pressed', 'Slit'], keys: '4' },
      { label: 'Cut in two', keys: 'Shift+D' },
      { label: 'Cut and sew', keys: 'Shift+E' },
      { label: ['Delete point', 'Delete notch', 'Delete dart', 'Delete pleats', 'Delete line', 'Delete button', 'Delete knot', 'Delete pin', 'Delete text box'], keys: 'Backspace' },
    ],
  },
  {
    title: 'Button, zipper, knot and text box',
    items: [
      { label: 'Open', keys: 'Shift+O' },
      { label: 'Set size', keys: 'Z' },
      { label: 'Edit text', keys: 'Enter' },
      { label: 'Along grain', keys: 'Shift+R' },
      { label: 'Zipper', keys: 'Shift+Z' },
      { label: 'Set opening', keys: 'Shift+W' },
      { label: 'Open from other end', keys: 'Shift+X' },
    ],
  },
  {
    title: 'Drawing and sewing',
    items: [
      { label: ['Finish piece', 'Finish line', 'Finish curve', 'Sew edges'], keys: 'Enter' },
      { label: 'Undo point', keys: 'Backspace' },
      { label: 'Several edges', keys: 'Shift+click' },
      { label: ['Reverse direction', 'Fold other way'], keys: 'X' },
      { label: 'Remove seam', keys: 'Shift+Backspace' },
      { label: 'Cancel', keys: 'Escape' },
    ],
  },
  {
    title: '3D view',
    items: [
      { label: 'Simulate', keys: 'Space', button: '#btn-sim-toggle' },
      { label: 'Reset', keys: 'Shift+A', button: '#btn-sim-arrange' },
      { label: 'Auto arrange', keys: 'F10', button: '#btn-auto-arrange' },
      { label: 'Fastened', keys: 'Shift+Y', button: '#btn-fasten' },
      { label: 'Pull cloth', keys: 'Shift+P', button: '#btn-grab3d' },
      { label: 'Wiggle, strong', keys: '.', button: '#btn-wiggle-strong' },
      { label: 'Wiggle, fast', keys: ';', button: '#btn-wiggle-fast' },
      { label: 'Front', keys: 'Shift+F', button: '[data-view="front"]' },
      { label: 'Side', keys: 'Shift+S', button: '[data-view="side"]' },
      { label: 'Back', keys: 'Shift+B', button: '[data-view="back"]' },
      { label: 'Show mannequin', keys: 'Shift+M', button: '#btn-show-body' },
      { label: 'Tight and loose areas', keys: 'Shift+H', button: '#btn-heatmap' },
    ],
  },
];

const ACTION_KEYS = new Map(
  SHORTCUTS.flatMap(({ items }) => items.filter((s) => !s.button).flatMap((s) => [s.label].flat().map((l) => [l, s.keys] as const))),
);

export function eventKeys(e: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'metaKey' | 'ctrlKey'>): string {
  const key = e.key === ' ' ? 'Space' : e.key === '=' ? '+' : e.key.length === 1 ? e.key.toUpperCase() : e.key;
  // Shift is part of typing a sign such as "?", and where it is depends on the keyboard.
  const shift = e.shiftKey && (key.length > 1 || key.toLowerCase() !== key);
  return `${shift ? 'Shift+' : ''}${e.metaKey || e.ctrlKey ? 'Mod+' : ''}${key}`;
}

const MAC = /Mac|iPhone|iPad/.test(navigator.platform);
const MAC_NAMES: Record<string, string> = { Mod: '⌘', Shift: '⇧', Backspace: '⌫', Enter: '↩', Escape: 'Esc', click: ' click' };
const NAMES: Record<string, string> = { Mod: 'Ctrl', Escape: 'Esc' };

function keysText(keys: string): string {
  const parts = keys === '+' ? ['+'] : keys.split('+');
  if (MAC) return parts.map((part) => MAC_NAMES[part] ?? part).join('');
  if (parts[1] === 'Mod') parts.reverse().push(parts.shift()!); // Ctrl+Shift+Z, not Shift+Ctrl+Z
  return parts.map((part) => NAMES[part] ?? part).join('+');
}

function keyCap(keys: string): HTMLElement {
  const el = document.createElement('kbd');
  el.textContent = keysText(keys);
  return el;
}

/** Shows the keys on a button and lets them press it. ActionBar buttons are found by their text. */
export function attachKeys(button: HTMLElement, keys = ACTION_KEYS.get(button.textContent ?? '')): void {
  if (!keys) return;
  button.dataset.keys = keys;
  button.title = button.title ? `${button.title} (${keysText(keys)})` : keysText(keys);
  if (button.classList.contains('menu-item')) button.append(keyCap(keys));
}

export function attachStaticKeys(): void {
  for (const { items } of SHORTCUTS) {
    for (const { button, keys } of items) {
      if (!button) continue;
      const others = `[data-press="${button.replaceAll('"', "'")}"]`;
      for (const el of document.querySelectorAll<HTMLElement>(`${button}, ${others}`)) attachKeys(el, keys);
    }
  }
}

/** The button that does the work: menu items with data-press only pass the click on to another button. */
export function pressTarget(button: HTMLButtonElement): HTMLButtonElement {
  return button.dataset.press ? document.querySelector<HTMLButtonElement>(button.dataset.press)! : button;
}

/** A button in a closed menu can be used, but not one whose part of the window is hidden or switched off. */
export function isUsable(button: HTMLButtonElement): boolean {
  const target = pressTarget(button);
  if (button.closest('[inert]') || target.closest('[inert]')) return false;
  const place = target.closest('.tool-rail, .action-bar, .pane-toolbar, .panel-page, .pane-body, .pane');
  return !target.hidden && !target.disabled && (!place || place.getClientRects().length > 0);
}

/** Presses the button that has these keys, if it can be used now. */
export function pressShortcut(e: KeyboardEvent): void {
  const keys = eventKeys(e);
  if (e.defaultPrevented || EDITOR_KEYS.includes(keys)) return;
  if (keys === 'Space' && e.target instanceof HTMLButtonElement) return;
  const known = SHORTCUTS.some(({ items }) => items.some((s) => s.keys === keys));
  // Also when it cannot be used now, so that the browser does not do something else, such as add a bookmark.
  if (known) e.preventDefault();
  if (e.repeat && keys !== '+' && keys !== '-') return;
  const buttons = document.querySelectorAll<HTMLButtonElement>(`[data-keys="${CSS.escape(keys)}"]`);
  const button = Array.from(buttons).find(isUsable);
  if (button) pressTarget(button).click();
}

export function fillShortcutList(host: HTMLElement): void {
  const columns = document.createElement('div');
  host.append(columns);
  for (const { title, items } of SHORTCUTS) {
    const section = document.createElement('section');
    const heading = document.createElement('h3');
    heading.textContent = title;
    section.append(heading);
    for (const { label, keys } of items) {
      const row = document.createElement('div');
      row.className = 'shortcut-row';
      const [first, ...rest] = [label].flat();
      row.append([first, ...rest.map((l) => l!.toLowerCase())].join(', '), keyCap(keys));
      section.append(row);
    }
    columns.append(section);
  }
}

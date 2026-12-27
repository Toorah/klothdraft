// Upright phones and tablets: the menus, open patterns and tools open as sheets from the bottom, and the panel can be
// dragged to half or full height. The layout itself is in src/upright.css.

const root = document.documentElement;

/** Wires the buttons that open a sheet. `close` closes whatever is open. */
export function initUprightSheets(close: () => void): { closeSheet: () => void; onSheetOpen: (run: () => void) => void } {
  let opened = () => {};
  for (const sheet of document.querySelectorAll<HTMLElement>('[data-sheet-title]')) {
    const head = document.createElement('div');
    head.className = 'sheet-head upright-only';
    const title = document.createElement('h2');
    title.textContent = sheet.dataset.sheetTitle!;
    const button = document.createElement('button');
    button.className = 'btn quiet icon';
    button.setAttribute('aria-label', 'Close');
    button.innerHTML = '<svg><use href="#i-close" /></svg>';
    button.addEventListener('click', close);
    head.append(title, button);
    sheet.prepend(head);
  }
  for (const button of document.querySelectorAll<HTMLElement>('[data-opens]')) {
    button.setAttribute('aria-haspopup', 'true');
    button.addEventListener('click', (e) => {
      e.stopPropagation(); // a click anywhere else closes it
      opened();
      root.dataset.sheetOpen = button.dataset.opens;
    });
  }
  return {
    closeSheet: () => delete root.dataset.sheetOpen,
    onSheetOpen: (run) => {
      opened = run;
    },
  };
}

/** A tap on the handle switches between half and full height; a drag goes one step up or down, and at last closes the panel. */
export function initPanelHandles(workspace: HTMLElement, closePanel: () => void): void {
  for (const handle of document.querySelectorAll<HTMLElement>('.panel-handle')) {
    let from = 0;
    const toggle = () => {
      workspace.dataset.panelSize = workspace.dataset.panelSize === 'full' ? 'half' : 'full';
    };
    handle.addEventListener('pointerdown', (e) => {
      from = e.clientY;
      handle.setPointerCapture(e.pointerId);
    });
    handle.addEventListener('pointerup', (e) => {
      const travel = e.clientY - from;
      if (Math.abs(travel) < 12) toggle();
      else if (travel < 0) workspace.dataset.panelSize = 'full';
      else if (workspace.dataset.panelSize === 'full') workspace.dataset.panelSize = 'half';
      else if (handle.closest('.side-panel')) closePanel();
    });
    handle.addEventListener('click', (e) => {
      if (e.detail === 0) toggle(); // from a keyboard, which has no pointer events
    });
  }
}

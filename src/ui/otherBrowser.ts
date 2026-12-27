// What to say when the browser gives no graphics device for the 3D view: a message in its place, and a dialog.

/** What to try instead. Never the browser that is in use, unless a newer version of it helps. */
export function browserToTry(userAgent: string, chip: string, touchPoints: number): string {
  // An iPad says that it is a Mac. All browsers there use the system's own engine.
  if (/iPhone|iPad/.test(userAgent) || (/Macintosh/.test(userAgent) && touchPoints > 1)) return 'an update to version 26 or later of iOS or iPadOS';
  const samsung = /SamsungBrowser/.test(userAgent);
  if (/Xclipse/.test(chip)) return samsung ? 'the newest version of Samsung Internet' : 'Samsung Internet'; // Chrome blocks this chip
  if (/; wv\)|Edg|OPR\//.test(userAgent) || samsung) return 'a current version of Chrome';
  if (/Chrome\//.test(userAgent)) return 'a current version of Edge';
  return 'a current version of Chrome or Edge';
}

function graphicsChip(): string {
  const gl = document.createElement('canvas').getContext('webgl');
  return gl ? String(gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)) : '';
}

/** Fills the dialog, and returns the message for the 3D view and what opens the dialog. */
export function initOtherBrowser(): { message: string; open(): void } {
  const chip = graphicsChip();
  const tryThis = browserToTry(navigator.userAgent, chip, navigator.maxTouchPoints);
  const name = /Xclipse \d+/.exec(chip)?.[0];
  document.getElementById('browser-reason')!.textContent =
    `This browser gives no access to the graphics chip${name ? ` (Samsung ${name})` : ''}, which 3D needs. Drafting in 2D still works.`;
  document.getElementById('browser-advice')!.textContent = `For 3D, try ${tryThis}.`;

  const modal = document.getElementById('browser-modal')!;
  const closeBtn = document.getElementById('btn-browser-close')!;
  closeBtn.addEventListener('click', () => (modal.hidden = true));
  modal.addEventListener('click', (e) => {
    if (e.target === modal) modal.hidden = true;
  });
  return {
    message: `No 3D in this browser. For 3D, try ${tryThis}.`,
    open() {
      modal.hidden = false;
      closeBtn.focus();
    },
  };
}

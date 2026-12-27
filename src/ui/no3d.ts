// What to say when the browser gives no graphics device for the 3D view: a message in its place, and a dialog.

export interface No3DAdvice {
  title: string;
  /** What to do for 3D. */
  advice: string;
  /** Where the pattern goes, if the advice is to go on elsewhere. */
  elsewhere?: 'browser' | 'device';
}

const BROWSER = '3D does not work in this browser';
const DEVICE = '3D does not work on this device';

/** Suggests another browser only if the browser is the reason, and not the graphics chip. `hasWebGPU`: it has WebGPU, but refused the chip. */
export function no3DAdvice(userAgent: string, chip: string, touchPoints: number, hasWebGPU: boolean): No3DAdvice {
  // No browser for Android gives access to these: https://github.com/gpuweb/gpuweb/wiki/Implementation-Status
  const xclipse = /Xclipse \d+/.exec(chip)?.[0];
  if (xclipse) {
    return {
      title: DEVICE,
      advice: `Browsers do not support 3D on its graphics chip, Samsung ${xclipse}, yet. 3D works on a computer, or on a phone or tablet with another chip.`,
      elsewhere: 'device',
    };
  }
  // An iPad says that it is a Mac. All browsers there use the system's own engine.
  if (/iPhone|iPad/.test(userAgent) || (/Macintosh/.test(userAgent) && touchPoints > 1)) {
    return { title: DEVICE, advice: 'For 3D, update it to version 26 or later of iOS or iPadOS.' };
  }
  if (/; wv\)/.test(userAgent)) {
    return { title: '3D does not work inside this app', advice: 'For 3D, open this page in a current version of Chrome.', elsewhere: 'browser' };
  }
  if (hasWebGPU) {
    return {
      title: BROWSER,
      advice: 'It gave no access to the graphics chip. Update the browser, check that graphics acceleration is on in its settings, then close it completely and open it again. If that does not help, use a computer or another device for 3D.',
      elsewhere: 'device',
    };
  }
  return { title: BROWSER, advice: 'For 3D, use a current version of Chrome or Edge.', elsewhere: 'browser' };
}

function graphicsChip(): string {
  const gl = document.createElement('canvas').getContext('webgl');
  return gl ? String(gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)) : '';
}

/** Fills the dialog, and returns the message for the 3D view and what opens the dialog. */
export function initNo3D(): { message: string; open(): void } {
  const { title, advice, elsewhere } = no3DAdvice(navigator.userAgent, graphicsChip(), navigator.maxTouchPoints, !!navigator.gpu);
  document.getElementById('no-3d-title')!.textContent = title;
  document.getElementById('no-3d-advice')!.textContent = advice;
  const moving = document.getElementById('no-3d-moving')!;
  moving.hidden = !elsewhere;
  if (elsewhere) {
    moving.textContent = `Your patterns are saved in this browser only, so another ${elsewhere} starts without them. To take a pattern along, use Save project in the File menu here and Open project there. Share link works too, but leaves out body measurements, references and fabric photos.`;
  }

  const modal = document.getElementById('no-3d-modal')!;
  const closeBtn = document.getElementById('btn-no-3d-close')!;
  closeBtn.addEventListener('click', () => (modal.hidden = true));
  modal.addEventListener('click', (e) => {
    if (e.target === modal) modal.hidden = true;
  });
  return {
    message: `${title}. Drafting in 2D does.`,
    open() {
      modal.hidden = false;
      closeBtn.focus();
    },
  };
}

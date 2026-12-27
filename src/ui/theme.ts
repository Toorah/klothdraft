// The chosen design (colours and font) and light or dark appearance, and the src/theme.css values for the 2D canvas.
// index.html applies the saved choice before the first paint.

const systemLight = matchMedia('(prefers-color-scheme: light)');
const root = document.documentElement;
const LAYOUT_KEY = 'atelier-3d-layout';
const probe = document.createElement('span');
probe.hidden = true;
document.body.append(probe);

const cache = new Map<string, string>();
const listeners: (() => void)[] = [];

function changed(): void {
  cache.clear();
  for (const listener of listeners) listener();
}
systemLight.addEventListener('change', changed);
document.fonts.addEventListener('loadingdone', changed); // the canvas does not redraw by itself

export function onThemeChange(listener: () => void): void {
  listeners.push(listener);
}

export function setThemeOption(option: 'design' | 'appearance', value: string): void {
  root.dataset[option] = value;
  localStorage.setItem(`atelier-3d-${option}`, value);
  changed();
}

declare function applyLayout(): void; // in index.html

export function isDesktopLayout(): boolean {
  return root.dataset.layout === 'desktop';
}

/** A phone or tablet held upright: one view at a time, and panels and menus come from the bottom (upright.css). */
export function isUpright(): boolean {
  return root.dataset.upright !== undefined;
}

/** 'tablet', 'desktop', or 'auto' to follow the device. */
export function setLayout(value: string): void {
  localStorage.setItem(LAYOUT_KEY, value);
  applyLayout();
}

export function savedLayout(): string {
  return localStorage.getItem(LAYOUT_KEY) ?? 'auto';
}

export function isLightTheme(): boolean {
  const { appearance } = root.dataset;
  return appearance === 'light' || (appearance !== 'dark' && systemLight.matches);
}

/** A colour from src/theme.css, resolved because a canvas does not understand light-dark(). */
export function themeValue(name: string): string {
  let value = cache.get(name);
  if (value === undefined) {
    probe.style.color = `var(--${name})`;
    value = getComputedStyle(probe).color;
    cache.set(name, value);
  }
  return value;
}

export function themeFont(): string {
  let value = cache.get('font-ui');
  if (value === undefined) {
    value = getComputedStyle(probe).fontFamily;
    cache.set('font-ui', value);
  }
  return value;
}

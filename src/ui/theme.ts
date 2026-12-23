// Gives the 2D canvas access to the --draft-* colours and the font in src/theme.css.

const cache = new Map<string, string>();

export function themeValue(name: string): string {
  let value = cache.get(name);
  if (value === undefined) {
    value = getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();
    cache.set(name, value);
  }
  return value;
}

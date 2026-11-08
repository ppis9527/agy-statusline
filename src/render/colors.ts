export const RESET = '\x1b[0m';
export const WHITE = '\x1b[97m';
export const GRAY = '\x1b[90m';

const BASE: Record<string, number> = {
  RED: 31, GREEN: 32, YELLOW: 33, BLUE: 34, MAGENTA: 35, CYAN: 36,
};

const NAMED: Record<string, string> = {
  ...Object.fromEntries(Object.entries(BASE).map(([name, code]) => [name, `\x1b[${code}m`])),
  ...Object.fromEntries(['GREEN', 'YELLOW', 'CYAN', 'MAGENTA'].map((name) => [`BOLD_${name}`, `\x1b[1;${BASE[name]}m`])),
  GRAY: GRAY,
  WHITE: WHITE,
};

export const COLOR_NAMES: readonly string[] = Object.keys(NAMED);

/** SGR prefix for an agy color name (any case) or a 0-255 palette number; null when invalid. */
export function resolveColor(name: unknown): string | null {
  if (typeof name !== 'string') return null;
  const key = name.trim().toUpperCase();
  if (Object.hasOwn(NAMED, key)) return NAMED[key];
  if (/^\d{1,3}$/.test(key) && Number(key) <= 255) return `\x1b[38;5;${Number(key)}m`;
  return null;
}

export function paint(sgr: string, text: string): string {
  return `${sgr}${text}${RESET}`;
}

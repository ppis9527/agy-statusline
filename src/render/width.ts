// CSI sequences, and OSC sequences ended by BEL or ESC \.
const ESCAPES = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\))/g;
const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export function stripAnsi(str: string): string {
  return str.replace(ESCAPES, '');
}

function isWide(codePoint: number): boolean {
  return codePoint >= 0x1100 && (
    codePoint <= 0x115F
    || codePoint === 0x2329
    || codePoint === 0x232A
    || (codePoint >= 0x2E80 && codePoint <= 0xA4CF && codePoint !== 0x303F)
    || (codePoint >= 0xAC00 && codePoint <= 0xD7A3)
    || (codePoint >= 0xF900 && codePoint <= 0xFAFF)
    || (codePoint >= 0xFE10 && codePoint <= 0xFE19)
    || (codePoint >= 0xFE30 && codePoint <= 0xFE6F)
    || (codePoint >= 0xFF00 && codePoint <= 0xFF60)
    || (codePoint >= 0xFFE0 && codePoint <= 0xFFE6)
    || (codePoint >= 0x1F300 && codePoint <= 0x1FAFF)
    || (codePoint >= 0x20000 && codePoint <= 0x3FFFD)
  );
}

function graphemeWidth(grapheme: string): number {
  if (/^\p{Control}$/u.test(grapheme)) return 0;
  // Flags (regional indicator pairs) and keycaps are drawn two cells wide.
  if (/[\u{1F1E6}-\u{1F1FF}]/u.test(grapheme) || grapheme.includes('\u20E3')) return 2;
  if (/\p{Extended_Pictographic}/u.test(grapheme)) return 2;
  let width = 0;
  for (const char of grapheme) {
    const codePoint = char.codePointAt(0) ?? 0;
    const isModifier = /^\p{Mark}$/u.test(char)
      || char === '\u200D'
      || (codePoint >= 0xFE00 && codePoint <= 0xFE0F);
    if (isModifier) continue;
    width = Math.max(width, isWide(codePoint) ? 2 : 1);
  }
  return width;
}

/** Terminal cells taken by text, ignoring escape sequences. */
export function visibleWidth(str: string): number {
  let width = 0;
  for (const { segment } of GRAPHEMES.segment(stripAnsi(str))) width += graphemeWidth(segment);
  return width;
}

const RESET = '\x1b[0m';

/** `str` cut to at most `width` cells, ending in "..." and a reset so no style leaks onward. */
export function truncateToWidth(str: string, width: number): string {
  if (width <= 0 || visibleWidth(str) <= width) return str;
  const suffix = width >= 3 ? '...' : '.'.repeat(width);
  const limit = width - suffix.length;
  let result = '';
  let used = 0;
  let last = 0;
  const take = (text: string): boolean => {
    for (const { segment } of GRAPHEMES.segment(text)) {
      used += graphemeWidth(segment);
      if (used > limit) return false;
      result += segment;
    }
    return true;
  };
  for (const match of str.matchAll(ESCAPES)) {
    if (!take(str.slice(last, match.index))) return `${result}${suffix}${RESET}`;
    result += match[0];
    last = (match.index ?? 0) + match[0].length;
  }
  take(str.slice(last));
  return `${result}${suffix}${RESET}`;
}

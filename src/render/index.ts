import type { View } from '../payload.js';
import { enabledItems, getWrapMode, itemColor, type Settings } from '../settings.js';
import { GRAY, RESET, resolveColor } from './colors.js';
import { quotaBars, RENDERERS } from './items.js';
import { truncateToWidth, visibleWidth } from './width.js';

const SEPARATOR = `${GRAY} | ${RESET}`;
const QUOTA_SEPARATOR = ' ';
const PREFIX_WIDTH = 3; // "╭─ "

const join = (items: string[]): string => items.join(SEPARATOR);

/**
 * Greedy line packing for wrap auto:
 * Items are joined by SEPARATOR. Quota bars are joined by QUOTA_SEPARATOR.
 * When quota follows items on the same line, they are separated by SEPARATOR.
 */
function packAuto(items: string[], quota: string[] | null, width: number): string[] {
  const lines: string[] = [];
  let current = '';
  let lastKind: 'item' | 'quota' | null = null;

  const pushToken = (token: string, kind: 'item' | 'quota') => {
    if (!token) return;
    const fitted = visibleWidth(token) > width ? truncateToWidth(token, width) : token;
    if (current === '') {
      current = fitted;
      lastKind = kind;
      return;
    }
    const sep = (kind === 'quota' && lastKind === 'quota') ? QUOTA_SEPARATOR : SEPARATOR;
    const candidate = `${current}${sep}${fitted}`;
    if (visibleWidth(candidate) <= width) {
      current = candidate;
      lastKind = kind;
    } else {
      lines.push(current);
      current = fitted;
      lastKind = kind;
    }
  };

  for (const item of items) pushToken(item, 'item');
  if (quota !== null) for (const q of quota) pushToken(q, 'quota');
  if (current !== '') lines.push(current);
  return lines;
}

/** ╭─ on the first line, ╰─ on the last, ├─ in between; a single line gets no frame. */
function frame(lines: string[]): string[] {
  if (lines.length <= 1) return lines;
  const last = lines.length - 1;
  return lines.map((line, index) => `${index === 0 ? '╭─' : index === last ? '╰─' : '├─'} ${line}`);
}

/** Like cc-statusline: wrap at the separators so every line fits the terminal. */
function layoutAuto(items: string[], quota: string[] | null, cols: number): string[] {
  const safeCols = Math.max(1, Number.isFinite(cols) && cols > 0 ? cols : 80);
  const single = packAuto(items, quota, safeCols);
  if (single.length <= 1) return single;
  const width = Math.max(1, safeCols - PREFIX_WIDTH);
  return frame(packAuto(items, quota, width));
}

/** agy's original layout: one split before the model, nothing wraps further. */
function layoutAgy(items: string[], modelIndex: number, quota: string[] | null, cols: number): string[] {
  const quotaLine = quota?.join(QUOTA_SEPARATOR) ?? null;
  const fits = visibleWidth(join(items)) <= cols;
  const split = modelIndex > 0 ? modelIndex : Math.floor(items.length / 2);

  if (fits || items.length < 2) {
    return quotaLine === null ? [join(items)] : [`╭─ ${join(items)}`, `╰─ ${quotaLine}`];
  }
  return quotaLine === null
    ? [`╭─ ${join(items.slice(0, split))}`, `╰─ ${join(items.slice(split))}`]
    : [`╭─ ${join(items.slice(0, split))}`, `├─ ${join(items.slice(split))}`, `╰─ ${quotaLine}`];
}

/**
 * The statusline text, ending in a newline. Pure: the same view and settings always give
 * the same output. The `wrap` setting picks the layout: "auto" (default) or "agy".
 */
export function renderStatusline(view: View, settings: Settings): string {
  const keys = enabledItems(settings);
  const items: string[] = [];
  let modelIndex = -1;
  for (const key of keys) {
    const text = key === 'usage' ? null : RENDERERS[key]?.({ view, settings }, key) ?? null;
    if (text === null || text === '') continue;
    if (key === 'model') modelIndex = items.length;
    items.push(text);
  }
  const showUsage = keys.includes('usage');
  const showReset = keys.includes('quota_reset_time');
  const resetColor = resolveColor(itemColor(settings, 'quota_reset_time')) ?? GRAY;
  const quota = showUsage ? quotaBars(view, showReset, resetColor) : null;
  const lines = getWrapMode(settings) === 'agy'
    ? layoutAgy(items, modelIndex, quota, view.cols)
    : layoutAuto(items, quota, view.cols);
  return `${lines.join('\n')}\n`;
}

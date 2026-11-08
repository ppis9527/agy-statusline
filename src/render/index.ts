import type { View } from '../payload.js';
import { enabledItems, getWrapMode, type Settings } from '../settings.js';
import { GRAY, RESET } from './colors.js';
import { quotaBars, RENDERERS } from './items.js';
import { truncateToWidth, visibleWidth } from './width.js';

const SEPARATOR = `${GRAY} | ${RESET}`;
const QUOTA_SEPARATOR = '  ';
const PREFIX_WIDTH = 3; // "╭─ "

const join = (items: string[]): string => items.join(SEPARATOR);

/** Greedy line packing: parts joined by `separator` onto lines no wider than `width`; oversize parts are truncated. */
function pack(parts: string[], separator: string, width: number): string[] {
  const lines: string[] = [];
  let current = '';
  for (const part of parts) {
    const fitted = visibleWidth(part) > width ? truncateToWidth(part, width) : part;
    if (current === '') {
      current = fitted;
      continue;
    }
    const candidate = `${current}${separator}${fitted}`;
    if (visibleWidth(candidate) <= width) current = candidate;
    else {
      lines.push(current);
      current = fitted;
    }
  }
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
  if (quota === null && visibleWidth(join(items)) <= cols) return [join(items)];
  if (items.length === 0 && quota !== null) {
    const whole = quota.join(QUOTA_SEPARATOR);
    if (visibleWidth(whole) <= cols) return [whole]; // one line is not framed
  }
  const width = Math.max(1, cols - PREFIX_WIDTH);
  return frame([
    ...pack(items, SEPARATOR, width),
    ...(quota === null ? [] : pack(quota, QUOTA_SEPARATOR, width)),
  ]);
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
  const quota = keys.includes('usage') ? quotaBars(view) : null;
  const lines = getWrapMode(settings) === 'agy'
    ? layoutAgy(items, modelIndex, quota, view.cols)
    : layoutAuto(items, quota, view.cols);
  return `${lines.join('\n')}\n`;
}

import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { DEFAULT_PRICES, type Price } from './cost.js';
import { resolveColor } from './render/colors.js';
import { writeFileAtomic } from './utils/atomic.js';

export interface ItemSpec {
  key: string;
  defaultColor: string;
  defaultEnabled: boolean;
  /** The renderer hard-codes this item's colors (threshold-based), so `color` has no effect. */
  fixedColor?: boolean;
}

// Order is the default statusline_order, taken from agy's existing statusline.sh.
export const ITEMS: readonly ItemSpec[] = [
  { key: 'state', defaultColor: 'BOLD_GREEN', defaultEnabled: true },
  { key: 'cwd', defaultColor: 'BLUE', defaultEnabled: true },
  { key: 'vcs', defaultColor: 'WHITE', defaultEnabled: true },
  { key: 'tasks', defaultColor: 'CYAN', defaultEnabled: true },
  { key: 'subagents', defaultColor: 'CYAN', defaultEnabled: true },
  { key: 'version', defaultColor: 'CYAN', defaultEnabled: true },
  { key: 'model', defaultColor: 'MAGENTA', defaultEnabled: true },
  { key: 'context', defaultColor: 'WHITE', defaultEnabled: true, fixedColor: true },
  { key: 'artifacts', defaultColor: 'CYAN', defaultEnabled: true },
  { key: 'cache', defaultColor: 'CYAN', defaultEnabled: true },
  { key: 'cost', defaultColor: 'CYAN', defaultEnabled: false },
  { key: 'session_id', defaultColor: 'CYAN', defaultEnabled: false },
  { key: 'conversation_id', defaultColor: 'CYAN', defaultEnabled: false },
  { key: 'transcript_path', defaultColor: 'CYAN', defaultEnabled: false },
  { key: 'product', defaultColor: 'CYAN', defaultEnabled: false },
  { key: 'workspace', defaultColor: 'CYAN', defaultEnabled: false },
  { key: 'plan_tier', defaultColor: 'CYAN', defaultEnabled: false },
  { key: 'usage', defaultColor: 'CYAN', defaultEnabled: true, fixedColor: true },
  { key: 'quota_reset_time', defaultColor: 'GRAY', defaultEnabled: true },
  { key: 'email', defaultColor: 'CYAN', defaultEnabled: false },
  { key: 'agent', defaultColor: 'CYAN', defaultEnabled: true },
  { key: 'exceeds_200k_tokens', defaultColor: 'RED', defaultEnabled: false },
  { key: 'pending_input_count', defaultColor: 'CYAN', defaultEnabled: false },
  { key: 'tool_confirmation_pending', defaultColor: 'RED', defaultEnabled: false },
  { key: 'sandbox', defaultColor: 'GREEN', defaultEnabled: true },
];

// Color-only entry: the color of a dirty `vcs` item. It is not an item of its own.
export const VCS_DIRTY: ItemSpec = { key: 'vcs_dirty', defaultColor: 'YELLOW', defaultEnabled: false };

const BY_KEY = new Map<string, ItemSpec>([...ITEMS, VCS_DIRTY].map((spec) => [spec.key, spec]));

export type Settings = { statusline_order: string[] } & Record<string, unknown>;

export class SettingsError extends Error {}

export const WRAP_MODES = ['auto', 'agy'] as const;
export type WrapMode = typeof WRAP_MODES[number];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const entry = (settings: Settings, key: string): Record<string, unknown> => {
  const value = settings[key];
  return isRecord(value) ? value : {};
};

export function defaultSettings(): Settings {
  const settings: Settings = { statusline_order: ITEMS.map((item) => item.key) };
  for (const item of ITEMS) if (item.defaultEnabled) settings[item.key] = { enabled: true };
  return settings;
}

export interface ParsedSettings {
  settings: Settings;
  warnings: string[];
}

/** Lenient: a bad setting becomes a warning, never an error, so a render always succeeds. */
export function parseSettings(raw: unknown): ParsedSettings {
  if (!isRecord(raw)) {
    return { settings: defaultSettings(), warnings: ['settings are not a JSON object; using defaults'] };
  }
  // An item without an entry is off, so `{}` would otherwise draw an empty line.
  if (Object.keys(raw).length === 0) {
    return { settings: defaultSettings(), warnings: ['settings are empty; using defaults'] };
  }
  const warnings: string[] = [];
  const settings: Settings = { ...raw, statusline_order: ITEMS.map((item) => item.key) };

  if (Array.isArray(raw.statusline_order)) {
    const strings = raw.statusline_order.filter((value): value is string => typeof value === 'string');
    if (strings.length !== raw.statusline_order.length) warnings.push('statusline_order has non-string entries; ignored');
    settings.statusline_order = [...new Set(strings)];
    for (const key of strings) {
      if (!ITEMS.some((item) => item.key === key)) warnings.push(`statusline_order has unknown item "${key}"; it is not rendered`);
    }
  } else if (raw.statusline_order !== undefined) {
    warnings.push('statusline_order is not an array; using the default order');
  }

  for (const key of BY_KEY.keys()) {
    const value = raw[key];
    if (value === undefined) continue;
    if (!isRecord(value)) {
      warnings.push(`${key}: expected an object; ignored`);
      delete settings[key];
      continue;
    }
    if (value.color !== undefined && resolveColor(value.color) === null) {
      warnings.push(`${key}: unknown color ${JSON.stringify(value.color)}; using the default`);
    }
  }
  if (raw.wrap !== undefined) {
    const mode = isRecord(raw.wrap) ? raw.wrap.mode : undefined;
    if (!WRAP_MODES.some((candidate) => candidate === mode)) {
      warnings.push(`wrap: expected {"mode": "auto" | "agy"}; using auto`);
    }
  }
  if (raw.pricing !== undefined && storedPrices(settings) === null) {
    warnings.push('pricing: expected {"models": [{match, input, cache_write, cache_read, output}]} with non-negative numbers; using the default prices');
  }
  return { settings, warnings };
}

/** Stored as {"wrap": {"mode": ...}}: an object, because agy's bash script reads `.color` of every value. */
export function getWrapMode(settings: Settings): WrapMode {
  const mode = entry(settings, 'wrap').mode;
  return WRAP_MODES.find((candidate) => candidate === mode) ?? 'auto';
}

export function setWrapMode(settings: Settings, mode: string): Settings {
  if (!WRAP_MODES.some((candidate) => candidate === mode)) {
    throw new SettingsError(`unknown wrap mode "${mode}". Use one of: ${WRAP_MODES.join(', ')}.`);
  }
  return withEntry(settings, 'wrap', { mode });
}

// Stored as {"pricing": {"models": [{match, input, cache_write, cache_read, output}]}}, USD per 1M tokens.
const toPrice = (value: unknown): Price | null => {
  if (!isRecord(value) || typeof value.match !== 'string' || value.match.trim() === '') return null;
  const numbers = [value.input, value.cache_write, value.cache_read, value.output];
  if (!numbers.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0)) return null;
  const [input, cacheWrite, cacheRead, output] = numbers as number[];
  return { match: value.match, input, cacheWrite, cacheRead, output };
};

const storedPrices = (settings: Settings): Price[] | null => {
  const models = entry(settings, 'pricing').models;
  if (!Array.isArray(models)) return null;
  const prices = models.map(toPrice);
  return prices.every((price) => price !== null) ? prices as Price[] : null;
};

/** The configured prices, or the built-in ones when none are set or the setting is malformed. */
export function getPrices(settings: Settings): Price[] {
  return storedPrices(settings) ?? DEFAULT_PRICES.map((price) => ({ ...price }));
}

const withPrices = (settings: Settings, prices: Price[]): Settings => ({
  ...settings,
  pricing: {
    ...entry(settings, 'pricing'),
    models: prices.map((p) => ({ match: p.match, input: p.input, cache_write: p.cacheWrite, cache_read: p.cacheRead, output: p.output })),
  },
});

// Editing prices rewrites the whole list; if the stored list cannot be read, that would replace the
// user's prices with the defaults.
function requireReadablePrices(settings: Settings): void {
  if (settings.pricing !== undefined && storedPrices(settings) === null) {
    throw new SettingsError('"pricing" in the settings file could not be read (see the warning from "agy-statusline list"). Fix it, or run "agy-statusline price reset" to replace it.');
  }
}

/** Adds or replaces the price for `match`: [input, cacheWrite, cacheRead, output] per 1M tokens. */
export function setPrice(settings: Settings, match: string, numbers: number[]): Settings {
  requireReadablePrices(settings);
  const name = match.trim();
  if (name === '') throw new SettingsError('a price needs a model name to match, e.g. "flash".');
  if (numbers.length !== 4 || !numbers.every((n) => Number.isFinite(n) && n >= 0)) {
    throw new SettingsError('a price is four non-negative numbers: input cache_write cache_read output (USD per 1M tokens).');
  }
  const [input, cacheWrite, cacheRead, output] = numbers;
  const next: Price = { match: name, input, cacheWrite, cacheRead, output };
  const prices = getPrices(settings);
  const index = prices.findIndex((price) => price.match.toLowerCase() === name.toLowerCase());
  if (index === -1) prices.push(next);
  else prices[index] = next;
  return withPrices(settings, prices);
}

export function removePrice(settings: Settings, match: string): Settings {
  requireReadablePrices(settings);
  const prices = getPrices(settings);
  const kept = prices.filter((price) => price.match.toLowerCase() !== match.trim().toLowerCase());
  if (kept.length === prices.length) throw new SettingsError(`no price for "${match}". Run "agy-statusline price" to see them.`);
  return withPrices(settings, kept);
}

export function resetPrices(settings: Settings): Settings {
  const { pricing: _removed, ...rest } = settings;
  return rest as Settings;
}

export function pricesAreDefault(settings: Settings): boolean {
  return storedPrices(settings) === null;
}

export function enabledItems(settings: Settings): string[] {
  return settings.statusline_order.filter((key) => {
    const spec = BY_KEY.get(key);
    return spec !== undefined && key !== VCS_DIRTY.key && entry(settings, key).enabled === true;
  });
}

/** The configured color name, or the item's default when unset or invalid. */
export function itemColor(settings: Settings, key: string): string {
  const color = entry(settings, key).color;
  if (typeof color === 'string' && resolveColor(color) !== null) return color;
  return BY_KEY.get(key)?.defaultColor ?? 'WHITE';
}

export function itemSpec(key: string): ItemSpec | undefined {
  return BY_KEY.get(key);
}

const requireItem = (key: string): ItemSpec => {
  const spec = ITEMS.find((item) => item.key === key);
  if (!spec) throw new SettingsError(`unknown item "${key}". Run "agy-statusline list" to see the items.`);
  return spec;
};

const withEntry = (settings: Settings, key: string, patch: Record<string, unknown>): Settings => ({
  ...settings,
  [key]: { ...entry(settings, key), ...patch },
});

// An item missing from statusline_order can never render, so enabling one adds it: after the
// nearest item that precedes it in the catalog and is already in the order, else at the end.
const withEnabled = (settings: Settings, key: string, enabled: boolean): Settings => {
  const next = withEntry(settings, key, { enabled });
  const order = settings.statusline_order;
  if (!enabled || order.includes(key)) return next;
  const position = ITEMS.findIndex((item) => item.key === key);
  const anchor = ITEMS.slice(0, position).reverse().find((item) => order.includes(item.key));
  const at = anchor ? order.indexOf(anchor.key) + 1 : order.length;
  return { ...next, statusline_order: [...order.slice(0, at), key, ...order.slice(at)] };
};

export function setEnabled(settings: Settings, key: string, enabled: boolean): Settings {
  requireItem(key);
  return withEnabled(settings, key, enabled);
}

export function toggleEnabled(settings: Settings, key: string): Settings {
  requireItem(key);
  return withEnabled(settings, key, entry(settings, key).enabled !== true);
}

export function setColor(settings: Settings, key: string, color: string): Settings {
  const spec = BY_KEY.get(key);
  if (!spec) throw new SettingsError(`unknown item "${key}". Run "agy-statusline list" to see the items.`);
  if (spec.fixedColor) throw new SettingsError(`${key} has a fixed color scheme (threshold-based); its color cannot be changed.`);
  if (resolveColor(color) === null) {
    throw new SettingsError(`unknown color "${color}". Use a name from "agy-statusline colors" or a number 0-255.`);
  }
  return withEntry(settings, key, { color: /^\d+$/.test(color.trim()) ? color.trim() : color.trim().toUpperCase() });
}

/** The named items come first, in the given order; every other item keeps its relative position. */
export function setOrder(settings: Settings, keys: string[]): Settings {
  keys.forEach(requireItem);
  const first = [...new Set(keys)];
  return { ...settings, statusline_order: [...first, ...settings.statusline_order.filter((key) => !first.includes(key))] };
}

export type SettingsSource = 'env' | 'own' | 'legacy' | 'none';

export interface SettingsLocation {
  path: string;
  exists: boolean;
  source: SettingsSource;
}

export const ownPath = (env: NodeJS.ProcessEnv, home: string): string =>
  path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'agy-statusline', 'settings.json');

/** Where to read: $AGY_STATUSLINE_SETTINGS, our own file, then the files agy's old statusline.sh used. */
export function resolveSettingsPath(env: NodeJS.ProcessEnv, home: string): SettingsLocation {
  if (env.AGY_STATUSLINE_SETTINGS) {
    return { path: env.AGY_STATUSLINE_SETTINGS, exists: existsSync(env.AGY_STATUSLINE_SETTINGS), source: 'env' };
  }
  const own = ownPath(env, home);
  if (existsSync(own)) return { path: own, exists: true, source: 'own' };
  for (const legacy of [
    path.join(home, '.gemini', 'antigravity-cli', 'statusline_settings.json'),
    path.join(home, '.gemini', 'agy', 'cli', 'statusline_settings.json'),
  ]) {
    if (existsSync(legacy)) return { path: legacy, exists: true, source: 'legacy' };
  }
  return { path: own, exists: false, source: 'none' };
}

export interface LoadedSettings extends ParsedSettings {
  path: string;
  source: SettingsSource;
  /** Why an existing file could not be read (invalid JSON, not an object); null when it was read or is absent. */
  broken: string | null;
}

export function loadSettings(env: NodeJS.ProcessEnv, home: string): LoadedSettings {
  const location = resolveSettingsPath(env, home);
  const base = { path: location.path, source: location.source };
  if (!location.exists) return { settings: defaultSettings(), warnings: [], broken: null, ...base };
  try {
    // A FIFO or device would block the read forever.
    if (!statSync(location.path).isFile()) throw new Error('it is not a regular file');
    const raw: unknown = JSON.parse(readFileSync(location.path, 'utf8'));
    const parsed = parseSettings(raw);
    return { ...parsed, broken: isRecord(raw) ? null : 'it is not a JSON object', ...base };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return {
      settings: defaultSettings(),
      warnings: [`cannot read ${location.path}: ${reason}; using defaults`],
      broken: reason,
      ...base,
    };
  }
}

/** Follows symlinks, including chains whose final target does not exist yet, so no link is replaced. */
function resolveWriteTarget(requested: string): string {
  let current = requested;
  for (let hops = 0; hops < 40; hops += 1) {
    try {
      return realpathSync(current);
    } catch {
      // missing path, or a dangling link: follow it one step
    }
    try {
      if (!lstatSync(current).isSymbolicLink()) return current;
      current = path.resolve(path.dirname(current), readlinkSync(current));
    } catch {
      return current;
    }
  }
  throw new SettingsError(`too many levels of symbolic links: ${requested}`);
}

/**
 * Writes to $AGY_STATUSLINE_SETTINGS when set, otherwise to our own file; never to the
 * legacy files, which belong to another project. The write is a rename, so a concurrent
 * render sees either the old or the new file, and a symlink target is updated in place.
 */
export function saveSettings(settings: Settings, env: NodeJS.ProcessEnv, home: string): string {
  const target = resolveWriteTarget(env.AGY_STATUSLINE_SETTINGS || ownPath(env, home));
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileAtomic(target, `${JSON.stringify(settings, null, 2)}\n`);
  return target;
}

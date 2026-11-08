import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { resolveColor } from './render/colors.js';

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
  { key: 'session_id', defaultColor: 'CYAN', defaultEnabled: false },
  { key: 'conversation_id', defaultColor: 'CYAN', defaultEnabled: false },
  { key: 'transcript_path', defaultColor: 'CYAN', defaultEnabled: false },
  { key: 'product', defaultColor: 'CYAN', defaultEnabled: false },
  { key: 'workspace', defaultColor: 'CYAN', defaultEnabled: false },
  { key: 'plan_tier', defaultColor: 'CYAN', defaultEnabled: false },
  { key: 'usage', defaultColor: 'CYAN', defaultEnabled: true, fixedColor: true },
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
  const warnings: string[] = [];
  const settings: Settings = { ...raw, statusline_order: ITEMS.map((item) => item.key) };

  if (Array.isArray(raw.statusline_order)) {
    const strings = raw.statusline_order.filter((value): value is string => typeof value === 'string');
    if (strings.length !== raw.statusline_order.length) warnings.push('statusline_order has non-string entries; ignored');
    settings.statusline_order = strings;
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

// An item missing from statusline_order can never render, so enabling one adds it at the end.
const withEnabled = (settings: Settings, key: string, enabled: boolean): Settings => {
  const next = withEntry(settings, key, { enabled });
  if (enabled && !settings.statusline_order.includes(key)) {
    return { ...next, statusline_order: [...settings.statusline_order, key] };
  }
  return next;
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
}

export function loadSettings(env: NodeJS.ProcessEnv, home: string): LoadedSettings {
  const location = resolveSettingsPath(env, home);
  if (!location.exists) return { settings: defaultSettings(), warnings: [], path: location.path, source: location.source };
  try {
    const parsed = parseSettings(JSON.parse(readFileSync(location.path, 'utf8')));
    return { ...parsed, path: location.path, source: location.source };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return {
      settings: defaultSettings(),
      warnings: [`cannot read ${location.path}: ${reason}; using defaults`],
      path: location.path,
      source: location.source,
    };
  }
}

/**
 * Writes to $AGY_STATUSLINE_SETTINGS when set, otherwise to our own file; never to the
 * legacy files, which belong to another project. The write is a rename, so a concurrent
 * render sees either the old or the new file, and a symlink target is updated in place.
 */
export function saveSettings(settings: Settings, env: NodeJS.ProcessEnv, home: string): string {
  const requested = env.AGY_STATUSLINE_SETTINGS || ownPath(env, home);
  const target = existsSync(requested) ? realpathSync(requested) : requested;
  mkdirSync(path.dirname(target), { recursive: true });
  const temp = `${target}.tmp.${process.pid}`;
  try {
    writeFileSync(temp, `${JSON.stringify(settings, null, 2)}\n`);
    renameSync(temp, target);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
  return target;
}

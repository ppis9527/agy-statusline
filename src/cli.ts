import { existsSync } from 'node:fs';
import { COLOR_NAMES } from './render/colors.js';
import { sanitizeDisplayText as clean, sanitizeLines } from './utils/sanitize.js';
import { renderStatusline } from './render/index.js';
import { normalize, type AgyPayload } from './payload.js';
import {
  ITEMS, SettingsError, VCS_DIRTY, WRAP_MODES, defaultSettings, enabledItems, getPrices, getWrapMode, itemColor, itemSpec,
  pricesAreDefault, removePrice, resetPrices, setPrice,
  loadSettings, ownPath, resolveSettingsPath, saveSettings, setColor, setEnabled, setOrder, setWrapMode, toggleEnabled,
  type Settings,
} from './settings.js';

export interface CliContext {
  env: NodeJS.ProcessEnv;
  home: string;
  out: (text: string) => void;
  err: (text: string) => void;
  /** Terminal width for `preview`. */
  columns: number;
}

const USAGE = `agy-statusline: a configurable status line for the Antigravity (agy) CLI

Render mode (what agy runs): pipe the statusline JSON to "agy-statusline".

Commands:
  list                     Show every item: position, on/off, color
  on <item...>             Turn items on
  off <item...>            Turn items off
  toggle <item...>         Flip items
  color <item> <COLOR>     Set an item's color (a name from "colors", or 0-255)
  order <item...>          Move the named items to the front, in this order
  wrap [auto|agy]          Show or set wrapping: auto fits the terminal width like cc-statusline
                           (default); agy is agy's original single split before the model
  price [set|remove|reset] Show or edit model prices for the cost item (USD per 1M tokens):
                           price set <match> <input> <cache_write> <cache_read> <output>
                           price remove <match>
  reset                    Restore the default items, order and colors (keeps wrap and prices)
  preview                  Render a sample with the current settings
  colors                   List color names
  path                     Show which settings file is read and written
  help                     This text

Settings are read from $AGY_STATUSLINE_SETTINGS, else ~/.config/agy-statusline/settings.json,
else agy's older statusline_settings.json. Changes are written to the first two only.
`;

const SAMPLE: AgyPayload = {
  cwd: '/home/user/projects/demo',
  agent_state: 'working',
  model: { display_name: 'Gemini 3.8 Flash (High)' },
  version: '1.5.3',
  email: 'user@example.com',
  plan_tier: 'Pro',
  session_id: 'sess-1234',
  context_window: {
    used_percentage: 42.5,
    total_input_tokens: 85000,
    current_usage: { input_tokens: 1200, cache_creation_input_tokens: 0, cache_read_input_tokens: 80000 },
  },
  vcs: { type: 'git', branch: 'main', dirty: true },
  task_count: 2,
  artifact_count: 1,
  subagent_count: 1,
  sandbox: { enabled: true },
  quota: {
    '3p-5h': { remaining_fraction: 0.7, reset_in_seconds: 14400 },
    '3p-weekly': { remaining_fraction: 0.66, reset_in_seconds: 259200 },
    'gemini-5h': { remaining_fraction: 0.95, reset_in_seconds: 3600 },
    'gemini-weekly': { remaining_fraction: 0.35, reset_in_seconds: 432000 },
    'gemini-argon-wtu-weekly': { remaining_fraction: 0.15, reset_in_seconds: 518400 },
  },
};

const warningLines = (warnings: string[]): string => warnings.map((w) => `warning: ${clean(w)}\n`).join('');

const row = (cells: string[], widths: number[]): string =>
  cells.map((cell, i) => cell.padEnd(widths[i])).join('  ').trimEnd();

function list(settings: Settings): string {
  const order = settings.statusline_order;
  const enabled = new Set(enabledItems(settings));
  const keys = [...order.filter((key) => itemSpec(key) && key !== VCS_DIRTY.key), ...ITEMS.map((i) => i.key).filter((key) => !order.includes(key))];
  const lines = keys.map((key, index) => {
    const spec = itemSpec(key);
    const position = order.includes(key) ? String(index + 1) : '-';
    return [position, key, enabled.has(key) ? 'on' : 'off', spec?.fixedColor ? 'fixed' : itemColor(settings, key)];
  });
  lines.push(['', VCS_DIRTY.key, '', `${itemColor(settings, VCS_DIRTY.key)}  (color of "vcs" when the tree is dirty)`]);
  const widths = [2, 26, 3, 0];
  const table = [row(['#', 'item', 'on', 'color'], widths), ...lines.map((cells) => row(cells, widths))].join('\n');
  return `${table}\n\nwrap: ${getWrapMode(settings)}\n`;
}

type Edit = (settings: Settings, args: string[]) => Settings;

const EDITS: Record<string, { min: number; max: number; usage: string; apply: Edit }> = {
  on: { min: 1, max: Infinity, usage: 'on <item...>', apply: (s, a) => a.reduce((acc, key) => setEnabled(acc, key, true), s) },
  off: { min: 1, max: Infinity, usage: 'off <item...>', apply: (s, a) => a.reduce((acc, key) => setEnabled(acc, key, false), s) },
  toggle: { min: 1, max: Infinity, usage: 'toggle <item...>', apply: (s, a) => a.reduce((acc, key) => toggleEnabled(acc, key), s) },
  color: { min: 2, max: 2, usage: 'color <item> <COLOR>', apply: (s, a) => setColor(s, a[0], a[1]) },
  order: { min: 1, max: Infinity, usage: 'order <item...>', apply: (s, a) => setOrder(s, a) },
  wrap: { min: 1, max: 1, usage: `wrap [${WRAP_MODES.join('|')}]`, apply: (s, a) => setWrapMode(s, a[0]) },
  reset: {
    min: 0, max: 0, usage: 'reset',
    // Prices and wrap mode are separate choices ("price reset", "wrap auto"); keep them.
    apply: (s) => ({ ...defaultSettings(), ...(s.pricing === undefined ? {} : { pricing: s.pricing }), ...(s.wrap === undefined ? {} : { wrap: s.wrap }) }),
  },
};

function priceTable(settings: Settings): string {
  const widths = [10, 8, 12, 11, 7];
  const rows = getPrices(settings).map((p) => [clean(p.match), ...[p.input, p.cacheWrite, p.cacheRead, p.output].map(String)]);
  const lines = [row(['match', 'input', 'cache_write', 'cache_read', 'output'], widths), ...rows.map((cells) => row(cells, widths))];
  const note = pricesAreDefault(settings) ? 'built-in defaults' : 'from settings';
  return `${lines.join('\n')}\n\nUSD per 1M tokens (${note}). A model uses the first row whose "match" is part of its name.\n`;
}

// Number('') is 0 and Number('1e3') is 1000; a price is a plain decimal or it is rejected.
const parseNumber = (text: string): number => (/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text) ? Number(text) : Number.NaN);

function runPrice(args: string[], settings: Settings, warnings: string[], ctx: CliContext): number {
  const [action, ...rest] = args;
  if (action === undefined) {
    ctx.out(priceTable(settings));
    return 0;
  }
  const usage: Record<string, string> = {
    set: 'price set <match> <input> <cache_write> <cache_read> <output>',
    remove: 'price remove <match>',
    reset: 'price reset',
  };
  const expected: Record<string, number> = { set: 5, remove: 1, reset: 0 };
  if (!Object.hasOwn(expected, action) || rest.length !== expected[action]) {
    ctx.err(`usage: agy-statusline ${Object.hasOwn(usage, action) ? usage[action] : 'price [set|remove|reset]'}\n`);
    return 2;
  }
  try {
    const next = action === 'set' ? setPrice(settings, rest[0], rest.slice(1).map(parseNumber))
      : action === 'remove' ? removePrice(settings, rest[0])
        : resetPrices(settings);
    const target = saveSettings(next, ctx.env, ctx.home);
    ctx.out(`${priceTable(next)}\nSaved to ${clean(target)}\n${warningLines(warnings)}`);
    return 0;
  } catch (error) {
    if (!(error instanceof SettingsError)) throw error;
    ctx.err(`error: ${error.message}\n`);
    return 1;
  }
}

/** Runs one CLI command and returns the process exit code. */
export function runCli(args: string[], base: CliContext): number {
  // Errors echo names, paths and parser messages that can come from the settings file or the
  // command line; none of it may carry terminal control sequences.
  const ctx: CliContext = { ...base, err: (text) => base.err(sanitizeLines(text)) };
  const [command = 'list', ...rest] = args;
  const loaded = loadSettings(ctx.env, ctx.home);

  if (command === 'wrap' && rest.length === 0) {
    ctx.out(`wrap: ${getWrapMode(loaded.settings)}  (${WRAP_MODES.join(' | ')})\n`);
    return 0;
  }

  // Never rewrite a settings file we could not read: the defaults would replace the user's data.
  // `reset` is the explicit way to start over.
  const editing = Object.hasOwn(EDITS, command) || (command === 'price' && rest.length > 0);
  if (editing && command !== 'reset' && loaded.broken !== null) {
    ctx.err(`error: cannot edit ${loaded.path}: ${loaded.broken}. Fix the file, or run "agy-statusline reset" to replace it, then try again.\n`);
    return 1;
  }

  if (command === 'price') return runPrice(rest, loaded.settings, loaded.warnings, ctx);

  const edit = Object.hasOwn(EDITS, command) ? EDITS[command] : undefined;
  if (edit) {
    if (rest.length < edit.min || rest.length > edit.max) {
      ctx.err(`usage: agy-statusline ${edit.usage}\n`);
      return 2;
    }
    try {
      const next = edit.apply(loaded.settings, rest);
      const target = saveSettings(next, ctx.env, ctx.home);
      ctx.out(`${list(next)}\nSaved to ${clean(target)}\n${warningLines(loaded.warnings)}`);
      return 0;
    } catch (error) {
      if (!(error instanceof SettingsError)) throw error;
      ctx.err(`error: ${error.message}\n`);
      return 1;
    }
  }

  switch (command) {
    case 'list': {
      const where = loaded.source === 'none' ? `${loaded.path} (not created yet; defaults)` : `${loaded.path} (${loaded.source})`;
      ctx.out(`Settings: ${clean(where)}\n\n${list(loaded.settings)}`);
      for (const warning of loaded.warnings) ctx.out(`warning: ${clean(warning)}\n`);
      return 0;
    }
    case 'colors':
      ctx.out(`${COLOR_NAMES.join('\n')}\nor a number 0-255 (256-color palette)\n`);
      return 0;
    case 'path': {
      const location = resolveSettingsPath(ctx.env, ctx.home);
      const writes = ctx.env.AGY_STATUSLINE_SETTINGS || ownPath(ctx.env, ctx.home);
      ctx.out(`read:  ${clean(location.path)}${existsSync(location.path) ? '' : ' (missing)'} [${location.source}]\nwrite: ${clean(writes)}\n`);
      return 0;
    }
    case 'preview': {
      const view = normalize({ ...SAMPLE, terminal_width: ctx.columns }, { HOME: ctx.home });
      view.cost = 0.0196; // a made-up amount, so the cost item can be previewed
      ctx.out(renderStatusline(view, loaded.settings));
      return 0;
    }
    case 'help':
    case '--help':
    case '-h':
      ctx.out(USAGE);
      return 0;
    default:
      ctx.err(`unknown command "${command}"\n\n${USAGE}`);
      return 2;
  }
}

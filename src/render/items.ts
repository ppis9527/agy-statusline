import type { View } from '../payload.js';
import { itemColor, type Settings } from '../settings.js';
import { formatCost } from '../cost.js';
import { formatFixed } from '../utils/format.js';
import { GRAY, RESET, WHITE, paint, resolveColor } from './colors.js';

interface Ctx {
  view: View;
  settings: Settings;
}

const GREEN = resolveColor('GREEN') as string;
const YELLOW = resolveColor('YELLOW') as string;
const RED = resolveColor('RED') as string;
const MAGENTA = resolveColor('MAGENTA') as string;
const BLUE = resolveColor('BLUE') as string;
const CYAN = resolveColor('CYAN') as string;

const color = ({ settings }: Ctx, key: string): string => resolveColor(itemColor(settings, key)) ?? WHITE;
const label = (name: string, value: string, sgr: string): string => `${paint(WHITE, name)} ${paint(sgr, value)}`;

const STATES: Record<string, string> = {
  idle: '\u{F281} READY',
  thinking: '\u{F1719} THINKING',
  working: '\u{F1362} WORKING',
  tool_use: '\u{1F6E0} TOOL USE',
  reviewing: '\u{F169E} REVIEWING',
};

/** A directory shown the way agy does: "~" for home, otherwise its last path segment. */
function displayDir(dir: string, home: string): string {
  const trimmed = dir.replace(/\/+$/, '');
  if (dir === '~' || dir === '~/' || (home !== '' && trimmed === home.replace(/\/+$/, ''))) return '~';
  if (dir === '/' || trimmed === '') return dir === '' ? '' : '/';
  return trimmed.slice(trimmed.lastIndexOf('/') + 1);
}

function shortModel(name: string): string {
  return name
    .replace(/[Gg]emini [0-9.]+ [Aa]rgon/g, 'Argon')
    .replace(/[Gg]emini [0-9.]+ [Hh]ydrogen/g, 'Hydrogen')
    .replace(/[Gg]emini [0-9.]+ [Nn]eon/g, 'Neon')
    .replace(/[Gg]emini ([0-9.]+( [Ff]lash))/g, '$1')
    .replace(/^[Cc]laude \(([^)]+)\)/, '$1')
    .replace(/^[Cc]laude /, '');
}

function cacheHitPercent({ cacheRead: cr, curInTokens: ci, cacheCreate: cc, inTokens: ti }: View): number {
  if (cr <= 0) return 0;
  let denominator: number;
  if (ci > 0 || cc > 0) denominator = ci + cc + cr;
  else if (ti >= cr) denominator = ti;
  else if (ti > 0) denominator = ti + cr;
  else denominator = cr;
  const percent = denominator > 0 ? (cr / denominator) * 100 : 0;
  return Number(formatFixed(Math.min(100, Math.max(0, percent)), 0));
}

const simple = (name: string, pick: (view: View) => string) => (ctx: Ctx, key: string): string | null => {
  const value = pick(ctx.view);
  return value === '' ? null : label(name, value, color(ctx, key));
};

const plain = (pick: (view: View) => string) => (ctx: Ctx, key: string): string | null => {
  const value = pick(ctx.view);
  return value === '' ? null : paint(color(ctx, key), value);
};

type Renderer = (ctx: Ctx, key: string) => string | null;

// The `usage` item is not here: it is the quota line, built by quotaLine().
export const RENDERERS: Record<string, Renderer> = {
  state: (ctx, key) => paint(color(ctx, key), Object.hasOwn(STATES, ctx.view.state) ? STATES[ctx.view.state] : `⏳ ${ctx.view.state}`),
  model: plain((view) => shortModel(view.modelName)),
  cwd: plain((view) => displayDir(view.cwd, view.home)),
  vcs: (ctx) => {
    const { type, branch, dirty } = ctx.view.vcs;
    if (type === '') return null;
    const text = `${type}${branch === '' ? '' : `:${branch}`}${dirty ? '*' : ''}`;
    return paint(color(ctx, dirty ? 'vcs_dirty' : 'vcs'), text);
  },
  sandbox: (ctx, key) => ctx.view.sandboxEnabled
    ? label('Sandbox:', 'ON', color(ctx, key))
    : label('Sandbox:', 'OFF', GRAY),
  context: ({ view }) => {
    const percent = Math.trunc(view.usedPct);
    const bar = percent >= 85 ? RED : percent >= 60 ? YELLOW : GREEN;
    const filled = Math.min(10, Math.max(0, Math.floor(percent / 10)));
    const cells = '▰'.repeat(filled) + '▱'.repeat(10 - filled);
    return `${paint(WHITE, 'Context:')} ${paint(bar, cells)} ${paint(YELLOW, `${formatFixed(view.usedPct, 1)}%`)}`;
  },
  tasks: (ctx, key) => label('Tasks:', String(ctx.view.tasks), color(ctx, key)),
  artifacts: (ctx, key) => label('Art:', String(ctx.view.artifacts), color(ctx, key)),
  cache: (ctx, key) => label('Cache:', `${cacheHitPercent(ctx.view)}%`, color(ctx, key)),
  cost: (ctx, key) => ctx.view.cost === null ? null : label('Cost:', formatCost(ctx.view.cost), color(ctx, key)),
  session_id: simple('Session:', (view) => view.sessionId),
  conversation_id: simple('Conv:', (view) => view.conversationId),
  transcript_path: simple('Transcript:', (view) => view.transcriptPath),
  product: plain((view) => view.product),
  workspace: (ctx, key) => {
    const dir = displayDir(ctx.view.workspace, ctx.view.home);
    return dir === '' ? null : label('WS:', dir, color(ctx, key));
  },
  version: simple('Ver:', (view) => view.version),
  plan_tier: simple('Tier:', (view) => view.planTier),
  email: plain((view) => view.email),
  agent: plain((view) => view.agentName),
  subagents: (ctx, key) => label('Subagents:', String(ctx.view.subagents), color(ctx, key)),
  pending_input_count: (ctx, key) => label('Pending Input:', String(ctx.view.pendingInput), color(ctx, key)),
  tool_confirmation_pending: (ctx, key) => ctx.view.confirmationPending
    ? label('Confirm:', 'YES', color(ctx, key))
    : label('Confirm:', 'NO', GRAY),
  exceeds_200k_tokens: (ctx, key) => ctx.view.exceeds200k ? paint(color(ctx, key), '>200k') : null,
};

function quotaBar(name: string, fraction: number, resetText?: string | null, resetColor?: string): string {
  const percent = Number(formatFixed(fraction * 100, 0));
  const percentColor = percent < 20 ? RED : percent < 40 ? YELLOW : GREEN;
  const barColor = name.includes('3p') ? BLUE : /argon/i.test(name) ? CYAN : MAGENTA;
  const filled = Math.min(5, Math.max(0, Math.floor((Math.trunc(percent) + 10) / 20)));
  const bar = `${paint(WHITE, name)} ${paint(barColor, '▰'.repeat(filled) + '▱'.repeat(5 - filled))} ${paint(percentColor, `${percent}%`)}`;
  return resetText ? `${bar} ${paint(resetColor ?? GRAY, `(${resetText})`)}` : bar;
}

export function formatResetCountdown(seconds: number | null): string | null {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return null;
  const days = Math.floor(seconds / 86400);
  if (days >= 1) {
    return `${days}D`;
  }
  const hours = Math.floor(seconds / 3600);
  if (hours >= 1) {
    return `${hours}h`;
  }
  const mins = Math.max(1, Math.floor(seconds / 60));
  return `${mins}m`;
}

/** The quota bars in display order (3p, Argon, Gemini), or a single "Usage" bar when the payload has none. */
export function quotaBars(view: View, resetTimeEnabled = false, resetColor?: string): string[] {
  const { quota, remainingQuotaPct } = view;
  const windows = quota.windows;
  const list: Array<[string, number | null, number | null]> = [
    ['3p5h', quota.p3Hour5, windows?.p3Hour5?.resetInSeconds ?? null],
    ['3pwk', quota.p3Weekly, windows?.p3Weekly?.resetInSeconds ?? null],
    ['Argon', quota.argon, windows?.argon?.resetInSeconds ?? null],
    ['5h', quota.geminiHour5, windows?.geminiHour5?.resetInSeconds ?? null],
    ['wk', quota.geminiWeekly, windows?.geminiWeekly?.resetInSeconds ?? null],
  ];
  const bars = list.flatMap(([name, fraction, resetSec]) => {
    if (fraction === null) return [];
    const resetText = resetTimeEnabled ? formatResetCountdown(resetSec) : null;
    return [quotaBar(name, fraction, resetText, resetColor)];
  });
  return bars.length > 0 ? bars : [quotaBar('Usage', remainingQuotaPct / 100)];
}

export const quotaLine = (view: View, resetTimeEnabled = false, resetColor?: string): string =>
  quotaBars(view, resetTimeEnabled, resetColor).join(' ');

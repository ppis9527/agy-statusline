import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalize } from '../dist/payload.js';
import { renderStatusline } from '../dist/render/index.js';
import { stripAnsi } from '../dist/render/width.js';
import { defaultSettings, parseSettings, setEnabled, setColor, setWrapMode } from '../dist/settings.js';

const env = { HOME: '/home/u' };
const agy = (settings) => setWrapMode(settings, 'agy');
const plain = (payload, settings = defaultSettings(), e = env) =>
  stripAnsi(renderStatusline(normalize(payload, e), settings)).replace(/\n$/, '').split('\n');

const BASE = {
  cwd: '/work/proj',
  agent_state: 'working',
  model: { display_name: 'Gemini 3.8 Flash (High)' },
  version: '1.5.3',
  context_window: {
    used_percentage: 12.34,
    total_input_tokens: 1000,
    current_usage: { input_tokens: 100, cache_creation_input_tokens: 0, cache_read_input_tokens: 900 },
  },
  vcs: { type: 'git', branch: 'main', dirty: true },
  task_count: 2,
  artifact_count: 1,
  sandbox: { enabled: true },
  terminal_width: 300,
};

test('wrap agy: keeps the agy look: framed line plus quota line', () => {
  assert.deepEqual(plain(BASE, agy(defaultSettings())), [
    '╭─ \u{F1362} WORKING | proj | git:main* | Tasks: 2 | Subagents: 0 | Ver: 1.5.3 | 3.8 Flash (High) | '
      + 'Context: ▰▱▱▱▱▱▱▱▱▱ 12.3% | Art: 1 | Cache: 90% | Sandbox: ON',
    '╰─ Usage ▰▰▰▰▰ 100%',
  ]);
});

test('wrap auto: wide terminal fits items and quota on a single unframed line', () => {
  const lines = plain(BASE);
  assert.equal(lines.length, 1);
  assert.ok(!lines[0].startsWith('╭'));
  assert.ok(lines[0].includes('Sandbox: ON | Usage ▰▰▰▰▰ 100%'));
});

test('wrap auto: quota flows into the second line with | separator instead of forcing line 3', () => {
  const p = {
    ...BASE,
    terminal_width: 100,
    quota: {
      '3p-5h': { remaining_fraction: 0.7 },
      '3p-weekly': { remaining_fraction: 0.66 },
    },
  };
  const lines = plain(p);
  // Items wrap, but second line has enough room for quota so it fits in 2 lines, not 3.
  assert.equal(lines.length, 2);
  assert.ok(lines[0].startsWith('╭─ '));
  assert.ok(lines[1].startsWith('╰─ '));
  assert.ok(lines[1].includes('Cache: 90% | Sandbox: ON | 3p5h ▰▰▰▰▱ 70%  3pwk ▰▰▰▱▱ 66%'));
});

test('state glyphs and labels', () => {
  const state = (s) => plain({ agent_state: s }, parseSettings({ statusline_order: ['state'], state: { enabled: true } }).settings)[0];
  assert.equal(state('idle'), '\u{F281} READY');
  assert.equal(state('thinking'), '\u{F1719} THINKING');
  assert.equal(state('working'), '\u{F1362} WORKING');
  assert.equal(state('tool_use'), '\u{1F6E0} TOOL USE');
  assert.equal(state('reviewing'), '\u{F169E} REVIEWING');
  assert.equal(state('weird'), '⏳ weird');
});

test('model names are shortened like the sed chain', () => {
  const model = (name) => plain({ model: { display_name: name } }, parseSettings({ statusline_order: ['model'], model: { enabled: true } }).settings)[0];
  assert.equal(model('Gemini 3.8 Flash (High)'), '3.8 Flash (High)');
  assert.equal(model('Gemini 4 Argon'), 'Argon');
  assert.equal(model('Gemini 4 Hydrogen'), 'Hydrogen');
  assert.equal(model('Gemini 4 Hydrogen (High)'), 'Hydrogen (High)');
  assert.equal(model('Gemini 4 Neon'), 'Neon');
  assert.equal(model('Gemini 4 Neon (Low)'), 'Neon (Low)');
  assert.equal(model('Gemini 4 Neon (Medium)'), 'Neon (Medium)');
  assert.equal(model('Gemini 4 Neon (High)'), 'Neon (High)');
  assert.equal(model('Claude (Opus)'), 'Opus');
  assert.equal(model('Claude Sonnet 5.5'), 'Sonnet 5.5');
});

test('cwd shows ~ for the home directory and the basename otherwise', () => {
  const cwd = (dir) => plain({ cwd: dir }, parseSettings({ statusline_order: ['cwd'], cwd: { enabled: true } }).settings)[0];
  assert.equal(cwd('/home/u'), '~');
  assert.equal(cwd('/home/u/'), '~');
  assert.equal(cwd('/'), '/');
  assert.equal(cwd('/home/u/projects/x/'), 'x');
});

test('disabled items disappear and enabled optional items appear', () => {
  let s = setEnabled(defaultSettings(), 'cache', false);
  s = setEnabled(setEnabled(s, 'email', true), 'tool_confirmation_pending', true);
  const out = plain({ ...BASE, email: 'a@b.c', tool_confirmation_pending: true }, s).join('\n');
  assert.ok(!out.includes('Cache:'));
  assert.ok(out.includes('a@b.c'));
  assert.ok(out.includes('Confirm: YES'));
});

test('exceeds_200k only renders when true; confirmation shows NO otherwise', () => {
  const s = parseSettings({ statusline_order: ['exceeds_200k_tokens', 'tool_confirmation_pending'], exceeds_200k_tokens: { enabled: true }, tool_confirmation_pending: { enabled: true } }).settings;
  assert.deepEqual(plain({}, s), ['Confirm: NO']);
  assert.deepEqual(plain({ exceeds_200k_tokens: true }, s), ['>200k | Confirm: NO']);
});

test('context bar colors step at 60 and 85', () => {
  const ctx = (pct) => renderStatusline(normalize({ context_window: { used_percentage: pct } }, env),
    parseSettings({ statusline_order: ['context'], context: { enabled: true } }).settings);
  assert.ok(ctx(10).includes('\x1b[32m▰'));
  assert.ok(ctx(60).includes('\x1b[33m▰'));
  assert.ok(ctx(85).includes('\x1b[31m▰'));
  assert.ok(ctx(150).includes('▰▰▰▰▰▰▰▰▰▰'), 'over 100 clamps to a full bar');
});

test('quota bars: order, labels, fill and inverted thresholds (quota alone is not framed)', () => {
  const q = {
    quota: {
      '3p-5h': { remaining_fraction: 0.704 }, '3p-weekly': { remaining_fraction: 0.665 },
      'gemini-5h': { remaining_fraction: 0.957 }, 'gemini-weekly': { remaining_fraction: 0.934 },
      'gemini-argon-wtu-weekly': { remaining_fraction: 0.769 },
    },
    terminal_width: 300,
  };
  const lines = plain(q, parseSettings({ statusline_order: ['usage'], usage: { enabled: true } }).settings);
  assert.deepEqual(lines, ['3p5h ▰▰▰▰▱ 70%  3pwk ▰▰▰▱▱ 66%  Argon ▰▰▰▰▱ 77%  5h ▰▰▰▰▰ 96%  wk ▰▰▰▰▰ 93%']);
  const raw = renderStatusline(normalize({ quota: { 'gemini-5h': { remaining_fraction: 0.15 }, 'gemini-weekly': { remaining_fraction: 0.35 } } }, env),
    parseSettings({ statusline_order: ['usage'], usage: { enabled: true } }).settings);
  assert.ok(raw.includes('\x1b[31m15%'), 'under 20 is red');
  assert.ok(raw.includes('\x1b[33m35%'), 'under 40 is yellow');
});

test('quota_reset_time appends countdown timer to quota bars when enabled', () => {
  const q = {
    quota: {
      '3p-5h': { remaining_fraction: 0.7, reset_in_seconds: 14400 }, // 4h
      '3p-weekly': { remaining_fraction: 0.66, reset_in_seconds: 259200 }, // 3D
      'gemini-5h': { remaining_fraction: 0.95, reset_in_seconds: 1800 }, // 30m
      'gemini-weekly': { remaining_fraction: 0.35, reset_in_seconds: 90 }, // 1m
    },
    terminal_width: 300,
  };
  const settings = parseSettings({
    statusline_order: ['usage', 'quota_reset_time'],
    usage: { enabled: true },
    quota_reset_time: { enabled: true },
  }).settings;
  const lines = plain(q, settings);
  assert.deepEqual(lines, ['3p5h ▰▰▰▰▱ 70% (4h)  3pwk ▰▰▰▱▱ 66% (3D)  5h ▰▰▰▰▰ 95% (30m)  wk ▰▰▱▱▱ 35% (1m)']);

  const coloredSettings = setColor(settings, 'quota_reset_time', 'YELLOW');
  const raw = renderStatusline(normalize(q, env), coloredSettings);
  assert.ok(raw.includes('\x1b[33m(4h)\x1b[0m'), 'custom color applies to reset time countdown');
});

test('item color setting is applied to the value, labels stay white', () => {
  const s = setColor(parseSettings({ statusline_order: ['tasks'], tasks: { enabled: true } }).settings, 'tasks', 'RED');
  const raw = renderStatusline(normalize({ task_count: 3 }, env), s);
  assert.equal(raw, '\x1b[97mTasks:\x1b[0m \x1b[31m3\x1b[0m\n');
});

test('dirty vcs uses the vcs_dirty color', () => {
  const s = parseSettings({ statusline_order: ['vcs'], vcs: { enabled: true, color: 'GREEN' }, vcs_dirty: { color: 'RED' } }).settings;
  assert.equal(renderStatusline(normalize({ vcs: { type: 'git', branch: 'm', dirty: true } }, env), s), '\x1b[31mgit:m*\x1b[0m\n');
  assert.equal(renderStatusline(normalize({ vcs: { type: 'git', branch: 'm' } }, env), s), '\x1b[32mgit:m\x1b[0m\n');
});

test('wrap agy: long lines wrap before the model, with and without the quota line', () => {
  const narrow = { ...BASE, terminal_width: 60 };
  const withQuota = plain(narrow, agy(defaultSettings()));
  assert.equal(withQuota.length, 3);
  assert.ok(withQuota[0].startsWith('╭─ '));
  assert.ok(withQuota[1].startsWith('├─ 3.8 Flash (High)'));
  assert.ok(withQuota[2].startsWith('╰─ Usage'));
  const noQuota = plain(narrow, agy(setEnabled(defaultSettings(), 'usage', false)));
  assert.equal(noQuota.length, 2);
  assert.ok(noQuota[1].startsWith('╰─ 3.8 Flash (High)'));
  const fits = plain(BASE, agy(setEnabled(defaultSettings(), 'usage', false)));
  assert.equal(fits.length, 1);
  assert.ok(!fits[0].startsWith('╭'));
});

test('width uses display cells, so wide glyphs wrap earlier than character counts suggest', () => {
  const s = parseSettings({ wrap: { mode: 'agy' }, statusline_order: ['cwd', 'model'], cwd: { enabled: true }, model: { enabled: true } }).settings;
  const p = { cwd: '/x/日本語日本語', model: { display_name: 'Gemini 3.8 Flash' }, terminal_width: 23 };
  assert.equal(plain(p, s).length, 2, 'chars: 18 fits in 23, cells: 24 does not');
});

test('without a model the wrap splits at half of the drawn items (documented difference from statusline.sh)', () => {
  const s = parseSettings({
    wrap: { mode: 'agy' },
    statusline_order: ['state', 'vcs', 'tasks', 'subagents', 'version'],
    state: { enabled: true }, vcs: { enabled: true }, tasks: { enabled: true }, subagents: { enabled: true }, version: { enabled: true },
  }).settings;
  const lines = plain({ version: '1.0', terminal_width: 30 }, s);
  assert.equal(lines.length, 2);
  assert.ok(lines[0].endsWith('READY | Tasks: 0'));
  assert.ok(lines[1].startsWith('╰─ Subagents: 0'));
});

// ---- wrap auto (the default) ----
import { visibleWidth } from '../dist/render/width.js';

const widths = (lines) => lines.map((l) => visibleWidth(l));
const prefixes = (lines) => lines.map((l) => l.slice(0, 2));

test('wrap auto: a line that fits stays unframed; when wrapping it is framed', () => {
  const noQuota = plain(BASE, setEnabled(defaultSettings(), 'usage', false));
  assert.equal(noQuota.length, 1);
  assert.ok(!noQuota[0].startsWith('╭'));
  const wrapped = plain({ ...BASE, terminal_width: 100 });
  assert.deepEqual(prefixes(wrapped), ['╭─', '╰─']);
});

test('wrap auto: every line fits the terminal and the frame is ╭─ ├─ ╰─', () => {
  for (const cols of [40, 60, 80, 120]) {
    const lines = plain({ ...BASE, terminal_width: cols });
    assert.ok(Math.max(...widths(lines)) <= cols, `cols ${cols}: ${widths(lines)}`);
    const marks = prefixes(lines);
    assert.equal(marks[0], '╭─');
    assert.equal(marks[marks.length - 1], '╰─');
    assert.ok(marks.slice(1, -1).every((m) => m === '├─'));
    assert.match(lines[lines.length - 1], /Usage/);
  }
});

test('wrap auto: no item is lost or reordered', () => {
  const noQuota = setEnabled(defaultSettings(), 'usage', false);
  const wide = plain({ ...BASE, terminal_width: 400 }, noQuota);
  assert.equal(wide.length, 1);
  const narrow = plain({ ...BASE, terminal_width: 40 }, noQuota);
  assert.ok(narrow.length > 1);
  assert.deepEqual(narrow.map((l) => l.slice(3)).join(' | ').split(' | '), wide[0].split(' | '));
});

test('wrap auto: without quota the first line is ╭─ and the last ╰─', () => {
  const lines = plain({ ...BASE, terminal_width: 40 }, setEnabled(defaultSettings(), 'usage', false));
  assert.ok(lines.length >= 3);
  assert.deepEqual([prefixes(lines)[0], prefixes(lines).at(-1)], ['╭─', '╰─']);
  assert.ok(Math.max(...widths(lines)) <= 40);
});

test('wrap auto: quota bars wrap too, and an oversize item is truncated', () => {
  const quota = { quota: { '3p-5h': { remaining_fraction: 0.7 }, '3p-weekly': { remaining_fraction: 0.6 }, 'gemini-5h': { remaining_fraction: 0.9 }, 'gemini-weekly': { remaining_fraction: 0.8 }, 'gemini-argon-wtu-weekly': { remaining_fraction: 0.5 } } };
  const lines = plain({ ...quota, terminal_width: 30 }, parseSettings({ statusline_order: ['usage'], usage: { enabled: true } }).settings);
  assert.ok(lines.length >= 3);
  assert.ok(Math.max(...widths(lines)) <= 30);
  const long = plain({ email: 'a'.repeat(60) + '@example.com', terminal_width: 20 }, parseSettings({ statusline_order: ['cwd', 'email'], cwd: { enabled: true }, email: { enabled: true } }).settings);
  assert.ok(Math.max(...widths(long)) <= 20);
  assert.ok(long.some((l) => l.endsWith('...')));
});

test('wrap auto: truncated lines do not leak color into the next line', () => {
  const raw = renderStatusline(normalize({ email: 'a'.repeat(80), terminal_width: 20 }, env),
    parseSettings({ statusline_order: ['email'], email: { enabled: true } }).settings);
  for (const line of raw.trimEnd().split('\n')) assert.ok(line.endsWith('\x1b[0m'), JSON.stringify(line));
});

test('wrap auto: wide glyphs count as two cells', () => {
  const s = parseSettings({ statusline_order: ['cwd', 'model'], cwd: { enabled: true }, model: { enabled: true } }).settings;
  const lines = plain({ cwd: '/x/日本語日本語', model: { display_name: 'Gemini 3.8 Flash' }, terminal_width: 23 }, s);
  assert.equal(lines.length, 2);
  assert.ok(Math.max(...widths(lines)) <= 23);
});

test('cost item: hidden until a cost is known, then label plus value', () => {
  const s = parseSettings({ statusline_order: ['cost'], cost: { enabled: true } }).settings;
  assert.deepEqual(plain({}, s), ['']);
  const v = normalize({}, env);
  v.cost = 0.0196;
  assert.equal(stripAnsi(renderStatusline(v, s)), 'Cost: ~$0.0196\n');
  assert.equal(renderStatusline(v, setColor(s, 'cost', 'RED')), '\x1b[97mCost:\x1b[0m \x1b[31m~$0.0196\x1b[0m\n');
});

test('wrap auto: cols <= 0 or NaN falls back gracefully instead of discarding output', () => {
  for (const badCols of [0, -10, NaN, undefined]) {
    const lines = plain({ ...BASE, terminal_width: badCols });
    assert.ok(lines.length >= 1);
    assert.ok(lines[0].length > 0);
  }
});

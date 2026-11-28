// Differential test: the same payload and settings go through agy's existing bash
// statusline.sh and through this tool, and the raw output (escape codes included) must match.
// The bash script launches the auto-handoff token monitor from $HOME/.gemini/skills, so each
// run gets an empty HOME; the monitor is never found and nothing is triggered.
//
// Known, deliberate difference: bash's printf parses "99.95" as a long double (just below
// 99.95) and prints 99.9; this tool rounds the double (just above) to 100.0. Only values that
// sit exactly on a .x5 boundary can differ, so the fixtures avoid them.
//
// Second deliberate difference: the cache item is labelled "Cache:" here and "cache:" in bash;
// the comparison maps it back.
//
// Third deliberate difference: quota bars are separated by a single space here (compact spacing)
// vs two spaces in bash; the comparison maps it back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const entry = fileURLToPath(new URL('../dist/index.js', import.meta.url));
const bash = process.env.AGY_BASH_STATUSLINE
  ?? fileURLToPath(new URL('./fixtures/legacy-statusline.sh', import.meta.url));
const have = existsSync(bash) && spawnSync('jq', ['--version']).status === 0;
const skip = have ? false : 'agy statusline.sh or jq not available';

const ALL = [
  'state', 'cwd', 'vcs', 'tasks', 'subagents', 'version', 'model', 'context', 'artifacts', 'cache',
  'session_id', 'conversation_id', 'transcript_path', 'product', 'workspace', 'plan_tier', 'usage',
  'email', 'agent', 'exceeds_200k_tokens', 'pending_input_count', 'tool_confirmation_pending', 'sandbox',
];
const only = (...keys) => ({
  statusline_order: keys,
  wrap: { mode: 'agy' },
  ...Object.fromEntries(keys.map((key) => [key, { enabled: true }])),
});
const everything = (extra = {}) => ({ ...only(...ALL), ...extra });

const FULL = {
  cwd: '/work/proj',
  session_id: 'sess-abc',
  conversation_id: 'conv-123',
  transcript_path: '/work/t.jsonl',
  model: { display_name: 'Gemini 3.8 Flash (High)' },
  product: 'agy',
  workspace: { current_dir: '/work/ws' },
  version: '1.5.3',
  plan_tier: 'Pro',
  email: 'a@b.c',
  agent: { name: 'planner' },
  agent_state: 'thinking',
  context_window: {
    used_percentage: 61.27,
    total_input_tokens: 5000,
    current_usage: { input_tokens: 200, cache_creation_input_tokens: 50, cache_read_input_tokens: 4000 },
  },
  quota: {
    '3p-5h': { remaining_fraction: 0.704 }, '3p-weekly': { remaining_fraction: 0.665 },
    'gemini-5h': { remaining_fraction: 0.957 }, 'gemini-weekly': { remaining_fraction: 0.234 },
    'gemini-argon-wtu-weekly': { remaining_fraction: 0.119 },
  },
  exceeds_200k_tokens: true,
  vcs: { type: 'git', branch: 'main', dirty: true },
  sandbox: { enabled: true },
  subagents: [1, 2],
  artifacts: [1, 2, 3],
  pending_input_count: 2,
  background_tasks: [1],
  tool_confirmation_pending: true,
  terminal_width: 400,
};

const model = (name) => ({ model: { display_name: name }, terminal_width: 200 });
const ctxPct = (used_percentage) => ({ context_window: { used_percentage }, terminal_width: 200 });
const cacheCase = (usage, total) => ({ context_window: { total_input_tokens: total, current_usage: usage }, terminal_width: 200 });
const states = ['idle', 'thinking', 'working', 'tool_use', 'reviewing', 'custom'];

const CASES = [
  ['everything on, wide', everything(), FULL],
  ['everything on, wraps with quota', everything(), { ...FULL, terminal_width: 90 }],
  ['no quota, fits', only('state', 'cwd', 'model'), { cwd: '/w/p', terminal_width: 200, model: { display_name: 'Claude Opus 5' } }],
  ['no quota, wraps', only('state', 'cwd', 'vcs', 'model', 'tasks'), { ...FULL, terminal_width: 30 }],
  ['default-like set, empty payload', only('state', 'cwd', 'vcs', 'tasks', 'subagents', 'version', 'model', 'context', 'artifacts', 'cache', 'usage', 'agent', 'sandbox'), {}],
  ['usage fallback bar', only('usage'), { usage: { remaining_percentage: 35 } }],
  ['usage fallback default', only('usage'), {}],
  ['custom colors', { ...everything(), cwd: { enabled: true, color: 'RED' }, tasks: { enabled: true, color: 'BOLD_YELLOW' }, state: { enabled: true, color: 'MAGENTA' }, vcs_dirty: { color: 'CYAN' } }, FULL],
  ['clean vcs without branch', only('vcs'), { vcs: { type: 'git' }, cwd: '/' }],
  ['sandbox off, confirm no', only('sandbox', 'tool_confirmation_pending', 'exceeds_200k_tokens'), { terminal_width: 100 }],
  ['home cwd', only('cwd', 'workspace'), { cwd: '~', workspace: { current_dir: '~/' }, terminal_width: 100 }],
  ...states.map((s) => [`state ${s}`, only('state'), { agent_state: s }]),
  ...[0, 5, 59, 60, 84, 85, 99.94, 100, 3.25].map((p) => [`context ${p}`, only('context'), ctxPct(p)]),
  ...['Gemini 3.8 Flash (High)', 'Gemini 4 Argon', 'Claude (Opus 5)', 'Claude Sonnet 5.5', 'Plain'].map((n) => [`model ${n}`, only('model'), model(n)]),
  ['cache hit, current usage', only('cache'), cacheCase({ input_tokens: 100, cache_creation_input_tokens: 0, cache_read_input_tokens: 900 }, 1000)],
  ['cache hit, totals only', only('cache'), cacheCase({ cache_read_input_tokens: 300 }, 1000)],
  ['cache hit, read above total', only('cache'), cacheCase({ cache_read_input_tokens: 300 }, 100)],
  ['cache hit, read only', only('cache'), cacheCase({ cache_read_input_tokens: 300 }, 0)],
  ['cache none', only('cache'), cacheCase({ input_tokens: 5 }, 5)],
  ...[0, 0.04, 0.05, 0.19, 0.2, 0.39, 0.4, 0.5, 0.665, 0.995, 1].map((f) => [`quota ${f}`, only('usage'), { quota: { 'gemini-5h': { remaining_fraction: f }, 'gemini-argon-wtu-weekly': { remaining_fraction: f }, '3p-weekly': { remaining_fraction: f } } }]),
  ['argon alt keys', only('usage'), { quota: { 'argon-weekly': { remaining_fraction: 0.3 } } }],
];

function makeRepo(kind) {
  const dir = mkdtempSync(path.join(tmpdir(), 'agy-repo-'));
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@e', ...a], { cwd: dir, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  if (kind === 'no-commits') return dir;
  git('commit', '-q', '--allow-empty', '-m', 'one');
  if (kind === 'detached') git('checkout', '-q', '--detach');
  if (kind === 'dirty') { writeFileSync(path.join(dir, 'f'), '1'); git('add', 'f'); git('commit', '-q', '-m', 'f'); writeFileSync(path.join(dir, 'f'), '2'); }
  if (kind === 'untracked') writeFileSync(path.join(dir, 'u'), '1');
  if (kind === 'branch') git('checkout', '-q', '-b', 'feat/x');
  return dir;
}

function viaBash(settings, payload, cwd = '/') {
  const dir = mkdtempSync(path.join(tmpdir(), 'agy-par-'));
  const file = path.join(dir, 's.json');
  writeFileSync(file, JSON.stringify(settings));
  const r = spawnSync('bash', [bash], {
    input: JSON.stringify(payload), encoding: 'utf8', cwd,
    env: { PATH: process.env.PATH, HOME: dir, AGY_STATUSLINE_SETTINGS: file, LANG: 'C.UTF-8' },
  });
  return { file, out: r.stdout, status: r.status };
}

// Git fallback: the payload carries no vcs, so both implementations ask git themselves.
for (const kind of ['clean', 'dirty', 'untracked', 'no-commits', 'detached', 'branch']) {
  CASES.push([`git repo ${kind}`, only('vcs'), { cwd: makeRepo(kind), terminal_width: 100 }]);
}
const repo = makeRepo('clean');
CASES.push(
  ['git: payload branch wins over git', only('vcs'), { cwd: repo, vcs: { type: 'git', branch: 'payload-branch', dirty: false } }],
  ['git: payload type is overridden inside a repo', only('vcs'), { cwd: repo, vcs: { type: 'jj', branch: 'b', dirty: true } }],
  ['git: payload dirty and branch kept', only('vcs'), { cwd: repo, vcs: { type: 'git', branch: 'b', dirty: true } }],
  ['git: not a repo keeps payload vcs', only('vcs'), { cwd: '/', vcs: { type: 'git', branch: 'b', dirty: false } }],
);

for (const [name, settings, payload] of CASES) {
  test(`parity: ${name}`, { skip }, () => {
    const expected = viaBash(settings, payload);
    assert.equal(expected.status, 0, 'bash reference ran');
    const r = spawnSync(process.execPath, [entry], {
      input: JSON.stringify(payload), encoding: 'utf8', cwd: '/',
      env: { PATH: process.env.PATH, HOME: path.dirname(expected.file), AGY_STATUSLINE_SETTINGS: expected.file },
    });
    assert.equal(r.status, 0);
    assert.equal(r.stdout.replaceAll('Cache:', 'cache:').replaceAll('%\x1b[0m \x1b[97m', '%\x1b[0m  \x1b[97m'), expected.out);
  });
}

// A payload without cwd: `git -C ""` means the process's own directory, in both.
test('parity: git with an empty payload cwd uses the process directory', { skip }, () => {
  const dir = makeRepo('dirty');
  const settings = only('vcs');
  const expected = viaBash(settings, {}, dir);
  const r = spawnSync(process.execPath, [entry], {
    input: '{}', encoding: 'utf8', cwd: dir,
    env: { PATH: process.env.PATH, HOME: path.dirname(expected.file), AGY_STATUSLINE_SETTINGS: expected.file },
  });
  assert.equal(r.stdout, expected.out);
  assert.match(expected.out, /git:main\*/);
});

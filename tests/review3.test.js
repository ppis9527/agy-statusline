// Regression tests for the final advisor review.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, symlinkSync, lstatSync, readdirSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalize } from '../dist/payload.js';
import { renderStatusline } from '../dist/render/index.js';
import { stripAnsi, visibleWidth } from '../dist/render/width.js';
import { parseSettings, defaultSettings, saveSettings } from '../dist/settings.js';
import { gatherCost } from '../dist/cost-gather.js';
import { writeEntry } from '../dist/cost-store.js';
import { runCli } from '../dist/cli.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const entry = path.join(root, 'dist', 'index.js');
const tmp = () => mkdtempSync(path.join(tmpdir(), 'agy-r3-'));

function cli(initial, args, extraEnv = {}) {
  const dir = tmp();
  const file = path.join(dir, 's.json');
  writeFileSync(file, typeof initial === 'string' ? initial : JSON.stringify(initial));
  const out = [];
  const err = [];
  const code = runCli(args, { env: { AGY_STATUSLINE_SETTINGS: file, ...extraEnv }, home: dir, out: (t) => out.push(t), err: (t) => err.push(t), columns: 100 });
  return { code, out: out.join(''), err: err.join(''), file, raw: () => readFileSync(file, 'utf8') };
}

// ---- price edits must not discard prices that could not be read ----
test('price set/remove refuse to run while the pricing setting is malformed, and keep the file', () => {
  const bad = JSON.stringify({
    statusline_order: [],
    pricing: { models: [{ match: 'flash', input: 0.5, cache_write: 0.5, cache_read: 0.5, output: 0.5 }, { match: 'pro', input: '1', cache_write: 1, cache_read: 1, output: 1 }] },
  });
  for (const args of [['price', 'set', 'argon', '2', '2', '0.1', '10'], ['price', 'remove', 'flash']]) {
    const r = cli(bad, args);
    assert.equal(r.code, 1, args.join(' '));
    assert.match(r.err, /pricing/);
    assert.equal(r.raw(), bad, 'file untouched');
  }
  const reset = cli(bad, ['price', 'reset']);
  assert.equal(reset.code, 0, 'price reset repairs it');
  assert.equal(JSON.parse(reset.raw()).pricing, undefined);
});

test('editing commands show the warnings about settings they could not fully use', () => {
  const r = cli({ statusline_order: ['cwd'], cwd: { enabled: true, color: 'NOPE' } }, ['on', 'email']);
  assert.equal(r.code, 0);
  assert.match(r.out, /warning: cwd: unknown color/);
});

// ---- the same call must not be charged twice ----
test('end to end: a three-turn session with repeated working/idle payloads accumulates once per call', () => {
  const stateDir = path.join(tmp(), 'cost');
  const dir = tmp();
  const file = path.join(dir, 's.json');
  writeFileSync(file, JSON.stringify({ statusline_order: ['cost'], cost: { enabled: true } }));
  const base = JSON.parse(readFileSync(path.join(root, 'tests', 'fixtures', 'agy-after-turns-payload.json'), 'utf8'));
  const payload = (totalOut, input, out) => {
    const p = structuredClone(base);
    p.context_window.total_output_tokens = totalOut;
    p.context_window.current_usage = { input_tokens: input, output_tokens: out, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
    return p;
  };
  const shown = (p) => stripAnsi(spawnSync(process.execPath, [entry], {
    input: JSON.stringify(p), encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: dir, AGY_STATUSLINE_SETTINGS: file, AGY_STATUSLINE_STATE_DIR: stateDir },
  }).stdout).trim();
  const turn1 = payload(66, 12440, 66);
  const turn2 = payload(90, 12640, 24);
  const turn3 = payload(111, 12733, 21);
  assert.deepEqual(
    [turn1, turn1, turn1, turn2, turn2, turn3, turn3].map(shown),
    ['Cost: ~$0.0096', 'Cost: ~$0.0096', 'Cost: ~$0.0096', 'Cost: ~$0.0191', 'Cost: ~$0.0191', 'Cost: ~$0.0288', 'Cost: ~$0.0288'],
  );
});

// ---- a ledger that cannot be written shows no cost, not a wrong one ----
test('when the ledger cannot be written, no cost is shown', () => {
  const blocker = path.join(tmp(), 'file');
  writeFileSync(blocker, 'x');
  const view = normalize({
    conversation_id: 'c1', model: { id: 'Gemini Flash' },
    context_window: { total_output_tokens: 10, current_usage: { input_tokens: 100, output_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } },
  }, {});
  assert.equal(gatherCost(view, defaultSettings(), { AGY_STATUSLINE_STATE_DIR: path.join(blocker, 'cost') }, '/h', 1), null);
});

// ---- pruneOld meets a non-regular file ----
test('pruneOld skips an old FIFO instead of hanging, and still removes old ledgers', () => {
  const d = path.join(tmp(), 'cost');
  mkdirSync(d, { recursive: true });
  writeEntry(d, 'ledger', { total: 1, lastOutput: 0, lastKey: '', updated: 1 });
  execFileSync('mkfifo', [path.join(d, 'pipe.json')]);
  const longAgo = new Date(Date.now() - 40 * 86400 * 1000);
  for (const name of ['ledger.json', 'pipe.json']) utimesSync(path.join(d, name), longAgo, longAgo);
  const code = `import('${path.join(root, 'dist', 'cost-store.js')}').then((m) => { m.pruneOld(${JSON.stringify(d)}, 30 * 86400 * 1000, Date.now()); console.log('done'); });`;
  const r = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8', timeout: 5000 });
  assert.equal(r.status, 0, `signal ${r.signal}`);
  assert.deepEqual(readdirSync(d), ['pipe.json']);
});

// ---- layout ----
test('wrap auto: a lone quota line that fits the terminal is not truncated', () => {
  const s = parseSettings({ statusline_order: ['usage'], usage: { enabled: true } }).settings;
  const wide = stripAnsi(renderStatusline(normalize({ terminal_width: 300 }, {}), s)).trim();
  const w = visibleWidth(wide);
  assert.equal(stripAnsi(renderStatusline(normalize({ terminal_width: w }, {}), s)).trim(), wide);
  const narrower = stripAnsi(renderStatusline(normalize({ terminal_width: w - 1 }, {}), s)).trim();
  assert.ok(visibleWidth(narrower) <= w - 1);
});

test('a fractional terminal width below 1 falls back to the default instead of 0', () => {
  for (const width of [0.5, 0.99, -3, 0]) assert.equal(normalize({ terminal_width: width }, {}).cols, 80, String(width));
  assert.equal(normalize({ terminal_width: 120.9 }, {}).cols, 120);
});

// ---- symlink chains ----
test('saving follows a chain of symlinks whose final target does not exist yet', () => {
  const dir = tmp();
  const target = path.join(dir, 'final.json');
  const hop2 = path.join(dir, 'hop2');
  const hop1 = path.join(dir, 'hop1');
  symlinkSync(target, hop2);
  symlinkSync(hop2, hop1);
  saveSettings(defaultSettings(), { AGY_STATUSLINE_SETTINGS: hop1 }, dir);
  assert.ok(lstatSync(hop1).isSymbolicLink());
  assert.ok(lstatSync(hop2).isSymbolicLink());
  assert.ok(JSON.parse(readFileSync(target, 'utf8')).statusline_order);
});

test('a symlink loop is reported, not followed forever or replaced', () => {
  const dir = tmp();
  const a = path.join(dir, 'a');
  const b = path.join(dir, 'b');
  symlinkSync(b, a);
  symlinkSync(a, b);
  const out = [];
  const err = [];
  const code = runCli(['on', 'cost'], { env: { AGY_STATUSLINE_SETTINGS: a }, home: dir, out: (t) => out.push(t), err: (t) => err.push(t), columns: 80 });
  assert.equal(code, 1);
  assert.match(err.join(''), /symbolic link/i);
  assert.ok(lstatSync(a).isSymbolicLink());
});

// ---- process behaviour ----
test('a closed stdout (EPIPE) does not crash the render', async () => {
  const child = spawn(process.execPath, [entry], { stdio: ['pipe', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (c) => { stderr += c; });
  child.stdout.destroy();
  await new Promise((r) => setTimeout(r, 150));
  child.stdin.on('error', () => {});
  child.stdin.end('{}');
  const code = await new Promise((resolve) => child.on('close', resolve));
  assert.equal(code, 0, stderr);
  assert.equal(stderr, '');
});

test('a complete payload is rendered and the process exits even if the writer never closes stdin', async () => {
  const dir = tmp();
  const child = spawn(process.execPath, [entry], { stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: process.env.PATH, HOME: dir, AGY_STATUSLINE_SETTINGS: path.join(dir, 'none.json') } });
  let stdout = '';
  child.stdout.on('data', (c) => { stdout += c; });
  child.stdin.write('{"cwd":"/a/proj","terminal_width":100}'); // no end(): the pipe stays open
  const started = Date.now();
  const code = await Promise.race([
    new Promise((resolve) => child.on('close', resolve)),
    new Promise((resolve) => setTimeout(() => { child.kill('SIGKILL'); resolve('hung'); }, 4000)),
  ]);
  assert.equal(code, 0, 'process exited by itself');
  assert.ok(Date.now() - started < 3000);
  assert.match(stripAnsi(stdout), /proj/);
});

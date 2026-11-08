// Regression tests for the second advisor review.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, symlinkSync, lstatSync, statSync, readdirSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalize } from '../dist/payload.js';
import { renderStatusline } from '../dist/render/index.js';
import { visibleWidth, stripAnsi } from '../dist/render/width.js';
import { parseSettings, defaultSettings, enabledItems, saveSettings } from '../dist/settings.js';
import { gatherCost } from '../dist/cost-gather.js';
import { writeFileAtomic } from '../dist/utils/atomic.js';
import { runCli } from '../dist/cli.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const entry = path.join(root, 'dist', 'index.js');
const tmp = () => mkdtempSync(path.join(tmpdir(), 'agy-r2-'));
const env = { HOME: '/home/u' };

// ---- agent_state names that exist on Object.prototype ----
test('an agent_state named like an Object.prototype property is shown as plain text', () => {
  const s = parseSettings({ statusline_order: ['state'], state: { enabled: true } }).settings;
  for (const name of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    const out = stripAnsi(renderStatusline(normalize({ agent_state: name }, env), s));
    assert.equal(out, `⏳ ${name}\n`, name);
  }
});

// ---- display width ----
test('flags and keycap emoji are two cells wide', () => {
  assert.equal(visibleWidth('\u{1F1F9}\u{1F1FC}'), 2);
  assert.equal(visibleWidth('1️⃣'), 2);
  assert.equal(visibleWidth('a'), 1);
  assert.equal(visibleWidth('x\u{1F1F9}\u{1F1FC}y'), 4);
});

// ---- source hygiene: invisible characters must be written as escapes ----
test('sanitize.ts and width.ts contain no literal non-ASCII characters', () => {
  for (const file of ['src/utils/sanitize.ts', 'src/render/width.ts']) {
    const text = readFileSync(path.join(root, file), 'utf8');
    const bad = [...text].filter((c) => c.codePointAt(0) > 127).map((c) => `U+${c.codePointAt(0).toString(16).toUpperCase()}`);
    assert.deepEqual(bad, [], file);
  }
});

// ---- statusline_order duplicates ----
test('duplicate entries in statusline_order render and list once', () => {
  const s = parseSettings({ statusline_order: ['state', 'state', 'model', 'state'], state: { enabled: true }, model: { enabled: true } }).settings;
  assert.deepEqual(s.statusline_order, ['state', 'model']);
  assert.deepEqual(enabledItems(s), ['state', 'model']);
});

// ---- price arguments ----
function cli(initial, args) {
  const dir = tmp();
  const file = path.join(dir, 's.json');
  writeFileSync(file, JSON.stringify(initial));
  const out = [];
  const err = [];
  const code = runCli(args, { env: { AGY_STATUSLINE_SETTINGS: file }, home: dir, out: (t) => out.push(t), err: (t) => err.push(t), columns: 100 });
  return { code, out: out.join(''), err: err.join(''), file, saved: () => JSON.parse(readFileSync(file, 'utf8')) };
}

test('price set accepts only plain non-negative decimal numbers', () => {
  for (const bad of ['', ' ', 'abc', '-1', '1e3', '0x10', 'Infinity', '1,5']) {
    const r = cli({ statusline_order: [] }, ['price', 'set', 'flash', bad, '0', '0', '0']);
    assert.equal(r.code, 1, JSON.stringify(bad));
    assert.equal(r.saved().pricing, undefined, 'nothing written');
  }
  const ok = cli({ statusline_order: [] }, ['price', 'set', 'flash', '0.5', '3', '.25', '10']);
  assert.equal(ok.code, 0);
  assert.deepEqual(ok.saved().pricing.models.find((m) => m.match === 'flash'), { match: 'flash', input: 0.5, cache_write: 3, cache_read: 0.25, output: 10 });
});

// ---- CLI output boundary ----
test('CLI output never carries control sequences from the settings file or arguments', () => {
  const esc = '\u001b]52;c;SGVsbG8=\u0007';
  const settings = { statusline_order: [`bogus${esc}`], pricing: { models: [{ match: `x${esc}`, input: 1, cache_write: 1, cache_read: 1, output: 1 }] } };
  for (const args of [['price'], ['list'], ['on', `nope${esc}`]]) {
    const r = cli(settings, args);
    assert.ok(!(r.out + r.err).includes('\u001b'), args.join(' '));
    assert.ok(!(r.out + r.err).includes('\u0007'), args.join(' '));
  }
  const table = cli(settings, ['price']).out;
  assert.match(table, /^x\s+1\s+1\s+1\s+1$/m, 'the whole sequence is removed, the rest of the cell stays');
  assert.ok(!table.includes('SGVsbG8'));
});

// ---- files that are not regular files must never hang a render ----
test('a FIFO as the settings file does not hang the render', () => {
  const dir = tmp();
  const fifo = path.join(dir, 'fifo');
  execFileSync('mkfifo', [fifo]);
  const r = spawnSync(process.execPath, [entry], { input: '{}', encoding: 'utf8', timeout: 5000, env: { PATH: process.env.PATH, HOME: dir, AGY_STATUSLINE_SETTINGS: fifo } });
  assert.equal(r.status, 0, `signal ${r.signal}`);
  const edit = spawnSync(process.execPath, [entry, 'on', 'cost'], { encoding: 'utf8', timeout: 5000, env: { PATH: process.env.PATH, HOME: dir, AGY_STATUSLINE_SETTINGS: fifo } });
  assert.equal(edit.status, 1, 'editing is refused rather than hanging');
});

test('a FIFO in place of a ledger file reads as no entry without hanging', () => {
  const dir = tmp();
  execFileSync('mkfifo', [path.join(dir, 'c1.json')]);
  const code = `import('${path.join(root, 'dist', 'cost-store.js')}').then((m) => { console.log(String(m.readEntry(${JSON.stringify(dir)}, 'c1'))); });`;
  const r = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8', timeout: 5000 });
  assert.equal(r.status, 0, `signal ${r.signal}`);
  assert.equal(r.stdout.trim(), 'null');
});

// ---- dangling symlink ----
test('saving through a dangling symlink writes its target and keeps the link', () => {
  const dir = tmp();
  const target = path.join(dir, 'dotfiles', 'agy.json');
  mkdirSync(path.dirname(target));
  const link = path.join(dir, 'settings.json');
  symlinkSync(target, link);
  saveSettings(defaultSettings(), { AGY_STATUSLINE_SETTINGS: link }, dir);
  assert.ok(lstatSync(link).isSymbolicLink());
  assert.ok(JSON.parse(readFileSync(target, 'utf8')).statusline_order);
});

test('saving through a relative dangling symlink resolves it against the link directory', () => {
  const dir = tmp();
  const link = path.join(dir, 'settings.json');
  symlinkSync('real.json', link);
  saveSettings(defaultSettings(), { AGY_STATUSLINE_SETTINGS: link }, dir);
  assert.ok(lstatSync(link).isSymbolicLink());
  assert.ok(JSON.parse(readFileSync(path.join(dir, 'real.json'), 'utf8')).statusline_order);
});

// ---- permissions ----
test('writeFileAtomic keeps the mode of an existing file and makes new files private', () => {
  const dir = tmp();
  for (const mode of [0o600, 0o640, 0o644]) {
    const f = path.join(dir, `m${mode.toString(8)}`);
    writeFileSync(f, 'old');
    chmodSync(f, mode);
    writeFileAtomic(f, 'new');
    assert.equal(statSync(f).mode & 0o777, mode);
    assert.equal(readFileSync(f, 'utf8'), 'new');
  }
  const fresh = path.join(dir, 'fresh');
  writeFileAtomic(fresh, 'x');
  assert.equal(statSync(fresh).mode & 0o777, 0o600);
  assert.ok(readdirSync(dir).every((n) => !n.includes('.tmp.')), 'no temp files left');
});

// ---- unpriced models must not shift the output baseline ----
test('output produced by a model with no price is not billed to the next priced model', () => {
  const stateDir = tmp();
  const e = { AGY_STATUSLINE_STATE_DIR: stateDir };
  const view = (model, out) => normalize({
    conversation_id: 'c1', model: { id: model },
    context_window: { total_output_tokens: out, current_usage: { input_tokens: 0, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } },
  }, {});
  gatherCost(view('Gemini Flash', 100), defaultSettings(), e, '/h', 1);
  assert.equal(gatherCost(view('Mystery 9', 150), defaultSettings(), e, '/h', 2), null);
  const total = gatherCost(view('Gemini Flash', 200), defaultSettings(), e, '/h', 3);
  assert.ok(Math.abs(total - (100 + 50) * 3.75 / 1e6) < 1e-12, `total ${total}`);
});

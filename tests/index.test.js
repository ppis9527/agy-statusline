import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripAnsi } from '../dist/render/width.js';

const entry = fileURLToPath(new URL('../dist/index.js', import.meta.url));

function run(input, settings, args = []) {
  const dir = mkdtempSync(path.join(tmpdir(), 'agy-idx-'));
  const file = path.join(dir, 's.json');
  if (settings) writeFileSync(file, JSON.stringify(settings));
  return spawnSync(process.execPath, [entry, ...args], {
    input, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: dir, AGY_STATUSLINE_SETTINGS: file },
  });
}

test('render mode: JSON on stdin gives the statusline on stdout', () => {
  const r = run(JSON.stringify({ cwd: '/w/proj', task_count: 4, terminal_width: 100 }),
    { statusline_order: ['cwd', 'tasks'], cwd: { enabled: true }, tasks: { enabled: true } });
  assert.equal(r.status, 0);
  assert.equal(stripAnsi(r.stdout), 'proj | Tasks: 4\n');
});

test('render mode never fails on bad input or bad settings', () => {
  for (const input of ['', 'not json', '[]', 'null']) {
    const r = run(input, { statusline_order: 'x' });
    assert.equal(r.status, 0, `input ${JSON.stringify(input)}`);
    assert.ok(r.stdout.length > 0);
  }
});

test('with arguments it runs the CLI', () => {
  const r = run('', { statusline_order: ['cwd'], cwd: { enabled: true } }, ['list']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /cwd\s+on/);
});

test('hostile strings cannot inject escape sequences', () => {
  const r = run(JSON.stringify({ cwd: '/w/\x1b[2J\x1b]0;pwn\x07evil' }),
    { statusline_order: ['cwd'], cwd: { enabled: true } });
  assert.equal(stripAnsi(r.stdout), 'evil\n');
  assert.ok(!r.stdout.includes('\x1b[2J'));
  assert.ok(!r.stdout.includes('pwn'));
});

import { readFileSync, mkdirSync } from 'node:fs';
const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));

function runWithState(payload, stateDir, settings) {
  const dir = mkdtempSync(path.join(tmpdir(), 'agy-st-'));
  const file = path.join(dir, 's.json');
  writeFileSync(file, JSON.stringify(settings));
  return spawnSync(process.execPath, [entry], {
    input: JSON.stringify(payload), encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: dir, AGY_STATUSLINE_SETTINGS: file, AGY_STATUSLINE_STATE_DIR: stateDir },
  });
}

test('cost accumulates across renders and is not charged twice for a repeated payload', () => {
  const state = path.join(mkdtempSync(path.join(tmpdir(), 'agy-state-')), 'cost');
  const settings = { statusline_order: ['cost'], cost: { enabled: true } };
  const turn3 = fixture('agy-after-turns-payload.json');
  const out = (r) => stripAnsi(r.stdout).trim();
  assert.equal(out(runWithState(turn3, state, settings)), 'Cost: ~$0.0100');
  assert.equal(out(runWithState(turn3, state, settings)), 'Cost: ~$0.0100');
  const turn4 = structuredClone(turn3);
  turn4.context_window.total_output_tokens = 131;
  turn4.context_window.current_usage = { input_tokens: 12800, output_tokens: 20, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
  assert.equal(out(runWithState(turn4, state, settings)), 'Cost: ~$0.0196');
});

test('cost shows nothing without a conversation id, usage, or a matching price', () => {
  const state = path.join(mkdtempSync(path.join(tmpdir(), 'agy-state-')), 'cost');
  const settings = { statusline_order: ['cost'], cost: { enabled: true } };
  const base = fixture('agy-after-turns-payload.json');
  for (const mutate of [(p) => { p.conversation_id = ''; }, (p) => { p.context_window.current_usage = null; }, (p) => { p.model.id = 'Mystery 9'; p.model.display_name = 'Mystery 9'; }, (p) => { p.conversation_id = '../evil'; }]) {
    const p = structuredClone(base);
    mutate(p);
    const r = runWithState(p, state, settings);
    assert.equal(r.status, 0);
    assert.equal(stripAnsi(r.stdout).trim(), '');
  }
});

test('no ledger is written without a usable conversation id or usage', () => {
  const state = path.join(mkdtempSync(path.join(tmpdir(), 'agy-state-')), 'cost');
  const settings = { statusline_order: ['cost'], cost: { enabled: true } };
  const base = fixture('agy-after-turns-payload.json');
  for (const mutate of [(p) => { p.conversation_id = ''; }, (p) => { p.context_window.current_usage = null; }, (p) => { p.conversation_id = '../evil'; }]) {
    const p = structuredClone(base);
    mutate(p);
    runWithState(p, state, settings);
  }
  let files = [];
  try { files = readdirSync(state); } catch { /* never created */ }
  assert.deepEqual(files, []);
});

test('the ledger is only touched when the cost item is on', () => {
  const state = path.join(mkdtempSync(path.join(tmpdir(), 'agy-state-')), 'cost');
  runWithState(fixture('agy-after-turns-payload.json'), state, { statusline_order: ['cwd'], cwd: { enabled: true } });
  let exists = true;
  try { readdirSync(state); } catch { exists = false; }
  assert.equal(exists, false);
});

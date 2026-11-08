import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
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

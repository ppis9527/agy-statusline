import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runCli } from '../dist/cli.js';
import { stripAnsi } from '../dist/render/width.js';

function setup(initial) {
  const dir = mkdtempSync(path.join(tmpdir(), 'agy-cli-'));
  const file = path.join(dir, 'settings.json');
  if (initial) writeFileSync(file, JSON.stringify(initial));
  const out = [];
  const err = [];
  const ctx = { env: { AGY_STATUSLINE_SETTINGS: file }, home: dir, out: (s) => out.push(s), err: (s) => err.push(s), columns: 120 };
  return { dir, file, ctx, out, err, saved: () => JSON.parse(readFileSync(file, 'utf8')) };
}

test('on / off / toggle change enabled flags and write the file', () => {
  const t = setup({ statusline_order: ['cwd', 'email'], cwd: { enabled: true }, extra: 1 });
  assert.equal(runCli(['on', 'email'], t.ctx), 0);
  assert.equal(t.saved().email.enabled, true);
  assert.equal(runCli(['off', 'cwd', 'email'], t.ctx), 0);
  assert.equal(t.saved().cwd.enabled, false);
  assert.equal(runCli(['toggle', 'cwd'], t.ctx), 0);
  assert.equal(t.saved().cwd.enabled, true);
  assert.equal(t.saved().extra, 1, 'unknown keys survive');
});

test('an unknown item fails the whole command and writes nothing', () => {
  const t = setup({ statusline_order: ['cwd'], cwd: { enabled: true } });
  const before = readFileSync(t.file, 'utf8');
  assert.equal(runCli(['off', 'cwd', 'nope'], t.ctx), 1);
  assert.match(t.err.join(''), /unknown item "nope"/);
  assert.equal(readFileSync(t.file, 'utf8'), before);
});

test('color validates names and refuses fixed-color items', () => {
  const t = setup({ statusline_order: ['cwd'], cwd: { enabled: true } });
  assert.equal(runCli(['color', 'cwd', 'red'], t.ctx), 0);
  assert.equal(t.saved().cwd.color, 'RED');
  assert.equal(runCli(['color', 'cwd', 'purple'], t.ctx), 1);
  assert.equal(runCli(['color', 'context', 'RED'], t.ctx), 1);
  assert.equal(runCli(['color', 'cwd'], t.ctx), 2);
});

test('order moves the named items to the front', () => {
  const t = setup({ statusline_order: ['cwd', 'model', 'state'] });
  assert.equal(runCli(['order', 'state', 'model'], t.ctx), 0);
  assert.deepEqual(t.saved().statusline_order, ['state', 'model', 'cwd']);
});

test('list shows every item with its state, color and a fixed marker', () => {
  const t = setup({ statusline_order: ['cwd', 'context', 'email'], cwd: { enabled: true, color: 'RED' }, context: { enabled: true } });
  assert.equal(runCli(['list'], t.ctx), 0);
  const out = t.out.join('');
  assert.match(out, /cwd\s+on\s+RED/);
  assert.match(out, /context\s+on\s+fixed/);
  assert.match(out, /email\s+off\s+CYAN/);
  assert.match(out, /vcs_dirty/);
  assert.ok(out.includes(t.file));
});

test('reset writes the defaults; path and colors print', () => {
  const t = setup({ statusline_order: [], cwd: { enabled: false } });
  assert.equal(runCli(['reset'], t.ctx), 0);
  assert.equal(t.saved().cwd.enabled, true);
  t.out.length = 0;
  assert.equal(runCli(['path'], t.ctx), 0);
  assert.ok(t.out.join('').includes(t.file));
  t.out.length = 0;
  assert.equal(runCli(['colors'], t.ctx), 0);
  assert.match(t.out.join(''), /BOLD_GREEN/);
});

test('preview renders a sample with the current settings and never writes', () => {
  const t = setup({ statusline_order: ['cwd', 'tasks'], cwd: { enabled: true }, tasks: { enabled: true } });
  assert.equal(runCli(['preview'], t.ctx), 0);
  assert.match(stripAnsi(t.out.join('')), /Tasks:/);
  assert.equal(existsSync(t.file), true);
});

test('help and unknown commands', () => {
  const t = setup();
  assert.equal(runCli(['help'], t.ctx), 0);
  assert.match(t.out.join(''), /toggle/);
  assert.equal(runCli(['frobnicate'], t.ctx), 2);
  assert.match(t.err.join(''), /unknown command/);
});

test('path reports the XDG location that saves will use', () => {
  const t = setup();
  const env = { XDG_CONFIG_HOME: path.join(t.dir, 'xdg') };
  const ctx = { ...t.ctx, env };
  assert.equal(runCli(['path'], ctx), 0);
  assert.ok(t.out.join('').includes(`write: ${path.join(t.dir, 'xdg', 'agy-statusline', 'settings.json')}`));
});

test('wrap shows the mode, sets it, and rejects unknown modes', () => {
  const t = setup({ statusline_order: ['cwd'], cwd: { enabled: true } });
  assert.equal(runCli(['wrap'], t.ctx), 0);
  assert.match(t.out.join(''), /wrap: auto/);
  assert.equal(runCli(['wrap', 'agy'], t.ctx), 0);
  assert.deepEqual(t.saved().wrap, { mode: 'agy' });
  assert.equal(runCli(['wrap', 'zigzag'], t.ctx), 1);
  assert.equal(t.saved().wrap.mode, 'agy');
  assert.equal(runCli(['wrap', 'a', 'b'], t.ctx), 2);
  t.out.length = 0;
  runCli(['list'], t.ctx);
  assert.match(t.out.join(''), /wrap: agy/);
});

test('price lists, sets, removes and resets model prices', () => {
  const t = setup({ statusline_order: ['cost'], cost: { enabled: true } });
  assert.equal(runCli(['price'], t.ctx), 0);
  assert.match(t.out.join(''), /flash\s+0\.75\s+0\.75\s+0\.075\s+3\.75/);
  assert.match(t.out.join(''), /per 1M tokens/);
  assert.equal(runCli(['price', 'set', 'flash', '1', '2', '3', '4'], t.ctx), 0);
  assert.deepEqual(t.saved().pricing.models.find((m) => m.match === 'flash'), { match: 'flash', input: 1, cache_write: 2, cache_read: 3, output: 4 });
  assert.equal(runCli(['price', 'remove', 'flash'], t.ctx), 0);
  assert.ok(!t.saved().pricing.models.some((m) => m.match === 'flash'));
  assert.equal(runCli(['price', 'reset'], t.ctx), 0);
  assert.equal(t.saved().pricing, undefined);
  assert.equal(runCli(['price', 'set', 'x', '1', '2'], t.ctx), 2);
  assert.equal(runCli(['price', 'set', 'x', 'a', '2', '3', '4'], t.ctx), 1);
  assert.equal(runCli(['price', 'bogus'], t.ctx), 2);
});

test('reset restores items and order but keeps wrap mode and model prices', () => {
  const t = setup({ statusline_order: ['cwd'], cwd: { enabled: false }, wrap: { mode: 'agy' }, pricing: { models: [{ match: 'x', input: 1, cache_write: 1, cache_read: 1, output: 1 }] }, custom: 1 });
  assert.equal(runCli(['reset'], t.ctx), 0);
  const saved = t.saved();
  assert.equal(saved.cwd.enabled, true);
  assert.deepEqual(saved.wrap, { mode: 'agy' });
  assert.equal(saved.pricing.models[0].match, 'x');
  assert.equal(saved.custom, undefined);
});

test('preview shows a sample cost when the cost item is on', () => {
  const t = setup({ statusline_order: ['cost'], cost: { enabled: true } });
  assert.equal(runCli(['preview'], t.ctx), 0);
  assert.match(stripAnsi(t.out.join('')), /Cost: ~\$0\.0196/);
});

// ---- review fixes: never overwrite a settings file we could not read ----
import { writeFileSync as writeRaw } from 'node:fs';

function broken(raw) {
  const t = setup();
  writeRaw(t.file, raw);
  return t;
}

test('editing commands refuse to overwrite an unreadable settings file', () => {
  for (const raw of ['{"statusline_order":["cwd"],"cwd":{"enabled":true,"color":"RED"}', '[]', 'null']) {
    for (const args of [['on', 'cost'], ['off', 'cwd'], ['toggle', 'cwd'], ['color', 'cwd', 'RED'], ['order', 'cwd'], ['wrap', 'agy'], ['price', 'set', 'x', '1', '2', '3', '4'], ['price', 'remove', 'flash'], ['price', 'reset']]) {
      const t = broken(raw);
      assert.equal(runCli(args, t.ctx), 1, `${args.join(' ')} on ${raw}`);
      assert.match(t.err.join(''), /cannot edit/);
      assert.equal(readFileSync(t.file, 'utf8'), raw, 'the file is untouched');
    }
  }
});

test('read-only commands still work on an unreadable file, and reset can repair it', () => {
  const t = broken('{oops');
  assert.equal(runCli(['list'], t.ctx), 0);
  assert.match(t.out.join(''), /warning/);
  assert.equal(runCli(['wrap'], t.ctx), 0);
  assert.equal(runCli(['price'], t.ctx), 0);
  assert.equal(runCli(['reset'], t.ctx), 0);
  assert.equal(t.saved().cwd.enabled, true);
});

test('names that exist on Object.prototype are unknown commands, not crashes', () => {
  for (const name of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    const t = setup({ statusline_order: ['cwd'], cwd: { enabled: true } });
    assert.equal(runCli([name], t.ctx), 2, name);
    assert.equal(runCli(['price', name], t.ctx), 2, `price ${name}`);
  }
});

// A payload captured from a real agy 1.5.3 session at startup (email and paths redacted).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalize } from '../dist/payload.js';
import { renderStatusline } from '../dist/render/index.js';
import { stripAnsi } from '../dist/render/width.js';
import { defaultSettings } from '../dist/settings.js';

const payload = JSON.parse(readFileSync(new URL('./fixtures/agy-startup-payload.json', import.meta.url), 'utf8'));

test('a real startup payload parses: nulls, empty ids, and the five quota windows', () => {
  const v = normalize(payload, { HOME: '/home/user' });
  assert.equal(v.state, 'initializing');
  assert.equal(v.cols, 200);
  assert.equal(v.exceeds200k, false);
  assert.equal(v.usedPct, 0);
  assert.equal(v.vcs.type, 'git');
  assert.equal(v.quota.p3Weekly, 0.7553128);
  assert.equal(v.quota.argon, 0.96271616);
});

test('a real startup payload renders', () => {
  const lines = stripAnsi(renderStatusline(normalize(payload, { HOME: '/home/user' }), defaultSettings())).trimEnd().split('\n');
  assert.equal(lines.length, 2);
  assert.match(lines[0], /initializing/);
  assert.match(lines[0], /3p5h ▰▰▰▰▰ 100% \(4h\)/);
  assert.match(lines[1], /3pwk ▰▰▰▰▱ 76% \(4D\)  Argon ▰▰▰▰▰ 96% \(6D\)  5h ▰▰▰▰▰ 100% \(2h\)  wk ▰▰▰▰▰ 94% \(5D\)/);
});

test('the real payload has no cost or prompt-cache expiry fields', () => {
  const keys = JSON.stringify(Object.keys(payload)) + JSON.stringify(Object.keys(payload.context_window));
  assert.ok(!/cost|expires|ttl|prompt_cache/i.test(keys));
});

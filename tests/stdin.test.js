import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readStdin } from '../dist/stdin.js';

function fakeStream() {
  const s = new EventEmitter();
  s.setEncoding = () => {};
  s.pause = () => {};
  return s;
}

test('readStdin returns the object as soon as the JSON is complete', async () => {
  const s = fakeStream();
  const p = readStdin(s);
  s.emit('data', '{"a":');
  s.emit('data', '1}');
  assert.deepEqual(await p, { a: 1 });
});

test('readStdin gives up after a total deadline even if data keeps trickling in', async () => {
  const s = fakeStream();
  const started = Date.now();
  const p = readStdin(s, { totalMs: 300 });
  s.emit('data', '{');
  const timer = setInterval(() => s.emit('data', ' '), 50);
  const result = await p;
  clearInterval(timer);
  assert.equal(result, null);
  assert.ok(Date.now() - started < 1500, `took ${Date.now() - started}ms`);
});

test('readStdin rejects non-objects and oversized input', async () => {
  let s = fakeStream();
  let p = readStdin(s);
  s.emit('data', '[1]');
  s.emit('end');
  assert.equal(await p, null);
  s = fakeStream();
  p = readStdin(s);
  s.emit('data', 'x'.repeat(300 * 1024));
  assert.equal(await p, null);
});

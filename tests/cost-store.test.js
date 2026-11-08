import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, writeFileSync, utimesSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readEntry, writeEntry, isSafeId, pruneOld } from '../dist/cost-store.js';

const dir = () => path.join(mkdtempSync(path.join(tmpdir(), 'agy-cost-')), 'cost');

test('only plain ids are accepted as file names', () => {
  for (const ok of ['55aeb6a8-d137-4d8f-9645-f3447a8f1b4f', 'abc_DEF-1']) assert.equal(isSafeId(ok), true);
  for (const bad of ['', '../x', 'a/b', 'a b', 'a.json', 'x'.repeat(101), '..']) assert.equal(isSafeId(bad), false, bad);
});

test('write then read round-trips, one file per conversation, no temp files left', () => {
  const d = dir();
  const entry = { total: 0.5, lastOutput: 10, lastKey: 'k', updated: 5 };
  writeEntry(d, 'c1', entry);
  writeEntry(d, 'c2', { ...entry, total: 1 });
  assert.deepEqual(readEntry(d, 'c1'), entry);
  assert.equal(readEntry(d, 'c2').total, 1);
  assert.deepEqual(readdirSync(d).sort(), ['c1.json', 'c2.json']);
});

test('a missing, corrupt, or wrongly shaped file reads as no entry', () => {
  const d = dir();
  assert.equal(readEntry(d, 'nope'), null);
  writeEntry(d, 'x', { total: 1, lastOutput: 0, lastKey: '', updated: 1 });
  writeFileSync(path.join(d, 'x.json'), '{not json');
  assert.equal(readEntry(d, 'x'), null);
  writeFileSync(path.join(d, 'x.json'), JSON.stringify({ total: 'a' }));
  assert.equal(readEntry(d, 'x'), null);
  assert.equal(readEntry(d, '../etc'), null);
});

test('writing with an unsafe id is refused', () => {
  const d = dir();
  assert.throws(() => writeEntry(d, '../evil', { total: 0, lastOutput: 0, lastKey: '', updated: 0 }));
});

test('pruneOld removes ledgers untouched for more than the limit', () => {
  const d = dir();
  writeEntry(d, 'old', { total: 1, lastOutput: 0, lastKey: '', updated: 1 });
  writeEntry(d, 'new', { total: 1, lastOutput: 0, lastKey: '', updated: 1 });
  const longAgo = new Date(Date.now() - 40 * 86400 * 1000);
  utimesSync(path.join(d, 'old.json'), longAgo, longAgo);
  pruneOld(d, 30 * 86400 * 1000, Date.now());
  assert.deepEqual(readdirSync(d), ['new.json']);
});

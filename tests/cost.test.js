import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_PRICES, pickPrice, callCost, advance, formatCost } from '../dist/cost.js';

const flash = DEFAULT_PRICES.find((p) => p.match === 'flash');
const usage = (o = {}) => ({ input: 12440, cacheWrite: 0, cacheRead: 0, callOutput: 66, totalOutput: 66, ...o });

test('default prices are the seven given models, in input / cache write / cache read / output order', () => {
  const by = Object.fromEntries(DEFAULT_PRICES.map((p) => [p.match, [p.input, p.cacheWrite, p.cacheRead, p.output]]));
  assert.deepEqual(by.neon, [3, 3.75, 0.15, 15]);
  assert.deepEqual(by.carbon, [2, 2, 0.1, 10]);
  assert.deepEqual(by.argon, [4, 4, 0.2, 20]);
  assert.deepEqual(by.hydrogen, [1.5, 1.5, 0.075, 7.5]);
  assert.deepEqual(by.flash, [0.75, 0.75, 0.075, 3.75]);
  assert.deepEqual(by.sonnet, [2, 2.5, 0.2, 10]);
  assert.deepEqual(by.opus, [4, 5, 0.2, 20]);
});

test('pickPrice matches the model name case-insensitively, first match wins', () => {
  assert.equal(pickPrice(DEFAULT_PRICES, 'Gemini 4 Neon')?.match, 'neon');
  assert.equal(pickPrice(DEFAULT_PRICES, 'Gemini 4 Neon (Low)')?.match, 'neon');
  assert.equal(pickPrice(DEFAULT_PRICES, 'gemini-4-neon')?.match, 'neon');
  assert.equal(pickPrice(DEFAULT_PRICES, 'Gemini 4 Carbon')?.match, 'carbon');
  assert.equal(pickPrice(DEFAULT_PRICES, 'Gemini 4 Hydrogen')?.match, 'hydrogen');
  assert.equal(pickPrice(DEFAULT_PRICES, 'Gemini 3.8 Flash (High)')?.match, 'flash');
  assert.equal(pickPrice(DEFAULT_PRICES, 'Gemini 4 Argon')?.match, 'argon');
  assert.equal(pickPrice(DEFAULT_PRICES, 'Claude Sonnet 5.5 (Thinking)')?.match, 'sonnet');
  assert.equal(pickPrice(DEFAULT_PRICES, 'claude-opus-5-5')?.match, 'opus');
  assert.equal(pickPrice(DEFAULT_PRICES, 'Mystery'), null);
  assert.equal(pickPrice([{ ...flash, match: 'gem' }, flash], 'Gemini Flash')?.match, 'gem');
});

test('callCost multiplies each token class by its per-million price', () => {
  assert.ok(Math.abs(callCost(flash, { input: 1e6, cacheWrite: 1e6, cacheRead: 1e6, output: 1e6 }) - (0.75 + 0.75 + 0.075 + 3.75)) < 1e-9);
  assert.equal(callCost(flash, { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 }), 0);
});

test('advance: the first sight of a conversation costs one call plus all output so far', () => {
  const e = advance(null, usage({ totalOutput: 111, callOutput: 21, input: 12733 }), flash, 1000);
  const expected = (12733 * 0.75 + 111 * 3.75) / 1e6;
  assert.ok(Math.abs(e.total - expected) < 1e-12);
  assert.equal(e.updated, 1000);
});

test('advance: a repeated payload is not charged twice', () => {
  const first = advance(null, usage(), flash, 1);
  const again = advance(first, usage(), flash, 2);
  assert.equal(again.total, first.total);
  assert.equal(again.updated, first.updated, 'unchanged entries keep their timestamp');
});

test('advance: a new call adds its input and the output since the last one', () => {
  const first = advance(null, usage(), flash, 1);
  const next = advance(first, usage({ input: 12640, callOutput: 24, totalOutput: 90 }), flash, 2);
  assert.ok(Math.abs(next.total - first.total - (12640 * 0.75 + 24 * 3.75) / 1e6) < 1e-12);
});

test('advance: output is taken from the cumulative total, so skipped renders do not lose it', () => {
  const first = advance(null, usage(), flash, 1);
  const next = advance(first, usage({ input: 13000, callOutput: 10, totalOutput: 166 }), flash, 2);
  assert.ok(Math.abs(next.total - first.total - (13000 * 0.75 + 100 * 3.75) / 1e6) < 1e-12);
});

test('advance: cache tokens use the cache prices', () => {
  const e = advance(null, usage({ input: 100, cacheWrite: 200, cacheRead: 300, callOutput: 0, totalOutput: 0 }), flash, 1);
  assert.ok(Math.abs(e.total - (100 * 0.75 + 200 * 0.75 + 300 * 0.075) / 1e6) < 1e-12);
});

test('advance: a falling output total (history reset) counts only that call', () => {
  const first = advance(null, usage({ totalOutput: 500, callOutput: 500 }), flash, 1);
  const next = advance(first, usage({ input: 1000, callOutput: 30, totalOutput: 30 }), flash, 2);
  assert.ok(Math.abs(next.total - first.total - (1000 * 0.75 + 30 * 3.75) / 1e6) < 1e-12);
});

test('formatCost: more decimals for small amounts', () => {
  assert.equal(formatCost(0.009966), '~$0.0100');
  assert.equal(formatCost(0.0196), '~$0.0196');
  assert.equal(formatCost(0.4123), '~$0.41');
  assert.equal(formatCost(12.345), '~$12.35');
  assert.equal(formatCost(0), '~$0.0000');
});

test('advance: a falling counter with the same usage only moves the baseline (e.g. after /compact)', () => {
  const first = advance(null, usage({ input: 12733, callOutput: 21, totalOutput: 111 }), flash, 1);
  const rebased = advance(first, usage({ input: 12733, callOutput: 21, totalOutput: 0 }), flash, 2);
  assert.equal(rebased.total, first.total, 'the last call is not charged again');
  assert.equal(rebased.lastOutput, 0);
  const next = advance(rebased, usage({ input: 13000, callOutput: 25, totalOutput: 25 }), flash, 3);
  assert.ok(Math.abs(next.total - first.total - (13000 * 0.75 + 25 * 3.75) / 1e6) < 1e-12);
});

test('advance: entries written before lastUsage existed still work', () => {
  const old = { total: 1, lastOutput: 50, lastKey: 'old', updated: 1 };
  const next = advance(old, usage({ input: 1000, callOutput: 10, totalOutput: 60 }), flash, 2);
  assert.ok(Math.abs(next.total - 1 - (1000 * 0.75 + 10 * 3.75) / 1e6) < 1e-12);
});

test('advance: an old-format entry (no lastUsage) is still protected against a double charge', () => {
  const old = { total: 0.009966, lastOutput: 111, lastKey: '111|12733|21|0|0', updated: 1 };
  const next = advance(old, usage({ input: 12733, callOutput: 21, totalOutput: 0 }), flash, 2);
  assert.equal(next.total, old.total);
  assert.equal(next.lastOutput, 0);
});

test('advance: output is never less than the latest call produced (counter reset between renders)', () => {
  const first = advance(null, usage({ input: 1000, callOutput: 100, totalOutput: 100 }), flash, 1);
  const next = advance(first, usage({ input: 1000, callOutput: 120, totalOutput: 120 }), flash, 2);
  assert.ok(Math.abs(next.total - first.total - (1000 * 0.75 + 120 * 3.75) / 1e6) < 1e-12);
});

test('advance: the same call re-reported with a higher output counter charges only the extra output', () => {
  const first = advance(null, usage({ input: 12440, callOutput: 66, totalOutput: 66 }), flash, 1);
  const next = advance(first, usage({ input: 12440, callOutput: 66, totalOutput: 80 }), flash, 2);
  assert.ok(Math.abs(next.total - first.total - (14 * 3.75) / 1e6) < 1e-12, 'no input charged again');
  assert.equal(next.lastOutput, 80);
});

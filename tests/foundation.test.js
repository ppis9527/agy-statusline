import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeDisplayText } from '../dist/utils/sanitize.js';
import { visibleWidth, stripAnsi } from '../dist/render/width.js';
import { resolveColor, paint, GRAY, WHITE, RESET } from '../dist/render/colors.js';

test('sanitizeDisplayText removes escapes, controls, and bidi overrides', () => {
  assert.equal(sanitizeDisplayText('a\x1b[31mred\x1b[0m\x07b'), 'aredb');
  assert.equal(sanitizeDisplayText('x\x1b]0;title\x07y'), 'xy');
  assert.equal(sanitizeDisplayText('ok‮evil'), 'okevil');
  assert.equal(sanitizeDisplayText('plain 中文'), 'plain 中文');
});

test('visibleWidth ignores ANSI and counts wide glyphs as two cells', () => {
  assert.equal(visibleWidth('\x1b[32mabc\x1b[0m'), 3);
  assert.equal(visibleWidth('▰▰▱▱'), 4);
  assert.equal(visibleWidth('中文'), 4);
  assert.equal(visibleWidth('\u{1F6E0} x'), 4);
  assert.equal(stripAnsi('\x1b[1;32mhi\x1b[0m'), 'hi');
});

test('resolveColor maps agy color names, BOLD_ variants, and 256-color numbers', () => {
  assert.equal(resolveColor('WHITE'), '\x1b[97m');
  assert.equal(resolveColor('cyan'), '\x1b[36m');
  assert.equal(resolveColor('BOLD_GREEN'), '\x1b[1;32m');
  assert.equal(resolveColor('GRAY'), '\x1b[90m');
  assert.equal(resolveColor('179'), '\x1b[38;5;179m');
  assert.equal(resolveColor('256'), null);
  assert.equal(resolveColor('PURPLE'), null);
  assert.equal(resolveColor(undefined), null);
});

test('paint wraps text and resets', () => {
  assert.equal(paint(GRAY, 'x'), `${GRAY}x${RESET}`);
  assert.equal(WHITE, '\x1b[97m');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, symlinkSync, lstatSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  ITEMS, defaultSettings, parseSettings, enabledItems, itemColor,
  resolveSettingsPath, loadSettings, saveSettings,
  setEnabled, toggleEnabled, setColor, setOrder, SettingsError, getWrapMode, setWrapMode,
} from '../dist/settings.js';

const tmp = () => mkdtempSync(path.join(tmpdir(), 'agy-sl-'));

test('default settings reproduce the current agy line-up', () => {
  const s = defaultSettings();
  assert.deepEqual(enabledItems(s), [
    'state', 'cwd', 'vcs', 'tasks', 'subagents', 'version', 'model',
    'context', 'artifacts', 'cache', 'usage', 'quota_reset_time', 'agent', 'sandbox',
  ]);
  assert.equal(s.statusline_order.length, 25);
});

test('an empty settings object falls back to the defaults instead of hiding every item', () => {
  const parsed = parseSettings({});
  assert.deepEqual(parsed.settings, defaultSettings());
  assert.equal(parsed.warnings.length, 1);
  assert.match(parsed.warnings[0], /empty/);
});

test('a settings file containing {} is read as the defaults', () => {
  const dir = tmp();
  const file = path.join(dir, 'settings.json');
  writeFileSync(file, '{}');
  const loaded = loadSettings({ AGY_STATUSLINE_SETTINGS: file }, dir);
  assert.deepEqual(enabledItems(loaded.settings), enabledItems(defaultSettings()));
  assert.equal(loaded.broken, null);
});

test('a settings object with any key is not treated as empty', () => {
  const parsed = parseSettings({ wrap: { mode: 'agy' } });
  assert.deepEqual(enabledItems(parsed.settings), []);
});

test('an item renders only when enabled === true', () => {
  const s = parseSettings({ statusline_order: ['cwd', 'model', 'email'], cwd: { enabled: true }, model: { enabled: 'yes' } }).settings;
  assert.deepEqual(enabledItems(s), ['cwd']);
});

test('itemColor falls back to the item default and ignores invalid names', () => {
  const s = parseSettings({ statusline_order: ['cwd'], cwd: { enabled: true, color: 'NOPE' } }).settings;
  assert.equal(itemColor(s, 'cwd'), 'BLUE');
  assert.equal(itemColor(setColor(s, 'cwd', 'red'), 'cwd'), 'RED');
});

test('parseSettings reports warnings instead of throwing on bad input', () => {
  const r = parseSettings({ statusline_order: 'oops', cwd: 5 });
  assert.ok(r.warnings.length >= 1);
  assert.ok(Array.isArray(r.settings.statusline_order));
  assert.equal(parseSettings(null).warnings.length, 1);
});

test('mutations validate names and keep unknown keys', () => {
  const s = parseSettings({ statusline_order: ['cwd', 'model'], cwd: { enabled: true }, custom: { x: 1 } }).settings;
  const on = setEnabled(s, 'model', true);
  assert.equal(on.model.enabled, true);
  assert.deepEqual(on.custom, { x: 1 });
  assert.equal(toggleEnabled(on, 'model').model.enabled, false);
  assert.throws(() => setEnabled(s, 'bogus', true), SettingsError);
  assert.throws(() => setColor(s, 'cwd', 'PURPLE'), SettingsError);
  assert.throws(() => setColor(s, 'context', 'RED'), /fixed/);
  assert.throws(() => setEnabled(s, 'vcs_dirty', true), SettingsError);
  assert.equal(s.cwd.enabled, true, 'input is not mutated');
});

test('setColor accepts vcs_dirty even though it is not toggleable', () => {
  assert.equal(setColor(defaultSettings(), 'vcs_dirty', 'RED').vcs_dirty.color, 'RED');
});

test('setOrder puts the named items first and keeps the rest in order', () => {
  const s = parseSettings({ statusline_order: ['a', 'cwd', 'model', 'state'] }).settings;
  const o = setOrder(s, ['state', 'cwd']);
  assert.deepEqual(o.statusline_order.slice(0, 2), ['state', 'cwd']);
  assert.ok(o.statusline_order.includes('model'));
  assert.throws(() => setOrder(s, ['nope']), SettingsError);
});

test('path resolution: env, own config, then legacy files', () => {
  const home = tmp();
  assert.equal(resolveSettingsPath({ AGY_STATUSLINE_SETTINGS: '/x/y.json' }, home).path, '/x/y.json');
  const own = resolveSettingsPath({}, home);
  assert.equal(own.path, path.join(home, '.config', 'agy-statusline', 'settings.json'));
  assert.equal(own.exists, false);
  assert.equal(resolveSettingsPath({ XDG_CONFIG_HOME: '/cfg' }, home).path, '/cfg/agy-statusline/settings.json');
});

test('loadSettings falls back to the legacy file and saveSettings seeds the new one', () => {
  const home = tmp();
  const legacyDir = path.join(home, '.gemini', 'antigravity-cli');
  const legacy = path.join(legacyDir, 'statusline_settings.json');
  mkdirSync(legacyDir, { recursive: true });
  writeFileSync(legacy, JSON.stringify({ statusline_order: ['cwd'], cwd: { enabled: true, color: 'CYAN' } }));
  const loaded = loadSettings({}, home);
  assert.equal(loaded.source, 'legacy');
  assert.equal(itemColor(loaded.settings, 'cwd'), 'CYAN');
  const target = saveSettings(setColor(loaded.settings, 'cwd', 'RED'), {}, home);
  assert.equal(target, path.join(home, '.config', 'agy-statusline', 'settings.json'));
  assert.equal(JSON.parse(readFileSync(legacy, 'utf8')).cwd.color, 'CYAN', 'legacy file untouched');
  assert.equal(loadSettings({}, home).source, 'own');
});

test('saveSettings writes atomically through a symlink without replacing it', () => {
  const dir = tmp();
  const real = path.join(dir, 'real.json');
  const link = path.join(dir, 'link.json');
  writeFileSync(real, '{}');
  symlinkSync(real, link);
  saveSettings(setEnabled(defaultSettings(), 'email', true), { AGY_STATUSLINE_SETTINGS: link }, dir);
  assert.ok(lstatSync(link).isSymbolicLink());
  assert.equal(JSON.parse(readFileSync(real, 'utf8')).email.enabled, true);
  assert.deepEqual(readdirSync(dir).sort(), ['link.json', 'real.json']);
});

test('ITEMS catalog marks context and usage as fixed-color', () => {
  const fixed = ITEMS.filter((i) => i.fixedColor).map((i) => i.key).sort();
  assert.deepEqual(fixed, ['context', 'usage']);
});

test('enabling an item that is missing from statusline_order appends it', () => {
  const s = parseSettings({ statusline_order: ['cwd'], cwd: { enabled: true } }).settings;
  assert.deepEqual(enabledItems(setEnabled(s, 'email', true)), ['cwd', 'email']);
  assert.deepEqual(enabledItems(toggleEnabled(s, 'model')), ['cwd', 'model']);
  assert.deepEqual(setEnabled(s, 'email', false).statusline_order, ['cwd']);
});

test('unknown items in statusline_order produce a warning and never render', () => {
  const r = parseSettings({ statusline_order: ['cwd', 'bogus'], cwd: { enabled: true }, bogus: { enabled: true } });
  assert.ok(r.warnings.some((w) => w.includes('"bogus"')));
  assert.deepEqual(enabledItems(r.settings), ['cwd']);
});

test('wrap mode defaults to auto, validates, and is stored as an object', () => {
  assert.equal(getWrapMode(defaultSettings()), 'auto');
  const s = setWrapMode(defaultSettings(), 'agy');
  assert.deepEqual(s.wrap, { mode: 'agy' });
  assert.equal(getWrapMode(s), 'agy');
  assert.throws(() => setWrapMode(s, 'zigzag'), SettingsError);
  const bad = parseSettings({ statusline_order: [], wrap: { mode: 'zigzag' } });
  assert.equal(getWrapMode(bad.settings), 'auto');
  assert.ok(bad.warnings.some((w) => w.includes('wrap')));
  assert.equal(getWrapMode(parseSettings({ statusline_order: [], wrap: 'agy' }).settings), 'auto', 'a bare string is ignored');
});

test('cost is an item, off by default, between cache and session_id', () => {
  assert.equal(enabledItems(defaultSettings()).includes('cost'), false);
  const order = defaultSettings().statusline_order;
  assert.equal(order.indexOf('cost'), order.indexOf('cache') + 1);
  assert.equal(order.length, 25);
  assert.ok(enabledItems(setEnabled(defaultSettings(), 'cost', true)).includes('cost'));
});

test('quota_reset_time is an item, on by default, default color GRAY, between usage and email', () => {
  const defaults = defaultSettings();
  assert.equal(enabledItems(defaults).includes('quota_reset_time'), true);
  const order = defaults.statusline_order;
  assert.equal(order.indexOf('quota_reset_time'), order.indexOf('usage') + 1);
  assert.equal(order.indexOf('email'), order.indexOf('quota_reset_time') + 1);
  assert.equal(itemColor(defaults, 'quota_reset_time'), 'GRAY');
  const disabled = setEnabled(defaults, 'quota_reset_time', false);
  assert.equal(enabledItems(disabled).includes('quota_reset_time'), false);
  const colored = setColor(defaults, 'quota_reset_time', 'YELLOW');
  assert.equal(itemColor(colored, 'quota_reset_time'), 'YELLOW');
});

test('prices: defaults, overrides, upsert/remove/reset, and malformed input', async () => {
  const { getPrices, setPrice, removePrice, resetPrices } = await import('../dist/settings.js');
  const { DEFAULT_PRICES } = await import('../dist/cost.js');
  assert.deepEqual(getPrices(defaultSettings()), DEFAULT_PRICES);
  let s = setPrice(defaultSettings(), 'flash', [1, 2, 3, 4]);
  assert.deepEqual(getPrices(s).find((p) => p.match === 'flash'), { match: 'flash', input: 1, cacheWrite: 2, cacheRead: 3, output: 4 });
  assert.equal(getPrices(s).length, DEFAULT_PRICES.length, 'upsert replaces');
  s = setPrice(s, 'gpt', [1, 1, 1, 1]);
  assert.equal(getPrices(s).length, DEFAULT_PRICES.length + 1);
  assert.equal(getPrices(removePrice(s, 'gpt')).length, DEFAULT_PRICES.length);
  assert.throws(() => removePrice(s, 'nothing'), SettingsError);
  assert.throws(() => setPrice(s, 'x', [1, 2, 3]), SettingsError);
  assert.throws(() => setPrice(s, 'x', [1, -2, 3, 4]), SettingsError);
  assert.throws(() => setPrice(s, ' ', [1, 2, 3, 4]), SettingsError);
  assert.deepEqual(getPrices(resetPrices(s)), DEFAULT_PRICES);
  const bad = parseSettings({ statusline_order: [], pricing: { models: [{ match: 'x', input: 'a' }] } });
  assert.deepEqual(getPrices(bad.settings), DEFAULT_PRICES);
  assert.ok(bad.warnings.some((w) => w.includes('pricing')));
});

test('enabling an item missing from the order inserts it after its nearest catalog predecessor', () => {
  const s = parseSettings({ statusline_order: ['state', 'cache', 'sandbox'], state: { enabled: true } }).settings;
  assert.deepEqual(setEnabled(s, 'cost', true).statusline_order, ['state', 'cache', 'cost', 'sandbox']);
  const bare = parseSettings({ statusline_order: ['sandbox'] }).settings;
  assert.deepEqual(setEnabled(bare, 'state', true).statusline_order, ['sandbox', 'state'], 'no predecessor present: appended');
});

test('loadSettings reports an unreadable file as broken, but lenient field problems are not', () => {
  const dir = tmp();
  const file = path.join(dir, 's.json');
  const load = (raw) => { writeFileSync(file, raw); return loadSettings({ AGY_STATUSLINE_SETTINGS: file }, dir); };
  assert.ok(load('{oops').broken);
  assert.ok(load('[]').broken);
  assert.equal(load('{"statusline_order":["cwd"],"cwd":{"color":"NOPE"}}').broken, null);
  assert.equal(loadSettings({ AGY_STATUSLINE_SETTINGS: path.join(dir, 'missing.json') }, dir).broken, null);
});

test('saveSettings never writes through a pre-planted temp-file symlink', () => {
  const dir = tmp();
  const victim = path.join(dir, 'victim.txt');
  const target = path.join(dir, 's.json');
  writeFileSync(victim, 'precious');
  symlinkSync(victim, `${target}.tmp.${process.pid}`);
  saveSettings(defaultSettings(), { AGY_STATUSLINE_SETTINGS: target }, dir);
  assert.equal(readFileSync(victim, 'utf8'), 'precious');
  assert.ok(JSON.parse(readFileSync(target, 'utf8')).statusline_order);
});

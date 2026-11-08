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
    'context', 'artifacts', 'cache', 'usage', 'agent', 'sandbox',
  ]);
  assert.equal(s.statusline_order.length, 23);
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

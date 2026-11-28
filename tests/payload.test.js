import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalize } from '../dist/payload.js';
import { formatFixed } from '../dist/utils/format.js';

const env = { HOME: '/home/u' };

test('normalize applies the same defaults as the jq chain in statusline.sh', () => {
  const v = normalize({}, env);
  assert.equal(v.state, 'idle');
  assert.equal(v.cols, 80);
  assert.equal(v.usedPct, 0);
  assert.equal(v.remainingQuotaPct, 100);
  assert.equal(v.subagents, 0);
  assert.equal(v.vcs.dirty, false);
  assert.equal(v.quota.argon, null);
});

test('normalize falls back through the argon and count alternatives', () => {
  assert.equal(normalize({ quota: { 'argon-weekly': { remaining_fraction: 0.5 } } }, env).quota.argon, 0.5);
  assert.equal(normalize({ quota: { argon: { remaining_fraction: 0.4 } } }, env).quota.argon, 0.4);
  assert.equal(normalize({ quota: { 'gemini-argon-wtu-weekly': { remaining_fraction: 0.1 }, argon: { remaining_fraction: 0.9 } } }, env).quota.argon, 0.1);
  assert.equal(normalize({ subagents: [1, 2, 3] }, env).subagents, 3);
  assert.equal(normalize({ subagent_count: 5, subagents: [1] }, env).subagents, 5);
  assert.equal(normalize({ background_tasks: [1, 2] }, env).tasks, 2);
  assert.equal(normalize({ artifacts: [1] }, env).artifacts, 1);
  assert.equal(normalize({ usage: { remaining_percentage: 40 } }, env).remainingQuotaPct, 40);
  assert.equal(normalize({ remaining_quota_percentage: 30 }, env).remainingQuotaPct, 30);
});

test('normalize treats null and false like jq alternatives and survives wrong types', () => {
  assert.equal(normalize({ agent_state: null }, env).state, 'idle');
  assert.equal(normalize({ terminal_width: 'wide' }, env).cols, 80);
  assert.equal(normalize({ terminal_width: 0 }, env).cols, 80);
  assert.equal(normalize({ context_window: { used_percentage: '45.5' } }, env).usedPct, 45.5);
  assert.equal(normalize({ context_window: 7, vcs: 'x', quota: [] }, env).usedPct, 0);
});

test('normalize sanitizes every string it prints', () => {
  const v = normalize({ cwd: '/a/\x1b[31mb', email: 'x\x07@y', vcs: { type: 'git', branch: 'ma\x1b]0;t\x07in' }, model: { display_name: 'M‮x' } }, env);
  assert.equal(v.cwd, '/a/b');
  assert.equal(v.email, 'x@y');
  assert.equal(v.vcs.branch, 'main');
  assert.equal(v.modelName, 'Mx');
});

test('formatFixed rounds like C printf (ties to even)', () => {
  assert.equal(formatFixed(0.25, 1), '0.2');
  assert.equal(formatFixed(0.75, 1), '0.8');
  assert.equal(formatFixed(12.5, 0), '12');
  assert.equal(formatFixed(13.5, 0), '14');
  assert.equal(formatFixed(0.35, 1), '0.3');
  assert.equal(formatFixed(70.4, 0), '70');
  assert.equal(formatFixed(0, 1), '0.0');
  assert.equal(formatFixed(12.34, 1), '12.3');
});

test('normalize exposes the fields the cost estimate needs', () => {
  const v = normalize({
    conversation_id: 'c-1', model: { id: 'Gemini 3.8 Flash (High)', display_name: 'x' },
    context_window: { total_output_tokens: 111, current_usage: { input_tokens: 12733, output_tokens: 21, cache_creation_input_tokens: 5, cache_read_input_tokens: 7 } },
  }, env);
  assert.equal(v.modelId, 'Gemini 3.8 Flash (High)');
  assert.equal(v.outTokens, 111);
  assert.equal(v.curOutTokens, 21);
  assert.equal(v.hasUsage, true);
  assert.equal(normalize({ context_window: { current_usage: null } }, env).hasUsage, false);
  assert.equal(normalize({}, env).cost, null);
});

test('normalize extracts quota reset_in_seconds per window', () => {
  const v = normalize({
    quota: {
      '3p-5h': { remaining_fraction: 0.8, reset_in_seconds: 1800 },
      'gemini-weekly': { remaining_fraction: 0.5, reset_in_seconds: 172800 },
    },
  }, env);
  assert.equal(v.quota.windows?.p3Hour5.resetInSeconds, 1800);
  assert.equal(v.quota.windows?.p3Hour5.remainingFraction, 0.8);
  assert.equal(v.quota.windows?.geminiWeekly.resetInSeconds, 172800);
  assert.equal(v.quota.windows?.geminiHour5.resetInSeconds, null);
});

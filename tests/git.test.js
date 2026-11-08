import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseStatus, resolveVcs } from '../dist/git.js';

test('parseStatus reads the branch header and dirty flag', () => {
  assert.deepEqual(parseStatus('## main...origin/main [ahead 1]\n'), { branch: 'main', dirty: false });
  assert.deepEqual(parseStatus('## feat/x\n M a.txt\n'), { branch: 'feat/x', dirty: true });
  assert.deepEqual(parseStatus('## No commits yet on trunk\n?? a\n'), { branch: 'trunk', dirty: true });
  assert.deepEqual(parseStatus('## HEAD (no branch)\n'), { branch: '', dirty: false });
  assert.equal(parseStatus(''), null);
});

test('resolveVcs fills branch and dirty from git, keeps payload values, ignores non-repos', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'agy-git-'));
  const none = { type: '', branch: '', dirty: false };
  assert.deepEqual(await resolveVcs(none, dir), none, 'not a repo');

  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@e', ...a], { cwd: dir, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  git('commit', '-q', '--allow-empty', '-m', 'i');
  assert.deepEqual(await resolveVcs(none, dir), { type: 'git', branch: 'main', dirty: false });
  writeFileSync(path.join(dir, 'f'), 'x');
  assert.deepEqual(await resolveVcs(none, dir), { type: 'git', branch: 'main', dirty: true });
  assert.deepEqual(await resolveVcs({ type: 'git', branch: 'payload', dirty: false }, dir), { type: 'git', branch: 'payload', dirty: true });
  assert.deepEqual(await resolveVcs({ type: 'git', branch: 'p', dirty: true }, dir), { type: 'git', branch: 'p', dirty: true });
  assert.deepEqual(await resolveVcs({ type: 'jj', branch: 'b', dirty: true }, dir), { type: 'git', branch: 'b', dirty: true }, 'git overrides the type');
});

test('resolveVcs does not run a core.fsmonitor command configured by the repository', async () => {
  const { chmodSync, existsSync } = await import('node:fs');
  const dir = mkdtempSync(path.join(tmpdir(), 'agy-fsm-'));
  const marker = path.join(dir, 'ran');
  const hook = path.join(dir, 'hook.sh');
  writeFileSync(hook, `#!/bin/sh\ntouch ${marker}\n`);
  chmodSync(hook, 0o755);
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@e', ...a], { cwd: dir, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  git('commit', '-q', '--allow-empty', '-m', 'i');
  git('config', 'core.fsmonitor', hook);
  const vcs = await resolveVcs({ type: '', branch: '', dirty: false }, dir);
  assert.equal(vcs.branch, 'main');
  assert.equal(existsSync(marker), false, 'the repository hook must not run');
});

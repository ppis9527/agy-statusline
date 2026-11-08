import { execFile } from 'node:child_process';
import type { Vcs } from './payload.js';
import { sanitizeDisplayText } from './utils/sanitize.js';

const GIT_TIMEOUT_MS = 300;

export interface GitStatus {
  branch: string;
  dirty: boolean;
}

/** Parses `git status --porcelain -b`; null when there is no output (not a repository). */
export function parseStatus(output: string): GitStatus | null {
  const lines = output.split('\n').filter((line) => line !== '');
  const header = lines[0]?.startsWith('## ') ? lines[0].slice(3) : null;
  if (header === null) return null;
  let branch = header
    .replace(/^(No commits yet on|Initial commit on) /, '')
    .replace(/\.\.\..*$/, '')
    .replace(/ \[.*\]$/, '');
  // A detached HEAD has no branch name: agy's statusline.sh shows plain "git" there.
  if (branch.startsWith('HEAD (')) branch = '';
  return { branch, dirty: lines.length > 1 };
}

function gitStatus(cwd: string): Promise<GitStatus | null> {
  return new Promise((resolve) => {
    // core.fsmonitor can name a command; a repository must not get to run one from the status line.
    execFile('git', ['-c', 'core.fsmonitor=false', '-C', cwd, 'status', '--porcelain', '-b'], {
      timeout: GIT_TIMEOUT_MS,
      maxBuffer: 1024 * 1024,
      encoding: 'utf8',
      windowsHide: true,
      env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' },
    }, (error, stdout) => resolve(error ? null : parseStatus(stdout)));
  });
}

/**
 * agy sometimes sends an incomplete `vcs`. Inside a git repository the type is git, the
 * payload's branch wins when present, and a clean payload is upgraded to dirty if git says so.
 * An empty cwd means the process's own directory, as with `git -C ""`.
 */
export async function resolveVcs(vcs: Vcs, cwd: string): Promise<Vcs> {
  if (vcs.type === 'git' && vcs.branch !== '' && vcs.dirty) return vcs;
  const status = await gitStatus(cwd === '' ? '.' : cwd);
  if (!status) return vcs;
  return {
    type: 'git',
    branch: vcs.branch !== '' ? vcs.branch : sanitizeDisplayText(status.branch),
    dirty: vcs.dirty || status.dirty,
  };
}

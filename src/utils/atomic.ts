import { randomBytes } from 'node:crypto';
import { closeSync, fchmodSync, openSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';

/**
 * Writes `data` to `target` through a temp file and a rename, so a reader sees the old file or
 * the new one. The temp name is random and created exclusively ('wx'): a file or symlink planted
 * at a guessed name is never written through (the open fails and nothing is deleted). The file
 * keeps the permissions of the one it replaces; a new file is private (0600).
 */
export function writeFileAtomic(target: string, data: string): void {
  let mode = 0o600;
  try {
    mode = statSync(target).mode & 0o777;
  } catch {
    // a new file
  }
  const temp = `${target}.tmp.${process.pid}.${randomBytes(6).toString('hex')}`;
  const fd = openSync(temp, 'wx', mode);
  try {
    try {
      fchmodSync(fd, mode); // the umask must not narrow what the file already had
      writeFileSync(fd, data);
    } finally {
      closeSync(fd);
    }
    renameSync(temp, target);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

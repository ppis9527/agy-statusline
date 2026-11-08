import { randomBytes } from 'node:crypto';
import { closeSync, openSync, renameSync, rmSync, writeFileSync } from 'node:fs';

/**
 * Writes `data` to `target` through a temp file and a rename, so a reader sees the old file or
 * the new one. The temp name is random and created exclusively ('wx'): a file or symlink planted
 * at a guessed name is never written through (the open fails and nothing is deleted).
 */
export function writeFileAtomic(target: string, data: string): void {
  const temp = `${target}.tmp.${process.pid}.${randomBytes(6).toString('hex')}`;
  const fd = openSync(temp, 'wx');
  try {
    try {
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

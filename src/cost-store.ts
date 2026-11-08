import { lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import type { Entry } from './cost.js';
import { writeFileAtomic } from './utils/atomic.js';

// One file per conversation, so concurrent agy sessions never overwrite each other's totals.

/** The conversation id becomes a file name, so only plain ids are accepted. */
export const isSafeId = (id: string): boolean => /^[A-Za-z0-9_-]{1,100}$/.test(id);

const isEntry = (value: unknown): value is Entry => {
  if (value === null || typeof value !== 'object') return false;
  const entry = value as Record<string, unknown>;
  return Number.isFinite(entry.total) && Number.isFinite(entry.lastOutput)
    && typeof entry.lastKey === 'string' && Number.isFinite(entry.updated)
    && (entry.lastUsage === undefined || typeof entry.lastUsage === 'string');
};

export function readEntry(dir: string, id: string): Entry | null {
  if (!isSafeId(id)) return null;
  try {
    const file = path.join(dir, `${id}.json`);
    if (!statSync(file).isFile()) return null; // a FIFO would block the read forever
    const value: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return isEntry(value) ? value : null;
  } catch {
    return null;
  }
}

export function writeEntry(dir: string, id: string, entry: Entry): void {
  if (!isSafeId(id)) throw new Error(`unsafe conversation id: ${JSON.stringify(id)}`);
  mkdirSync(dir, { recursive: true });
  writeFileAtomic(path.join(dir, `${id}.json`), JSON.stringify(entry));
}

/**
 * Deletes ledgers not touched for `maxAgeMs`. Best effort. A file is only deleted if its name
 * and its content are a ledger's, so an overridden state directory that holds other JSON
 * files never loses them.
 */
export function pruneOld(dir: string, maxAgeMs: number, now: number): void {
  try {
    for (const name of readdirSync(dir)) {
      if (!name.endsWith('.json') || !isSafeId(name.slice(0, -'.json'.length))) continue;
      const file = path.join(dir, name);
      try {
        const info = lstatSync(file); // the entry itself: a symlink or FIFO is never read
        if (!info.isFile() || now - info.mtimeMs <= maxAgeMs) continue;
        if (isEntry(JSON.parse(readFileSync(file, 'utf8')))) rmSync(file, { force: true });
      } catch {
        // unreadable or not JSON: not ours to delete
      }
    }
  } catch {
    // no directory yet: nothing to prune
  }
}

import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Entry } from './cost.js';

// One file per conversation, so concurrent agy sessions never overwrite each other's totals.

/** The conversation id becomes a file name, so only plain ids are accepted. */
export const isSafeId = (id: string): boolean => /^[A-Za-z0-9_-]{1,100}$/.test(id);

const isEntry = (value: unknown): value is Entry => {
  if (value === null || typeof value !== 'object') return false;
  const entry = value as Record<string, unknown>;
  return Number.isFinite(entry.total) && Number.isFinite(entry.lastOutput)
    && typeof entry.lastKey === 'string' && Number.isFinite(entry.updated);
};

export function readEntry(dir: string, id: string): Entry | null {
  if (!isSafeId(id)) return null;
  try {
    const value: unknown = JSON.parse(readFileSync(path.join(dir, `${id}.json`), 'utf8'));
    return isEntry(value) ? value : null;
  } catch {
    return null;
  }
}

export function writeEntry(dir: string, id: string, entry: Entry): void {
  if (!isSafeId(id)) throw new Error(`unsafe conversation id: ${JSON.stringify(id)}`);
  mkdirSync(dir, { recursive: true });
  const target = path.join(dir, `${id}.json`);
  const temp = `${target}.tmp.${process.pid}`;
  try {
    writeFileSync(temp, JSON.stringify(entry));
    renameSync(temp, target);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

/** Deletes ledgers not touched for `maxAgeMs`. Best effort. */
export function pruneOld(dir: string, maxAgeMs: number, now: number): void {
  try {
    for (const name of readdirSync(dir)) {
      if (!/^[A-Za-z0-9_-]{1,100}\.json$/.test(name)) continue; // only our own ledgers
      const file = path.join(dir, name);
      if (now - statSync(file).mtimeMs > maxAgeMs) rmSync(file, { force: true });
    }
  } catch {
    // no directory yet, or a file vanished: nothing to prune
  }
}

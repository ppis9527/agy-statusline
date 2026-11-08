import path from 'node:path';
import { advance, pickPrice } from './cost.js';
import { isSafeId, pruneOld, readEntry, writeEntry } from './cost-store.js';
import type { View } from './payload.js';
import { getPrices, ownPath, type Settings } from './settings.js';

const KEEP_MS = 30 * 24 * 3600 * 1000;

const stateDir = (env: NodeJS.ProcessEnv, home: string): string =>
  env.AGY_STATUSLINE_STATE_DIR || path.join(path.dirname(ownPath(env, home)), 'cost');

/**
 * The running cost estimate for this conversation, or null when it cannot be known: no
 * conversation id yet, no usage reported, or no price matches the model. Updates the ledger.
 */
export function gatherCost(view: View, settings: Settings, env: NodeJS.ProcessEnv, home: string, now: number): number | null {
  if (!view.hasUsage || !isSafeId(view.conversationId)) return null;
  const price = pickPrice(getPrices(settings), view.modelId || view.modelName);
  if (!price) return null;

  const dir = stateDir(env, home);
  const before = readEntry(dir, view.conversationId);
  const after = advance(before, {
    input: view.curInTokens,
    cacheWrite: view.cacheCreate,
    cacheRead: view.cacheRead,
    callOutput: view.curOutTokens,
    totalOutput: view.outTokens,
  }, price, now);

  if (after !== before) {
    try {
      if (before === null) pruneOld(dir, KEEP_MS, now);
      writeEntry(dir, view.conversationId, after);
    } catch {
      // a read-only home must not break the status line; the estimate just stops accumulating
    }
  }
  return after.total;
}

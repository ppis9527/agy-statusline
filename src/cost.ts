// Estimated spend, from the token counts agy reports. Pure: no I/O, no clock.

/** USD per million tokens. `match` is a case-insensitive substring of the model name. */
export interface Price {
  match: string;
  input: number;
  cacheWrite: number;
  cacheRead: number;
  output: number;
}

// input / cache write / cache read / output, per 1M tokens. First match wins.
export const DEFAULT_PRICES: readonly Price[] = [
  { match: 'neon', input: 3, cacheWrite: 3.75, cacheRead: 0.15, output: 15 },
  { match: 'carbon', input: 2, cacheWrite: 2, cacheRead: 0.1, output: 10 },
  { match: 'argon', input: 4, cacheWrite: 4, cacheRead: 0.2, output: 20 },
  { match: 'hydrogen', input: 1.5, cacheWrite: 1.5, cacheRead: 0.075, output: 7.5 },
  { match: 'flash', input: 0.75, cacheWrite: 0.75, cacheRead: 0.075, output: 3.75 },
  { match: 'sonnet', input: 2, cacheWrite: 2.5, cacheRead: 0.2, output: 10 },
  { match: 'opus', input: 4, cacheWrite: 5, cacheRead: 0.2, output: 20 },
];

export function pickPrice(prices: readonly Price[], model: string): Price | null {
  const name = model.toLowerCase();
  return prices.find((price) => price.match !== '' && name.includes(price.match.toLowerCase())) ?? null;
}

export interface Tokens {
  input: number;
  cacheWrite: number;
  cacheRead: number;
  output: number;
}

export function callCost(price: Price, tokens: Tokens): number {
  return (
    tokens.input * price.input
    + tokens.cacheWrite * price.cacheWrite
    + tokens.cacheRead * price.cacheRead
    + tokens.output * price.output
  ) / 1e6;
}

/** What is kept per conversation between renders. */
export interface Entry {
  total: number;
  /** `total_output_tokens` when the last call was counted. */
  lastOutput: number;
  /** Identifies the last counted call, so a repeated payload is not charged again. */
  lastKey: string;
  /** The latest call's own numbers (no cumulative counter); absent in entries from older versions. */
  lastUsage?: string;
  updated: number;
}

export interface Usage {
  /** The latest call: `current_usage`. */
  input: number;
  cacheWrite: number;
  cacheRead: number;
  callOutput: number;
  /** Cumulative output for the conversation: `total_output_tokens`. */
  totalOutput: number;
}

/**
 * Adds the latest call to a conversation's running total. Output comes from the cumulative
 * counter, so calls between two renders are not lost; input only exists for the latest call,
 * so earlier calls that were never rendered are not counted. Returns `entry` itself when the
 * payload was already counted. A call is identified by its own numbers, never by the counter.
 */
export function advance(entry: Entry | null, usage: Usage, price: Price, now: number): Entry {
  const call = [usage.input, usage.callOutput, usage.cacheRead, usage.cacheWrite].join('|');
  const key = `${usage.totalOutput}|${call}`;
  if (entry && entry.lastKey === key) return entry;
  const last = entry?.lastOutput ?? 0;
  // The counter went down (history was compacted or reset) but the call is the one already
  // counted: only move the baseline, or that call would be charged twice. Entries written
  // before `lastUsage` existed carry the same identity inside `lastKey`.
  const lastCall = entry ? entry.lastUsage ?? entry.lastKey.slice(entry.lastKey.indexOf('|') + 1) : null;
  if (entry && lastCall === call) {
    // The same call reported again with a different counter: a lower one means a reset, a
    // higher one means output from elsewhere (e.g. a sub-agent). Its input was already charged.
    const extra = Math.max(0, usage.totalOutput - last);
    const total = entry.total + callCost(price, { input: 0, cacheWrite: 0, cacheRead: 0, output: extra });
    return { ...entry, total, lastOutput: usage.totalOutput, lastKey: key, lastUsage: call, updated: now };
  }
  // The cumulative counter covers calls that were never rendered, but never less than the
  // latest call produced: a smaller difference means the counter was reset in between.
  const output = Math.max(usage.totalOutput - last, usage.callOutput);
  const cost = callCost(price, { input: usage.input, cacheWrite: usage.cacheWrite, cacheRead: usage.cacheRead, output });
  return { total: (entry?.total ?? 0) + cost, lastOutput: usage.totalOutput, lastKey: key, lastUsage: call, updated: now };
}

export function formatCost(value: number): string {
  return `~$${value.toFixed(value < 0.1 ? 4 : 2)}`;
}

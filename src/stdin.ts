import type { AgyPayload } from './payload.js';

const NO_DATA_TIMEOUT_MS = 250;
const IDLE_TIMEOUT_MS = 250;
const TOTAL_TIMEOUT_MS = 2000;
const MAX_STDIN_BYTES = 256 * 1024;

type StdinStream = Pick<NodeJS.ReadStream, 'setEncoding' | 'on' | 'pause'> & { isTTY?: boolean };

export interface StdinLimits {
  /** Hard cap on the whole read, so a writer that trickles data forever cannot hang the status line. */
  totalMs?: number;
}

/**
 * The JSON object agy writes to stdin; null for a TTY, no input, oversized input, or
 * invalid JSON. Resolves as soon as the buffered text parses, once incomplete input goes idle,
 * or when the total time limit passes.
 */
export function readStdin(stream: StdinStream = process.stdin, limits: StdinLimits = {}): Promise<AgyPayload | null> {
  if (stream.isTTY) return Promise.resolve(null);

  return new Promise((resolve) => {
    let raw = '';
    let done = false;
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    const finish = (value: AgyPayload | null): void => {
      if (done) return;
      done = true;
      clearTimeout(noDataTimer);
      clearTimeout(idleTimer);
      clearTimeout(totalTimer);
      stream.pause();
      // A paused pipe still keeps the event loop alive until the writer closes it.
      (stream as { unref?: () => void }).unref?.();
      resolve(value);
    };
    const parse = (): AgyPayload | null => {
      try {
        const value: unknown = JSON.parse(raw);
        return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as AgyPayload : null;
      } catch {
        return null;
      }
    };
    const noDataTimer = setTimeout(() => {
      if (!raw) finish(null);
    }, NO_DATA_TIMEOUT_MS);

    const totalTimer = setTimeout(() => finish(parse()), limits.totalMs ?? TOTAL_TIMEOUT_MS);

    stream.setEncoding('utf8');
    stream.on('data', (chunk: string) => {
      raw += chunk;
      if (raw.length > MAX_STDIN_BYTES) {
        finish(null);
        return;
      }
      const parsed = parse();
      if (parsed) finish(parsed);
      else {
        clearTimeout(idleTimer);
        idleTimer = setTimeout(() => finish(parse()), IDLE_TIMEOUT_MS);
      }
    });
    stream.on('end', () => finish(parse()));
    stream.on('error', () => finish(null));
  });
}

import { sanitizeDisplayText } from './utils/sanitize.js';

// The JSON agy writes to a statusLine command's stdin. The shape is not documented, so every
// field is optional and read defensively; this follows what agy's statusline.sh reads.
export type AgyPayload = Record<string, unknown>;

export interface Vcs {
  type: string;
  branch: string;
  dirty: boolean;
}

export interface QuotaWindow {
  remainingFraction: number | null;
  resetInSeconds: number | null;
}

export interface Quota {
  p3Hour5: number | null;
  p3Weekly: number | null;
  geminiHour5: number | null;
  geminiWeekly: number | null;
  argon: number | null;
  windows?: {
    p3Hour5: QuotaWindow;
    p3Weekly: QuotaWindow;
    geminiHour5: QuotaWindow;
    geminiWeekly: QuotaWindow;
    argon: QuotaWindow;
  };
}

/** Everything the renderer needs, flat, typed, and safe to print. */
export interface View {
  cwd: string;
  sessionId: string;
  conversationId: string;
  transcriptPath: string;
  modelName: string;
  modelId: string;
  product: string;
  workspace: string;
  version: string;
  planTier: string;
  email: string;
  agentName: string;
  inTokens: number;
  curInTokens: number;
  cacheCreate: number;
  cacheRead: number;
  outTokens: number;
  curOutTokens: number;
  /** `current_usage` is present, i.e. at least one model call has finished. */
  hasUsage: boolean;
  /** Running cost estimate in USD; null until known. Set by the I/O layer, not by normalize. */
  cost: number | null;
  usedPct: number;
  remainingQuotaPct: number;
  quota: Quota;
  exceeds200k: boolean;
  state: string;
  vcs: Vcs;
  sandboxEnabled: boolean;
  subagents: number;
  artifacts: number;
  pendingInput: number;
  tasks: number;
  confirmationPending: boolean;
  cols: number;
  home: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const dig = (raw: unknown, ...keys: string[]): unknown => {
  let current = raw;
  for (const key of keys) {
    if (!isRecord(current)) return undefined;
    current = current[key];
  }
  return current;
};

// jq's `a // b`: the first value that is neither null nor false.
const first = (...values: unknown[]): unknown => values.find((value) => value !== undefined && value !== null && value !== false);

const text = (value: unknown): string => {
  if (typeof value === 'string') return sanitizeDisplayText(value);
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
};

const num = (value: unknown, fallback: number): number => {
  const parsed = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : fallback;
};

const nullableNum = (value: unknown): number | null => {
  const parsed = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : null;
};

const count = (explicit: unknown, list: unknown): number =>
  num(explicit, Array.isArray(list) ? list.length : 0);

export function normalize(raw: AgyPayload, env: NodeJS.ProcessEnv): View {
  const fraction = (key: string): number | null => nullableNum(dig(raw, 'quota', key, 'remaining_fraction'));
  const windowData = (key: string): QuotaWindow => ({
    remainingFraction: nullableNum(dig(raw, 'quota', key, 'remaining_fraction')),
    resetInSeconds: nullableNum(dig(raw, 'quota', key, 'reset_in_seconds')),
  });
  const argonKey = (['gemini-argon-wtu-weekly', 'argon-weekly', 'argon'] as const)
    .find((k) => dig(raw, 'quota', k, 'remaining_fraction') !== undefined) ?? 'argon';
  const width = num(raw.terminal_width, 80);

  return {
    cwd: text(raw.cwd),
    sessionId: text(raw.session_id),
    conversationId: text(raw.conversation_id),
    transcriptPath: text(raw.transcript_path),
    modelName: text(dig(raw, 'model', 'display_name')),
    modelId: text(dig(raw, 'model', 'id')),
    product: text(raw.product),
    workspace: text(dig(raw, 'workspace', 'current_dir')),
    version: text(raw.version),
    planTier: text(raw.plan_tier),
    email: text(raw.email),
    agentName: text(dig(raw, 'agent', 'name')),
    inTokens: num(dig(raw, 'context_window', 'total_input_tokens'), 0),
    curInTokens: num(dig(raw, 'context_window', 'current_usage', 'input_tokens'), 0),
    cacheCreate: num(dig(raw, 'context_window', 'current_usage', 'cache_creation_input_tokens'), 0),
    cacheRead: num(dig(raw, 'context_window', 'current_usage', 'cache_read_input_tokens'), 0),
    outTokens: num(dig(raw, 'context_window', 'total_output_tokens'), 0),
    curOutTokens: num(dig(raw, 'context_window', 'current_usage', 'output_tokens'), 0),
    hasUsage: isRecord(dig(raw, 'context_window', 'current_usage')),
    cost: null,
    usedPct: num(dig(raw, 'context_window', 'used_percentage'), 0),
    remainingQuotaPct: num(first(
      dig(raw, 'quota', 'remaining_percentage'),
      dig(raw, 'usage', 'remaining_percentage'),
      raw.remaining_quota_percentage,
    ), 100),
    quota: {
      p3Hour5: fraction('3p-5h'),
      p3Weekly: fraction('3p-weekly'),
      geminiHour5: fraction('gemini-5h'),
      geminiWeekly: fraction('gemini-weekly'),
      argon: nullableNum(first(
        dig(raw, 'quota', 'gemini-argon-wtu-weekly', 'remaining_fraction'),
        dig(raw, 'quota', 'argon-weekly', 'remaining_fraction'),
        dig(raw, 'quota', 'argon', 'remaining_fraction'),
      )),
      windows: {
        p3Hour5: windowData('3p-5h'),
        p3Weekly: windowData('3p-weekly'),
        geminiHour5: windowData('gemini-5h'),
        geminiWeekly: windowData('gemini-weekly'),
        argon: {
          remainingFraction: nullableNum(first(
            dig(raw, 'quota', 'gemini-argon-wtu-weekly', 'remaining_fraction'),
            dig(raw, 'quota', 'argon-weekly', 'remaining_fraction'),
            dig(raw, 'quota', 'argon', 'remaining_fraction'),
          )),
          resetInSeconds: nullableNum(first(
            dig(raw, 'quota', 'gemini-argon-wtu-weekly', 'reset_in_seconds'),
            dig(raw, 'quota', 'argon-weekly', 'reset_in_seconds'),
            dig(raw, 'quota', 'argon', 'reset_in_seconds'),
          )),
        },
      },
    },
    exceeds200k: raw.exceeds_200k_tokens === true,
    state: text(first(raw.agent_state)) || 'idle',
    vcs: {
      type: text(dig(raw, 'vcs', 'type')),
      branch: text(dig(raw, 'vcs', 'branch')),
      dirty: dig(raw, 'vcs', 'dirty') === true,
    },
    sandboxEnabled: dig(raw, 'sandbox', 'enabled') === true,
    subagents: count(raw.subagent_count, raw.subagents),
    artifacts: count(raw.artifact_count, raw.artifacts),
    pendingInput: num(raw.pending_input_count, 0),
    tasks: count(raw.task_count, raw.background_tasks),
    confirmationPending: raw.tool_confirmation_pending === true,
    cols: Math.floor(width) > 0 ? Math.floor(width) : 80,
    home: env.HOME ?? '',
  };
}

---
title: agy-statusline
date: 2026-11-08
tags: [project-agy-statusline, module-implementation, statusline, agy, cli, 2026-11-08]
status: draft
---

# agy-statusline

#project-agy-statusline #module-implementation #statusline #agy #cli #2026-11-08

A configurable status line for the Antigravity (`agy`) CLI. It keeps agy's look (`READY`, `git:main*`, `Context: ▰▱`, 5-bar quota line) and is built on the architecture of [cc-statusline](../cc-statusline): a typed stdin reader, a validated settings file, pure rendering, and tests that pin the output.

## Description

- Drop-in replacement for agy's bash `statusline.sh`. For the same payload and settings the output is byte-identical (a differential test covers items, colors, wrapping, quota bars and the git fallback), except for the differences listed below.
- Every item can be turned on or off, reordered and recolored from the command line.
- Untrusted text (cwd, branch, model, email, ids) is sanitized before it is printed.
- Runs on Node.js 18+. No runtime dependencies, and no `jq`.

### Known differences from `statusline.sh`

1. **Display width.** Line wrapping measures terminal cells, not characters, so wide glyphs (CJK, emoji such as the tool-use hammer) wrap correctly. Deliberate fix.
2. **Wrapping.** The default `wrap auto` packs lines to the terminal width; `wrap agy` restores the original layout (the parity tests run in this mode).
3. **Bad settings never break the line.** An invalid settings file falls back to the defaults (`list` shows the warnings) instead of printing an error and exiting. An empty `{}` file is read as the defaults too (with a warning), so it never draws a blank line.
4. **Unknown items are skipped.** An enabled key in `statusline_order` that is not an item is not drawn; the bash script drew it as a cyan `[name]`. `list` warns about it.
5. **`.x5` rounding.** The context percentage is rounded from the exact double. Bash's `printf` parses `99.95` as a long double and prints `99.9`; this tool prints `100.0`. Only values exactly on a `.x5` boundary differ.
6. **Wrap split without a model (`wrap agy`).** When the line wraps and there is no `model` item, the split is at half of the *drawn* items. The bash script counted empty ones (a missing `vcs`) too.
7. **Cache label.** The `cache` item reads `Cache:`; the bash script printed `cache:`. The parity tests map it back.

## Version

`0.1.0`

## Change List

- 0.1.0: first version. Estimated `cost` item with per-conversation ledger and `price` commands. Items, framed layout, quota bars, automatic wrapping like cc-statusline (`wrap auto|agy`), settings CLI (`list`, `on`, `off`, `toggle`, `color`, `order`, `wrap`, `reset`, `preview`, `colors`, `path`).

## Usage

```bash
agy-statusline list                 # every item: position, on/off, color
agy-statusline off cache sandbox    # turn items off
agy-statusline on email plan_tier   # turn items on
agy-statusline toggle tasks
agy-statusline color cwd CYAN       # a name from `colors`, or 0-255
agy-statusline order state model    # move these to the front
agy-statusline preview              # render a sample with the current settings
agy-statusline wrap auto            # wrap at every separator to fit the terminal (default)
agy-statusline wrap agy             # agy's original: one split before the model
agy-statusline price                # model prices used by the cost item
agy-statusline price set flash 0.75 0.75 0.075 3.75
agy-statusline reset
```

Run it as `node dist/index.js <command>` until you link the `agy-statusline` bin. Changes apply on agy's next render.

### Cost estimate

The `cost` item (off by default; `agy-statusline on cost`) shows a running estimate for the current conversation, e.g. `Cost: ~$0.0196`. agy reports tokens, not money, so the amount is computed from token counts and the prices you configure. It is an **estimate**, shown with a `~`.

#### Method

Each time agy finishes a model call, the status line sees a new payload. A payload that has not been counted yet adds this to the conversation's total:

```text
call cost = ( input       × price.input
            + cache_write × price.cache_write
            + cache_read  × price.cache_read
            + output      × price.output ) / 1,000,000
```

| Term | Taken from the payload | Why this field |
|---|---|---|
| `input` | `context_window.current_usage.input_tokens` | The prompt of the **latest** call (system prompt plus history). |
| `cache_write` | `current_usage.cache_creation_input_tokens` | Latest call. |
| `cache_read` | `current_usage.cache_read_input_tokens` | Latest call. |
| `output` | `context_window.total_output_tokens` minus the value at the last counted call | The cumulative counter, so output generated between two renders is not lost. If the counter goes down (history was reset), the latest call's `current_usage.output_tokens` is used instead. |

Fields that are **not** used: `context_window.total_input_tokens` is the size of the context (it equals `used_percentage` × the window size), not the input billed across calls.

Steps for each render:

1. Skip the estimate (show nothing) if there is no `conversation_id` yet, no `current_usage` yet (no call has finished), or no price row matches the model.
2. Pick the price: the first row whose `match` is part of the model name (`model.id`, else `display_name`), case-insensitive.
3. Identify the call by its own numbers: `input | call output | cache_read | cache_write`. If the payload is identical to the last counted one, do nothing: agy sends the same numbers again for its `working` and `idle` states. If only the output counter differs, the call was already charged; just the extra output (if the counter rose) is added, never its input again.
4. Otherwise add the call cost above to the total and save it, with the new output counter and call identity, to the conversation's ledger file.

The first time the status line sees a conversation (for example after `--continue`) it starts from zero: it counts all output so far (the counter is cumulative) but only the current call's input.

#### Worked example

Measured in a real agy 1.5.3 session on Gemini 3.8 Flash (prices 0.75 input, 3.75 output; no cache tokens were reported):

| Turn | Latest call input | Output counter | Output added | Call cost | Total shown |
|---|---|---|---|---|---|
| 1 | 12,440 | 66 | 66 | 12,440×0.75 + 66×3.75 = 9,577.5 µ$ | ~$0.0096 |
| 2 | 12,640 | 90 | 24 | 12,640×0.75 + 24×3.75 = 9,570 µ$ | ~$0.0191 |
| 3 | 12,733 | 111 | 21 | 12,733×0.75 + 21×3.75 = 9,628.5 µ$ | ~$0.0288 |

If the status line first sees this conversation at turn 3, it shows ~$0.0100 (12,733×0.75 + 111×3.75): the output of turns 1 and 2 is counted, their input is not.

#### Prices

USD per 1M tokens, in the order *input, cache write, cache read, output*. Built-in defaults:

| `match` | input | cache write | cache read | output | Source |
|---|---|---|---|---|---|
| `neon` | 3 | 3.75 | 0.15 | 15 | Google's published Gemini 4 Neon API price |
| `carbon` | 2 | 2 | 0.1 | 10 | Google's published Gemini 4 Carbon introductory API price |
| `argon` | 4 | 4 | 0.2 | 20 | Google's published Gemini 4 Argon standard API price |
| `hydrogen` | 1.5 | 1.5 | 0.075 | 7.5 | Google's published Gemini 4 Hydrogen API price |
| `flash` | 0.75 | 0.75 | 0.075 | 3.75 | given by the maintainer |
| `sonnet` | 2 | 2.5 | 0.2 | 10 | Anthropic's published Sonnet 5.5 API price; cache write is 1.25× input |
| `opus` | 4 | 5 | 0.2 | 20 | Anthropic's published Opus 5.5 API price; cache write is 1.25× input |

The `sonnet` and `opus` rows are a starting point: Claude models inside agy may be billed at different rates or be an older version (Opus 4.x is 5 / 25). Check them against your bill. Prices must be plain decimals (`0.075`, `.5`): an empty or non-numeric argument is rejected instead of becoming 0. If the stored price list cannot be read, `price set` and `price remove` refuse to run rather than replace it with the defaults; `price reset` replaces it. Manage prices with `agy-statusline price`, `price set <match> <input> <cache_write> <cache_read> <output>`, `price remove <match>` and `price reset`. They are stored in the settings file as `"pricing": {"models": [...]}`.

#### Ledger

One file per conversation: `~/.config/agy-statusline/cost/<conversation_id>.json` (override the directory with `AGY_STATUSLINE_STATE_DIR`). Separate files mean concurrent agy sessions never overwrite each other. The conversation id is used as a file name, so only `[A-Za-z0-9_-]` ids up to 100 characters are accepted. Writes are atomic, files untouched for 30 days are deleted, and nothing is written while the `cost` item is off.

#### Limits

- **Input can be undercounted.** agy reports input only for the latest call. When one turn makes several model calls (for example with tools) and the status line is not rendered after each of them, the input of the unrendered calls is missed. Output is exact. This has been reasoned from the payload, not measured with a tool-using turn.
- **A ledger that cannot be written** (read-only home, bad `AGY_STATUSLINE_STATE_DIR`) makes the cost item show nothing; without it the total would restart on every render.
- **Concurrent renders of one conversation** can lose an update: two renders that read the ledger at the same moment each add their own call, and the later write wins, so one call's input is missed. There is no lock; the error is at most one call's input and the estimate is approximate anyway.
- **After `/compact`** the output counter may restart. When the counter drops and the latest call's numbers are unchanged, the call is not charged again, and a call is always charged at least the output it produced itself; this is a guard written from the payload, not confirmed against a real `/compact`.
- **Cache discounts are not applied for Gemini.** agy reported `cache_read_input_tokens` and `cache_creation_input_tokens` as `0` for Gemini Flash over several turns, so every input token is priced at the full input rate. If Google discounts cached tokens without reporting them, the estimate is an upper bound.
- **Cache storage fees** (if any) and any other charges are not included. agy sends no cache expiry time, so there is no cache timer.
- **A model with no matching price row** shows no cost rather than a wrong one, and its output is not charged to a priced model used later in the same conversation.
- The estimate cannot be compared with a bill directly: agy subscriptions are quota-based, and the amounts are what the same tokens would cost at the configured per-token prices.

### Wrapping

- `auto` (default): like cc-statusline, the line is packed to the terminal width, breaking at ` | `. Lines are framed: `╭─` first, `├─` for every line in between, `╰─` last. Each framed line has the terminal width minus 3 cells for the prefix. The quota bars go on the last line(s); an item wider than a line is truncated with `...`. If everything fits on one line and there is no quota, no frame is drawn.
- `agy`: agy's original layout, one split before the model, no further wrapping.

The mode is stored as `"wrap": {"mode": "auto"}`.

`wrap agy` decides whether the line fits by its width alone, as the bash script does: the 3-cell `╭─ ` prefix is not counted, so a line within 3 cells of the terminal width can still wrap in the terminal when a quota line frames it. `wrap auto` reserves those 3 cells. With a terminal narrower than 4 cells nothing can fit and lines may overflow.

### Items

`state`, `cwd`, `vcs`, `tasks`, `subagents`, `version`, `model`, `context`, `artifacts`, `cache`, `cost`, `session_id`, `conversation_id`, `transcript_path`, `product`, `workspace`, `plan_tier`, `usage`, `quota_reset_time`, `email`, `agent`, `exceeds_200k_tokens`, `pending_input_count`, `tool_confirmation_pending`, `sandbox`.

- `context` and `usage` use threshold colors (green, yellow, red) and have no `color` setting.
- `quota_reset_time` appends countdown reset timers (e.g. `(4h)`, `(3D)`) to the quota bars when enabled. Defaults to on, default color `GRAY`.
- `vcs_dirty` is a color-only entry: the color of `vcs` when the working tree is dirty.
- `usage` is the quota line (`3p5h`, `3pwk`, `Argon`, `5h`, `wk`). It is always printed last, whatever its position.
- Colors: `RED GREEN YELLOW BLUE MAGENTA CYAN GRAY WHITE BOLD_GREEN BOLD_YELLOW BOLD_CYAN BOLD_MAGENTA`, or `0`-`255`.

### Settings file

The format is the one agy's `statusline_settings.json` already uses:

```json
{
  "statusline_order": ["state", "cwd", "vcs", "model", "context", "usage"],
  "state": { "enabled": true },
  "cwd": { "enabled": true, "color": "CYAN" },
  "vcs_dirty": { "color": "YELLOW" }
}
```

An item renders only when it is in `statusline_order` **and** has `"enabled": true`.

Duplicate entries in `statusline_order` are ignored. If the settings file exists but cannot be read (invalid JSON, not an object, or not a regular file such as a FIFO), the status line renders with the defaults, `list` shows the reason, and every editing command (`on`, `off`, `color`, `order`, `wrap`, `price set`, ...) refuses to run so your data is not overwritten. Fix the file, or run `agy-statusline reset` to replace it.

Read order: `$AGY_STATUSLINE_SETTINGS`, `~/.config/agy-statusline/settings.json` (or `$XDG_CONFIG_HOME/...`), then agy's older `~/.gemini/antigravity-cli/statusline_settings.json` and `~/.gemini/agy/cli/statusline_settings.json`.
Write target: `$AGY_STATUSLINE_SETTINGS` or the `~/.config` file, never the older files. Writes keep the permissions of the file they replace (a new file is `0600`), and a symlink, even one whose target does not exist yet, is followed rather than replaced. The first change you make copies the older settings into the new file. Writes are atomic: a randomly named temp file created exclusively, then a rename, so a file or symlink planted at a guessed name is never written through.

## Security notes

- Every string from the payload (cwd, branch, model, email, ids) and every name or path echoed by the CLI is stripped of terminal control sequences and bidi overrides before it is printed.
- The conversation id becomes a file name, so only `[A-Za-z0-9_-]` ids are accepted. Temp files are random and exclusive, files keep their permissions, and files that are not regular files (FIFOs) are never read.
- **Git.** With the `vcs` item on, the status line runs `git status` in the workspace directory (agy's payload carries no branch, so normally on every render). `core.fsmonitor` is disabled, but git can still run repository-configured `clean` / `smudge` filters (`filter.<name>.clean` plus a `.gitattributes` entry) when it compares files whose stat data is stale. This is the same exposure as a shell prompt that shows git status, and as the old bash script. If you open repositories you do not trust, turn it off: `agy-statusline off vcs`.

## Code Structure

```text
src/
  index.ts          Entry: render mode (stdin piped) or CLI (arguments). All I/O lives here.
  cli.ts            list / on / off / toggle / color / order / reset / preview / colors / path
  settings.ts       Item catalog, lenient parsing, mutations, path resolution, atomic save
  payload.ts        Raw agy JSON -> typed, sanitized View (same defaults as the old jq chain)
  cost.ts           Prices and the per-call cost arithmetic (pure)
  cost-store.ts     One ledger file per conversation: safe ids, atomic writes, pruning
  cost-gather.ts    Reads the ledger, advances it, returns the running total
  stdin.ts          Bounded stdin reader
  git.ts            Fallback branch/dirty lookup when the payload's vcs is incomplete
  render/
    index.ts        renderStatusline(view, settings): layout and wrapping, pure
    items.ts        One renderer per item, plus the quota line
    colors.ts       Color names -> SGR codes
    width.ts        Display-width measurement
  utils/            sanitize.ts, format.ts (printf-style rounding)
scripts/            clean-dist.mjs (build helper)
tests/              node --test against dist/; parity.test.js diffs against the bash script
```

## Workflow Diagram

```mermaid
flowchart LR
  agy[agy CLI] -- JSON on stdin --> I[dist/index.js]
  S[(settings.json)] --> I
  I --> P[payload.normalize]
  I -- vcs enabled and incomplete --> G[git status]
  P --> R[render/index.ts]
  G --> R
  R -- ANSI text --> agy
  U[agy-statusline CLI] -- atomic write --> S
```

## Installation Guide

```bash
git clone <repo> agy-statusline && cd agy-statusline
npm ci && npm run build && npm test
```

Point agy at it, either inside agy or in `~/.gemini/antigravity-cli/settings.json`:

```text
/statusline node /absolute/path/to/agy-statusline/dist/index.js
```

```json
"statusLine": { "type": "command", "command": "node /absolute/path/to/agy-statusline/dist/index.js", "enabled": true }
```

Optional: put the settings CLI on your `PATH` so you can type `agy-statusline list` instead of the full `node .../dist/index.js list`. `npm run build` marks `dist/index.js` executable, and the symlink keeps working across rebuilds:

```bash
ln -sfn "$PWD/dist/index.js" ~/.local/bin/agy-statusline   # ~/.local/bin must be on PATH
```

Optional: a `/agy-statusline` slash command inside agy (for example `/agy-statusline on cost`). It is a skill that runs the CLI for you, kept in this repo and linked into agy's skills directory:

```bash
ln -sfn "$PWD/skills/agy-statusline" ~/.gemini/skills/agy-statusline
```

Rollback: set `command` back to the previous script. Both can be installed side by side. `dist/` is gitignored, so run `npm run build` on every machine.

## Development

`npm test` builds and runs everything. `tests/parity.test.js` runs fixtures through the frozen `tests/fixtures/legacy-statusline.sh` (override with `AGY_BASH_STATUSLINE`) with an empty `HOME`, because that old script still launches a deprecated token monitor from `$HOME`; it is skipped when the script or `jq` is missing.

The payload shape is not documented by agy. `src/payload.ts` follows the fields the old `statusline.sh` read; add new fields there.

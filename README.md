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
3. **Bad settings never break the line.** An invalid settings file falls back to the defaults (`list` shows the warnings) instead of printing an error and exiting.
4. **Unknown items are skipped.** An enabled key in `statusline_order` that is not an item is not drawn; the bash script drew it as a cyan `[name]`. `list` warns about it.
5. **`.x5` rounding.** The context percentage is rounded from the exact double. Bash's `printf` parses `99.95` as a long double and prints `99.9`; this tool prints `100.0`. Only values exactly on a `.x5` boundary differ.
6. **Wrap split without a model (`wrap agy`).** When the line wraps and there is no `model` item, the split is at half of the *drawn* items. The bash script counted empty ones (a missing `vcs`) too.

## Version

`0.1.0`

## Change List

- 0.1.0: first version. Items, framed layout, quota bars, automatic wrapping like cc-statusline (`wrap auto|agy`), settings CLI (`list`, `on`, `off`, `toggle`, `color`, `order`, `wrap`, `reset`, `preview`, `colors`, `path`).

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
agy-statusline reset
```

Run it as `node dist/index.js <command>` until you link the `agy-statusline` bin. Changes apply on agy's next render.

### Wrapping

- `auto` (default): like cc-statusline, the line is packed to the terminal width, breaking at ` | `. Lines are framed: `╭─` first, `├─` for every line in between, `╰─` last. Each framed line has the terminal width minus 3 cells for the prefix. The quota bars go on the last line(s); an item wider than a line is truncated with `...`. If everything fits on one line and there is no quota, no frame is drawn.
- `agy`: agy's original layout, one split before the model, no further wrapping.

The mode is stored as `"wrap": {"mode": "auto"}`.

### Items

`state`, `cwd`, `vcs`, `tasks`, `subagents`, `version`, `model`, `context`, `artifacts`, `cache`, `session_id`, `conversation_id`, `transcript_path`, `product`, `workspace`, `plan_tier`, `usage`, `email`, `agent`, `exceeds_200k_tokens`, `pending_input_count`, `tool_confirmation_pending`, `sandbox`.

- `context` and `usage` use threshold colors (green, yellow, red) and have no `color` setting.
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

Read order: `$AGY_STATUSLINE_SETTINGS`, `~/.config/agy-statusline/settings.json` (or `$XDG_CONFIG_HOME/...`), then agy's older `~/.gemini/antigravity-cli/statusline_settings.json` and `~/.gemini/agy/cli/statusline_settings.json`.
Write target: `$AGY_STATUSLINE_SETTINGS` or the `~/.config` file, never the older files. The first change you make copies the older settings into the new file. Writes are atomic (temp file, then rename).

## Code Structure

```text
src/
  index.ts          Entry: render mode (stdin piped) or CLI (arguments). All I/O lives here.
  cli.ts            list / on / off / toggle / color / order / reset / preview / colors / path
  settings.ts       Item catalog, lenient parsing, mutations, path resolution, atomic save
  payload.ts        Raw agy JSON -> typed, sanitized View (same defaults as the old jq chain)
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

Rollback: set `command` back to the previous script. Both can be installed side by side. `dist/` is gitignored, so run `npm run build` on every machine.

## Development

`npm test` builds and runs everything. `tests/parity.test.js` runs fixtures through `~/projects/tmux-statusline/statusline.sh` (override with `AGY_BASH_STATUSLINE`) with an empty `HOME`, because that old script still launches a deprecated token monitor from `$HOME`; it is skipped when the script or `jq` is missing.

The payload shape is not documented by agy. `src/payload.ts` follows the fields the old `statusline.sh` read; add new fields there.

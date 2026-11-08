# CLAUDE.md

agy-statusline renders the status line for the Antigravity (`agy`) CLI. It is the cc-statusline architecture applied to agy's payload and look.

## Commands

```bash
npm ci
npm test            # builds dist/, then node --test (includes the bash parity test)
echo '{"cwd":"/tmp","agent_state":"idle"}' | node dist/index.js
node dist/index.js list
```

## Invariants

- `render/` is pure: no I/O, no clock. All I/O (stdin, settings, git) is in `index.ts`, `settings.ts`, `git.ts`.
- Text from the payload is untrusted terminal input: it goes through `sanitizeDisplayText` in `payload.ts` before it is printed.
- Output matches agy's `statusline.sh` byte for byte; `tests/parity.test.js` enforces it. A deliberate change needs a documented exception there.
- Settings keep the `statusline_order` + `{item: {enabled, color}}` format. Unknown keys are preserved on write; writes are atomic and never touch the legacy files.
- The cost ledger is the only state the tool writes; it is keyed by a validated conversation id and written atomically. Tests set `AGY_STATUSLINE_STATE_DIR`.
- Parity tests run with `wrap` set to `agy`; `auto` wrapping is a documented difference.
- Never run the old `statusline.sh` in a test with the real `HOME`: it launches a deprecated token monitor from `$HOME`.

---
name: agy-statusline
description: Configure the agy-statusline status line from inside agy. Turn items on or off, reorder, recolor, change wrapping, set model prices, or preview. Usage /agy-statusline <subcommand> [args].
disable-model-invocation: true
---

# agy-statusline

Run the `agy-statusline` settings CLI with the arguments the user typed after `/agy-statusline`, then show its output. This is a thin wrapper: do not edit any settings file by hand.

## Steps

1. Take the text after the skill name as the arguments. With no arguments, run `list`.
2. The first word must be one of: `list`, `on`, `off`, `toggle`, `color`, `order`, `wrap`, `price`, `reset`, `preview`, `colors`, `path`. If it is not, say so and show this list; run nothing.
3. Run it with the Bash tool, passing each argument as its own single-quoted word so nothing is interpreted by the shell:

   ```bash
   agy-statusline <subcommand> '<arg1>' '<arg2>' ...
   ```

   If `agy-statusline` is not on `PATH`, use `node ~/projects/agy-statusline/dist/index.js` in its place.
4. `reset` discards the user's settings. Ask for confirmation before running it.
5. Print the command's output as it is. If it prints a `usage:` line, show it and stop; do not guess missing arguments.
6. After a change (`on`, `off`, `toggle`, `color`, `order`, `wrap`, `price`, `reset`), say the status line picks it up on its next render, and offer `preview` to check how it looks.

## Subcommands

| Command | Effect |
|---|---|
| `list` | Every item: position, on/off, color |
| `on <item...>` / `off <item...>` / `toggle <item...>` | Turn items on or off |
| `color <item> <COLOR>` | A name from `colors`, or 0-255 |
| `order <item...>` | Move these items to the front |
| `wrap auto\|agy` | `auto` wraps at every separator to fit the width; `agy` splits once before the model |
| `price` | Show model prices; `price set <match> <input> <cache_write> <cache_read> <output>` (USD per million tokens), `price remove <match>`, `price reset` |
| `preview` | Render a sample with the current settings |
| `colors` / `path` | List color names / show the settings file paths |

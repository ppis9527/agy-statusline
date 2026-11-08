#!/usr/bin/env node
import os from 'node:os';
import { runCli } from './cli.js';
import { gatherCost } from './cost-gather.js';
import { resolveVcs } from './git.js';
import { normalize } from './payload.js';
import { renderStatusline } from './render/index.js';
import { enabledItems, loadSettings } from './settings.js';
import { readStdin } from './stdin.js';

async function render(): Promise<void> {
  const home = process.env.HOME ?? os.homedir();
  const { settings } = loadSettings(process.env, home);
  const view = normalize(await readStdin() ?? {}, process.env);
  const enabled = enabledItems(settings);
  if (enabled.includes('vcs')) view.vcs = await resolveVcs(view.vcs, view.cwd);
  if (enabled.includes('cost')) view.cost = gatherCost(view, settings, process.env, home, Date.now());
  process.stdout.write(renderStatusline(view, settings));
}

async function main(): Promise<void> {
  // agy (or `| head`) may close the pipe before we finish writing; that is not an error here.
  process.stdout.on('error', () => {});
  const args = process.argv.slice(2);
  if (args.length > 0 || process.stdin.isTTY) {
    process.exitCode = runCli(args, {
      env: process.env,
      home: process.env.HOME ?? os.homedir(),
      out: (text) => process.stdout.write(text),
      err: (text) => process.stderr.write(text),
      columns: process.stdout.columns || 120,
    });
    return;
  }
  await render();
}

main().catch((error: unknown) => {
  // A status line must never take the CLI down with it.
  if (process.argv.length > 2) process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = process.argv.length > 2 ? 1 : 0;
});

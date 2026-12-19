// Flag parsing shared by every command: node:util parseArgs with the options a command declares, plus --config.
import { parseArgs } from 'node:util';

/** @returns {{ flags: Record<string, any>, positionals: string[] }} */
export function parseFlags(argv, options) {
  const { values, positionals } = parseArgs({ args: argv, options: { config: { type: 'string' }, ...options }, allowPositionals: true, strict: true });
  return { flags: values, positionals };
}

export const toNumber = (value, fallback) => (value === undefined ? fallback : Number(value));

// Exit codes every command shares. 2 is "could not measure": CI and hooks warn and carry on instead of blocking.
export const EXIT = { ok: 0, failed: 1, notMeasured: 2 };

export const percent = (x) => `${(100 * x).toFixed(1)} %`;

// The MCP server under test, from the `server` block of harness.config.json, ready to spawn from any directory:
// arguments that name a file under the project root become absolute paths.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const absolutize = (root, arg) => (existsSync(resolve(root, arg)) ? resolve(root, arg) : arg);

export function serverSpec(config, env = {}) {
  const { command, args = [], env: baseEnv = {} } = config.server;
  const cmd = command === 'node' ? process.execPath : command;
  return { command: cmd, args: args.map((a) => absolutize(config.root, a)), env: { ...baseEnv, ...env }, cwd: config.root };
}

// The state file the server should read and write, passed in the env variable the config names.
export const stateEnv = (config, path) => (config.server.stateEnv && path ? { [config.server.stateEnv]: path } : {});

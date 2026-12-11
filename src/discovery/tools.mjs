// The tool list the discovery gate scores: a saved tools/list JSON file, or the live server from harness.config.json.
import { readFileSync } from 'node:fs';
import { withServer } from '../mcp/stdio-client.mjs';
import { serverSpec } from '../mcp/server-spec.mjs';

export async function loadTools(config, toolsFile) {
  const file = toolsFile ?? config.discovery.toolsFile;
  if (file) {
    const parsed = JSON.parse(readFileSync(config.at(file), 'utf8'));
    return Array.isArray(parsed) ? parsed : parsed.tools ?? parsed.result?.tools;
  }
  return withServer(serverSpec(config), (client) => client.listTools());
}

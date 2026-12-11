#!/usr/bin/env node
// A scripted stand-in for the `claude` CLI, so the scenario runner and the real discovery run are tested end to end
// (MCP config, logging proxy, server state across turns, result parsing) without an API key or a model.
//   --version                       prints a version
//   -p <prompt> --output-format json      runs the calls in FAKE_CLAUDE_SCRIPT whose "match" matches the prompt
//   -p <prompt> --output-format stream-json   answers each ToolSearch query with the tool-search model
import { readFileSync } from 'node:fs';
import { withServer, textOf } from '../../src/mcp/stdio-client.mjs';
import { createToolSearch } from '../../src/discovery/scorer.mjs';

const args = process.argv.slice(2);
const value = (flag) => args[args.indexOf(flag) + 1];

if (args.includes('--version')) { console.log('0.0.0 (fake)'); process.exit(0); }
if (process.env.FAKE_CLAUDE_FAIL) { console.error('authentication failed'); process.exit(1); }

const [serverName, server] = Object.entries(JSON.parse(readFileSync(value('--mcp-config'), 'utf8')).mcpServers)[0];
const prompt = value('-p');

async function scenarioTurn() {
  const script = JSON.parse(readFileSync(process.env.FAKE_CLAUDE_SCRIPT, 'utf8'));
  const step = script.find((s) => new RegExp(s.match, 'i').test(prompt)) ?? { calls: [], reply: 'I am not sure.' };
  const texts = await withServer(server, async (client) => {
    const out = [];
    for (const call of step.calls) out.push(textOf(await client.callTool(call.tool, call.args)));
    return out;
  });
  const session = args.includes('--resume') ? value('--resume') : 'fake-session';
  console.log(JSON.stringify({ result: step.reply ?? texts.join('\n'), session_id: session, total_cost_usd: 0.01, is_error: false }));
}

async function toolSearchRun() {
  const queries = prompt.slice(prompt.indexOf('): ') + 3).split(' | ');
  const search = createToolSearch(await withServer(server, (c) => c.listTools()), serverName);
  queries.forEach((query, i) => {
    const refs = search(query).slice(0, 5).map((r) => ({ type: 'tool_reference', tool_name: `mcp__${serverName}__${r.name}` }));
    console.log(JSON.stringify({ message: { content: [{ type: 'tool_use', id: `u${i}`, name: 'ToolSearch', input: { query } }] } }));
    console.log(JSON.stringify({ message: { content: [{ type: 'tool_result', tool_use_id: `u${i}`, content: refs }] } }));
  });
}

await (value('--output-format') === 'stream-json' ? toolSearchRun() : scenarioTurn());

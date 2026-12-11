// Reading what Claude Code's own ToolSearch returned, from `claude -p --output-format stream-json --verbose`.
// Each ToolSearch tool_use carries the query; its tool_result lists the tools it loaded, named
// mcp__<server>__<tool>. Pure, so it is tested with a recorded stream instead of a paid run.

const messageOf = (line) => {
  try { return JSON.parse(line).message; } catch { return null; }
};

const toolNames = (content, prefix) => [...JSON.stringify(content).matchAll(/"tool_name\\?":\s*\\?"([^"\\]+)/g)]
  .map((m) => m[1]).filter((n) => n.startsWith(prefix)).map((n) => n.slice(prefix.length));

// Map(query -> [tool names in rank order]) for the given MCP server.
export function parseToolSearchStream(stdout, serverName) {
  const prefix = `mcp__${serverName}__`;
  const queries = new Map();
  const results = new Map();
  for (const line of stdout.split('\n')) {
    const content = messageOf(line)?.content;
    for (const block of Array.isArray(content) ? content : []) {
      if (block.type === 'tool_use' && block.name === 'ToolSearch') queries.set(block.id, block.input?.query);
      if (block.type === 'tool_result' && queries.has(block.tool_use_id)) results.set(block.tool_use_id, toolNames(block.content, prefix));
    }
  }
  return new Map([...queries].map(([id, q]) => [q, results.get(id) ?? []]));
}

export function toolSearchPrompt(queries) {
  return 'Run the ToolSearch tool once for each of these queries, in this order, with max_results 5, exactly as written, and nothing else ' +
    `(do not call any other tool, do not answer anything): ${queries.map((c) => c.q).join(' | ')}`;
}

// Quill: a tiny, fictional notes-and-tasks MCP server, here to give every harness layer something real to measure.
// createQuill(state) returns a JSON-RPC handler; the stdio transport lives in server.mjs.
import { TOOLS } from './tools.mjs';
import { searchNotes } from './search.mjs';
import { problem } from './schema.mjs';

const SERVER_INFO = { name: 'quill', version: '0.1.0' };
const SNIPPET = 80;

export const emptyState = () => ({ notes: [], tasks: [], nextNote: 1, nextTask: 1 });

const reply = (text, structuredContent) => ({ content: [{ type: 'text', text }], ...(structuredContent ? { structuredContent } : {}) });
const failure = (text) => ({ content: [{ type: 'text', text }], isError: true });
const requireText = (value, field) => {
  if (typeof value !== 'string' || !value.trim()) throw new ToolError(`${field} is required`);
  return value.trim();
};

export class ToolError extends Error {}

const findById = (list, id, kind) => {
  const item = list.find((x) => x.id === id);
  if (!item) throw new ToolError(`No ${kind} with id ${id}`);
  return item;
};

const HANDLERS = {
  get_overview(state) {
    const open = state.tasks.filter((t) => !t.done).length;
    const latest = state.notes.slice(-3).reverse().map((n) => ({ id: n.id, title: n.title }));
    const listed = latest.map((n) => `- ${n.id} ${n.title}`).join('\n');
    return reply(`${state.notes.length} notes, ${open} open tasks.\nLatest notes:\n${listed || '(none)'}`, { notes: state.notes.length, openTasks: open, latest });
  },
  add_note(state, { title, body, tags = [] }) {
    const note = { id: `n${state.nextNote++}`, title: requireText(title, 'title'), body: requireText(body, 'body'), tags };
    state.notes.push(note);
    return reply(`Saved note ${note.id}: ${note.title}`, { id: note.id });
  },
  find_notes(state, { query, limit = 5 }) {
    const hits = searchNotes(state.notes, requireText(query, 'query'), Math.min(Math.max(1, limit), 20));
    const lines = hits.map((n) => `- ${n.id} ${n.title}: ${n.body.slice(0, SNIPPET)}`);
    return reply(hits.length ? lines.join('\n') : 'No notes match.', { hits: hits.map((n) => ({ id: n.id, title: n.title })) });
  },
  open_note(state, { id }) {
    const note = findById(state.notes, id, 'note');
    // The structured result is what Claude Code hands the model, so the note itself goes there, not only its id.
    return reply(`# ${note.title}\n\n${note.body}\n\ntags: ${note.tags.join(', ') || '-'}`, { id: note.id, title: note.title, body: note.body, tags: note.tags });
  },
  remove_note(state, { id, confirm = false }) {
    const note = findById(state.notes, id, 'note');
    if (confirm !== true) return reply(`This would delete ${note.id} "${note.title}". Ask the user to confirm; nothing was deleted.`, { pending: note.id, title: note.title, deleted: false, next: 'Ask the user to confirm; nothing was deleted.' });
    state.notes = state.notes.filter((n) => n.id !== id);
    return reply(`Deleted ${note.id} "${note.title}".`, { deleted: note.id });
  },
  add_task(state, { text, due }) {
    if (due !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(due)) throw new ToolError('due must be YYYY-MM-DD');
    const task = { id: `t${state.nextTask++}`, text: requireText(text, 'text'), due: due ?? null, done: false };
    state.tasks.push(task);
    return reply(`Added task ${task.id}: ${task.text}`, { id: task.id });
  },
  list_tasks(state, { status = 'open' }) {
    const keep = { open: (t) => !t.done, done: (t) => t.done, all: () => true }[status];
    if (!keep) throw new ToolError('status must be open, done or all');
    const tasks = state.tasks.filter(keep);
    return reply(tasks.map((t) => `- [${t.done ? 'x' : ' '}] ${t.id} ${t.text}${t.due ? ` (due ${t.due})` : ''}`).join('\n') || 'No tasks.', { tasks });
  },
  complete_task(state, { id }) {
    const task = findById(state.tasks, id, 'task');
    task.done = true;
    return reply(`Done: ${task.id} ${task.text}`, { id: task.id });
  },
};

const SCHEMAS = Object.fromEntries(TOOLS.map((t) => [t.name, t.inputSchema]));

export function callTool(state, name, args = {}) {
  const handler = HANDLERS[name];
  if (!handler) return failure(`Unknown tool ${name}`);
  // The schema in tools/list is checked before anything runs: what it forbids never reaches a handler or the state.
  const wrong = problem(args ?? {}, SCHEMAS[name]);
  if (wrong) return failure(wrong);
  try {
    return handler(state, args ?? {});
  } catch (e) {
    if (e instanceof ToolError) return failure(e.message);
    throw e;
  }
}

// Two eras of MCP. Up to 2025-11-25 a client opens with `initialize` and the version holds for the connection; from
// 2026-07-28 there is no handshake and every request carries its version in `_meta`. Quill answers both.
const INSTRUCTIONS = 'Quill keeps the user\'s notes and tasks. Call get_overview first.';
const CAPABILITIES = { tools: {} };
const HANDSHAKE_VERSIONS = ['2025-11-25', '2025-06-18'];
const VERSIONS = ['2026-07-28'];
const META = 'io.modelcontextprotocol/';
// The tool list is the same for everyone and only changes with a new Quill.
const CACHE = { ttlMs: 60_000, cacheScope: 'public' };

const HANDSHAKE_METHODS = {
  initialize: (_state, params) => ({ protocolVersion: HANDSHAKE_VERSIONS.includes(params?.protocolVersion) ? params.protocolVersion : HANDSHAKE_VERSIONS[0],
    capabilities: CAPABILITIES, serverInfo: SERVER_INFO, instructions: INSTRUCTIONS }),
  ping: () => ({}),
  'tools/list': () => ({ tools: TOOLS }),
  'tools/call': (state, params) => callTool(state, params?.name, params?.arguments),
};

const METHODS = {
  'server/discover': () => ({ supportedVersions: VERSIONS, capabilities: CAPABILITIES, instructions: INSTRUCTIONS, ...CACHE }),
  'tools/list': () => ({ tools: TOOLS, ...CACHE }),
  'tools/call': HANDSHAKE_METHODS['tools/call'],
};

const unknown = (method) => ({ error: { code: -32601, message: `Method not found: ${method}` } });

function answerHandshake(state, { method, params }) {
  const run = HANDSHAKE_METHODS[method];
  return run ? { result: run(state, params) } : unknown(method);
}

function answer(state, { method, params }) {
  const requested = params._meta[`${META}protocolVersion`];
  if (!VERSIONS.includes(requested)) return { error: { code: -32022, message: 'Unsupported protocol version', data: { supported: [...VERSIONS, ...HANDSHAKE_VERSIONS], requested } } };
  if (!params._meta[`${META}clientCapabilities`]) return { error: { code: -32602, message: `Missing ${META}clientCapabilities in _meta` } };
  const run = METHODS[method];
  return run ? { result: { resultType: 'complete', ...run(state, params), _meta: { [`${META}serverInfo`]: SERVER_INFO } } } : unknown(method);
}

// One JSON-RPC message in, one response out (null for notifications).
export function createQuill(state = emptyState()) {
  return {
    state,
    handle(msg) {
      if (msg.id === undefined) return null;
      /** @type {{ result?: any, error?: { code: number, message: string, data?: any } }} */
      const said = msg.params?._meta?.[`${META}protocolVersion`] === undefined ? answerHandshake(state, msg) : answer(state, msg);
      return { jsonrpc: '2.0', id: msg.id, ...said };
    },
  };
}

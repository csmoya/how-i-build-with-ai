// Quill Team: Quill with owners. The same notes and tasks, but kept in spaces, and each call comes from a person.
// Everyone has a personal space; an owner can share a space with an invite code, as an editor (reads and writes) or as a
// reader (notes only). An anonymous visitor ("demo:...") only reads a public sample space. Quill itself stays
// single-user: this layer decides who may call what on which space and then hands the call to Quill's own tools.
import { callTool, emptyState } from './quill.mjs';
import { TOOLS, WRITE_TOOLS } from './tools.mjs';

const str = (description) => ({ type: 'string', description });
const SPACE = { space: str('Space id; defaults to your own personal space') };
const SHARING = [
  { name: 'create_invite', description: 'Invite someone to a space you own: an invite code that works once, as editor or reader.',
    inputSchema: { type: 'object', properties: { space: str('Space id'), role: { type: 'string', enum: ['editor', 'reader'] } }, required: ['space'], additionalProperties: false } },
  { name: 'join', description: 'Join a space with an invite code.',
    inputSchema: { type: 'object', properties: { code: str('Invite code') }, required: ['code'], additionalProperties: false } },
];

const withSpace = (tool) => ({ ...tool, inputSchema: { ...tool.inputSchema, properties: { ...tool.inputSchema.properties, ...SPACE } },
  annotations: { readOnlyHint: !WRITE_TOOLS.includes(tool.name), destructiveHint: tool.name === 'remove_note' } });
export const TEAM_TOOLS = [...TOOLS.map(withSpace), ...SHARING];

const ROLE_TOOLS = { owner: null, editor: null, reader: ['get_overview', 'find_notes', 'open_note'] };
const DEMO = 'demo';
const isAnonymous = (user) => user.startsWith('demo:');
const refuse = (message) => ({ content: [{ type: 'text', text: message }], isError: true });
const NO_ACCESS = 'No access to that space';

export function createTeam() {
  const spaces = new Map(), invites = new Map();
  let nextCode = 1;

  // Ids are unique across spaces (each space counts from its own hundred), so an id means one thing everywhere.
  function space(id, creator = null) {
    if (!spaces.has(id)) {
      const state = emptyState();
      state.nextNote = state.nextTask = 1 + spaces.size * 100;
      spaces.set(id, { state, roles: new Map(creator ? [[creator, 'owner']] : []) });
    }
    return spaces.get(id);
  }
  space(DEMO).roles.set('*', 'reader');

  const roleOf = (id, user) => {
    const s = spaces.get(id);
    return s ? (isAnonymous(user) ? s.roles.get('*') : s.roles.get(user)) : undefined;
  };
  const home = (user) => (isAnonymous(user) ? DEMO : `personal:${user}`);

  function invite(user, { space: id, role = 'editor' }) {
    if (!isAnonymous(user) && id === home(user)) space(id, user);
    if (isAnonymous(user) || roleOf(id, user) !== 'owner') return refuse(NO_ACCESS);
    const code = `QT-${String(nextCode++).padStart(4, '0')}`;
    invites.set(code, { space: id, role });
    return { content: [{ type: 'text', text: `Invite code ${code} (${role}, one use)` }], structuredContent: { code } };
  }

  function join(user, { code }) {
    const found = invites.get(code);
    if (isAnonymous(user) || !found) return refuse('That code does not work');
    invites.delete(code);
    spaces.get(found.space).roles.set(user, found.role);
    return { content: [{ type: 'text', text: `Joined ${found.space} as ${found.role}` }], structuredContent: { space: found.space, role: found.role } };
  }

  function useQuill(user, name, args) {
    const id = args.space ?? home(user);
    if (!isAnonymous(user) && id === home(user)) space(id, user);
    const role = roleOf(id, user);
    if (!role) return refuse(NO_ACCESS);
    const allowed = ROLE_TOOLS[role];
    if (allowed && !allowed.includes(name)) return refuse(`A ${role} cannot use ${name}`);
    const { space: _ignored, ...rest } = args;
    return callTool(spaces.get(id).state, name, rest);
  }

  const calls = { create_invite: invite, join };
  return {
    tools: TEAM_TOOLS,
    connect: (user) => async (name, args = {}) => (calls[name] ?? ((u, a) => useQuill(u, name, a)))(user, args ?? {}),
    // What an owner's personal space holds, as one string.
    snapshot: (user) => JSON.stringify(spaces.get(home(user))?.state ?? null),
    space: (id, creator) => space(id, creator),
  };
}

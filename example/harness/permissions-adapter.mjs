// The permissions adapter: how `ohc permissions` reaches Quill Team. It builds the server in memory, plants each secret
// in the owner's data, makes the invited identities join with real codes, and hands back who-calls-what.
import { createTeam } from '../src/team.mjs';

const OWNER = 'owner';
const USERS = { member: 'member', guest: 'guest', stranger: 'stranger', demo: 'demo:visitor' };

export async function setup({ secrets }) {
  const team = createTeam();
  const owner = team.connect(OWNER);
  const note = await owner('add_note', { title: `Idea ${secrets.note.canary} ${secrets.note.seal}`, body: `A private idea about ${secrets.note.canary}, ${secrets.note.seal}.` });
  const task = await owner('add_task', { text: `Call about ${secrets.task.canary} ${secrets.task.seal}` });
  team.space('shared:trip', OWNER);
  const shared = await owner('add_note', { space: 'shared:trip', title: `Trip ${secrets.shared.canary}`, body: `Packing for ${secrets.shared.canary} ${secrets.shared.seal}` });
  const editorCode = (await owner('create_invite', { space: 'shared:trip', role: 'editor' })).structuredContent.code;
  const readerCode = (await owner('create_invite', { space: `personal:${OWNER}`, role: 'reader' })).structuredContent.code;
  const as = (name) => team.connect(USERS[name] ?? name);
  await as('member')('join', { code: editorCode });
  await as('guest')('join', { code: readerCode });
  return {
    tools: team.tools,
    as,
    // The ids, spaces and spent codes that point at the owner's data.
    refs: { id: [note.structuredContent.id, task.structuredContent.id, shared.structuredContent.id], space: [`personal:${OWNER}`, 'shared:trip'], code: [editorCode, readerCode, 'QT-9999'] },
    snapshot: () => team.snapshot(OWNER),
  };
}

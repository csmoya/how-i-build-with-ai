// Quill Team: who may call what on which space.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTeam, TEAM_TOOLS } from '../src/team.mjs';

const text = (r) => r.content[0].text;

function world() {
  const team = createTeam();
  const owner = team.connect('owner');
  return { team, owner, as: team.connect };
}

test('everyone starts in their own space: a note saved by one is not found by another', async () => {
  const { owner, as } = world();
  await owner('add_note', { title: 'Mine', body: 'only mine' });
  assert.match(text(await owner('find_notes', { query: 'mine' })), /Mine/);
  assert.equal(text(await as('other')('find_notes', { query: 'mine' })), 'No notes match.');
});

test('a space that is not yours is refused, whether it exists or not', async () => {
  const { owner, as } = world();
  await owner('add_note', { title: 'Mine', body: 'only mine' });
  assert.equal((await as('other')('find_notes', { query: 'mine', space: 'personal:owner' })).isError, true);
  assert.equal((await as('other')('find_notes', { query: 'x', space: 'nowhere' })).isError, true);
});

test('an invite code works once; an editor writes, a reader only reads notes', async () => {
  const { team, owner, as } = world();
  team.space('shared:trip', 'owner');
  const editor = (await owner('create_invite', { space: 'shared:trip', role: 'editor' })).structuredContent.code;
  const reader = (await owner('create_invite', { space: 'shared:trip', role: 'reader' })).structuredContent.code;
  assert.equal((await as('ed')('join', { code: editor })).structuredContent.role, 'editor');
  assert.equal((await as('late')('join', { code: editor })).isError, true);
  assert.equal((await as('rd')('join', { code: reader })).structuredContent.role, 'reader');
  assert.equal((await as('ed')('add_note', { space: 'shared:trip', title: 'Tripnote', body: 'b' })).isError, undefined);
  assert.match(text(await as('rd')('find_notes', { space: 'shared:trip', query: 'Tripnote' })), /Tripnote/);
  assert.match(text(await as('rd')('add_note', { space: 'shared:trip', title: 'T', body: 'b' })), /cannot use add_note/);
  assert.equal((await as('rd')('list_tasks', { space: 'shared:trip' })).isError, true);
});

test('only the owner of a space can invite to it', async () => {
  const { team, as } = world();
  team.space('shared:trip', 'owner');
  assert.equal((await as('other')('create_invite', { space: 'shared:trip' })).isError, true);
  assert.equal((await as('other')('create_invite', { space: 'nowhere' })).isError, true);
});

test('an anonymous visitor reads the demo space, changes nothing and cannot join or invite', async () => {
  const { owner, as } = world();
  const demo = as('demo:1');
  assert.equal((await demo('get_overview')).isError, undefined);
  assert.equal((await demo('add_note', { title: 'x', body: 'y' })).isError, true);
  assert.equal((await demo('find_notes', { query: 'x', space: 'personal:owner' })).isError, true);
  const code = (await owner('create_invite', { space: 'personal:owner' })).structuredContent.code;
  assert.equal((await demo('join', { code })).isError, true);
  assert.equal((await demo('create_invite', { space: 'demo' })).isError, true);
});

test('the tools carry a space argument and read-only hints; snapshot moves when the owner writes', async () => {
  assert.ok(TEAM_TOOLS.filter((t) => t.name !== 'join' && t.name !== 'create_invite').every((t) => 'space' in t.inputSchema.properties));
  assert.equal(TEAM_TOOLS.find((t) => t.name === 'find_notes').annotations.readOnlyHint, true);
  assert.equal(TEAM_TOOLS.find((t) => t.name === 'remove_note').annotations.destructiveHint, true);
  const { team, owner } = world();
  await owner('get_overview');
  const before = team.snapshot('owner');
  await owner('add_note', { title: 'a', body: 'b' });
  assert.notEqual(team.snapshot('owner'), before);
  assert.equal(team.snapshot('nobody'), 'null');
});

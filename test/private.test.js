// `ohc private`: the terms of a local list that Git ignores never reach a push. Each test is one way a private name
// could leave: a file, a file name, a commit message, a line added and removed again before the push.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sink, tempProject } from './helpers.mjs';
import { run } from '../src/commands/private.mjs';

const git = (cwd, ...args) => {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
const TERMS = '# names that stay on this machine\nAcmeCorp\n\nAna\nPérez\n';

// A repository with a list of terms Git ignores, and one commit.
function repo(files = {}, terms = TERMS) {
  const { root, config } = tempProject({ '.gitignore': '.private-terms\n', 'readme.md': 'A notebook.\n', ...files });
  if (terms !== null) writeFileSync(join(root, '.private-terms'), terms);
  git(root, 'init', '-q', '-b', 'main'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'base');
  return { root, config };
}
async function ohc(config) {
  const s = sink();
  const code = await run([], { config, out: s.out });
  return { code, text: s.text() };
}
const commit = (root, file, text, message = `edit ${file}`) => { writeFileSync(join(root, file), text); git(root, 'add', '-A'); git(root, 'commit', '-qm', message); };

test('nothing private: exit 0, and it says what it read', async () => {
  const r = await ohc(repo().config);
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /^Private · 3 terms · 3 files · 1 commit not pushed · nothing found$/m);
});

test('a term in a file, in any case, is named by file, line and its line in the list, never by itself', async () => {
  const r = await ohc(repo({ 'notes.md': 'one\nwe met acmecorp today\n', 'b.md': 'from PÉREZ\n' }).config);
  assert.equal(r.code, 1);
  assert.match(r.text, /^PRIVATE  notes\.md:2 · line 2 of \.private-terms$/m);
  assert.match(r.text, /^PRIVATE  b\.md:1 · line 5 of \.private-terms$/m);
  assert.match(r.text, /Take each one out before pushing/);
  assert.doesNotMatch(r.text, /acme|pérez|we met/i);
});

test('a short term counts only as a whole word; a long one inside any word', async () => {
  const clean = await ohc(repo({ 'a.md': 'banana and Anaïs and Anabel\n' }).config);
  assert.equal(clean.code, 0, clean.text);
  const r = await ohc(repo({ 'a.md': 'ask ana.\n', 'b.md': 'the-AcmeCorpTeam\n' }).config);
  assert.match(r.text, /PRIVATE  a\.md:1 · line 4/);
  assert.match(r.text, /PRIVATE  b\.md:1 · line 2/);
});

test('a term in the name of a file is found, with its content', async () => {
  const r = await ohc(repo({ 'docs/acmecorp-plan.md': 'nothing here\n' }).config);
  assert.equal(r.code, 1);
  assert.match(r.text, /^PRIVATE  docs\/acmecorp-plan\.md \(its name\) · line 2/m);
});

test('a commit not pushed yet carries its message and every line it added, even one removed later', async () => {
  const { root, config } = repo();
  commit(root, 'a.md', 'call Ana\n', 'note');
  commit(root, 'a.md', 'call her\n', 'for AcmeCorp');
  const r = await ohc(config);
  assert.equal(r.code, 1);
  const shas = git(root, 'rev-list', '--abbrev-commit', '-n', '2', 'HEAD').split('\n');
  assert.match(r.text, new RegExp(`^PRIVATE  commit ${shas[1]} adds to a\\.md · line 4`, 'm'));
  assert.match(r.text, new RegExp(`^PRIVATE  commit ${shas[0]} message · line 2`, 'm'));
  assert.doesNotMatch(r.text, /PRIVATE  a\.md:/);
});

test('history already on the remote is not read again; what is not pushed yet is', async () => {
  const { root, config } = repo();
  commit(root, 'a.md', 'call Ana\n');
  commit(root, 'a.md', 'call her\n');
  const far = join(realpathSync(mkdtempSync(join(tmpdir(), 'ohc-private-'))), 'far.git');
  git(root, 'init', '-q', '--bare', '-b', 'main', far);
  git(root, 'remote', 'add', 'origin', far);
  git(root, 'push', '-q', 'origin', 'main');
  assert.equal((await ohc(config)).code, 0);
  commit(root, 'b.md', 'hello Ana\n');
  commit(root, 'b.md', 'hello\n');
  const r = await ohc(config);
  assert.equal(r.code, 1);
  assert.match(r.text, /2 commits not pushed · 1 found/);
});

test('a binary file is read by its name only', async () => {
  const r = await ohc(repo({ 'logo.png': 'PNG\0AcmeCorp' }).config);
  assert.equal(r.code, 0, r.text);
});

test('the list itself must stay out of Git', async () => {
  const tracked = repo({ '.gitignore': '' });
  const r = await ohc(tracked.config);
  assert.equal(r.code, 1);
  assert.match(r.text, /^PRIVATE  \.private-terms is in Git, so every term in it would be published · git rm --cached \.private-terms and add it to \.gitignore$/m);
  const { root, config } = repo({ '.gitignore': '' }, null);
  writeFileSync(join(root, '.private-terms'), TERMS);
  const loose = await ohc(config);
  assert.equal(loose.code, 1);
  assert.match(loose.text, /^PRIVATE  \.private-terms is not ignored by Git, so one git add -A publishes it · add it to \.gitignore$/m);
});

test('no list, an empty one or a term too short to mean anything: it could not measure, and says why', async () => {
  const none = await ohc(repo({}, null).config);
  assert.equal(none.code, 2);
  assert.match(none.text, /no list of private terms at \.private-terms: one per line, # for comments, kept out of Git/);
  const empty = await ohc(repo({}, '# nothing yet\n\n').config);
  assert.equal(empty.code, 2);
  assert.match(empty.text, /\.private-terms lists no terms/);
  const short = await ohc(repo({}, 'AcmeCorp\nAl\n').config);
  assert.equal(short.code, 2);
  assert.match(short.text, /line 2 of \.private-terms has fewer than 3 characters/);
  const outside = tempProject({ '.private-terms': TERMS });
  assert.equal((await ohc(outside.config)).code, 2);
});

test('the list may live anywhere the config says', async () => {
  const { root } = repo({ '.gitignore': 'secret/\n' }, null);
  writeFileSync(join(root, 'harness.config.json'), JSON.stringify({ private: { terms: 'secret/terms.txt' } }));
  spawnSync('mkdir', [join(root, 'secret')]);
  writeFileSync(join(root, 'secret/terms.txt'), 'AcmeCorp\n');
  commit(root, 'a.md', 'AcmeCorp\n');
  const { loadConfig } = await import('../src/config.mjs');
  const r = await ohc(loadConfig({ cwd: root }));
  assert.equal(r.code, 1);
  assert.match(r.text, /line 1 of secret\/terms\.txt/);
});

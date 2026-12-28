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
  assert.match(r.text, /^PRIVATE  docs\/\*\*\*-plan\.md \(its name\) · line 2/m);
  assert.doesNotMatch(r.text, /acme/i);
});

test('a commit not pushed yet carries its message and every line it added, even one removed later', async () => {
  const { root, config } = repo();
  commit(root, 'a.md', 'call Ana\n', 'note');
  commit(root, 'a.md', 'call her\n', 'for AcmeCorp');
  const r = await ohc(config);
  assert.equal(r.code, 1);
  const shas = git(root, 'rev-list', '--abbrev-commit', '-n', '2', 'HEAD').split('\n');
  assert.match(r.text, /^PRIVATE  a\.md, a version not pushed yet:1 · line 4/m);
  assert.match(r.text, new RegExp(`^PRIVATE  commit ${shas[0]} · line 2`, 'm'));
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
  assert.match(r.text, /^PRIVATE  b\.md, a version not pushed yet:1 · line 4/m);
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

// Each way below let a term out in the first version, found by a review with a fresh context.
async function leaks(setup, ...argv) {
  const { root, config } = repo();
  const far = join(realpathSync(mkdtempSync(join(tmpdir(), 'ohc-private-'))), 'far.git');
  git(root, 'init', '-q', '--bare', '-b', 'main', far); git(root, 'remote', 'add', 'origin', far); git(root, 'push', '-q', 'origin', 'main');
  const args = (await setup(root)) ?? argv;
  const s = sink();
  const code = await run(args, { config, out: s.out });
  return { code, text: s.text() };
}
const found = (r, label) => { assert.equal(r.code, 1, `${label}: ${r.text}`); assert.doesNotMatch(r.text, /acme|p[eé]rez/i, label); };

test('a file renamed or deleted before the push still sends its old name', async () => {
  found(await leaks((root) => { commit(root, 'acmecorp.md', 'x\n'); git(root, 'mv', 'acmecorp.md', 'other.md'); git(root, 'commit', '-qm', 'mv'); }), 'renamed');
  found(await leaks((root) => { commit(root, 'acmecorp.md', 'x\n'); git(root, 'rm', '-q', 'acmecorp.md'); git(root, 'commit', '-qm', 'rm'); }), 'deleted');
});

test('a name not on the remote is read from its folder, even when the content under it is already there', async () => {
  found(await leaks((root) => { git(root, 'switch', '-q', '-c', 'f'); spawnSync('cp', ['readme.md', 'acmecorp.md'], { cwd: root }); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'c'); const sha = git(root, 'rev-parse', 'HEAD'); git(root, 'switch', '-q', 'main'); return ['--remote', 'origin', sha]; }), 'content on the remote, new name');
  found(await leaks((root) => { commit(root, 'acmecorp.md', 'uniq789\n'); git(root, 'mv', 'acmecorp.md', 'z.md'); git(root, 'commit', '-qm', 'mv'); }), 'renamed, same content');
  found(await leaks((root) => { spawnSync('mkdir', [join(root, 'acmecorp')]); commit(root, 'acmecorp/x.md', 'y\n'); git(root, 'mv', 'acmecorp', 'renamed'); git(root, 'commit', '-qm', 'mv'); }), 'folder renamed');
  const r = await leaks((root) => { spawnSync('mkdir', [join(root, 'docs')]); spawnSync('cp', ['readme.md', 'docs/acmecorp-plan.md'], { cwd: root }); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'c'); git(root, 'rm', '-q', 'docs/acmecorp-plan.md'); git(root, 'commit', '-qm', 'rm'); });
  assert.match(r.text, /^PRIVATE  docs\/\*\*\*-plan\.md \(a name not pushed yet\) · line 2/m);
});

test('a version of a file is read whole: a line that starts with ++, a file Git treats as binary, a merge that resolves a conflict', async () => {
  found(await leaks((root) => { commit(root, 'a.md', '++ AcmeCorp secret\n'); commit(root, 'a.md', 'clean\n'); }), '++ line');
  found(await leaks((root) => { commit(root, '.gitattributes', '*.lock -diff\n'); commit(root, 'a.lock', 'AcmeCorp\n'); commit(root, 'a.lock', 'clean\n'); }), '-diff');
  found(await leaks((root) => {
    git(root, 'switch', '-q', '-c', 'side'); commit(root, 'm.md', 'side\n');
    git(root, 'switch', '-q', 'main'); commit(root, 'm.md', 'main\n');
    spawnSync('git', ['merge', '-q', 'side'], { cwd: root });
    writeFileSync(join(root, 'm.md'), 'resolved for AcmeCorp\n'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'merge');
    commit(root, 'm.md', 'clean\n');
  }), 'merge');
});

test('text in UTF-16 is read, and accents or the way they are encoded do not hide a term', async () => {
  found(await leaks((root) => { writeFileSync(join(root, 'u.txt'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('for AcmeCorp\n', 'utf16le')])); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'u'); }), 'utf-16');
  found(await leaks((root) => commit(root, 'n.md', 'Pe\u0301rez\n')), 'NFD text, NFC term');
  found(await leaks((root) => commit(root, 'n.md', 'perez\n')), 'without the accent');
  const { config } = repo({ 'a.md': 'Ana\u0301lisis and Anaïs\n' }, 'Pe\u0301rez\nAna\n');
  const r = await ohc(config);
  assert.equal(r.code, 0, r.text);
  assert.equal((await ohc(repo({ 'a.md': 'Señor Pérez\n' }, 'Pe\u0301rez\n').config)).code, 1);
});

test('who wrote a commit and an annotated tag go out with the push', async () => {
  found(await leaks((root) => { writeFileSync(join(root, 'a.md'), 'x\n'); git(root, 'add', '-A'); spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=carlos@acmecorp.com', 'commit', '-qm', 'x'], { cwd: root }); }), 'author');
  found(await leaks((root) => { git(root, 'tag', '-a', 'v1', '-m', 'release for AcmeCorp'); return ['--remote', 'origin', git(root, 'rev-parse', 'v1')]; }), 'tag');
  const tag = await leaks((root) => { git(root, 'tag', '-a', 'v2', '-m', 'for AcmeCorp'); return ['--remote', 'origin', git(root, 'rev-parse', 'v2')]; });
  assert.match(tag.text, /^PRIVATE  tag [0-9a-f]{7} · line 2/m);
});

test('a push names what it sends: another branch, another remote', async () => {
  found(await leaks((root) => { git(root, 'switch', '-q', '-c', 'feat'); commit(root, 'a.md', 'AcmeCorp\n'); const sha = git(root, 'rev-parse', 'HEAD'); git(root, 'switch', '-q', 'main'); return ['--remote', 'origin', sha]; }), 'other branch');
  found(await leaks((root) => {
    const pub = join(realpathSync(mkdtempSync(join(tmpdir(), 'ohc-private-'))), 'pub.git');
    git(root, 'init', '-q', '--bare', '-b', 'main', pub); git(root, 'remote', 'add', 'public', pub); git(root, 'push', '-q', 'public', 'main');
    commit(root, 'a.md', 'AcmeCorp plan\n'); commit(root, 'a.md', 'plan\n'); git(root, 'push', '-q', 'origin', 'main');
    return ['--remote', 'public', git(root, 'rev-parse', 'HEAD')];
  }), 'other remote');
});

test('what cannot be read is not a pass: a commit that does not exist, a file it cannot open', async () => {
  const gone = await leaks(() => ['--remote', 'origin', '0123456789012345678901234567890123456789']);
  assert.equal(gone.code, 2, gone.text);
  assert.match(gone.text, /could not read what the push sends/);
  const { root, config } = repo({ 'locked.md': 'x\n', 'acmecorp.md': 'x\n' });
  for (const f of ['locked.md', 'acmecorp.md']) spawnSync('chmod', ['000', join(root, f)]);
  const r = await ohc(config);
  for (const f of ['locked.md', 'acmecorp.md']) spawnSync('chmod', ['644', join(root, f)]);
  assert.equal(r.code, 2, r.text);
  assert.match(r.text, /could not read (\*\*\*|locked)\.md/);
  assert.doesNotMatch(r.text, /acme/i);
});

test('a list written on another system reads the same: a byte order mark, CRLF, spaces around a term', async () => {
  const r = await ohc(repo({ 'a.md': 'AcmeCorp\n' }, '\ufeff# list\r\n  AcmeCorp  \r\n').config);
  assert.match(r.text, /PRIVATE  a\.md:1 · line 2 of \.private-terms/);
  assert.match(r.text, /Private · 1 term ·/);
});

test('a file name with a line break is one finding on one line, in the files and in what the push sends', async () => {
  const r = await leaks((root) => commit(root, 'notes\nacmecorp.md', 'x\n'));
  found(r, 'line break in a name');
  const lines = r.text.split('\n').filter((l) => l.includes('***'));
  assert.ok(lines.length >= 2, r.text);
  for (const l of lines) assert.match(l, /^PRIVATE  notes\\n\*\*\*\.md \(/, `each finding names the whole file on its own line: ${l}`);
});

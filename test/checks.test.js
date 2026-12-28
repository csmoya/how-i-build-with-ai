// `ohc checks`: one table per change that says what passed, what failed and what did not run, tied to the content it
// was run on. Each test takes one way a hand-over claims more than was checked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sink, tempProject } from './helpers.mjs';
import { loadConfig } from '../src/config.mjs';
import { run } from '../src/commands/checks.mjs';

const git = (cwd, ...args) => {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};

function project(checks) {
  const { root, config } = tempProject({ 'code.mjs': 'one\n' }, { checks });
  git(root, 'init', '-q', '-b', 'main'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'base');
  const ask = async (...argv) => { const s = sink(); const code = await run(argv, { config, out: s.out }); return { code, text: s.text(), rows: s.lines.log.filter((l) => l.startsWith('| ')) }; };
  return { root, ask };
}
const contentOf = (text) => text.match(/content ([0-9a-f]{12})/)?.[1];

test('a check that passes, one that fails and one that could not measure each say so, and the failure is shown', async () => {
  const { ask } = project({ run: { tests: 'exit 0', types: 'echo "x.mjs: wrong type"; exit 2', search: 'echo "no key"; exit 2 # ohc discovery' } });
  const r = await ask();
  assert.equal(r.code, 1);
  assert.ok(r.rows.includes('| tests | `exit 0` | passed | |'));
  assert.match(r.text, /\| types \| .* \| FAILED \| shown below \|/, 'only ohc says "could not measure" with a 2: the TypeScript compiler fails with it');
  assert.match(r.text, /\| search \| .* \| NOT RUN \| no key \|/);
  assert.match(r.text, /types fails:\nx\.mjs: wrong type/);
});

test('a command that passes because its tool is missing is NOT RUN, and the exit code is 2, not 0', async () => {
  const { ask } = project({ run: { tests: 'exit 0', lint: "echo 'NOT RUN: lint (ESLint is not installed)'" } });
  const r = await ask();
  assert.equal(r.code, 2);
  assert.match(r.text, /\| lint \| .* \| NOT RUN \| lint \(ESLint is not installed\) \|/);
});

test('a check run by hand is in the table as NOT RUN with when to run it, until it is asked for with --with', async () => {
  const { ask } = project({ run: { tests: 'exit 0' }, byHand: { review: { command: 'exit 0', when: 'before a person looks' } } });
  const without = await ask();
  assert.equal(without.code, 0, 'it was not promised, so it does not fail the table');
  assert.ok(without.rows.includes('| review | `exit 0` | NOT RUN | by hand: before a person looks · no run on record |'));
  const asked = await ask('--with', 'review');
  assert.ok(asked.rows.includes('| review | `exit 0` | passed | |'));
  const unknown = await ask('--with', 'reveiw');
  assert.equal(unknown.code, 2);
  assert.match(unknown.text, /no check run by hand is called reveiw/);
});

test('the table is tied to the content: the same after a commit, another one after an edit, new files included', async () => {
  const { root, ask } = project({ run: { tests: 'exit 0' } });
  writeFileSync(join(root, 'code.mjs'), 'two\n');
  writeFileSync(join(root, 'new.mjs'), 'new\n');
  const before = await ask();
  assert.match(before.text, /not committed/);
  assert.equal(git(root, 'diff', '--cached', '--name-only'), '', 'nothing was staged');
  git(root, 'add', '-A'); git(root, 'commit', '-qm', 'change');
  const after = await ask();
  assert.equal(contentOf(after.text), contentOf(before.text));
  assert.equal(contentOf(after.text), git(root, 'rev-parse', 'HEAD^{tree}').slice(0, 12), 'anyone can check it with Git alone');
  assert.doesNotMatch(after.text, /not committed/);
  writeFileSync(join(root, 'new.mjs'), 'edited after the tests\n');
  assert.notEqual(contentOf((await ask()).text), contentOf(before.text));
});

test('a file that changes while the checks run makes the table worth nothing, and it says so', async () => {
  const { ask } = project({ run: { tests: 'echo changed > code.mjs' } });
  const r = await ask();
  assert.equal(r.code, 2);
  assert.match(r.text, /changed while the checks ran/);
  assert.equal(r.rows.length, 0, 'no table to paste');
});

test('without a list of checks there is nothing to say, and that is not a pass', async () => {
  const r = await project({}).ask();
  assert.equal(r.code, 2);
  assert.match(r.text, /checks\.run/);
});

test('outside Git the results are shown, and the table says it is tied to no content', async () => {
  const { config } = tempProject({}, { checks: { run: { tests: 'exit 0' } } });
  const s = sink();
  assert.equal(await run([], { config, out: s.out }), 0);
  assert.match(s.text(), /tied to no content/);
});

test('this repository says NOT RUN, not FAILED, when the compiler or the linter is not installed', async () => {
  const { checks } = loadConfig({ cwd: new URL('..', import.meta.url).pathname });
  const { types, lint } = checks.run;
  const { config } = tempProject({}, { checks: { run: { types, lint } } });
  const s = sink();
  assert.equal(await run([], { config, out: s.out }), 2);
  assert.match(s.text(), /0 passed · 0 failed · 2 not run/);
});

test('an edit of the same size, in the same second as the last commit, still changes the content', async () => {
  const { root, ask } = project({ run: { tests: 'exit 0' } });
  writeFileSync(join(root, 'code.mjs'), 'two\n');
  await new Promise((done) => { setTimeout(done, 1100); }); // the copy of the index is made in a later second than the edit
  const { text } = await ask();
  git(root, 'add', '-A');
  assert.equal(contentOf(text), git(root, 'write-tree').slice(0, 12));
});

// What a person reads first: the conclusion, what is behind it and what to do, before the table.
const above = (text) => text.split('\n| Check')[0];

test('a failure is the first thing said, with its own message and the command to run next', async () => {
  const { ask } = project({ run: { tests: 'printf "✖ failing tests:\\n\\ntest at a.test.js:1:1\\n✖ the note is still there (2.5ms)\\n"; exit 1', lint: 'echo "NOT RUN: lint (ESLint is not installed)"', types: 'exit 0' } });
  const { text } = await ask();
  assert.match(text.split('\n')[0], /^Not ready: 1 check failed and 1 did not run · content [0-9a-f]{12}/);
  assert.match(above(text), /FAILED +tests · the note is still there$/m);
  assert.match(above(text), /NOT RUN +lint · lint \(ESLint is not installed\)$/m);
  assert.match(above(text), /^Next: fix tests, then run ohc checks$/m);
  assert.doesNotMatch(above(text), /types/, 'what passed waits in the table');
});

test('a check that did not run is never read as ready, and nothing else is claimed when all passed', async () => {
  const missing = await project({ run: { tests: 'exit 0', lint: 'echo "NOT RUN: no linter"' } }).ask();
  assert.match(missing.text, /^Not proven: 1 check did not run/);
  assert.match(above(missing.text), /^Next: get lint to run in full, or hand over saying it did not/m);
  const all = await project({ run: { tests: 'exit 0' } }).ask();
  assert.match(all.text, /^Passed: 1 check · content/);
  assert.doesNotMatch(all.text, /^Next:/m);
});

test('a suite that passes with skipped or todo tests is NOT RUN, whichever way the runner prints its summary', async () => {
  for (const summary of ['# pass 3\\n# skipped 1\\n# todo 1', 'ℹ pass 3\\nℹ skipped 2\\nℹ todo 0']) {
    const r = await project({ run: { tests: `printf "${summary}\\n"` } }).ask();
    assert.equal(r.code, 2);
    assert.match(r.text, /\| tests \| .* \| NOT RUN \| 2 tests or suites skipped or left as todo \|/);
  }
  assert.equal((await project({ run: { tests: 'printf "# skipped 0\\n# todo 0\\n"' } }).ask()).code, 0);
});

const BY_HAND = { run: { tests: 'exit 0' }, byHand: { scenarios: { command: 'exit 0', when: 'before shipping', touches: ['tools/'], because: 'Claude got the id, not the note' } } };
function withTools() {
  const p = project(BY_HAND);
  git(p.root, 'checkout', '-qb', 'work');
  mkdirSync(join(p.root, 'tools'));
  return { ...p, write: (rel, text) => writeFileSync(join(p.root, rel), text) };
}

test('a change that touches what a check by hand covers asks for it, with the reason; another change does not', async () => {
  const { ask, write, root } = withTools();
  write('code.mjs', 'two\n');
  const other = await ask();
  assert.match(other.text, /^Passed: 1 check · /);
  write('tools/a.mjs', 'new\n');
  const r = await ask();
  assert.equal(r.code, 0, 'it warns, it does not block');
  assert.match(r.text, /^Not finished: 1 check passed, and this change asks for 1 more · /);
  assert.match(above(r.text), /ASKED FOR +scenarios · touches tools\/a\.mjs · Claude got the id, not the note · no run on record$/m);
  assert.match(above(r.text), /^Next: ohc checks --with scenarios$/m);
  git(root, 'add', '-A'); git(root, 'commit', '-qm', 'committed on the branch');
  assert.match((await ask()).text, /^Not finished/, 'a commit does not make it go away');
});

test('once run on this content it is not asked for again, until a file it covers changes', async () => {
  const { ask, write, root } = withTools();
  write('tools/a.mjs', 'new\n');
  assert.match((await ask('--with', 'scenarios')).text, /^Passed: 2 checks/);
  write('code.mjs', 'something it does not cover\n');
  const same = await ask();
  assert.match(same.text, /^Passed: 1 check · /);
  assert.match(same.text, /by hand: before shipping · last run \d{4}-\d\d-\d\d, passed; nothing it covers changed since \|/);
  write('tools/a.mjs', 'edited\n');
  assert.match(above((await ask()).text), /ASKED FOR .*last run \d{4}-\d\d-\d\d, passed; 1 file it covers changed since/);
  assert.doesNotMatch(git(root, 'status', '--porcelain'), /ohc/, 'the record is not in the working tree');
});

test('a run that failed is on record as failed and is still asked for', async () => {
  const { root, config } = tempProject({ 'code.mjs': 'one\n' }, { checks: { run: { tests: 'exit 0' }, byHand: { review: { command: 'exit 1', when: 'x', touches: ['new.mjs'] } } } });
  git(root, 'init', '-q', '-b', 'main'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'base');
  writeFileSync(join(root, 'new.mjs'), 'x\n');
  await run(['--with', 'review'], { config, out: sink().out });
  const s = sink();
  await run([], { config, out: s.out });
  assert.match(s.text(), /ASKED FOR +review · touches new\.mjs · last run \S+, failed; nothing it covers changed since/);
});

test('a check that keeps its own history is dated from it, may write to it, and that alone never settles the change', async () => {
  const line = (ok) => JSON.stringify({ at: '2026-12-19T18:19:34', commit: 'HEAD', runs: 3, ok }) + '\n';
  const { root, config } = tempProject({ 'tools/a.mjs': 'one\n', 'history.jsonl': JSON.stringify({ at: '2026-12-01T00:00:00', runs: 3, ok: 0 }) + '\n' + line(3) + line(2) },
    { checks: { run: { tests: 'exit 0' }, byHand: { scenarios: { command: 'echo "{}" >> history.jsonl', when: 'before shipping', touches: ['tools/'], history: 'history.jsonl' } } } });
  git(root, 'init', '-q', '-b', 'main'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'base');
  const ask = async (...argv) => { const s = sink(); const code = await run(argv, { config, out: s.out }); return { code, text: s.text() }; };
  assert.match((await ask()).text, /last run 2026-12-19, 5 of 6 passed; nothing it covers changed since that commit/);
  appendFileSync(join(root, 'tools/a.mjs'), 'two\n');
  assert.match((await ask()).text, /ASKED FOR +scenarios .*last run 2026-12-19, 5 of 6 passed; 1 file it covers changed since that commit/);
  const ran = await ask('--with', 'scenarios');
  assert.equal(ran.code, 0, `its own history is not "a file changed while the checks ran": ${ran.text}`);
  git(root, 'add', '-A');
  assert.equal(contentOf(ran.text), git(root, 'write-tree').slice(0, 12), 'the content includes the history it wrote');
});

test('with no base to compare with, it says it cannot tell what the change asks for', async () => {
  const { config } = tempProject({}, { checks: BY_HAND });
  const s = sink();
  await run([], { config, out: s.out });
  assert.match(s.text(), /UNKNOWN +what this change asks for by hand · no main to compare with/);
});

test('the real runner: a skipped test, a skipped suite and a todo are seen, in both reporters and with color', async () => {
  const head = "import { test, describe, it } from 'node:test';\ntest('ok', () => {});\n";
  const cases = { test: "test.skip('x', () => { throw 1; });", suite: "describe.skip('s', () => { it('x', () => { throw 1; }); });", todo: "test.todo('x', () => { throw 1; });" };
  const { config } = tempProject(Object.fromEntries(Object.entries(cases).map(([name, code]) => [`${name}.test.mjs`, head + code])), {});
  const node = (name, flags, env = '') => `env -u NODE_TEST_CONTEXT ${env} node --test ${flags} ${name}.test.mjs`;
  const commands = Object.keys(cases).flatMap((name) => [node(name, '--test-reporter=tap'), node(name, '--test-reporter=spec'), node(name, '--test-reporter=spec', 'FORCE_COLOR=1')]);
  const s = sink();
  await run([], { config: { ...config, checks: { run: Object.fromEntries(commands.map((c, i) => [`c${i}`, c])), byHand: {} } }, out: s.out });
  for (const [i, c] of commands.entries()) assert.match(s.text(), new RegExp(`\\| c${i} \\| .* \\| NOT RUN \\| 1 test or suite skipped`), c);
});

test('a bare NOT RUN is not a pass', async () => {
  const r = await project({ run: { lint: 'echo NOT RUN' } }).ask();
  assert.equal(r.code, 2);
  assert.match(r.text, /\| lint \| .* \| NOT RUN \| it does not say why \|/);
});

test('a covered file with an accent in its name counts like any other', async () => {
  const { ask, write } = withTools();
  write('tools/año.mjs', 'x\n');
  assert.match((await ask()).text, /ASKED FOR +scenarios · touches tools\/año\.mjs/);
  await ask('--with', 'scenarios');
  write('tools/año.mjs', 'edited\n');
  assert.match((await ask()).text, /1 file it covers changed since/);
});

test('a pass belongs to one project of the repository and to one command', async () => {
  const { root } = tempProject({ 'a/tools/x': '1', 'b/tools/x': '1' });
  git(root, 'init', '-q', '-b', 'main'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'base');
  for (const dir of ['a', 'b']) writeFileSync(join(root, dir, 'tools/x'), '2');
  const ask = async (dir, command, ...argv) => {
    writeFileSync(join(root, dir, 'harness.config.json'), JSON.stringify({ checks: { run: { tests: 'exit 0' }, byHand: { review: { command, when: 'x', touches: ['tools/'] } } } }));
    const s = sink();
    await run(argv, { config: loadConfig({ cwd: join(root, dir) }), out: s.out });
    return s.text();
  };
  await ask('a', 'exit 0', '--with', 'review');
  assert.match(await ask('a', 'exit 0'), /^Passed/);
  assert.match(await ask('b', 'exit 0'), /ASKED FOR +review .* no run on record/);
  assert.match(await ask('a', 'exit 1'), /ASKED FOR +review .* no run on record/);
});

test('a history or a record that cannot be read costs its date, not the table', async () => {
  for (const text of ['garbage', '{"at":', '{"at":5,"runs":1,"ok":1}', '{"at":"2026-12-01T00:00:00"}']) {
    const { root, config } = tempProject({ 'h.jsonl': text }, { checks: { run: { tests: 'exit 0' }, byHand: { scenarios: { command: 'exit 0', when: 'x', history: 'h.jsonl' } } } });
    git(root, 'init', '-q', '-b', 'main'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'base');
    const s = sink();
    assert.equal(await run([], { config, out: s.out }), 0, text);
    assert.match(s.text(), /\| scenarios .*its history cannot be read \|/);
  }
  const { root, ask } = project(BY_HAND);
  for (const text of ['null', '{"scenarios":{}}', '{"scenarios":null}', '{"scenarios":{"at":5,"command":"exit 0","result":"passed"}}', 'x']) {
    writeFileSync(join(root, '.git/ohc-checks.json'), text);
    assert.match((await ask()).text, /no run on record/);
  }
});

test('an entry of touches or history that could never match is refused before anything runs', async () => {
  const wrong = [{ touches: ['../tools/'] }, { touches: ['./tools/'] }, { touches: ['tools/../other'] }, { touches: ['tools'] }, { touches: 'tools/' }, { history: '../h.jsonl' }];
  for (const extra of wrong) {
    const { config, root } = tempProject({ 'tools/a': '1' }, { checks: { run: { tests: 'echo ran > ran.txt' }, byHand: { review: { command: 'exit 0', when: 'x', ...extra } } } });
    const s = sink();
    assert.equal(await run([], { config, out: s.out }), 2, JSON.stringify(extra));
    assert.match(s.text(), /checks\.byHand\.review/);
    assert.equal(existsSync(join(root, 'ran.txt')), false);
  }
});

test('a failure with no output says so', async () => {
  assert.match((await project({ run: { tests: 'exit 1' } }).ask()).text, /FAILED +tests · it printed nothing$/m);
});

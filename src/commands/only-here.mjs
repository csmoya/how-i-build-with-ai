// ohc only-here: the work that exists only on this computer, and would go with it.
//
//   ohc only-here [folder...]
//
// Without folders, the repository it runs in; with them (`ohc only-here ~/code/*`), every one, and those outside Git are
// said too. It lists repositories with no remote elsewhere, commits no remote holds (every branch, the base included),
// files in no commit in every worktree, and stashes. It reads the remotes and pushes nothing: what goes up, and whether
// it may, is a person's decision. Files Git ignores are not looked at: an .env needs its own copy, and not in Git.
// Exit 1 when something is only here, 2 when nothing was found but a remote could not be read or this is no repository.
// A remote's address is never printed: it can carry a key.
import { statSync } from 'node:fs';
import { parseFlags, EXIT } from '../args.mjs';
import { inspect, repositories, topOf } from '../only-here.mjs';

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function linesOf(r) {
  return [
    ...(r.remotes.length ? [] : [`NO REMOTE  ${r.root} · ${plural(r.commits, 'commit')}`]),
    ...r.unpushed.map((b) => `UNPUSHED   ${b.where} · ${b.name ?? 'no branch'} · ${plural(b.commits, 'commit')}`),
    ...r.unsaved.map((t) => `UNSAVED    ${t.path} · ${t.unreadable ? 'its state could not be read' : `${plural(t.files, 'file')} in no commit`}`),
    ...(r.stashes ? [`STASH      ${r.root} · ${plural(r.stashes, 'entry', 'entries')}`] : []),
  ];
}

const unreadOf = (r) => r.unread.map((name) => `UNREAD     ${r.root} · ${name} could not be read, so nothing is known about its branches`);

function say(out, repos, found, unread) {
  out.log(`Only here · ${plural(repos, 'repository', 'repositories')} · ${found.length ? plural(found.length, 'finding') : 'nothing'}${unread.length ? ` · ${plural(unread.length, 'remote')} not read` : ''}`);
  for (const line of [...found, ...unread]) out.log(line);
  if (found.length) out.error('If this computer broke now, that would be gone. Commit and push it, or give the repository a private remote; look for keys and personal data first.');
}

/** @param {string[]} argv @param {{ config: any, out: any }} context */
export async function run(argv, { config, out }) {
  const { positionals } = parseFlags(argv, {});
  const folders = positionals.length ? positionals.filter((p) => statSync(p).isDirectory()) : [topOf(config.root)].filter(Boolean);
  if (!folders.length) { out.error('only-here: not a Git repository; could not measure.'); return EXIT.notMeasured; }
  const { roots, outside } = repositories(folders);
  const read = roots.map(inspect);
  const unread = read.flatMap(unreadOf);
  // Against a remote that did not answer nothing is known, so what it might hold is not a finding.
  const found = [...outside.map((p) => `NOT IN GIT ${p}`), ...read.flatMap((r) => linesOf(r.unread.length ? { ...r, unpushed: [] } : r))];
  say(out, roots.length, found, unread);
  if (found.length) return EXIT.failed;
  return unread.length ? EXIT.notMeasured : EXIT.ok;
}

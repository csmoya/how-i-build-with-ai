// What the forge knows about each branch: its latest pull request (GitHub, through `gh`) or merge request (GitLab,
// through `glab`), as one of three states: open, merged, closed. Git alone cannot tell that a request was turned down.
import { spawnSync } from 'node:child_process';

const FORGES = [{ name: 'github', pattern: /github\.com[:/]/ }, { name: 'gitlab', pattern: /gitlab\./ }];

/** @param {string | null | undefined} remote */
export const forgeOf = (remote) => FORGES.find((f) => remote && f.pattern.test(remote))?.name ?? null;

// The latest request of a branch wins: a branch reopened after a closed request is judged by the new one.
function latest(entries) {
  const byBranch = new Map();
  for (const e of entries) if (e.branch && (byBranch.get(e.branch)?.number ?? -1) < e.number) byBranch.set(e.branch, e);
  return new Map([...byBranch].map(([branch, { number, state, url }]) => [branch, { number, state, url }]));
}

export const fromGitHub = (list) => latest(list.map((p) => ({ branch: p.headRefName, number: p.number, state: String(p.state).toLowerCase(), url: p.url })));

const LAB_STATE = { opened: 'open', locked: 'open', merged: 'merged', closed: 'closed' };
export const fromGitLab = (list) => latest(list.map((m) => ({ branch: m.source_branch, number: m.iid, state: LAB_STATE[m.state] ?? 'closed', url: m.web_url })));

const READ = {
  github: { cmd: 'gh', args: ['pr', 'list', '--state', 'all', '--limit', '500', '--json', 'number,state,headRefName,url'], parse: fromGitHub },
  gitlab: { cmd: 'glab', args: ['mr', 'list', '--all', '--per-page', '100', '--output', 'json'], parse: fromGitLab },
};

function execute(cmd, args, root) {
  const r = spawnSync(cmd, args, { cwd: root, encoding: 'utf8' });
  return r.status === 0 ? r.stdout : null;
}

// A Map of branch name to { number, state, url }, or null when it could not be read: no known forge behind `origin`,
// its command line tool missing or not signed in, or an answer that is not JSON.
/** @param {string} root @param {{ remote?: string | null, exec?: (cmd: string, args: string[], root: string) => string | null }} [options] */
export function pullRequests(root, { remote = execute('git', ['remote', 'get-url', 'origin'], root), exec = execute } = {}) {
  const how = READ[forgeOf(remote) ?? ''];
  const answer = how ? exec(how.cmd, how.args, root) : null;
  try { return answer === null ? null : how.parse(JSON.parse(answer)); } catch { return null; }
}

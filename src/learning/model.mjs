// The event model, reviewed at the start of each learn: the commits to the code since the model last changed, and the
// tools used in the window that the model never names. Either one means the model is behind, and a loose end stays
// open until someone updates it; ohc never edits the model itself.
import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { readItems, writeItems, nextId, withLock } from '../loose-ends.mjs';

const git = (root, args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' }).stdout.trim();
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// A merge is not counted: the commits it brings are, and a branch that updated the model brings that too. `outside` is code
// left out of the model on purpose (a feature still in trial, say): changes there do not make it behind.
/** @param {{ root: string, file: string, code: string[], outside?: string[], tools: string[] }} input */
export function modelReview({ root, file, code, outside = [], tools }) {
  const text = existsSync(`${root}/${file}`) ? readFileSync(`${root}/${file}`, 'utf8') : '';
  const last = git(root, ['log', '-1', '--format=%h %cs', '--', file]).split(' ');
  // A model never committed: every commit to the code counts as after it.
  const range = last[0] ? [`${last[0]}..HEAD`] : ['HEAD'];
  const commits = git(root, ['log', '--no-merges', '--format=%h %cs %s', ...range, '--', ...code, `:(exclude)${file}`, ...outside.map((o) => `:(exclude)${o}`)]).split('\n').filter(Boolean);
  const unknown = tools.filter((t) => !new RegExp(`['"\`]${escape(t)}['"\`]`).test(text)).sort();
  return { file, since: last[1] || null, commits, unknown, behind: commits.length > 0 || unknown.length > 0 };
}

export const modelLoose = (file) => `Update the event model (${file}) to the code and the usage ohc learn found, and commit it`;

// One loose end while the model is behind, gone once it is not: git and the usage say so, nobody closes it by hand.
export function keepModelLoose(config, review, today) {
  const what = modelLoose(review.file);
  return withLock(config, () => {
    const items = readItems(config);
    const id = Object.keys(items).find((k) => items[k].what === what);
    if (!review.behind) {
      if (!id) return;
      const { [id]: _gone, ...rest } = items;
      writeItems(config, rest);
      return;
    }
    if (!id) writeItems(config, { ...items, [nextId(items)]: { what, who: 'agent', until: today, since: today, chat: 'ohc learn' } });
  });
}

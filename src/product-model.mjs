// The event model of what the repository builds (learning.model, over the code in learning.code minus
// learning.outside), read by the agent hook: at the start the chat learns where it is, the order a change of behaviour
// follows and whether the model is behind the code; at the end of a turn that changed the product's code and not the
// model, it is asked to update it or say why the behaviour did not change. It only tells and asks; it never edits.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { modelReview } from './learning/model.mjs';

const productOf = (config) => (config.learning?.model ? { file: config.learning.model, code: config.learning.code ?? ['src'], outside: config.learning.outside ?? [] } : null);

// shortcut: code and outside are matched as files or folders, not globs; use git pathspecs if a project needs globs.
const under = (path, entries) => entries.some((e) => { const d = e.replace(/\/+$/, ''); return path === d || path.startsWith(`${d}/`); });

/** @param {any} config @param {boolean} measured whether Git can be read here */
export function productModelAtStart(config, measured) {
  const p = productOf(config);
  if (!p) return '';
  if (!existsSync(join(config.root, p.file))) return `learning.model names ${p.file} as the product's event model, and it does not exist: tell the person before changing behaviour.`;
  const said = [`The product's event model is ${p.file}: a change of behaviour starts with its promise there, approved by the person before the code (ohc event-model --approve), then its test, seen red, then the code.`];
  if (measured) {
    const { commits } = modelReview({ root: config.root, file: p.file, code: p.code, outside: p.outside, tools: [] });
    if (commits.length) said.push(`The event model is behind: ${commits.length} ${commits.length === 1 ? 'commit' : 'commits'} to ${p.code.join(', ')} since it last changed. Bring it up to date before adding to it.`);
  }
  return said.join('\n');
}

/** @param {any} config @param {string[]} changed files changed in this session, relative to the root */
export function productModelAtStop(config, changed) {
  const p = productOf(config);
  if (!p || changed.includes(p.file)) return '';
  const code = changed.filter((f) => under(f, p.code) && !under(f, p.outside));
  if (!code.length) return '';
  return `This turn changed the product's code (${code.length} ${code.length === 1 ? 'file' : 'files'} in ${p.code.join(', ')}) and not its event model (${p.file}): update the model, or say in your reply why the behaviour did not change.`;
}

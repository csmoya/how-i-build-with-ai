// A temporary repository with a remote, for the loose-ends tests and the golden cases of ohc's own event model.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { tempProject } from './helpers.mjs';
import { run as looseEnds } from '../src/commands/loose-ends.mjs';
import { run as close } from '../src/commands/close.mjs';
import { decide } from '../src/agent-hook.mjs';
import { loadConfig } from '../src/config.mjs';

export function repository(extra = {}) {
  const { root } = tempProject({ 'src/code.mjs': 'one\n', '.gitignore': 'node_modules\n' }, { agentHook: { watch: [], closure: true }, ...extra });
  const git = (...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' });
  const write = (rel, text) => { mkdirSync(dirname(`${root}/${rel}`), { recursive: true }); writeFileSync(`${root}/${rel}`, text); };
  // The setup must work, or a case that fails proves nothing about the code.
  const must = (r) => { if (r.status !== 0) throw new Error(`test repository setup failed: ${r.stderr}`); };
  must(git('init', '-q', '-b', 'main')); must(git('add', '-A')); must(git('commit', '-qm', 'base'));
  must(spawnSync('git', ['init', '-q', '--bare', `${root}.remote.git`], { encoding: 'utf8' }));
  must(git('remote', 'add', 'origin', `${root}.remote.git`)); must(git('push', '-q', 'origin', 'main'));
  const config = () => loadConfig({ cwd: root });
  const call = (command) => async (...argv) => {
    const said = [];
    const code = await command(argv, { config: config(), out: { log: (m) => said.push(m), error: (m) => said.push(m) } });
    return { code, text: said.join('\n') };
  };
  // A commit on main is pushed, as finished work would be; one on another branch stays here.
  const commit = (message = 'work') => { git('add', '-A'); git('commit', '-qm', message); if (git('branch', '--show-current').stdout.trim() === 'main') git('push', '-q', 'origin', 'main'); };
  return { root, git, write, commit, config, ends: call(looseEnds), close: call(close) };
}

export const hook = (root, config, event, extra = {}) => decide({ cwd: root, hook_event_name: event, session_id: 'chat-1', ...extra }, config);

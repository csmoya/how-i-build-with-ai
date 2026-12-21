// How the agent writes comes from the ponytail plugin, declared in the project settings and pinned to a release tag.
// A prompt written by someone else reaches every edit, so a new release arrives only when a person moves the tag.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const settings = JSON.parse(readFileSync(new URL('../.claude/settings.json', import.meta.url), 'utf8'));

test('ponytail is enabled from its own repository, pinned to a release and its commit', () => {
  assert.equal(settings.enabledPlugins?.['ponytail@ponytail'], true);
  const { source } = settings.extraKnownMarketplaces?.ponytail ?? {};
  assert.equal(source?.source, 'github');
  assert.equal(source?.repo, 'DietrichGebert/ponytail');
  assert.match(String(source?.ref), /^v\d+\.\d+\.\d+$/, 'a release tag, not a branch');
  // Upstream can move a tag; a commit cannot change. When both are set, Claude Code installs the sha.
  assert.match(String(source?.sha), /^[0-9a-f]{40}$/, 'the release commit, in full');
});

test('the docs name the release and the commit the settings pin', () => {
  const doc = readFileSync(new URL('../docs/agent-hook.md', import.meta.url), 'utf8');
  const { ref, sha } = settings.extraKnownMarketplaces.ponytail.source;
  assert.ok(doc.includes(ref) && doc.includes(sha), 'docs/agent-hook.md says which release and which commit are pinned');
});

test('the docs install it with --scope local: --scope project rewrites the settings and drops the pinned sha', () => {
  for (const file of ['../README.md', '../docs/agent-hook.md']) {
    const doc = readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.match(doc, /claude plugin install ponytail@ponytail --scope local/, file);
    assert.doesNotMatch(doc, /claude plugin install ponytail@ponytail --scope project/, file);
  }
});

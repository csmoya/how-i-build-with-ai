// The documentation is read on GitHub, where a broken relative link, a missing anchor or an unclosed fence fails
// silently. These checks run on README.md and every Markdown file under docs/, and on the static demo's resources.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

function walk(dir, ext) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return walk(path, ext);
    return path.endsWith(ext) ? [path] : [];
  });
}

const MARKDOWN = [join(ROOT, 'README.md'), ...walk(join(ROOT, 'docs'), '.md')];

// Lines outside fenced blocks, and an error for a fence left open.
export function outsideFences(text) {
  const lines = [];
  let open = null;
  for (const line of text.split('\n')) {
    const fence = line.match(/^\s*(`{3,}|~{3,})/);
    if (fence && (!open || fence[1].startsWith(open))) { open = open ? null : fence[1]; continue; }
    if (!open) lines.push(line);
  }
  return { lines, open };
}

// GitHub's heading anchors: lower case, punctuation dropped, spaces to hyphens, repeats numbered.
export function slugs(markdown) {
  const seen = new Map();
  return outsideFences(markdown).lines.filter((l) => /^#{1,6} /.test(l)).map((l) => {
    const base = l.replace(/^#+ /, '').trim().toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').replace(/ /g, '-');
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return n ? `${base}-${n}` : base;
  });
}

export function links(markdown) {
  const text = outsideFences(markdown).lines.join('\n').replace(/`[^`\n]*`/g, '');
  return [...text.matchAll(/!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)].map((m) => m[1]);
}

const htmlIds = (html) => new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));

function brokenLink(from, link) {
  if (/^(https?:|mailto:)/.test(link)) return null;
  const [path, anchor] = link.split('#');
  const target = path ? resolve(dirname(from), decodeURIComponent(path)) : from;
  if (!existsSync(target)) return `${link}: no such file`;
  if (!anchor) return null;
  const text = readFileSync(target, 'utf8');
  if (target.endsWith('.md')) return slugs(text).includes(anchor) ? null : `${link}: no heading for #${anchor}`;
  if (target.endsWith('.html')) return htmlIds(text).has(anchor) ? null : `${link}: no id="${anchor}"`;
  return null;
}

test('the slug and link helpers read headings and links the way GitHub does', () => {
  assert.deepEqual(slugs('# A. Memory Brain: the tool\n## 1. Tool discovery\n```\n# not a heading\n```\n## Trend\n## Trend'),
    ['a-memory-brain-the-tool', '1-tool-discovery', 'trend', 'trend-1']);
  assert.deepEqual(links('[a](b.md#c) `[x](no.md)` ![i](img/x.svg)\n```\n[y](inside.md)\n```'), ['b.md#c', 'img/x.svg']);
  assert.equal(outsideFences('```text\nopen').open, '```');
});

test('every Markdown file closes its fences', () => {
  for (const file of MARKDOWN) assert.equal(outsideFences(readFileSync(file, 'utf8')).open, null, `${relative(ROOT, file)} leaves a fence open`);
});

test('every relative link and anchor in README.md and docs/ resolves', () => {
  const broken = MARKDOWN.flatMap((file) => links(readFileSync(file, 'utf8')).map((l) => brokenLink(file, l)).filter(Boolean)
    .map((p) => `${relative(ROOT, file)}: ${p}`));
  assert.deepEqual(broken, []);
});

test('the README opens with what green tests missed, each with its evidence, and keeps the walkthroughs, the demo and the figure', () => {
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
  assert.equal(readme.split('\n')[0], '# How I Build with AI');
  const top = readme.slice(0, readme.indexOf('## Try it in two minutes'));
  assert.equal([...top.matchAll(/\| All green \| \[[^\]]+\]\(docs\/stories\/README\.md#found-later-/g)].length, 3);
  assert.match(top, /Quill is invented/, 'says up top that the example is invented');
  assert.match(readme, /save an article to Memory Brain/);
  assert.match(readme, /46 of 62 before and in 53 of 62 after\. Nine still fail/);
  assert.match(readme, /!\[[^\]]+\]\(docs\/img\/how-i-build\.svg\)/);
  for (const link of ['docs/walkthroughs/product.md', 'docs/walkthroughs/engineering.md', 'docs/index.html', 'docs/reference.md']) {
    assert.ok(readme.includes(`](${link}`), `README links ${link}`);
  }
  assert.ok(readme.split('\n').length < 200, 'the README stays short; the reference lives in docs/reference.md');
});

// The pages ask the reader to break Quill and show the red they will see. Quill moved once and the break stopped
// failing without anyone noticing, so here it is done on a copy, with the command each page gives.
test('the break the pages ask for turns red the promise they show', () => {
  const pages = ['README.md', 'docs/stories/quill-delete-a-note.md', 'docs/walkthroughs/product.md'].map((f) => readFileSync(join(ROOT, f), 'utf8'));
  const breaks = pages.map((p) => p.match(/^perl -pi -e 's\/(.+)\/(.+)\/' example\/src\/quill\.mjs$/m)?.slice(1));
  assert.ok(breaks[0], 'the README gives the command');
  for (const b of breaks) assert.deepEqual(b, breaks[0], 'the three pages give the same one');
  const copy = mkdtempSync(join(tmpdir(), 'ohc-break-'));
  for (const name of ['src', 'example', 'package.json', 'harness.config.json']) cpSync(join(ROOT, name), join(copy, name), { recursive: true });
  symlinkSync(join(ROOT, 'node_modules'), join(copy, 'node_modules'), 'dir');
  const file = join(copy, 'example/src/quill.mjs');
  const code = readFileSync(file, 'utf8');
  const [from, to] = breaks[0];
  assert.ok(code.includes(from), `quill.mjs still has "${from}"`);
  writeFileSync(file, code.replace(from, to));
  const { NODE_TEST_CONTEXT: _context, ...env } = process.env;
  const run = spawnSync(process.execPath, ['--test', '--test-reporter=spec', 'example/test/event-model.test.js'], { cwd: copy, env, encoding: 'utf8' });
  assert.equal(run.status, 1, run.stdout + run.stderr);
  const red = run.stdout.match(/^✖ golden .+(?= \()/m)?.[0] ?? '';
  for (const p of pages) for (const shown of [red, 'ℹ pass 8', 'ℹ fail 1']) assert.ok(shown && p.includes(`${shown}\n`), `the page shows "${shown}"`);
  for (const shown of ['ℹ pass 8', 'ℹ fail 1']) assert.ok(run.stdout.includes(shown), `the run prints "${shown}"`);
});

test('the full table of what runs where is in the reference and names every gate', () => {
  const reference = readFileSync(join(ROOT, 'docs/reference.md'), 'utf8');
  const table = reference.slice(reference.indexOf('\n## When each check runs'), reference.indexOf('\n## Against the usual testing pyramid'));
  const { gates } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts;
  for (const [, name] of gates.matchAll(/ohc\.mjs ([a-z-]+)/g)) assert.match(table, new RegExp(`^\\|.*ohc ${name}`, 'm'), name);
});

test('the layer inventory names layers 0 to 10, and every layer has a command the CLI knows', async () => {
  const { COMMANDS } = await import('../src/cli.mjs');
  const text = readFileSync(join(ROOT, 'docs/reference.md'), 'utf8');
  assert.match(text, /\| 10\.? /, 'the reference lists layer 10');
  assert.match(text, /ohc cases/, 'the reference names ohc cases');
  for (const name of ['complexity', 'crap', 'stryker-ranges', 'mutation-changed', 'scenarios', 'retrieval', 'discovery', 'event-model', 'permissions', 'cases']) {
    assert.ok(COMMANDS[name], name);
  }
});

test('public text uses no long dashes', () => {
  const files = [...MARKDOWN, join(ROOT, 'docs/index.html'), ...walk(join(ROOT, 'docs/img'), '.svg')];
  for (const file of files) assert.doesNotMatch(readFileSync(file, 'utf8'), /[—–]/, `${relative(ROOT, file)} has a long dash`);
});

test('the demo loads only local resources and asks the network for nothing', () => {
  const html = readFileSync(join(ROOT, 'docs/index.html'), 'utf8');
  const resources = [...html.matchAll(/<(?:script|img|link)\b[^>]*\s(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(resources.length >= 3);
  for (const r of resources) {
    assert.doesNotMatch(r, /^(https?:)?\/\//, `${r} is remote`);
    assert.ok(existsSync(resolve(ROOT, 'docs', r)), `${r} exists`);
  }
  for (const file of walk(join(ROOT, 'docs/demo'), '.js')) {
    assert.doesNotMatch(readFileSync(file, 'utf8'), /\bfetch\(|XMLHttpRequest|import\(/, `${relative(ROOT, file)} reaches out`);
  }
  const ids = htmlIds(html);
  for (const id of ['story-a', 'story-b', 'story-c', 'try-it', 'main']) assert.ok(ids.has(id), `#${id}`);
});

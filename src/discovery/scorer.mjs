// A model of Claude Code's tool-search ranking. In Claude Code the model only sees tool names until it searches for
// them, so a tool the search does not return does not exist for the model. This scorer reproduces the observed
// ranking well enough to gate every change to names, descriptions and _meta in milliseconds, inside `npm test`. It is a
// model, validated against the real CLI: `ohc discovery --real` runs Claude Code's own ToolSearch, and that run is the
// source of truth. When they disagree, update this file.
//
// Per query word, for each tool, the observed weights are:
//   +12 if the word is a whole part of the name (server and tool name split on "_", "." and spaces), +6 if inside one
//   +12 if it is the whole server or tool name, +4 if inside one
//   +3  if it appears anywhere in the joined name and nothing has scored yet
//   +4  if it is a word in _meta["anthropic/searchHint"] (first 4,096 characters)
//   +2  if it is a word in the description
// There is no term frequency and no length normalization: a word is there or it is not. This is not BM25, and an
// earlier BM25 approximation ranked differently. Tools with _meta["anthropic/alwaysLoad"] are already loaded and are
// never searched.
export const HINT_LIMIT = 4096;
const HINT_KEY = 'anthropic/searchHint';
const ALWAYS_LOAD_KEY = 'anthropic/alwaysLoad';

const escapeRegex = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const isAlwaysLoaded = (tool) => Boolean(tool._meta?.[ALWAYS_LOAD_KEY]);

export function toolDocument(tool, serverName) {
  const coarse = [serverName, tool.name].map((x) => x.toLowerCase());
  const parts = coarse.flatMap((x) => x.split(/[\s_.]+/)).filter(Boolean);
  return { name: tool.name, parts, coarse, joined: parts.join(' '), description: (tool.description ?? '').toLowerCase(),
    hint: String(tool._meta?.[HINT_KEY] ?? '').slice(0, HINT_LIMIT).toLowerCase() };
}

const partScore = (list, word, whole, inside) => {
  if (list.includes(word)) return whole;
  return list.some((p) => p.includes(word)) ? inside : 0;
};

// `soFar` is the tool's score from the previous words of the same query: the +3 only fires while it is still 0.
export function scoreWord(doc, word, soFar) {
  const asWord = new RegExp(`\\b${escapeRegex(word)}\\b`);
  let s = partScore(doc.parts, word, 12, 6) + partScore(doc.coarse, word, 12, 4);
  if (s + soFar === 0 && doc.joined.includes(word)) s += 3;
  if (doc.hint && asWord.test(doc.hint)) s += 4;
  if (asWord.test(doc.description)) s += 2;
  return s;
}

export function createToolSearch(tools, serverName) {
  const docs = tools.filter((t) => !isAlwaysLoaded(t)).map((t) => toolDocument(t, serverName));
  return (query) => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return docs.map((doc) => ({ name: doc.name, score: words.reduce((total, w) => total + scoreWord(doc, w, total), 0) }))
      .filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
  };
}

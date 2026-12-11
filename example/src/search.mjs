// Quill's note search: plain lexical scoring, deterministic, no index. A word in the title is worth 3, in a tag 2, in
// the body 1. Words are lowercased, stripped of accents and of a plural "s", and stopwords are ignored.
const STOPWORDS = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'what', 'how', 'my', 'about', 'are', 'was', 'you', 'from', 'have', 'does', 'did', 'when', 'which']);
const WEIGHTS = { title: 3, tags: 2, body: 1 };

const stem = (word) => (word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word);

export function tokenize(text) {
  return String(text ?? '').toLowerCase().normalize('NFD').replace(/\p{Mn}/gu, '')
    .split(/[^a-z0-9]+/).map(stem).filter((w) => w.length > 2 && !STOPWORDS.has(w));
}

function fieldsOf(note) {
  return { title: new Set(tokenize(note.title)), tags: new Set(tokenize((note.tags ?? []).join(' '))), body: new Set(tokenize(note.body)) };
}

export function scoreNote(note, queryWords) {
  const fields = fieldsOf(note);
  let score = 0;
  for (const word of queryWords) {
    for (const [field, weight] of Object.entries(WEIGHTS)) if (fields[field].has(word)) score += weight;
  }
  return score;
}

// Ids in rank order; ties keep the newest note first.
export function searchNotes(notes, query, limit = 10) {
  const words = [...new Set(tokenize(query))];
  return notes.map((note, i) => ({ note, i, score: scoreNote(note, words) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || b.i - a.i)
    .slice(0, limit)
    .map((x) => x.note);
}

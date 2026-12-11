// The retrieval adapter: how `ohc retrieval` asks Quill's search for results. It loads the fictional seed corpus and
// calls the real search function, so the gate measures the code that ships, not a copy of it.
import { readFileSync } from 'node:fs';
import { searchNotes } from '../src/search.mjs';

const { notes } = JSON.parse(readFileSync(new URL('../data/seed.json', import.meta.url), 'utf8'));

export const search = (query, k) => searchNotes(notes, query, k).map((n) => n.id);

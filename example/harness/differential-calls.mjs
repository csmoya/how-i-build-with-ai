// The calls `ohc differential` sends to Quill at two versions. Each sequence mixes reads and writes over the seed data
// and over what the sequence itself added, with the odd id that does not exist and the odd argument the tool refuses.
const WORDS = ['sourdough', 'starter', 'bread', 'hydration', 'bike', 'tyre', 'pressure', 'chain', 'garden', 'compost', 'coffee', 'backup', 'guitar', 'verbs', 'nothing-like-this'];
const words = (rnd, n) => Array.from({ length: rnd.int(1, n) }, () => rnd.pick(WORDS)).join(' ');

const STEPS = [
  () => ({ name: 'get_overview', arguments: {} }),
  (rnd) => ({ name: 'find_notes', arguments: { query: words(rnd, 3), ...(rnd.bool() ? { limit: rnd.int(1, 20) } : {}) } }),
  (rnd) => ({ name: 'find_notes', arguments: { query: rnd.pick(WORDS), limit: rnd.pick([0, 25, '3']) } }),
  (rnd) => ({ name: 'open_note', arguments: { id: `n${rnd.int(1, 16)}` } }),
  (rnd) => ({ name: 'add_note', arguments: { title: words(rnd, 3), body: words(rnd, 6), ...(rnd.bool() ? { tags: [rnd.pick(WORDS)] } : {}) } }),
  (rnd) => ({ name: 'remove_note', arguments: { id: `n${rnd.int(1, 16)}`, ...(rnd.bool() ? { confirm: rnd.bool() } : {}) } }),
  (rnd) => ({ name: 'add_task', arguments: { text: words(rnd, 4), ...(rnd.bool() ? { due: rnd.pick(['2026-03-14', '2027-01-01', 'tomorrow']) } : {}) } }),
  (rnd) => ({ name: 'list_tasks', arguments: rnd.bool() ? { status: rnd.pick(['open', 'done', 'all']) } : {} }),
  (rnd) => ({ name: 'complete_task', arguments: { id: `t${rnd.int(1, 8)}` } }),
];

export const sequence = (rnd) => Array.from({ length: rnd.int(3, 10) }, () => rnd.pick(STEPS)(rnd));

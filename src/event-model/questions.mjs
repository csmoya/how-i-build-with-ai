// Open questions reach whoever decides, on their own. A slice's `question` is a string or
// { ask, why, recommend }: what has to be decided, why it matters, and the answer the team recommends, in plain words.
// `ohc event-model --questions` sends the ones not sent yet to a command of your choice (a chat bot, a task tracker, a
// script) as JSON on stdin, and remembers them, so each question is asked once per wording. The answer comes back into
// the model as a `decision` with who and when.
import { createHash } from 'node:crypto';

export const normalizeQuestion = (q) => (typeof q === 'string' ? { ask: q } : { ...q });
export const questionHash = (q) => createHash('sha256').update(normalizeQuestion(q).ask).digest('hex').slice(0, 12);

export function openQuestions(model) {
  return model.slices.filter((s) => s.question).map((s) => ({ slice: s.id, title: s.title || s.id, ...normalizeQuestion(s.question), hash: questionHash(s.question) }));
}

// Questions whose current wording was not sent yet.
export const unsent = (questions, asked = {}) => questions.filter((q) => asked[q.slice] !== q.hash);

export function plainText(q) {
  return [`${q.title}: ${q.ask}`, q.why ? `  Why it matters: ${q.why}` : null, q.recommend ? `  Recommended: ${q.recommend}` : '  Recommended: (none yet)'].filter(Boolean).join('\n');
}

// A question without a recommendation is noise for whoever decides: the check names it.
export const withoutRecommendation = (questions) => questions.filter((q) => !q.recommend).map((q) => q.slice);

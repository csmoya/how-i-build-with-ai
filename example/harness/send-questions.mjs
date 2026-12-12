// Layer 8 · where Quill's open questions go. Swap this for a chat bot, a task tracker or an email: it gets the questions
// not sent yet as JSON on stdin ([{ slice, title, ask, why, recommend, hash }]). This one appends them to a file.
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';

const questions = JSON.parse(readFileSync(0, 'utf8'));
mkdirSync(new URL('../../reports/', import.meta.url), { recursive: true });
for (const q of questions) appendFileSync(new URL('../../reports/questions-sent.md', import.meta.url), `- **${q.title}**: ${q.ask}\n  Why: ${q.why}\n  Recommended: ${q.recommend}\n`);

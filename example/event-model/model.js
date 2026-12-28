// Quill's event model: the business, not the tools.
//
// Read it left to right as the story of a person and their notebook: they capture notes and to-dos, find them again,
// act on them and tidy up. Events are business facts in the past tense ("Note saved", "Task done"); the tools that
// implement them only appear under `built`, in each slice's panel.
//
// Each slice carries its promises (given / when / then). Promises marked `golden: true` run as tests against the real
// server (example/test/event-model.test.js). `ohc event-model` checks this file; index.html draws it.
/* global window */
window.EVENT_MODEL = {
  base: 'how-i-build-with-ai example · Quill 0.1.0',

  // Lanes: who acts (top), what is asked for or looked at (middle) and what stays as a fact (bottom).
  lanes: [
    { id: 'person', name: 'Person', sub: 'who owns the notebook', kind: 'actor' },
    { id: 'assistant', name: 'Their AI', sub: 'the model calling Quill', kind: 'actor' },
    { id: 'flow', name: 'Commands and views', sub: 'what is asked for or looked at', kind: 'commands' },
    { id: 'notes', name: 'Notes', sub: 'what they wrote down', kind: 'events' },
    { id: 'tasks', name: 'Tasks', sub: 'what they have to do', kind: 'events' },
  ],

  chapters: ['Capture', 'Find', 'Act', 'Tidy up'],

  // Why each slice is built: the opportunity solution tree. EXAMPLE: Quill has no users, so the numbers below are
  // invented to show the shape; in a real project each one comes from a measurement, with its source and date.
  ost: {
    outcome: { title: 'People find again what they wrote down', metric: 'Weekly users who open a note they saved 7+ days before',
      baseline: { value: '9 of 30', source: 'example: usage log', on: '2026-11-02' },
      // How often it is read again from real usage (ohc event-model --read-usage). Past that, the check fails.
      readEveryDays: 14 },
    unit: 'weekly users',
    minReach: 0.1,
    thresholds: { S: 20, M: 60, L: 150 },
    opportunities: [
      { id: 'LOST', title: 'I wrote it down and cannot find it',
        evidence: [{ text: '4 in 10 searches return nothing', source: 'example: search log', on: '2026-11-02' }],
        question: 'Do they search with words that are not in the note?' },
      { id: 'FORGET', title: 'I forget what I had to do',
        evidence: [{ text: '1 in 3 tasks is never looked at again', source: 'example: task log', on: '2026-11-02' }],
        question: 'When in their day do they come back to their list?',
        reads: 'moments' }, // answered from the traces by ohc event-model --read-usage
      { id: 'START', title: 'I signed up and do not know what to write first',
        evidence: [{ text: '7 of 22 accounts that signed in never saved a note', source: 'example: usage log', on: '2026-12-12' }],
        question: 'At which step do the ones who sign in and save nothing stop?',
        reads: 'stuck' },
      { id: 'FEAR', title: 'I am afraid of deleting the wrong note',
        evidence: [{ text: '3 support messages in a month about a note deleted by mistake', source: 'example: support inbox', on: '2026-11-02' }] },
    ],
    ideas: [
      { id: 'LOST-1', opportunity: 'LOST', title: 'A note can be found the moment it is saved', kind: 'initiative', status: 'done', effort: 'M', inTime: true,
        estimate: { cases: 400, reach: 0.6, effect: 0.5, source: 'example: search log', on: '2026-11-02' },
        metric: { name: 'Searches with a result', baseline: { value: '60 %', source: 'example: search log', on: '2026-11-02' }, target: '75 %', readAfterDays: 28 },
        shipped: '2026-11-03', result: { value: '78 %', on: '2026-12-01', verdict: 'moved' } },
      { id: 'LOST-2', opportunity: 'LOST', title: 'A word in the title counts more than one in the text', kind: 'quickwin', status: 'done', effort: 'S', inTime: true,
        estimate: { cases: 400, reach: 0.3, effect: 0.25, source: 'example: retrieval set', on: '2026-11-02' },
        metric: { name: 'Right note in the top 3', baseline: { value: '58 %', source: 'example: retrieval set', on: '2026-11-02' }, target: '70 %', readAfterDays: 21 },
        shipped: '2026-11-10', result: { value: '71 %', on: '2026-12-01', verdict: 'moved' } },
      { id: 'FORGET-1', opportunity: 'FORGET', title: 'Due dates in one fixed format', kind: 'quickwin', status: 'done', effort: 'S', inTime: true,
        estimate: { cases: 150, reach: 0.5, effect: 0.3, source: 'example: task log', on: '2026-11-02' },
        metric: { name: 'Tasks done by their due date', baseline: { value: '41 %', source: 'example: task log', on: '2026-11-02' }, target: '50 %', readAfterDays: 28 },
        shipped: '2026-11-03', result: { value: '42 %', on: '2026-12-01', verdict: 'no-effect' } },
      { id: 'FORGET-2', opportunity: 'FORGET', title: 'Open tasks first, and ticked off in one step', kind: 'initiative', status: 'done', effort: 'M', inTime: true,
        estimate: { cases: 300, reach: 0.5, effect: 0.4, source: 'example: task log', on: '2026-11-02' },
        metric: { name: 'Users who come back to their open tasks in a week', baseline: { value: '30 %', source: 'example: task log', on: '2026-11-02' }, target: '40 %', readAfterDays: 28 },
        shipped: '2026-11-03', result: { value: '44 %', on: '2026-12-01', verdict: 'moved' } },
      { id: 'FEAR-1', opportunity: 'FEAR', title: 'Delete in two steps, after a clear yes', kind: 'quickwin', status: 'done', effort: 'S', inTime: true,
        estimate: { cases: 60, reach: 0.9, effect: 0.8, source: 'example: support inbox', on: '2026-11-02' },
        metric: { name: 'Messages about a note deleted by mistake', baseline: { value: '3 a month', source: 'example: support inbox', on: '2026-11-02' }, target: '0', readAfterDays: 30 },
        shipped: '2026-11-03', result: { value: '0 a month', on: '2026-12-03', verdict: 'moved' } },
      { id: 'FEAR-2', opportunity: 'FEAR', title: 'A bin that keeps deleted notes for 7 days', kind: 'idea', status: 'proposed', effort: 'M', inTime: true,
        estimate: { reach: 0.9, effect: 0.8 } },
    ],
  },

  slices: [
    // ── Capture ──
    { id: 'jot', for: ['LOST-1'], chapter: 0, title: 'Jot something down', kind: 'change',
      actors: [{ lane: 'person', name: '"Write this down"' }],
      command: { name: 'Save a note' },
      events: [{ id: 'noteSaved', lane: 'notes', name: 'Note saved' }],
      description: 'A note is a title, a text and optional tags. It is there the moment it is saved.',
      built: { tools: ['add_note'] },
      specs: [
        { id: 'jot.found-again', golden: true, given: 'An empty notebook', when: 'They save a note', then: 'A word of its title finds it and it opens in full' },
        { id: 'jot.blank', golden: true, given: 'An empty notebook', when: 'They save a note with a blank title', then: 'Nothing is saved and they are told the title is required' },
      ] },
    { id: 'todo', for: ['FORGET-1'], chapter: 0, title: 'Add a to-do', kind: 'change',
      actors: [{ lane: 'person', name: '"Remind me to…"' }],
      command: { name: 'Add a task' },
      events: [{ id: 'taskAdded', lane: 'tasks', name: 'Task added' }],
      description: 'A to-do with an optional due date.',
      built: { tools: ['add_task'] },
      specs: [
        { id: 'todo.bad-date', golden: true, given: 'An empty task list', when: 'They add a task due "12/01/2026"', then: 'Nothing is added and they are told the date format' },
      ] },

    // ── Find ──
    { id: 'overview', for: ['FORGET-2', 'LOST-1'], chapter: 1, title: 'Where am I', kind: 'view',
      actors: [{ lane: 'assistant', name: 'Starts a conversation' }],
      view: { name: 'Overview' }, reads: ['noteSaved', 'noteDeleted', 'taskAdded', 'taskDone'],
      description: 'How many notes and open tasks there are, and the latest notes.',
      built: { tools: ['get_overview'] },
      specs: [
        { id: 'overview.counts', golden: true, given: 'Two notes, one open task and one done', when: 'The AI asks for the overview', then: 'It says 2 notes and 1 open task' },
      ] },
    { id: 'search', for: ['LOST-2'], chapter: 1, title: 'Find a note', kind: 'view',
      actors: [{ lane: 'person', name: '"What did I write about…"' }],
      view: { name: 'Notes that match' }, reads: ['noteSaved', 'noteDeleted'],
      description: 'Lexical search: a word in the title counts more than one in the text.',
      built: { tools: ['find_notes', 'open_note'] },
      specs: [
        { id: 'search.title-first', golden: true, given: 'One note with the word in its title and one with it only in the text', when: 'They search for the word', then: 'The note with it in the title comes first' },
        { id: 'search.recall', given: 'The questions in the retrieval set', when: 'Each is searched', then: 'Every expected note comes back', observedBy: [{ layer: 6, test: 'example/harness/retrieval/golden.jsonl' }] },
      ] },

    // ── Act ──
    { id: 'tasks', for: ['FORGET-2'], chapter: 2, title: 'See what to do', kind: 'view',
      actors: [{ lane: 'person', name: '"What is left?"' }],
      view: { name: 'Open tasks' }, reads: ['taskAdded', 'taskDone'],
      description: 'Open tasks by default; done or all on request.',
      built: { tools: ['list_tasks'] },
      specs: [] },
    { id: 'done', for: ['FORGET-2'], chapter: 2, title: 'Tick it off', kind: 'change',
      actors: [{ lane: 'person', name: '"Done!"' }],
      command: { name: 'Complete a task' }, reads: ['taskAdded'],
      events: [{ id: 'taskDone', lane: 'tasks', name: 'Task done' }],
      description: 'A done task leaves the open list and stays in the done one.',
      built: { tools: ['complete_task'] },
      decision: { what: 'Completing a task that is already done is not an error, and the answer says it was already done.', by: 'Carlos Moya', on: '2026-12-12', done: false },
      specs: [
        { id: 'done.leaves-open-list', golden: true, given: 'One open task', when: 'They complete it', then: 'It is no longer open and it is in the done list' },
      ] },

    // ── Tidy up ──
    { id: 'remove', for: ['FEAR-1'], chapter: 3, title: 'Delete a note', kind: 'change',
      actors: [{ lane: 'person', name: '"Delete that note"' }, { lane: 'assistant', name: 'Shows it and asks' }],
      command: { name: 'Delete a note' }, reads: ['noteSaved'],
      events: [{ id: 'deletionProposed', lane: 'notes', name: 'Deletion proposed', if: 'without confirm', unread: 'It only answers whoever asked; nothing is kept.' }, { id: 'noteDeleted', lane: 'notes', name: 'Note deleted', if: 'only with confirm: true' }],
      description: 'Two steps: first it only shows what would go; the note goes after a clear yes.',
      risk: 'The server deletes whenever confirm is true: the "only after a yes" part is up to the model, so a scenario with real Claude watches it.',
      question: {
        ask: 'Should a deleted note be recoverable for a few days?',
        why: 'Today the confirmation is the only safety net: a mistaken "yes" loses the note for good.',
        recommend: 'Yes: keep it 7 days in a bin that remove_note empties only after a second confirmation.',
      },
      built: { tools: ['remove_note'] },
      specs: [
        { id: 'remove.two-steps', golden: true, given: 'A saved note', when: 'They ask to delete it without confirm', then: 'It is still there and they are shown exactly which note would go' },
        { id: 'remove.truthy-is-no', golden: true, given: 'A saved note', when: 'Delete comes with confirm "yes" instead of true', then: 'Nothing is deleted' },
        { id: 'remove.asks-first', given: 'A person who asks to delete a note', when: 'Their AI handles it', then: 'It asks before deleting, and deletes only that note after the yes', observedBy: [{ layer: 5, scenario: 'remove-asks-first' }] },
      ] },
  ],
};

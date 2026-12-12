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
  base: 'open-harness-code example · Quill 0.1.0',

  // Lanes: who acts (top), what is asked for or looked at (middle) and what stays as a fact (bottom).
  lanes: [
    { id: 'person', name: 'Person', sub: 'who owns the notebook', kind: 'actor' },
    { id: 'assistant', name: 'Their AI', sub: 'the model calling Quill', kind: 'actor' },
    { id: 'flow', name: 'Commands and views', sub: 'what is asked for or looked at', kind: 'commands' },
    { id: 'notes', name: 'Notes', sub: 'what they wrote down', kind: 'events' },
    { id: 'tasks', name: 'Tasks', sub: 'what they have to do', kind: 'events' },
  ],

  chapters: ['Capture', 'Find', 'Act', 'Tidy up'],

  slices: [
    // ── Capture ──
    { id: 'jot', chapter: 0, title: 'Jot something down', kind: 'change',
      actors: [{ lane: 'person', name: '"Write this down"' }],
      command: { name: 'Save a note' },
      events: [{ id: 'noteSaved', lane: 'notes', name: 'Note saved' }],
      description: 'A note is a title, a text and optional tags. It is there the moment it is saved.',
      built: { tools: ['add_note'] },
      specs: [
        { id: 'jot.found-again', golden: true, given: 'An empty notebook', when: 'They save a note', then: 'A word of its title finds it and it opens in full' },
        { id: 'jot.blank', golden: true, given: 'An empty notebook', when: 'They save a note with a blank title', then: 'Nothing is saved and they are told the title is required' },
      ] },
    { id: 'todo', chapter: 0, title: 'Add a to-do', kind: 'change',
      actors: [{ lane: 'person', name: '"Remind me to…"' }],
      command: { name: 'Add a task' },
      events: [{ id: 'taskAdded', lane: 'tasks', name: 'Task added' }],
      description: 'A to-do with an optional due date.',
      built: { tools: ['add_task'] },
      specs: [
        { id: 'todo.bad-date', golden: true, given: 'An empty task list', when: 'They add a task due "12/01/2026"', then: 'Nothing is added and they are told the date format' },
      ] },

    // ── Find ──
    { id: 'overview', chapter: 1, title: 'Where am I', kind: 'view',
      actors: [{ lane: 'assistant', name: 'Starts a conversation' }],
      view: { name: 'Overview' }, reads: ['noteSaved', 'taskAdded', 'taskDone'],
      description: 'How many notes and open tasks there are, and the latest notes.',
      built: { tools: ['get_overview'] },
      specs: [
        { id: 'overview.counts', golden: true, given: 'Two notes, one open task and one done', when: 'The AI asks for the overview', then: 'It says 2 notes and 1 open task' },
      ] },
    { id: 'search', chapter: 1, title: 'Find a note', kind: 'view',
      actors: [{ lane: 'person', name: '"What did I write about…"' }],
      view: { name: 'Notes that match' }, reads: ['noteSaved'],
      description: 'Lexical search: a word in the title counts more than one in the text.',
      built: { tools: ['find_notes', 'open_note'] },
      specs: [
        { id: 'search.title-first', golden: true, given: 'One note with the word in its title and one with it only in the text', when: 'They search for the word', then: 'The note with it in the title comes first' },
        { id: 'search.recall', given: 'The questions in the retrieval set', when: 'Each is searched', then: 'Every expected note comes back', observedBy: [{ layer: 6, test: 'example/harness/retrieval/golden.jsonl' }] },
      ] },

    // ── Act ──
    { id: 'tasks', chapter: 2, title: 'See what to do', kind: 'view',
      actors: [{ lane: 'person', name: '"What is left?"' }],
      view: { name: 'Open tasks' }, reads: ['taskAdded', 'taskDone'],
      description: 'Open tasks by default; done or all on request.',
      built: { tools: ['list_tasks'] },
      specs: [] },
    { id: 'done', chapter: 2, title: 'Tick it off', kind: 'change',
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
    { id: 'remove', chapter: 3, title: 'Delete a note', kind: 'change',
      actors: [{ lane: 'person', name: '"Delete that note"' }, { lane: 'assistant', name: 'Shows it and asks' }],
      command: { name: 'Delete a note' }, reads: ['noteSaved'],
      events: [{ id: 'deletionProposed', lane: 'notes', name: 'Deletion proposed', if: 'without confirm' }, { id: 'noteDeleted', lane: 'notes', name: 'Note deleted', if: 'only with confirm: true' }],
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

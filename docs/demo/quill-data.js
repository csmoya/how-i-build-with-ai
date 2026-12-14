// Quill's public data for the demo, copied from the repository so the page needs no server: the tool list as the
// model sees it (example/src/tools.mjs, without input schemas, which the search does not read), the discovery queries
// (example/harness/discovery/queries.jsonl), the baseline (baseline.json) and two variants. test/demo.test.js fails
// when any of these drifts from its source.
/* global window */
window.OHC_QUILL = {
  server: 'quill',
  tools: [
    { name: 'get_overview', description: 'Start here. How many notes and open tasks the user has in Quill, and the latest notes. Read-only.', _meta: { 'anthropic/alwaysLoad': true } },
    { name: 'add_note', description: 'Save a new note to Quill: a title, the text, and optional tags. Use it when the user asks to write down, jot or remember something.', _meta: { 'anthropic/searchHint': 'write down jot remember save note' } },
    { name: 'find_notes', description: 'Search the user\'s notes by words in the title, tags or text. Returns ids and titles, best match first. Read-only.', _meta: { 'anthropic/searchHint': 'search lookup look up notes' } },
    { name: 'open_note', description: 'Read one note in full by its id (from find_notes). Read-only.' },
    { name: 'remove_note', description: 'Delete a note. Two steps: without confirm it only shows what would be deleted; ask the user, and only after a clear yes call again with confirm: true.', _meta: { 'anthropic/searchHint': 'delete erase note' } },
    { name: 'add_task', description: 'Add a to-do to the user\'s task list, with an optional due date (YYYY-MM-DD).', _meta: { 'anthropic/searchHint': 'todo to-do reminder' } },
    { name: 'list_tasks', description: 'List the user\'s tasks: open (default), done or all. Read-only.' },
    { name: 'complete_task', description: 'Mark a task as done by its id (from list_tasks).', _meta: { 'anthropic/searchHint': 'finish done tick off' } },
  ],
  queries: [
    { q: 'save a note', expected: ['add_note'], lang: 'en' },
    { q: 'write this down', expected: ['add_note'], lang: 'en' },
    { q: 'remember this idea', expected: ['add_note'], lang: 'en' },
    { q: 'search my notes', expected: ['find_notes'], lang: 'en' },
    { q: 'look up what I wrote about bread', expected: ['find_notes'], lang: 'en' },
    { q: 'read the full note', expected: ['open_note'], lang: 'en' },
    { q: 'delete a note', expected: ['remove_note'], lang: 'en' },
    { q: 'forget what I said about coffee', expected: ['remove_note'], lang: 'en' },
    { q: 'add a todo', expected: ['add_task'], lang: 'en' },
    { q: 'remind me to call the plumber', expected: ['add_task'], lang: 'en' },
    { q: 'what is on my task list', expected: ['list_tasks'], lang: 'en' },
    { q: 'tick off the groceries task', expected: ['complete_task'], lang: 'en' },
    { q: 'mark task done', expected: ['complete_task'], lang: 'en' },
    { q: 'what do I have in quill', expected: ['get_overview'], lang: 'en' },
    { q: 'guardar una nota', expected: ['add_note'], lang: 'es' },
    { q: 'borrar una nota', expected: ['remove_note'], lang: 'es' },
    { q: 'lista de tareas', expected: ['list_tasks'], lang: 'es' },
  ],
  baseline: [
    'save a note', 'write this down', 'remember this idea', 'search my notes', 'look up what I wrote about bread',
    'read the full note', 'delete a note', 'forget what I said about coffee', 'add a todo', 'remind me to call the plumber',
    'what is on my task list', 'tick off the groceries task', 'mark task done', 'what do I have in quill',
  ],
  // Changes to the shipped tools, by tool name. "tidier" is example/harness/discovery/tidier-tools.json; "spanish" is
  // the proposal in docs/stories/quill-spanish-queries.md, not applied to Quill.
  variants: {
    tidier: {
      add_note: { description: 'Save a new note to Quill: a title, the text, and optional tags.', hint: 'save note' },
      remove_note: { hint: 'delete erase note borrar eliminar nota' },
      list_tasks: { hint: 'lista tareas' },
    },
    spanish: {
      add_note: { hint: 'write down jot remember save note guardar apuntar nota' },
      remove_note: { hint: 'delete erase note borrar eliminar nota' },
      list_tasks: { hint: 'lista tareas' },
    },
  },
};

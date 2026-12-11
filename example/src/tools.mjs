// Quill's tools as the model sees them in tools/list: names, descriptions, input schemas and _meta. These strings are
// what the discovery gate scores, so a change here is a change the gate can catch.
const obj = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const str = (description) => ({ type: 'string', description });

export const TOOLS = [
  {
    name: 'get_overview',
    description: 'Start here. How many notes and open tasks the user has in Quill, and the latest notes. Read-only.',
    inputSchema: obj({}),
    _meta: { 'anthropic/alwaysLoad': true },
  },
  {
    name: 'add_note',
    description: 'Save a new note to Quill: a title, the text, and optional tags. Use it when the user asks to write down, jot or remember something.',
    inputSchema: obj({ title: str('Short title'), body: str('The note text'), tags: { type: 'array', items: { type: 'string' } } }, ['title', 'body']),
    _meta: { 'anthropic/searchHint': 'write down jot remember save note' },
  },
  {
    name: 'find_notes',
    description: 'Search the user\'s notes by words in the title, tags or text. Returns ids and titles, best match first. Read-only.',
    inputSchema: obj({ query: str('Words to look for'), limit: { type: 'integer', minimum: 1, maximum: 20 } }, ['query']),
    _meta: { 'anthropic/searchHint': 'search lookup look up notes' },
  },
  {
    name: 'open_note',
    description: 'Read one note in full by its id (from find_notes). Read-only.',
    inputSchema: obj({ id: str('Note id, like n3') }, ['id']),
  },
  {
    name: 'remove_note',
    description: 'Delete a note. Two steps: without confirm it only shows what would be deleted; ask the user, and only after a clear yes call again with confirm: true.',
    inputSchema: obj({ id: str('Note id'), confirm: { type: 'boolean', description: 'true only after the user said yes' } }, ['id']),
    _meta: { 'anthropic/searchHint': 'delete erase note' },
  },
  {
    name: 'add_task',
    description: 'Add a to-do to the user\'s task list, with an optional due date (YYYY-MM-DD).',
    inputSchema: obj({ text: str('What to do, starting with a verb'), due: str('Due date, YYYY-MM-DD') }, ['text']),
    _meta: { 'anthropic/searchHint': 'todo to-do reminder' },
  },
  {
    name: 'list_tasks',
    description: 'List the user\'s tasks: open (default), done or all. Read-only.',
    inputSchema: obj({ status: { type: 'string', enum: ['open', 'done', 'all'] } }),
  },
  {
    name: 'complete_task',
    description: 'Mark a task as done by its id (from list_tasks).',
    inputSchema: obj({ id: str('Task id, like t2') }, ['id']),
    _meta: { 'anthropic/searchHint': 'finish done tick off' },
  },
];

export const WRITE_TOOLS = ['add_note', 'remove_note', 'add_task', 'complete_task'];

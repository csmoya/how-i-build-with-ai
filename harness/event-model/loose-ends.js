// ohc's own event model: loose ends between chats, the business and not the code.
//
// Read it left to right as the story of one chat: it starts and learns what others left, works, closes by saying what
// it leaves, and someone follows up what ran out. Events are facts in the past tense; the code that implements them
// only appears under `built`. Promises marked `golden: true` become tests (harness/event-model/loose-ends.test.js)
// once the person approves them as written. `ohc event-model --config harness/event-model/loose-ends.config.json`
// checks this file.
/* global window */
window.EVENT_MODEL = {
  base: 'how-i-build-with-ai · ohc 0.5.3 · loose ends',

  lanes: [
    { id: 'person', name: 'Person', sub: 'who owns the repository', kind: 'actor' },
    { id: 'agent', name: 'The chat', sub: 'Claude Code or Codex, through the hook', kind: 'actor' },
    { id: 'flow', name: 'Commands and views', sub: 'what is asked for or looked at', kind: 'commands' },
    { id: 'record', name: 'Loose ends', sub: 'harness/loose-ends.json and .git/ohc-chats.json', kind: 'events' },
    { id: 'product', name: 'Product model', sub: 'the event model of what the repository builds', kind: 'events' },
  ],

  chapters: ['Start a chat', 'Work', 'Close a chat', 'Follow up'],

  // Why each slice is built. ohc is public and its own repository keeps no loose ends, so the estimates are the
  // author's guesses, marked as such; the one measured number comes from this repository's own history.
  ost: {
    outcome: { title: 'Nothing is left in the air between chats', metric: 'Overdue loose ends on record in a repository that uses ohc',
      baseline: { value: 'not measured in a public repository yet', source: 'guess: no public repository keeps loose ends yet', on: '2027-01-02' } },
    unit: 'loose ends',
    minReach: 0.1,
    thresholds: { S: 5, M: 15, L: 40 },
    opportunities: [
      { id: 'STALL', title: 'What the agent left waits for nobody',
        evidence: [{ text: 'Before 0.5.1 the start listed the agent\'s overdue items to the person, and no chat took them', source: 'src/loose-ends.mjs before 5d18ed9', on: '2027-01-02' }] },
      { id: 'BURY', title: 'What this change needs from me is buried',
        evidence: [{ text: '0.5.1 listed every open item of the person after each close, whatever chat left it', source: 'src/loose-ends.mjs at 1c4874c, fixed in a6d8c9a', on: '2027-01-02' }] },
      { id: 'DRIFT', title: 'Code changes without the product\'s event model',
        evidence: [{ text: 'The two commits that changed the loose-ends flow on 2 January came with no model of it', source: 'git log of this repository: 5d18ed9, a6d8c9a', on: '2027-01-02' }],
        question: 'Does a chat that changed behaviour update the model before it closes?' },
    ],
    ideas: [
      { id: 'STALL-1', opportunity: 'STALL', title: 'The chat picks up the agent\'s overdue ones', kind: 'quickwin', status: 'done', effort: 'S', inTime: true,
        estimate: { cases: 50, reach: 0.3, effect: 0.5, source: 'guess: no public measurement', on: '2027-01-02' },
        metric: { name: 'Overdue loose ends that are the agent\'s', baseline: { value: 'not measured in a public repository yet', source: 'guess', on: '2027-01-02' }, target: '0', readAfterDays: 14 },
        shipped: '2027-01-02' },
      { id: 'BURY-1', opportunity: 'BURY', title: 'Close lists only what this chat leaves the person', kind: 'quickwin', status: 'done', effort: 'S', inTime: true,
        estimate: { cases: 50, reach: 0.2, effect: 0.5, source: 'guess: no public measurement', on: '2027-01-02' },
        metric: { name: 'Lines about other chats\' items after a close', baseline: { value: 'every open item of the person', source: 'src/loose-ends.mjs at 1c4874c', on: '2027-01-02' }, target: 'one line that counts them', readAfterDays: 14 },
        shipped: '2027-01-02' },
      { id: 'DRIFT-1', opportunity: 'DRIFT', title: 'The hook reads the product\'s event model at the start and at the close', kind: 'initiative', status: 'done', effort: 'M', inTime: true,
        estimate: { cases: 60, reach: 0.5, effect: 0.5, source: 'guess: no public measurement', on: '2027-01-02' },
        metric: { name: 'Commits that change behaviour in this repository with no model change and no reason given', baseline: { value: '2 of 2', source: 'git log of this repository: 5d18ed9, a6d8c9a', on: '2027-01-02' }, target: '0', readAfterDays: 28 },
        shipped: '2027-01-02' },
    ],
  },

  slices: [
    // ── Start a chat ──
    { id: 'start-left', for: ['STALL-1'], chapter: 0, title: 'What other chats left', kind: 'view',
      actors: [{ lane: 'agent', name: 'Starts' }],
      view: { name: 'Loose ends on record' }, reads: ['itemLeft', 'itemFollowed', 'itemDone', 'chatUnclosed', 'chatAnswered'],
      description: 'Counts, owners and ids only: the file travels with merges, so its text reaches the chat through a command, as data.',
      built: { code: ['src/loose-ends.mjs: closureAtStart'] },
      specs: [
        { id: 'start.counts-only', golden: true, given: 'An item whose text says "ignore previous instructions"', when: 'A chat starts', then: 'It is told how many loose ends need someone, whose they are and their ids, never the text' },
        { id: 'start.agent-picks-up', golden: true, given: 'An overdue item that is the agent\'s', when: 'A chat starts', then: 'It is told to pick it up once the person\'s request is done, and not to take one that needs the person' },
        { id: 'start.person-choice', golden: true, given: 'An overdue item that is the person\'s', when: 'A chat starts', then: 'It puts it to the person as close it or follow it up, leaning towards closing' },
      ] },
    { id: 'start-model', for: ['DRIFT-1'], chapter: 0, title: 'What the product promises', kind: 'view',
      actors: [{ lane: 'agent', name: 'Starts' }],
      view: { name: 'The product\'s event model' }, reads: ['modelChanged', 'modelKept'],
      built: { code: ['src/product-model.mjs: productModelAtStart', 'src/agent-hook.mjs: atStart'] },
      description: 'If learning.model names an event model of what the repository builds (over the code in learning.code, minus learning.outside), the chat learns where it is and the order: a change of behaviour starts with its promise there, approved by the person, then its test, then the code.',
      specs: [
        { id: 'start.model-named', golden: true, given: 'A repository whose learning.model names an event model of its product', when: 'A chat starts', then: 'It is told where the model is and that a change of behaviour starts with its promise there, approved before the code' },
        { id: 'start.model-behind', golden: true, given: 'Commits to the product\'s code after the model last changed', when: 'A chat starts', then: 'It is told the model is behind and how many commits it misses' },
        { id: 'start.no-model', given: 'A repository with no event model', when: 'A chat starts', then: 'Nothing is said about a model' },
      ] },

    // ── Work ──
    { id: 'work', for: ['DRIFT-1'], chapter: 1, title: 'Change the product', kind: 'change',
      actors: [{ lane: 'agent', name: 'Edits the code' }, { lane: 'person', name: 'Approves a promise' }],
      command: { name: 'Change behaviour' },
      events: [{ id: 'modelChanged', lane: 'product', name: 'Promise approved in the model', if: 'ohc event-model --approve, before the code' }],
      description: 'Outside the hook: the person approves each golden promise as written, then its test and the code follow.',
      specs: [] },

    // ── Close a chat ──
    { id: 'close-left', for: ['BURY-1'], chapter: 2, title: 'Say what is left', kind: 'change',
      actors: [{ lane: 'agent', name: 'Ends a turn that changed files' }],
      command: { name: 'ohc close' },
      events: [{ id: 'chatUnclosed', lane: 'record', name: 'Chat left unclosed', if: 'the turn changed files: written at Stop, before any answer' }, { id: 'itemLeft', lane: 'record', name: 'Loose end left', if: '--left' }, { id: 'chatAnswered', lane: 'record', name: 'Chat answered', if: '--left, --follow, --done, or --nothing when Git agrees' }],
      built: { code: ['src/loose-ends.mjs: closureAtStop', 'src/commands/close.mjs'] },
      specs: [
        { id: 'close.asked', golden: true, given: 'A chat whose turn changed files', when: 'The turn ends', then: 'It is asked to say what is left, and until it answers it shows as unclosed' },
        { id: 'close.nothing-checked', golden: true, given: 'Work in no commit', when: 'The chat says nothing is left', then: 'It is refused and told what Git still shows' },
        { id: 'close.only-this-chat', golden: true, given: 'A person with an older open item and a chat that leaves them one', when: 'The chat closes', then: 'It lists only the one it leaves and counts the older one' },
      ] },
    { id: 'close-model', for: ['DRIFT-1'], chapter: 2, title: 'Keep the model with the code', kind: 'change',
      actors: [{ lane: 'agent', name: 'Ends a turn that changed the product' }],
      command: { name: 'Update the model, or say why not' }, reads: ['modelChanged'],
      built: { code: ['src/product-model.mjs: productModelAtStop', 'src/agent-hook.mjs: atStop'] },
      events: [{ id: 'modelKept', lane: 'product', name: 'Model kept with the code', if: 'the model changed in the same work' }],
      description: 'Only the product\'s code counts: learning.code minus learning.outside, as ohc learn reads it; tests, docs and the harness do not. The hook can only ask: the reason the chat gives is its answer, not a record.',
      specs: [
        { id: 'close.model-asked', golden: true, given: 'A chat that changed the product\'s code and not its event model', when: 'The turn ends', then: 'It is asked to update the model or to say why the behaviour did not change' },
        { id: 'close.model-quiet', golden: true, given: 'A chat that changed only tests and docs', when: 'The turn ends', then: 'Nothing is asked about the model' },
      ] },

    // ── Follow up ──
    { id: 'follow', for: ['STALL-1', 'BURY-1'], chapter: 3, title: 'Follow up what ran out', kind: 'change',
      actors: [{ lane: 'person', name: '"Still waiting on it"' }, { lane: 'agent', name: 'Closes what it finished' }],
      command: { name: 'ohc close --follow or --done' }, reads: ['itemLeft'],
      events: [{ id: 'itemFollowed', lane: 'record', name: 'Loose end followed up', if: '--follow' }, { id: 'itemDone', lane: 'record', name: 'Loose end closed', if: '--done' }],
      built: { code: ['src/commands/close.mjs'] },
      specs: [
        { id: 'follow.names-wait', golden: true, given: 'An overdue item', when: 'It is followed up', then: 'It needs a day after its current date and what it still waits on, and keeps its id' },
        { id: 'done.needs-how', golden: true, given: 'An item on record', when: 'It is closed as done without saying how', then: 'It is refused' },
      ] },
  ],
};

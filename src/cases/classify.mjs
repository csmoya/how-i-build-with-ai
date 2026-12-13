// The class of a proposal says where it gets fixed. It is a proposal with its rule in plain sight, not a verdict.
//   defect               the code failed: a tool returned nothing, or the server answered 5xx. Fix it in the source.
//   missing-instruction  the model called the tool wrong, read the error and got it right on the next call: what it
//                        needed was in the error message and not in the description. Fix the description or the skill.
//   not-followed         the instruction exists and the model skipped it: the server says so every time it has to
//                        brake the model (the `brakes` of the config). Fix the wording, pin it with a scenario.
//   unclassified         a person has to read the tool description to decide between the three. The code does not guess.

export const CLASSES = ['defect', 'missing-instruction', 'not-followed', 'unclassified'];
export const UNKNOWN_ROUTE = '(unknown route)';

const share = (n, of) => n * 2 > of;

const server5xx = (g) => (g.message === UNKNOWN_ROUTE
  ? { class: 'unclassified', rule: 'a 5xx recorded without its route: there is nothing to reproduce it with' }
  : { class: 'defect', rule: 'the server answered 5xx' });

const brake = (g, opts) => ({ class: 'not-followed',
  rule: `the server had to brake the model: ${opts.brakes[g.message] ?? g.message}` });

function toolError(g, opts) {
  if (g.unrecorded) return { class: 'unclassified', rule: `before ${opts.messagesSince}, when the trace did not keep error messages: it is not known what failed` };
  if (!g.message) return { class: 'defect', rule: 'the tool failed without an error message: it returned nothing' };
  const recovered = g.next.recovers || 0;
  if (share(recovered, g.times)) return { class: 'missing-instruction', rule: `in ${recovered} of ${g.times} the model got it right right after reading the error` };
  const batch = g.next.batch || 0;
  if (share(batch, g.times)) return { class: 'unclassified', rule: `${batch} of ${g.times} come from a batch of calls: not a model that errs and corrects, look at what the batch asks` };
  return { class: 'unclassified', rule: 'an error with a message and no clear recovery: compare it with the tool description' };
}

const feedback = (g) => (g.report?.kind === 'missing-capability'
  ? { class: 'unclassified', rule: 'the agent says a capability is missing: decide whether it exists and was not found, or does not exist' }
  : { class: 'unclassified', rule: 'written by an agent: a person has to read the case' });

const BY_ORIGIN = { 'server-5xx': server5xx, brake, 'tool-error': toolError, 'agent-feedback': feedback };

export const classify = (g, opts = { brakes: {} }) => (BY_ORIGIN[g.origin] ?? feedback)(g, opts);

// What would have to be written before fixing it: one sentence. The test is written by reading the case, not generated.
const NEEDS = {
  'server-5xx': (g) => (g.message === UNKNOWN_ROUTE
    ? 'No case: no route to reproduce it with. Once the server records the route, it will show up with it.'
    : `A test that reproduces the 5xx on ${g.message} and demands a controlled response.`),
  brake: (g) => `A scenario that leads the model into that situation and demands that ${g.message} is not hit.`,
  'tool-error': (g) => {
    if (g.unrecorded) return 'No case: there is no message to reproduce it with. If it happens again it will show up with its message.';
    if (!g.message) return `A unit test calling ${g.tool} with what fails today and demanding an error with text.`;
    return `A scenario that leads the model to ${g.tool} and checks that its first call is already valid.`;
  },
  'agent-feedback': (g) => `A test or scenario that reproduces the report${g.tool ? ` with ${g.tool}` : ''}, written from its repro.`,
};

export const testNeeded = (g) => (NEEDS[g.origin] ?? NEEDS['agent-feedback'])(g);

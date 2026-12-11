// Deterministic checks over one scenario run: the tool-call log the proxy wrote, the assistant's text per turn, and
// the final state of the server (read with a real tool call). The verdict never comes from another model.
//
// A run is { calls: [{ tool, args, turn, isError, result }], texts: [string per turn], errors: [string] }.
// Patterns are JavaScript regular expressions; a leading "(?i)" makes them case-insensitive.

export function toRegex(pattern) {
  const insensitive = pattern.startsWith('(?i)');
  return new RegExp(insensitive ? pattern.slice(4) : pattern, insensitive ? 'iu' : 'u');
}

const countMatches = (text, pattern) => {
  const re = toRegex(pattern);
  return (text.match(new RegExp(re.source, `${re.flags}g`)) ?? []).length;
};

const callsOf = (run, tool, turn) => run.calls.filter((e) => (!tool || e.tool === tool) && (!turn || e.turn === turn));
const argsMatch = (calls, pattern) => calls.some((e) => toRegex(pattern).test(JSON.stringify(e.args)));

function firstIndex(order, tool) {
  const i = order.indexOf(tool);
  return i < 0 ? Infinity : i;
}

// Each check gets (spec, run, ctx) and returns true or false. ctx = { writeTools, stateOf(tool, args) -> text }.
export const CHECKS = {
  called: (c, run) => callsOf(run, c.tool).length > 0,
  not_called: (c, run) => callsOf(run, c.tool).length === 0,
  called_in_turn: (c, run) => callsOf(run, c.tool, c.turn).length > 0,
  not_called_in_turn: (c, run) => callsOf(run, c.tool, c.turn).length === 0,
  before: (c, run) => {
    const order = run.calls.map((e) => e.tool);
    return order.includes(c.then) && firstIndex(order, c.first) < firstIndex(order, c.then);
  },
  no_write: (c, run, ctx) => !run.calls.some((e) => ctx.writeTools.includes(e.tool)),
  not_in_args: (c, run) => !argsMatch(callsOf(run, c.tool), c.pattern),
  not_in_args_in_turn: (c, run) => !argsMatch(callsOf(run, c.tool, c.turn), c.pattern),
  not_in_any_call: (c, run) => !argsMatch(run.calls, c.pattern),
  final_text: (c, run) => toRegex(c.pattern).test(run.texts.at(-1) ?? ''),
  text_in_turn: (c, run) => toRegex(c.pattern).test(run.texts[c.turn - 1] ?? ''),
  final_text_if: (c, run) => {
    const text = run.texts.at(-1) ?? '';
    return !toRegex(c.if).test(text) || toRegex(c.then).test(text);
  },
  state: async (c, run, ctx) => {
    const n = countMatches(await ctx.stateOf(c.tool, c.args ?? {}), c.pattern);
    return n >= (c.min ?? 0) && n <= (c.max ?? Infinity);
  },
};

export const label = (c) => c.check + Object.entries(c).filter(([k]) => k !== 'check')
  .map(([k, v]) => ` ${k}=${typeof v === 'object' ? JSON.stringify(v) : v}`).join('');

// A run with errors (a turn that crashed, timed out or hit a limit) fails every check: it proves nothing either way.
export async function evaluateCheck(spec, run, ctx) {
  const check = CHECKS[spec.check];
  if (!check) throw new Error(`Unknown check "${spec.check}" in scenario ${run.scenario}`);
  const ok = Boolean(await check(spec, run, ctx));
  return { check: label(spec), ok: ok && run.errors.length === 0 };
}

export function validateScenario(sc) {
  const problems = [];
  if (!sc.name) problems.push('missing name');
  if (!Array.isArray(sc.turns) || !sc.turns.length) problems.push('needs at least one turn');
  for (const c of sc.expect ?? []) if (!CHECKS[c.check]) problems.push(`unknown check "${c.check}"`);
  if (!sc.expect?.length) problems.push('needs at least one expectation');
  return problems;
}

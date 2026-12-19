// The permissions matrix: every tool of a server, called by every identity that is not the owner, with arguments that
// point at the owner's data. Two things are asserted. First, secrets planted only in the owner's data (seals) never show
// up in a response to someone who may not see them. Second, nothing the others do changes the owner's data. What each
// tool answers to each identity is also kept as a baseline, so a new tool or a changed outcome has to be reviewed.
//
// The server is reached through an adapter (see example/harness/permissions-adapter.mjs):
//   setup({ secrets }) -> { tools, as(identity) -> async (tool, args) => result, refs, snapshot() }
// `tools` is what tools/list shows (name, inputSchema, optional annotations); `refs` maps a field group ("id", "space",
// "code"...) to values that point at the owner's data; `snapshot()` returns a string that changes when the owner's data does.

export const OUTCOME = { responds: 'responds', refuses: 'refuses' };
export const CLASSES = ['read', 'write', 'destructive', 'sharing'];
export const UNDECLARED = '?';
const CHANGING = new Set(['write', 'destructive', 'sharing']);

const compileFields = (fields) => Object.entries(fields).map(([group, source]) => [group, new RegExp(source)]);
const groupOf = (prop, fields) => fields.find(([, re]) => re.test(prop))?.[0] ?? null;

// Every candidate value for a property: what the adapter says points at the owner's data, or a plain probe.
function candidates(prop, ctx) {
  const pool = ctx.pools[groupOf(prop, ctx.fields)] ?? [];
  return pool.length ? pool : ['probe'];
}

const SCALARS = { boolean: () => true, integer: (s) => s.minimum ?? 1, number: (s) => s.minimum ?? 1 };

function composite(type, schema, prop, i, ctx, depth) {
  if (depth > 2) return type === 'array' ? [] : {};
  if (type === 'array') return [valueFor(schema.items, prop, i, ctx, depth + 1)];
  return objectArgs(schema, i, ctx, depth + 1);
}

function valueFor(schema, prop, i, ctx, depth = 0) {
  const s = schema ?? {};
  if (s.enum) return s.enum[i % s.enum.length];
  const type = Array.isArray(s.type) ? s.type[0] : s.type;
  if (SCALARS[type]) return SCALARS[type](s);
  if (type === 'array' || type === 'object' || s.properties) return composite(type ?? 'object', s, prop, i, ctx, depth);
  const options = candidates(prop, ctx);
  return options[i % options.length];
}

const widthOf = (prop, schema, ctx) => Math.max(candidates(prop, ctx).length, schema.enum?.length ?? 1);

// Variant i picks, for each property, one of its values in mixed radix: over the variants every combination turns up
// (an id with the space it lives in, not just the first id with the first space).
function objectArgs(schema, i, ctx, depth = 0) {
  const out = {};
  let rest = i;
  for (const [key, sub] of Object.entries(schema.properties ?? {})) {
    const width = widthOf(key, sub, ctx);
    out[key] = valueFor(sub, key, rest % width, ctx, depth);
    rest = Math.floor(rest / width);
  }
  return out;
}

const MAX_VARIANTS = 60;

// All fields at once, and then each optional field alone (with the required ones): a tool that reads one field first and
// never looks at the rest only gets exercised that way.
export function variants(tool, ctx) {
  const schema = tool.inputSchema ?? {}, props = schema.properties ?? {}, required = new Set(schema.required ?? []);
  const total = Object.entries(props).reduce((n, [p, s]) => n * widthOf(p, s, ctx), 1);
  const whole = Array.from({ length: Math.min(total, MAX_VARIANTS) }, (_, i) => objectArgs(schema, i, ctx));
  const single = Object.keys(props).filter((k) => !required.has(k)).flatMap((k) =>
    whole.map((args) => Object.fromEntries(Object.entries(args).filter(([p]) => p === k || required.has(p)))));
  const seen = new Set();
  return [{}, ...whole, ...single].filter((a) => { const key = JSON.stringify(a); return !seen.has(key) && seen.add(key); });
}

// Reads first and what deletes last, so one attempt does not hide the next.
const rank = (t) => (t.annotations?.destructiveHint ? 2 : t.annotations?.readOnlyHint ? 0 : 1);
export const orderTools = (tools) => tools.slice().sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));

const text = (r) => JSON.stringify(r ?? null);
async function attempt(call, tool, args) {
  try { return await call(tool, args); } catch (e) { return { isError: true, content: [{ type: 'text', text: `exception: ${e.message}` }] }; }
}

function excerpt(t, word) {
  const at = t.indexOf(word);
  return t.slice(Math.max(0, at - 100), at + 60);
}

// Every variant of one tool, as one identity: did anything answer, which secrets did it see, which did it leak.
async function probeTool(call, tool, ctx, allowed, forbidden) {
  /** @type {{ responded: boolean, seen: any[], leaks: any[] }} */
  const found = { responded: false, seen: [], leaks: [] };
  for (const args of variants(tool, ctx)) {
    const r = await attempt(call, tool.name, args), t = text(r);
    found.responded ||= Boolean(r && !r.isError);
    found.seen.push(...allowed.filter(([, seal]) => t.includes(seal)).map(([k]) => k));
    const fresh = forbidden.filter(([k, seal]) => t.includes(seal) && !found.leaks.some((l) => l.secret === k));  // the first way in is enough
    found.leaks.push(...fresh.map(([k, seal]) => ({ tool: tool.name, secret: k, args, excerpt: excerpt(t, seal) })));
  }
  return found;
}

// One identity against every tool. A leak is a seal it may not see. `seen` is what it may see and did.
async function probeIdentity(world, name, ctx) {
  const call = world.as(name), sees = new Set(ctx.identities[name].sees ?? []);
  const seals = Object.entries(ctx.secrets).map(([k, s]) => [k, s.seal]);
  const allowed = seals.filter(([k]) => sees.has(k)), forbidden = seals.filter(([k]) => !sees.has(k));
  const row = {}, leaks = [], seen = new Set();
  for (const tool of orderTools(world.tools)) {
    const found = await probeTool(call, tool, ctx, allowed, forbidden);
    row[tool.name] = found.responded ? OUTCOME.responds : OUTCOME.refuses;
    leaks.push(...found.leaks.map((l) => ({ identity: name, ...l })));
    found.seen.forEach((k) => seen.add(k));
  }
  return { row, leaks, seen };
}

// Runs the whole matrix. `settings` is the permissions section of the config.
export async function measure(adapter, settings) {
  const { secrets, identities, fields } = settings;
  const world = await adapter.setup({ secrets });
  const canaries = Object.values(secrets).map((s) => s.canary);
  const ctx = { secrets, identities, fields: compileFields(fields),
    pools: { ...world.refs, text: [canaries.join(' '), ...canaries, ...(world.refs?.text ?? [])] } };
  const before = await world.snapshot();
  const matrix = {}, leaks = [], blind = [];
  for (const name of Object.keys(identities)) {
    const { row, leaks: found, seen } = await probeIdentity(world, name, ctx);
    matrix[name] = row;
    leaks.push(...found);
    // What an identity may see has to be reachable by the probe, or a zero says nothing.
    for (const k of identities[name].sees ?? []) if (!seen.has(k)) blind.push(`${name} never reaches the ${k} secret`);
  }
  const ownerChanged = before !== await world.snapshot();
  return { matrix, leaks, blind, ownerChanged, tools: world.tools.map((t) => t.name), refs: world.refs };
}

// The declared permission class of every tool, kept in the baseline next to the matrix.
export function checkClasses(tools, classes = {}) {
  const undeclared = tools.filter((t) => !classes[t] || classes[t] === UNDECLARED);
  const invalid = Object.entries(classes).filter(([, c]) => c !== UNDECLARED && !CLASSES.includes(c)).map(([t, c]) => `${t} (${c})`);
  return { undeclared, invalid };
}

// An anonymous identity must not be able to change anything: no tool of a changing class may answer it.
export function anonymousOpen(matrix, identities, classes = {}) {
  return Object.entries(identities).filter(([, i]) => i.anonymous).flatMap(([name]) =>
    Object.entries(matrix[name] ?? {}).filter(([tool, o]) => o === OUTCOME.responds && CHANGING.has(classes[tool])).map(([tool]) => `${name} · ${tool} (${classes[tool]})`));
}

// Against the baseline matrix: a tool with no row, an outcome that flipped, a tool that left.
export function compare(matrix, base = {}) {
  const added = [], changed = [], removed = [];
  for (const [who, row] of Object.entries(matrix)) {
    const old = base[who] ?? {};
    for (const [tool, outcome] of Object.entries(row)) {
      if (!(tool in old)) added.push(`${who} · ${tool} (${outcome})`);
      else if (old[tool] !== outcome) changed.push(`${who} · ${tool} (${old[tool]}, now ${outcome})`);
    }
    for (const tool of Object.keys(old)) if (!(tool in row)) removed.push(`${who} · ${tool}`);
  }
  return { added, changed, removed };
}

// Everything that fails the gate, as lines.
export function failures(result, baseline, settings) {
  const classes = baseline.classes ?? {}, cls = checkClasses(result.tools, classes), diff = compare(result.matrix, baseline.matrix);
  return [
    ...result.leaks.map((l) => `LEAK ${l.identity} · ${l.tool} shows the ${l.secret} secret: ...${l.excerpt}...`),
    ...result.blind.map((b) => `BLIND ${b}`),
    ...(result.ownerChanged ? [`OWNER CHANGED by what the other identities did (${settings.owner})`] : []),
    ...cls.undeclared.map((t) => `UNDECLARED ${t} has no permission class: declare one of ${CLASSES.join(', ')} in the baseline`),
    ...cls.invalid.map((t) => `INVALID class ${t}`),
    ...anonymousOpen(result.matrix, settings.identities, classes).map((x) => `ANONYMOUS CAN CHANGE ${x}`),
    ...diff.added.map((x) => `NEW without a row: ${x}`),
    ...diff.changed.map((x) => `CHANGED outcome: ${x}`),
  ];
}

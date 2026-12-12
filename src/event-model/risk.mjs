// Crossing the event model with the code. Each slice gets the functions its tools really run (from the trace), with
// their complexity and CRAP, and the number of golden promises that hold it. Two lists come out:
//   1. slices at risk: complex or poorly covered code behind them and few golden promises;
//   2. functions that mix slices: complex and run by several slices. They are the ones to split, and the model gives
//      the cut: one function per slice, or per outcome of a slice.
// Functions that most tools run (dispatch, helpers) are plumbing and belong to no slice.

export function lineOf(source, offset) {
  let line = 1;
  for (let i = 0; i < offset && i < source.length; i++) if (source[i] === '\n') line++;
  return line;
}

// traces: the per-process trace files; rows: CRAP rows ({file, line, name, complexity, coverage, crap});
// sourceOf(file) reads a source file. Returns Map(tool → Set(row)).
export function toolFunctions(traces, rows, sourceOf) {
  const byLine = new Map(rows.map((r) => [`${r.file}:${r.line}`, r]));
  const sources = new Map();
  const tools = new Map();
  for (const trace of traces) {
    for (const [tool, t] of Object.entries(trace)) {
      const set = tools.get(tool) || new Set();
      for (const key of Object.keys(t.functions)) {
        const [file, offset] = key.split(' ');
        if (!sources.has(file)) sources.set(file, sourceOf(file));
        const row = byLine.get(`${file}:${lineOf(sources.get(file), Number(offset))}`);
        if (row) set.add(row);
      }
      tools.set(tool, set);
    }
  }
  return tools;
}

export const riskScore = (s) => (s.maxComplexity + s.maxCrap / 5 + 2 * s.uncovered) / (1 + s.golden);

function plumbingOf(tools, share) {
  const count = new Map();
  for (const set of tools.values()) for (const f of set) count.set(f, (count.get(f) || 0) + 1);
  return (f) => tools.size > 2 && count.get(f) > share * tools.size;
}

function sliceSummary(slice, tools, isPlumbing) {
  const fns = new Set();
  for (const t of slice.built.tools) for (const f of tools.get(t) || []) if (!isPlumbing(f)) fns.add(f);
  const list = [...fns];
  const specs = slice.specs || [];
  return {
    id: slice.id, functions: list, untraced: slice.built.tools.filter((t) => !tools.has(t)),
    golden: specs.filter((x) => x.golden).length, promises: specs.length,
    maxComplexity: Math.max(0, ...list.map((f) => f.complexity)), maxCrap: Math.max(0, ...list.map((f) => f.crap)),
    uncovered: list.filter((f) => f.coverage < 0.5 && f.complexity >= 5).length,
  };
}

export function sliceRisk(model, tools, { plumbing = 0.3, mixed = { complexity: 8, slices: 3 } } = {}) {
  const isPlumbing = plumbingOf(tools, plumbing);
  const slices = model.slices.filter((s) => s.built?.tools?.length).map((s) => sliceSummary(s, tools, isPlumbing));
  const slicesOf = new Map();
  for (const s of slices) for (const f of s.functions) slicesOf.set(f, [...(slicesOf.get(f) || []), s.id]);
  const mixing = [...slicesOf].filter(([f, ids]) => f.complexity >= mixed.complexity && ids.length >= mixed.slices)
    .map(([f, ids]) => ({ fn: f, slices: ids })).sort((a, b) => b.fn.complexity * b.slices.length - a.fn.complexity * a.slices.length);
  return { atRisk: [...slices].sort((a, b) => riskScore(b) - riskScore(a)), mixing };
}

// Which functions each tool call runs, for real. The tracer wraps the project's tool dispatcher (one exported function,
// named in the config) and, around every call, takes V8's precise coverage, which also resets the counters. What ran
// between the start and the end of a call belongs to that tool. Nothing in the product changes: a module loader
// rewrites the dispatcher's export while the tests load it.

// Renames `export function NAME` (or `export const NAME`, `export async function NAME`) to NAME_ohcraw and exports a
// wrapped NAME instead. "export " (7 characters) goes and "_ohcraw" (7) comes, so every offset and line stays put and
// coverage still maps onto the file as it is on disk. Returns null when the export is not there.
const SUFFIX = '_ohcraw';
export function wrapExport(source, name, wrapper = '__ohcTraceWrap') {
  const re = new RegExp(`(^|\\n)export ((?:async )?function\\*? |const |let )${name}\\b`);
  if (!re.test(source)) return null;
  const renamed = source.replace(re, `$1$2${name}${SUFFIX}`);
  return `${renamed}\nexport const ${name} = globalThis.${wrapper}(${name}${SUFFIX});\n`;
}

// Turns one coverage snapshot into the functions that ran: "file startOffset" keys, for files under the given roots.
export function ranFunctions(coverage, roots) {
  const out = [];
  for (const script of coverage?.result || []) {
    const root = roots.find((r) => script.url.startsWith(r.url));
    if (!root) continue;
    const file = root.rel + script.url.slice(root.url.length);
    for (const fn of script.functions) if (fn.ranges[0].count > 0 && fn.ranges[0].startOffset > 0) out.push(`${file} ${fn.ranges[0].startOffset}`);
  }
  return out;
}

// The wrapper itself. begin/end take a snapshot each; a call made while another is running belongs to the outer one.
export function makeTracer({ snapshot, roots, nameArg = 0 }) {
  const calls = Object.create(null);
  let current = null;
  const begin = (tool) => { snapshot(); current = typeof tool === 'string' ? tool : null; };
  const end = () => {
    const ran = ranFunctions(snapshot(), roots);
    if (current) {
      const c = (calls[current] ||= { calls: 0, functions: Object.create(null) });
      c.calls++;
      for (const k of ran) c.functions[k] = true;
    }
    current = null;
  };
  const wrap = (fn) => /** @this {any} */ function traced(...args) {
    if (current) return fn.apply(this, args);
    begin(args[nameArg]);
    let result;
    try { result = fn.apply(this, args); } catch (e) { end(); throw e; }
    if (result && typeof result.then === 'function') return result.finally(end);
    end();
    return result;
  };
  return { wrap, calls };
}

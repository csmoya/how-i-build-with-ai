// Module loader hook for the tracer: when the dispatcher's module loads, wraps its export (see wrapExport).
import { TextDecoder } from 'node:util';
import { wrapExport } from './trace.mjs';

let target = null;
let name = null;

export function initialize(data) {
  target = data.target;
  name = data.name;
}

export async function load(url, context, next) {
  const loaded = await next(url, context);
  if (url !== target) return loaded;
  const source = typeof loaded.source === 'string' ? loaded.source : new TextDecoder().decode(loaded.source);
  const wrapped = wrapExport(source, name);
  if (!wrapped) throw new Error(`ohc event-model: ${url} has no "export function ${name}" or "export const ${name}" to trace`);
  return { ...loaded, source: wrapped, shortCircuit: true };
}

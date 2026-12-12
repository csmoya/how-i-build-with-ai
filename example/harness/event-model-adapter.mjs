// Layer 8 adapter for Quill: a fresh, empty server for each blind check of `ohc event-model --examine`.
import { callTool, emptyState } from '../src/quill.mjs';

export function fresh() {
  const state = emptyState();
  return { tool: (name, args) => callTool(state, name, args) };
}

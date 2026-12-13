// What happened after an error, inside the same conversation. Two rules came out of the first real pass over
// production telemetry:
//  - A burst (the same tool called many times within a couple of seconds) is a batch read, not a model correcting
//    itself: the success next to the error is another item, so it is reported as 'batch' and never as a recovery.
//  - With no session id every event of an account lands in one conversation, so only what happens within `windowMs`
//    after the error counts. Without the window, tomorrow's success would look like a recovery.

export const DEFAULT_WINDOW_MS = 10 * 60e3;
export const DEFAULT_BURST_MS = 2000;

export const at = (e) => Date.parse(e.at) || 0;
export const isCall = (e) => !e.brake;

// The events of one account grouped by session, each group in time order. No session id: they go together.
export function conversations(events) {
  const bySession = new Map();
  for (const e of events) {
    const key = e.session ?? '-';
    if (!bySession.has(key)) bySession.set(key, []);
    bySession.get(key).push(e);
  }
  return [...bySession.values()].map((list) => list.slice().sort((a, b) => at(a) - at(b)));
}

function inBurst(conv, i, burstMs) {
  const t0 = at(conv[i]);
  const near = conv.filter((e, j) => j !== i && isCall(e) && e.tool === conv[i].tool && Math.abs(at(e) - t0) <= burstMs);
  return near.length >= 2;
}

// 'batch' | 'repeats-and-fails' | 'recovers' | 'continues-elsewhere' | 'ends'
export function whatNext(conv, i, { windowMs = DEFAULT_WINDOW_MS, burstMs = DEFAULT_BURST_MS } = {}) {
  if (inBurst(conv, i, burstMs)) return 'batch';
  const t0 = at(conv[i]);
  let others = 0;
  for (const e of conv.slice(i + 1)) {
    if (at(e) - t0 > windowMs) break;
    if (!isCall(e)) continue;
    if (e.tool === conv[i].tool) return e.error ? 'repeats-and-fails' : 'recovers';
    others++;
  }
  return others ? 'continues-elsewhere' : 'ends';
}

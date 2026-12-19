// A small property-test helper with no dependencies: seeded, reproducible, and with shrinking. Every random choice a
// property makes is one number drawn from the generator. When a run fails, the numbers it drew are kept as a tape, and
// the tape is made shorter and smaller for as long as the property still fails on it. The failure that is reported is
// the one from the smallest tape found. fast-check does the same job, and more, if you prefer a library.
const RUNS = Number(process.env.PROPERTY_RUNS ?? 200);
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz ÁéÑ-_.,!?0123456789\n\t';
const SHRINK_BUDGET = 3000;

// The seed is scrambled first: xorshift started at 1, 2, 3… gives a first value near zero in every run, and a corpus
// sized by that value was empty 200 times out of 200.
function seeded(seed) {
  let x = Math.imul(seed, 2654435761) >>> 0 || 1;
  return () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return (x >>> 0) / 2 ** 32; };
}

// `next` is any source of numbers in [0, 1): a seeded stream, or a tape being replayed.
export function generator(next) {
  const pick = (list) => list[Math.floor(next() * list.length)];
  const word = () => Array.from({ length: 1 + Math.floor(next() * 9) }, () => pick(ALPHABET)).join('');
  return { next, pick, word, text: () => Array.from({ length: Math.floor(next() * 8) }, word).join(' ') };
}

// Runs the property on a tape; a tape that runs out gives zeros, the smallest choice everywhere.
function failure(property, tape, run) {
  let at = 0;
  try { property(generator(() => (at < tape.length ? tape[at++] : 0)), run); return null; } catch (error) { return error; }
}

// Smaller tapes to try, the most drastic first: drop a stretch, then turn one number into zero, then halve it.
function* smaller(tape) {
  for (let size = Math.ceil(tape.length / 2); size >= 1; size = Math.floor(size / 2)) {
    for (let from = 0; from + size <= tape.length; from += size) yield [...tape.slice(0, from), ...tape.slice(from + size)];
  }
  for (let i = 0; i < tape.length; i++) if (tape[i] > 0) yield tape.with(i, 0);
  for (let i = 0; i < tape.length; i++) if (tape[i] > 0.001) yield tape.with(i, tape[i] / 2);
}

export function shrink(property, tape, run, error) {
  let best = { tape, error };
  let tries = 0;
  for (let found = true; found && tries < SHRINK_BUDGET;) {
    found = false;
    for (const candidate of smaller(best.tape)) {
      const failed = (tries += 1) <= SHRINK_BUDGET && failure(property, candidate, run);
      if (failed) { best = { tape: candidate, error: failed }; found = true; break; }
    }
  }
  best.error.message = `${best.error.message}\n(the smallest failing input found: run ${run} drew ${tape.length} numbers, this one ${best.tape.length})`;
  return best.error;
}

export function forAll(property, { runs = RUNS } = {}) {
  for (let run = 1; run <= runs; run++) {
    const tape = [];
    const next = seeded(run);
    try {
      property(generator(() => { const value = next(); tape.push(value); return value; }), run);
    } catch (error) {
      throw shrink(property, tape, run, error);
    }
  }
}

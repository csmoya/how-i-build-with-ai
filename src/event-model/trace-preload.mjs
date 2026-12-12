// node --import <this file> --test …, with OHC_TRACE set by `ohc event-model --risk`. Starts V8 precise coverage,
// installs the tracer and the loader that wraps the dispatcher, and writes one trace file per test process on exit.
import { register } from 'node:module';
import { Session } from 'node:inspector';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeTracer } from './trace.mjs';

const cfg = process.env.OHC_TRACE ? JSON.parse(process.env.OHC_TRACE) : null;
if (cfg) {
  const session = new Session();
  session.connect();
  session.post('Profiler.enable');
  session.post('Profiler.startPreciseCoverage', { callCount: true, detailed: false });
  // In-process inspector sessions answer synchronously, so the snapshot is ready when post returns.
  const snapshot = () => { let res = null; session.post('Profiler.takePreciseCoverage', (err, r) => { res = err ? null : r; }); return res; };
  const roots = cfg.sources.map((rel) => ({ rel: `${rel}/`, url: `${pathToFileURL(join(cfg.root, rel)).href}/` }));
  const tracer = makeTracer({ snapshot, roots, nameArg: cfg.nameArg });
  globalThis.__ohcTraceWrap = tracer.wrap;
  register(new URL('./trace-loader.mjs', import.meta.url), { data: { target: pathToFileURL(join(cfg.root, cfg.module)).href, name: cfg.export } });
  process.on('exit', () => writeFileSync(join(cfg.dir, `trace-${process.pid}.json`), JSON.stringify(tracer.calls)));
}

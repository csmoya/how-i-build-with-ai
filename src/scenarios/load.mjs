// Scenario files: JSON always; YAML when the optional `yaml` package is installed (npm i -D yaml).
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { validateScenario } from './checks.mjs';

const SCENARIO_FILE = /\.(json|ya?ml)$/;

async function parseYaml(text, file) {
  try {
    // @ts-ignore: an optional dependency, installed only by projects that write their scenarios in YAML
    const { parse } = await import('yaml');
    return parse(text);
  } catch (e) {
    throw new Error(`${file}: YAML scenarios need the optional "yaml" package (npm i -D yaml): ${e.message}`);
  }
}

export async function parseScenario(text, file) {
  const sc = file.endsWith('.json') ? JSON.parse(text) : await parseYaml(text, file);
  const problems = validateScenario(sc);
  if (problems.length) throw new Error(`${file}: ${problems.join('; ')}`);
  return sc;
}

export async function loadScenarios(dir, only) {
  const files = readdirSync(dir).filter((f) => SCENARIO_FILE.test(f)).sort();
  const all = await Promise.all(files.map((f) => parseScenario(readFileSync(join(dir, f), 'utf8'), f)));
  return only?.length ? all.filter((s) => only.includes(s.name)) : all;
}

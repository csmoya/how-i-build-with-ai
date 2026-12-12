// The promises as Gherkin, in the language of the business, so a person can read and approve them without opening
// code. One .feature file per chapter, generated from the model (never edited by hand), so the model stays the only
// source. Gherkin has its own keywords per language: `# language: es` gives Característica / Escenario / Dado / Cuando /
// Entonces, so a model written in Spanish reads as Spanish.
const KEYWORDS = {
  en: { feature: 'Feature', rule: 'Rule', scenario: 'Scenario', given: 'Given', when: 'When', then: 'Then' },
  es: { feature: 'Característica', rule: 'Regla', scenario: 'Escenario', given: 'Dado', when: 'Cuando', then: 'Entonces' },
};

const slug = (s) => s.toLowerCase().normalize('NFD').replace(/\p{Mn}/gu, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// Adopted: accepted once with --grandfather when the layer came in, not read and approved by a person.
const approvalTag = (a, fingerprint) => (!a || a.fingerprint !== fingerprint ? '@proposed' : a.by === 'grandfathered' ? '@adopted' : '@approved');

// The state of a promise for a reader: golden or not, and where it is in approve → red → green.
export function tagsOf(spec, pinned, fingerprint) {
  const tags = [spec.golden ? '@golden' : '@not-golden'];
  if (spec.golden) tags.push(approvalTag(pinned.approved?.[spec.id], fingerprint));
  if (spec.observedBy?.length) tags.push(...spec.observedBy.map((o) => `@layer-${o.layer}`));
  return tags.join(' ');
}

// Why the rule exists: the idea it builds and the metric it should move, as a Gherkin comment.
export const whyLine = (i) => `${i.id}: ${i.title}${i.metric?.name ? ` · ${i.metric.name}: ${i.metric.baseline?.value ?? '?'} → ${i.metric.target ?? '?'}` : ''}`;

function sliceBlock(s, k, ctx) {
  const lines = ['', `  ${k.rule}: ${s.title || s.id}`];
  for (const i of ctx.ideas.filter((x) => (s.for || []).includes(x.id))) lines.push(`    # ${whyLine(i)}`);
  if (s.description) lines.push(`    ${s.description}`);
  for (const spec of s.specs || []) {
    lines.push('', `    ${tagsOf(spec, ctx.pinned, ctx.fingerprints[spec.id])}`, `    ${k.scenario}: ${spec.id}`,
      `      ${k.given} ${spec.given}`, `      ${k.when} ${spec.when}`, `      ${k.then} ${spec.then}`);
  }
  return lines;
}

// Returns { 'NN-chapter.feature': text } for every chapter with at least one promise.
export function toFeatures(model, { language = 'en', pinned = {}, fingerprints = {} } = {}) {
  const k = KEYWORDS[language] || KEYWORDS.en;
  const files = {};
  model.chapters.forEach((chapter, i) => {
    const slices = model.slices.filter((s) => s.chapter === i && (s.specs || []).length);
    if (!slices.length) return;
    const head = [`# language: ${KEYWORDS[language] ? language : 'en'}`, '# Generated from the event model by ohc event-model --gherkin. Do not edit: change the model.', `${k.feature}: ${chapter}`];
    files[`${String(i + 1).padStart(2, '0')}-${slug(chapter)}.feature`] = [...head, ...slices.flatMap((s) => sliceBlock(s, k, { pinned, fingerprints, ideas: model.ost?.ideas || [] }))].join('\n') + '\n';
  });
  return files;
}

// Which generated files differ from what is on disk (missing, changed or left over).
export function staleFeatures(expected, onDisk) {
  return [...new Set([...Object.keys(expected), ...Object.keys(onDisk)])].filter((f) => expected[f] !== onDisk[f]).sort();
}

// The arguments of a call, checked against the tool's own input schema before the handler sees them. The schema is the
// contract the model reads in tools/list; a server that accepts what its schema forbids has two contracts. Only the
// parts of JSON Schema that Quill's tools use: object, string, integer with bounds, boolean, enum, array of one type.
const KIND = {
  string: (v) => typeof v === 'string',
  integer: (v) => Number.isInteger(v),
  boolean: (v) => typeof v === 'boolean',
  array: (v) => Array.isArray(v),
  object: (v) => v !== null && typeof v === 'object' && !Array.isArray(v),
};

function bounds(value, schema, at) {
  if (schema.enum && !schema.enum.includes(value)) return `${at} must be one of ${schema.enum.join(', ')}`;
  if (schema.minimum !== undefined && value < schema.minimum) return `${at} must be at least ${schema.minimum}`;
  if (schema.maximum !== undefined && value > schema.maximum) return `${at} must be at most ${schema.maximum}`;
  return null;
}

const NAMED = { object: 'an object', array: 'a list', integer: 'a whole number', string: 'a string', boolean: 'a boolean' };

function valueProblem(value, schema, at) {
  if (schema.type && !KIND[schema.type](value)) return `${at} must be ${NAMED[schema.type]}`;
  if (schema.type === 'array' && schema.items) return value.map((item, i) => valueProblem(item, schema.items, `${at}[${i}]`)).find(Boolean) ?? null;
  return bounds(value, schema, at);
}

// The first thing wrong with `args`, as a sentence the model can act on, or null.
export function problem(args, schema) {
  if (!KIND.object(args)) return 'arguments must be an object';
  const missing = (schema.required ?? []).find((key) => args[key] === undefined);
  if (missing) return `${missing} is required`;
  const unknown = Object.keys(args).find((key) => !(key in schema.properties));
  if (unknown && schema.additionalProperties === false) return `${unknown} is not an argument of this tool`;
  return Object.entries(args).map(([key, value]) => valueProblem(value, schema.properties[key] ?? {}, key)).find(Boolean) ?? null;
}

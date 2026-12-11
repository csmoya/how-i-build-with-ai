// Every function in a JavaScript module, with its cyclomatic complexity.
//
// Complexity = 1 + one per decision point inside the function body: if, ?:, for/for-in/for-of, while, do-while,
// catch, each non-default `case`, each &&, || and ??, and each &&=, ||= and ??=. Nested functions are not counted
// in their parent: each one is reported on its own, which is what you want when you are deciding what to split.
import { parse } from 'acorn';

const FUNCTION_TYPES = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);
const DECISION_TYPES = new Set(['IfStatement', 'ConditionalExpression', 'ForStatement', 'ForInStatement', 'ForOfStatement',
  'WhileStatement', 'DoWhileStatement', 'CatchClause', 'LogicalExpression']);
const LOGICAL_ASSIGNMENT = new Set(['&&=', '||=', '??=']);
const POSITION_KEYS = new Set(['loc', 'start', 'end', 'range']);

export function parseModule(source) {
  return parse(source, { ecmaVersion: 'latest', sourceType: 'module', locations: true, allowHashBang: true });
}

export function decisionWeight(node) {
  if (node.type === 'SwitchCase') return node.test ? 1 : 0;
  if (node.type === 'AssignmentExpression') return LOGICAL_ASSIGNMENT.has(node.operator) ? 1 : 0;
  return DECISION_TYPES.has(node.type) ? 1 : 0;
}

const isNode = (value) => Boolean(value) && typeof value.type === 'string';

export function childNodes(node) {
  const out = [];
  for (const [key, value] of Object.entries(node)) {
    if (POSITION_KEYS.has(key)) continue;
    if (Array.isArray(value)) out.push(...value.filter(isNode));
    else if (isNode(value)) out.push(value);
  }
  return out;
}

export function complexityOf(fn) {
  let total = 1;
  const visit = (node) => {
    for (const child of childNodes(node)) {
      if (FUNCTION_TYPES.has(child.type)) continue;
      total += decisionWeight(child);
      visit(child);
    }
  };
  visit(fn.body);
  return total;
}

const keyName = (key) => key?.name ?? (typeof key?.value === 'string' ? key.value : undefined);

// The name a definition gives to the function it holds: `const f = () => {}`, `{ f() {} }`, `class { f() {} }`,
// `obj.f = function () {}`. Any other function (a callback, an IIFE) is "<enclosing>/anonymous".
export function definedName(node) {
  switch (node.type) {
    case 'VariableDeclarator': return node.id?.name;
    case 'Property': case 'MethodDefinition': case 'PropertyDefinition': return keyName(node.key);
    case 'AssignmentExpression': return node.left?.property ? keyName(node.left.property) : node.left?.name;
    default: return undefined;
  }
}

const definedValue = (node) => node.init ?? node.value ?? node.right;

export function listFunctions(source) {
  const found = [];
  const names = new WeakMap();
  const nameOf = (fn, owner) => fn.id?.name ?? names.get(fn) ?? (owner ? `${owner}/anonymous` : '(anonymous)');
  const walk = (node, owner) => {
    for (const child of childNodes(node)) {
      const name = definedName(child);
      if (name && definedValue(child)) names.set(definedValue(child), name);
      if (!FUNCTION_TYPES.has(child.type)) { walk(child, owner); continue; }
      const own = nameOf(child, owner);
      found.push({ name: own, line: child.loc.start.line, endLine: child.loc.end.line, complexity: complexityOf(child) });
      walk(child, own);
    }
  };
  walk(parseModule(source), undefined);
  return found;
}

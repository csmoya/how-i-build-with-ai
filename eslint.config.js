// Layer 0: mistakes a linter catches for free in code written by agents. Not style: undefined or unused names,
// duplicate keys, unreachable code, fallthrough. ESLint comes with `npm install` and runs before every push.
const node = Object.fromEntries(['process', 'console', 'URL', 'Buffer', 'setTimeout', 'clearTimeout', 'crypto', 'structuredClone']
  .map((name) => [name, 'readonly']));

export default [
  { ignores: ['node_modules/**', 'reports/**', '.stryker-tmp/**'] },
  {
    files: ['**/*.js', '**/*.mjs'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: node },
    rules: {
      'no-undef': 'error',
      'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none', varsIgnorePattern: '^_' }],
      'no-dupe-keys': 'error', 'no-unreachable': 'error', 'no-const-assign': 'error', 'no-dupe-args': 'error',
      'no-self-assign': 'error', 'no-fallthrough': 'error', 'use-isnan': 'error', 'valid-typeof': 'error',
      'no-cond-assign': 'error', 'no-redeclare': 'error',
    },
  },
];

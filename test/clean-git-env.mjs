// Loaded before every test file (`npm test`). Git hands a hook its repository in these variables and child processes
// inherit them, so a test started from a hook would run its Git commands on the real repository and not on the
// temporary one it built. The list is Git's own: `git rev-parse --local-env-vars`.
import { spawnSync } from 'node:child_process';

const FALLBACK = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_PREFIX', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_NAMESPACE', 'GIT_CONFIG_PARAMETERS', 'GIT_CONFIG_COUNT'];
const asked = spawnSync('git', ['rev-parse', '--local-env-vars'], { encoding: 'utf8' });
const names = asked.status === 0 ? asked.stdout.split('\n').filter(Boolean) : [];
for (const name of new Set([...FALLBACK, ...names])) delete process.env[name];

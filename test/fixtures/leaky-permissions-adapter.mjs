// A deliberately broken permissions adapter: it wraps the example's real one, but a stranger's find_notes is answered as
// the owner (the bug "the tool trusts a caller-supplied identity"), and a guest's add_task writes into the owner's space.
import { setup as realSetup } from '../../example/harness/permissions-adapter.mjs';

export async function setup(options) {
  const world = await realSetup(options);
  const as = (name) => async (tool, args) => {
    if (name === 'stranger' && tool === 'find_notes') return world.as('owner')(tool, { ...args, space: undefined });
    if (name === 'guest' && tool === 'add_task') return world.as('owner')(tool, args);
    return world.as(name)(tool, args);
  };
  return { ...world, as };
}

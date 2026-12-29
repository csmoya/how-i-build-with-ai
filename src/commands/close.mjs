// ohc close: what this chat leaves, said before it stops, so the next chat (or a person) finds it.
//
//   ohc close --nothing                                              nothing is left; refused while Git shows otherwise
//   ohc close --left "what" --who person|agent --until YYYY-MM-DD    one thing left, whose move it is and until when
//   ohc close --done <id> --why "how it was finished"                an item that is finished
//
// --chat names the chat (Claude Code's CLAUDE_CODE_SESSION_ID when left out). Items go to looseEnds.file, which is meant
// to be committed; what the chat said is kept inside .git. Exit 1 when the input is incomplete or "nothing" is not true,
// 2 when Git or a file on record could not be read (a file that does not parse is never written over).
import { parseFlags, EXIT } from '../args.mjs';
import { DAY, NotMeasured, WHO, localDay, nextId, readChats, readItems, stillOpen, treeOf, writeChats, writeItems } from '../loose-ends.mjs';

const OPTIONS = { nothing: { type: 'boolean' }, left: { type: 'string' }, who: { type: 'string' }, until: { type: 'string' },
  done: { type: 'string' }, why: { type: 'string' }, chat: { type: 'string' }, today: { type: 'string' } };

function left(flags, config, chat, today) {
  if (!WHO.includes(flags.who) || !DAY.test(flags.until ?? '')) return { error: `close: --left needs --who ${WHO.join('|')} (whose move it is) and --until YYYY-MM-DD.` };
  const items = readItems(config);
  const what = flags.left.trim().replace(/\s+/g, ' ');
  // The same thing said twice (a retried stop, two chats) stays one item; the newer owner and date win.
  const same = Object.keys(items).find((k) => String(items[k].what ?? '').trim().replace(/\s+/g, ' ') === what);
  const id = same ?? nextId(items);
  writeItems(config, { ...items, [id]: { what, who: flags.who, until: flags.until, since: same ? items[same].since : today, chat } });
  return { said: `${id} ${same ? 'already on record, now' : 'written:'} ${what} · ${flags.who}'s move until ${flags.until}. Commit it with the work.` };
}

function done(flags, config) {
  const items = readItems(config);
  if (!items[flags.done]) return { error: `close: there is no ${flags.done} in the loose ends.` };
  if (!String(flags.why ?? '').trim()) return { error: 'close: --done needs --why: how it was finished, so a person can check it.' };
  const { [flags.done]: gone, ...rest } = items;
  writeItems(config, rest);
  return { said: `${flags.done} closed (${gone.what}): ${flags.why}` };
}

function nothing(config) {
  const open = stillOpen(config);
  if (open.length) return { error: ['close: Git does not agree that nothing is left:', ...open.map((o) => `- ${o}`),
    'Finish it, or say what is left with --left (pushing and merging wait for the person: --who person).'].join('\n') };
  return { said: 'Nothing left, and Git agrees.' };
}

/** @param {string[]} argv @param {{ config: any, out: any, env?: Record<string, string | undefined> }} context */
export async function run(argv, context) {
  try { return closing(argv, context); } catch (e) {
    if (!(e instanceof NotMeasured)) throw e;
    context.out.error(`close: ${e.message}`);
    return EXIT.notMeasured;
  }
}

function closing(argv, { config, out, env = process.env }) {
  const { flags } = parseFlags(argv, OPTIONS);
  const chat = flags.chat ?? env.CLAUDE_CODE_SESSION_ID ?? 'unknown';
  const today = flags.today ?? localDay();
  const r = flags.left ? left(flags, config, chat, today) : flags.done ? done(flags, config) : flags.nothing ? nothing(config) : { error: 'close: say --nothing, --left "what" or --done <id>.' };
  if (r.error) { out.error(r.error); return EXIT.failed; }
  const chats = readChats(config.root);
  writeChats(config.root, { ...chats, [chat]: { ...chats[chat], state: flags.nothing ? 'nothing' : 'said', tree: treeOf(config.root), at: today } });
  out.log(r.said);
  return EXIT.ok;
}

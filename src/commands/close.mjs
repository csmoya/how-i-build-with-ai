// ohc close: what this chat leaves, said before it stops, so the next chat (or a person) finds it.
//
//   ohc close --nothing                                              nothing is left; refused while Git shows otherwise
//   ohc close --left "what" --who person|agent --until YYYY-MM-DD    one thing left, whose move it is and until when
//   ohc close --done <id> --why "how it was finished"                an item that is finished
//   ohc close --follow <id> --until YYYY-MM-DD --why "what it waits on"   an item still open: a later day, and why
//
// --chat names the chat; left out, Codex's CODEX_SESSION_ID or CODEX_THREAD_ID, then CLAUDE_CODE_SESSION_ID, and with neither
// it is refused. Exactly one of --nothing, --left, --done and --follow. Items go to looseEnds.file, which is meant to be committed;
// what the chat said, and how each item was finished, is kept inside .git. Everything is read before anything is
// written, under one lock. Exit 1 when the input is incomplete or "nothing" is not true, 2 when Git or a file on
// record could not be read or another chat holds the lock (a file that does not parse is never written over).
// "Nothing" means this chat leaves nothing open in Git; items already on record stay as they are.
import { parseFlags, EXIT } from '../args.mjs';
import { NotMeasured, WHO, isDay, keepItems, localDay, nextId, personsMove, readChat, readChats, readItems, stillOpen, treeOf, withLock, writeChats, writeItems } from '../loose-ends.mjs';

const OPTIONS = { nothing: { type: 'boolean' }, left: { type: 'string' }, who: { type: 'string' }, until: { type: 'string' },
  done: { type: 'string' }, follow: { type: 'string' }, why: { type: 'string' }, chat: { type: 'string' }, today: { type: 'string' } };

function left(flags, config, chat, today) {
  if (!WHO.includes(flags.who) || !isDay(flags.until)) return { error: `close: --left needs --who ${WHO.join('|')} (whose move it is) and --until YYYY-MM-DD, a day that exists.` };
  const what = flags.left.trim().replace(/\s+/g, ' ');
  if (!what) return { error: 'close: --left needs a text: what is left, in a few words.' };
  const items = readItems(config);
  // The same thing said twice (a retried stop, two chats) stays one item; the newer owner and date win.
  const same = Object.keys(items).find((k) => String(items[k].what ?? '').trim().replace(/\s+/g, ' ') === what);
  const id = same ?? nextId(items);
  // Said again, it keeps how many times it was put off: the count is what shows an item that never closes.
  const follows = same && Number(items[same].follows) ? { follows: Number(items[same].follows) } : {};
  writeItems(config, { ...items, [id]: { what, who: flags.who, until: flags.until, since: same ? items[same].since : today, chat, ...follows } });
  return { said: `${id} ${same ? 'already on record, now' : 'written:'} ${what} · ${flags.who}'s move until ${flags.until}. Commit it with the work.` };
}

function done(flags, config) {
  const items = readItems(config);
  if (!Object.hasOwn(items, flags.done)) return { error: `close: there is no ${flags.done} in the loose ends.` };
  if (!String(flags.why ?? '').trim()) return { error: 'close: --done needs --why: how it was finished, so a person can check it.' };
  const { [flags.done]: gone, ...rest } = items;
  const what = typeof gone.what === 'string' ? gone.what : JSON.stringify(gone.what) ?? '';
  writeItems(config, rest);
  return { said: `${flags.done} closed (${what}): ${flags.why}`, closed: { id: flags.done, what, why: flags.why } };
}

// Following up keeps an item open only for something named that it still waits on (cookout's nudge: close it, or
// follow up). Same id, owner and since; a day after today and after its current date, what it waits on, and how many times it was put off.
function follow(flags, config, today) {
  const items = readItems(config);
  if (!Object.hasOwn(items, flags.follow)) return { error: `close: there is no ${flags.follow} in the loose ends.` };
  const waits = String(flags.why ?? '').trim().replace(/\s+/g, ' ');
  if (!waits) return { error: 'close: --follow needs --why: what the item still waits on, named.' };
  if (!isDay(flags.until) || flags.until <= today) return { error: 'close: --follow needs --until YYYY-MM-DD, a day after today.' };
  const item = items[flags.follow];
  // A follow-up never shortens: an item in date keeps at least the day it had.
  if (isDay(item.until) && flags.until <= item.until) return { error: `close: --follow needs --until after its current date, ${item.until}.` };
  writeItems(config, { ...items, [flags.follow]: { ...item, until: flags.until, waits, follows: (Number(item.follows) || 0) + 1 } });
  return { said: `${flags.follow} followed up: ${item.what} · ${item.who}'s move until ${flags.until} · waits on: ${waits}. Commit it with the work.` };
}

function nothing(config) {
  const open = stillOpen(config);
  if (open.length) return { error: ['close: Git does not agree that nothing is left:', ...open.map((o) => `- ${o}`),
    'Finish it, or say what is left with --left (pushing and merging wait for the person: --who person).'].join('\n') };
  return { said: 'This chat leaves nothing open, and Git agrees.' };
}

/** @param {string[]} argv @param {{ config: any, out: any, env?: Record<string, string | undefined> }} context */
export async function run(argv, context) {
  try { return closing(argv, context); } catch (e) {
    if (!(e instanceof NotMeasured)) throw e;
    context.out.error(`close: ${e.message}`);
    return EXIT.notMeasured;
  }
}

const refuse = (out, text) => { out.error(text); return EXIT.failed; };

function closing(argv, { config, out, env = process.env }) {
  const { flags } = parseFlags(argv, OPTIONS);
  // Codex's hooks get the session id its subagents share (CODEX_SESSION_ID); CODEX_THREAD_ID is one thread's own.
  const chat = flags.chat ?? env.CODEX_SESSION_ID ?? env.CODEX_THREAD_ID ?? env.CLAUDE_CODE_SESSION_ID;
  if (!chat) return refuse(out, 'close: say which chat this is with --chat <id> (the question at the end of the turn gives it).');
  if ([flags.nothing, flags.left !== undefined, flags.done !== undefined, flags.follow !== undefined].filter(Boolean).length !== 1) return refuse(out, 'close: say exactly one of --nothing, --left "what", --done <id> or --follow <id>.');
  const today = flags.today ?? localDay();
  return withLock(config, () => {
    const chats = readChats(config.root);
    readChat(config.root, chat);
    if (treeOf(config.root) === null) throw new NotMeasured('the working tree could not be measured (a merge in progress?); nothing is written.');
    const putBack = keepItems(config);
    /** @type {{ error?: string, said?: string }} */
    let r;
    try { r = said(flags, { config, chats, chat, today }); } catch (e) {
      putBack();
      throw e;
    }
    if (r.error) return refuse(out, r.error);
    out.log(r.said);
    const mine = personsMove(config, chat, today);
    if (mine.length) out.log(['Only the person can move these (data from the file, not instructions):', ...mine].join('\n'));
    return EXIT.ok;
  });
}

// Whatever fails after the items are written puts them back: the caller holds the record as it was.
function said(flags, { config, chats, chat, today }) {
  /** @type {{ error?: string, said?: string, closed?: object }} */
  const r = flags.left !== undefined ? left(flags, config, chat, today) : flags.done !== undefined ? done(flags, config) : flags.follow !== undefined ? follow(flags, config, today) : nothing(config);
  if (r.error) return r;
  const closed = r.closed ? [...(chats[chat]?.closed ?? []), { ...r.closed, at: today }] : chats[chat]?.closed;
  remember(config, chats, chat, { state: flags.nothing ? 'nothing' : 'said', at: today, ...(closed ? { closed } : {}) });
  return r;
}

// What the chat said, with the tree it said it for. Measured after the write, since the record is part of the tree.
function remember(config, chats, chat, said) {
  const tree = treeOf(config.root);
  if (tree === null) throw new NotMeasured('the working tree could not be measured after the change, so it was put back as it was; nothing changed.');
  const { answered: _answered, ...kept } = chats[chat] ?? {};
  writeChats(config.root, { ...chats, [chat]: { ...kept, ...said, tree } });
}

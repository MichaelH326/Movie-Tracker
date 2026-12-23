// Combining two copies of a library, for sync (sync.js). Pure functions, no storage or network.
//
// A merge has three inputs: this device's library, the synced one, and the "base", a fingerprint of what both held the
// last time they agreed. The base says who changed what: a title missing here that was in the base was removed here; one
// that wasn't in it is new over there. Without a base (the first sync) nothing counts as removed, so both are kept whole.

const canonical = (v) => {
  if (Array.isArray(v)) return `[${v.map((x) => canonical(x ?? null)).join()}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join()}}`;
  return JSON.stringify(v);
};

/** A short fingerprint of a value; the order of its keys doesn't matter (53-bit cyrb53). */
export function fingerprint(value) {
  const s = canonical(value);
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

const activityKey = (a) => fingerprint([a.ts, a.id, a.text]);

/** What has to be remembered about a library to tell later what changed in it. */
export function baseOf({ entries, activity, prefs }) {
  return {
    entries: Object.fromEntries(Object.entries(entries).map(([id, e]) => [id, fingerprint(e)])),
    activity: activity.map(activityKey),
    prefs: { ...prefs },
  };
}

/** Whether a library still is what the base describes. */
export const matches = (library, base) => Boolean(base) && fingerprint(baseOf(library)) === fingerprint(base);
export const sameLibrary = (a, b) => matches(a, baseOf(b));

/** Both copies of a title changed: the one changed last wins, but nothing written only in the other is dropped. */
function reconcile(a, b) {
  const newer = (a.updatedAt || 0) - (b.updatedAt || 0) || (fingerprint(a) > fingerprint(b) ? 1 : -1); // a tie is settled the same way on every device
  const [win, lose] = newer > 0 ? [a, b] : [b, a];
  const out = { ...win };
  const mine = win.notes || '', other = lose.notes || '';
  if (other && !mine.includes(other)) out.notes = !mine || other.includes(mine) ? other : `${mine}\n\n${other}`;
  if (!win.score && lose.score) out.score = lose.score;
  if (!win.startedAt && lose.startedAt && win.status !== 'planning') out.startedAt = lose.startedAt;
  if (!win.finishedAt && lose.finishedAt && win.status === 'completed') out.finishedAt = lose.finishedAt;
  if ((lose.rewatches || 0) > (win.rewatches || 0)) out.rewatches = lose.rewatches;
  if (lose.createdAt && lose.createdAt < (win.createdAt || Infinity)) out.createdAt = lose.createdAt;
  return out;
}

/** The people followed on either side, without those one side has stopped following since they last agreed. */
export function mergeFollows(local, remote, was) {
  const [here, there, before] = [local, remote, was].map((l) => new Map((Array.isArray(l) ? l : []).filter((p) => p && typeof p.id === 'string' && typeof p.name === 'string').map((p) => [p.id, p])));
  return [...new Map([...there, ...here])].filter(([id]) => (here.has(id) && there.has(id)) || !before.has(id))
    .map(([, p]) => p).sort((a, b) => (b.at || 0) - (a.at || 0) || (a.id < b.id ? -1 : 1));
}

/** One library out of this device's (local) and the synced one (remote). base: see the top; null on a first sync. */
export function merge(local, remote, base = null) {
  // A device whose whole library is suddenly gone has lost it; that isn't someone removing every title.
  const known = base && !(Object.keys(local.entries).length === 0 && Object.keys(base.entries).length >= 3) ? base : null;

  const entries = {};
  for (const id of new Set([...Object.keys(local.entries), ...Object.keys(remote.entries)])) {
    const l = local.entries[id], r = remote.entries[id];
    const was = known?.entries[id];
    const lSame = was !== undefined && l && fingerprint(l) === was;
    const rSame = was !== undefined && r && fingerprint(r) === was;
    if (l && r) entries[id] = rSame ? l : lSame ? r : fingerprint(l) === fingerprint(r) ? l : reconcile(l, r);
    else if (l && !lSame) entries[id] = l; // new or changed here; unchanged means it was removed on another device
    else if (r && !rSame) entries[id] = r; // the same, the other way round
  }

  const seen = new Set(known?.activity);
  const here = new Map(local.activity.map((a) => [activityKey(a), a]));
  const there = new Map(remote.activity.map((a) => [activityKey(a), a]));
  const activity = [...new Map([...there, ...here])]
    .filter(([k]) => !seen.has(k) || (here.has(k) && there.has(k)))
    .map(([, a]) => a).sort((a, b) => b.ts - a.ts).slice(0, 300);

  const prefs = { ...local.prefs };
  for (const k of Object.keys(remote.prefs)) {
    if (k === 'follows') prefs[k] = mergeFollows(local.prefs[k], remote.prefs[k], known?.prefs[k]);
    else if (known ? local.prefs[k] === known.prefs[k] : true) prefs[k] = remote.prefs[k];
  }
  if (!known) prefs.showsEnabled = Boolean(local.prefs.showsEnabled || remote.prefs.showsEnabled); // never hide shows someone saved
  return { entries, activity, prefs };
}

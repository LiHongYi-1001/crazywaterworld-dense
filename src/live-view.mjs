import { createHash } from 'node:crypto';
import { exactAutomationId } from './automation-policy.mjs';

const histories = new WeakMap();
const historyLimit = 8;

export function readLiveViewSnapshot(session, name, revision) {
  return histories.get(session)?.get(name)?.snapshots.get(revision);
}

function rowChanges(previous, next, key) {
  if (!Array.isArray(previous) || !Array.isArray(next)) return null;
  const keyed = rows => new Map(rows.map(row => [row?.[key],row]));
  const before = keyed(previous), after = keyed(next);
  if (before.size !== previous.length || after.size !== next.length || before.has(undefined) || after.has(undefined)) return null;
  const remove = [...before.keys()].filter(id => !after.has(id));
  const upsert = next.filter(row => JSON.stringify(before.get(row[key])) !== JSON.stringify(row));
  const order = [...after.keys()];
  const implied = [...before.keys()].filter(id => after.has(id)).concat(order.filter(id => !before.has(id)));
  return { key, remove, upsert, ...(order.some((id,index) => id !== implied[index]) ? { order } : {}) };
}

function viewPatch(previous, next, rowKeys) {
  const fields = {}, lists = {}, remove = Object.keys(previous).filter(key => !Object.hasOwn(next,key));
  for (const [key,value] of Object.entries(next)) {
    const changes = Object.hasOwn(rowKeys,key) ? rowChanges(previous[key],value,rowKeys[key]) : null;
    if (changes) {
      if (changes.order || changes.upsert.length || changes.remove.length) lists[key] = changes;
    } else if (JSON.stringify(previous[key]) !== JSON.stringify(value)) fields[key] = value;
  }
  return { fields, lists, remove };
}

export function liveViewResponse(session, name, state, since, { delta = false, rows = {} } = {}) {
  const context = JSON.stringify([session.generation, exactAutomationId(session.player?.worldId),
    exactAutomationId(session.player?.playerId)]);
  const encoded = JSON.stringify(state);
  const revision = createHash('sha256').update(JSON.stringify([session.id,name,context])).update(encoded).digest('hex').slice(0,32);
  if (since === revision) return { revision, unchanged:true };
  if (!delta) return { revision, state };

  let views = histories.get(session);
  if (!views) { views = new Map(); histories.set(session,views); }
  let view = views.get(name);
  if (view?.context !== context) { view = { context, snapshots:new Map() }; views.set(name,view); }
  const previous = view.snapshots.get(since);
  let next = view.snapshots.get(revision);
  if (!next) {
    next = JSON.parse(encoded);
    view.snapshots.set(revision,next);
    if (view.snapshots.size > historyLimit) view.snapshots.delete(view.snapshots.keys().next().value);
  }
  if (previous) {
    const patch = { revision, base:since, patch:viewPatch(previous,next,rows) };
    if (JSON.stringify(patch).length < encoded.length) return patch;
  }
  return { revision, state };
}

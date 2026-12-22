/* ============================================================
   The visitor's own shelf, kept on this device only: saved items,
   recently opened items, and when they last visited (so the home page
   can point out what is new). No account, nothing sent anywhere.
   ============================================================ */
import { store } from '../lib/dom.js';

const SAVED = 'acce.saved', RECENT = 'acce.recent', SEEN = 'acce.seen';
const MAX_SAVED = 500, MAX_RECENT = 12;

/** Just enough to show the item again without the catalogue (offline, or an uncatalogued Drive file). */
const slim = (f) => ({ id: f.id, name: f.name, mimeType: f.mimeType || '', kind: f.kind, size: +f.size || 0, root: f.root || '', path: f.path || [], at: Date.now(),
  ...(f.item?.courseCode ? { course: f.item.courseCode } : {}), ...(f.kind === 'link' ? { url: f.url || f.storage?.url } : {}) });

const list = (key) => { const v = store.get(key); return Array.isArray(v) ? v.filter((x) => x?.id) : []; };
const changed = () => window.dispatchEvent(new Event('acce:shelf'));

export const saved = () => list(SAVED);
export const isSaved = (id) => saved().some((x) => x.id === id);

/** Save or unsave; returns the new state. */
export function toggleSaved(f) {
  const now = saved(), rest = now.filter((x) => x.id !== f.id), on = rest.length === now.length;
  store.set(SAVED, on ? [slim(f), ...rest].slice(0, MAX_SAVED) : rest);
  changed();
  return on;
}
export function saveAll(files) {
  const have = new Set(saved().map((x) => x.id)), add = files.filter((f) => !have.has(f.id)).map(slim);
  store.set(SAVED, [...add, ...saved()].slice(0, MAX_SAVED));
  changed();
  return add.length;
}
export function clearSaved() { store.set(SAVED, []); changed(); }

export const recent = () => list(RECENT);
export function noteOpened(f) { store.set(RECENT, [slim(f), ...recent().filter((x) => x.id !== f.id)].slice(0, MAX_RECENT)); }
export function clearRecent() { store.set(RECENT, []); }

/** When the previous visit was (0 the first time). A visit lasts until the site has been idle for an hour. */
export function lastVisit(now = Date.now()) {
  const s = store.get(SEEN, null) || {};
  const next = now - (s.last || 0) > 3600e3 ? { before: s.last || 0, last: now } : { before: s.before || 0, last: now };
  store.set(SEEN, next);
  return next.before;
}

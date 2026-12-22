/* ============================================================
   #/saved - items kept on this device (services/shelf.js).
   #/list?n=<name>&i=<id>,<id>… - a reading list someone shared: the
   list lives in the link itself, so it needs no account or database.
   ============================================================ */
import { TAXONOMY } from '../taxonomy.js';
import { h, icon, fill, plural, fmtSize, emptyState, ask, share, setTitle, toast, skeletonRows, modal } from '../lib/dom.js';
import { loadCatalog, courses, recordFor, toEntry } from '../services/catalog.js';
import { saved, saveAll, clearSaved, recent, clearRecent } from '../services/shelf.js';
import { itemRow } from './rows.js';

const MAX_SHARED = 60;                         // keeps the link short enough for chat apps

const metaOf = (f) => [f.item ? TAXONOMY.types[f.item.type] : '', ...(f.path || []).slice(-1), f.size ? fmtSize(f.size) : ''].filter(Boolean).join(' · ');
const rows = (list) => h('div', { class: 'results' }, list.map((f, i) => itemRow(f, { i, list, path: metaOf(f) })));

export async function render({ root, path, query }) {
  let alive = true;
  root.append(h('section', { class: 'page' }, ...skeletonRows(4, 2)));
  await loadCatalog();
  const cmap = await courses();
  if (!alive) return;
  // show the current record where there is one; what was stored with the item covers the rest
  const current = (x) => { const r = recordFor(x.id); return r?.status === 'published' ? toEntry(r, cmap) : x; };
  if (path.startsWith('/list')) sharedList(root, query, current); else shelf(root, current);
  return () => { alive = false; };
}

function shelf(root, current) {
  const box = h('div');
  const draw = () => {
    const mine = saved().map(current), last = recent().map(current);
    const groups = new Map();
    for (const f of mine) { const k = f.item?.courseCode || f.course || ''; groups.set(k, [...(groups.get(k) || []), f]); }
    fill(box,
      mine.length ? null : emptyState('bookmark', 'Nothing saved yet', 'Tap the bookmark on any item to keep it here for exam week. Saved items stay on this device; no account needed.',
        h('a', { class: 'btn btn-primary', href: '#/library' }, icon('layers'), 'Browse the archive')),
      [...groups].sort(([a], [b]) => (a || '~').localeCompare(b || '~')).map(([k, l]) => h('section', { class: 'type-group' },
        groups.size > 1 ? h('h2', {}, icon('book'), l[0].item?.courseTitle && k ? `${k} · ${l[0].item.courseTitle}` : k || 'Other', h('span', { class: 'muted', text: l.length })) : null, rows(l))),
      last.length ? h('section', { class: 'type-group' }, h('h2', {}, icon('clock'), 'Opened recently',
        h('button', { class: 'link-btn', type: 'button', text: 'Clear', onclick: () => { clearRecent(); draw(); } })), rows(last)) : null);
    fill(count, mine.length ? `${plural(mine.length, 'item')} on this device` : 'Kept on this device only');
    acts.hidden = !mine.length;
  };
  const count = h('p', { class: 'muted' });
  const acts = h('div', { class: 'course-acts' },
    h('button', { class: 'btn btn-primary', type: 'button', onclick: () => shareList(saved()) }, icon('share'), 'Share as a list'),
    h('button', { class: 'btn btn-quiet', type: 'button', onclick: async () => {
      if (await ask({ title: 'Clear your saved items?', message: 'They stay in the archive; only your bookmarks on this device are removed.', confirm: 'Clear', danger: true })) { clearSaved(); draw(); }
    } }, 'Clear all'));
  fill(root, h('section', { class: 'page saved-page' }, h('div', { class: 'course-head' },
    h('div', { class: 'page-head' }, h('span', { class: 'eyebrow', text: 'Your shelf' }), h('h1', { text: 'Saved items' }), count), acts), box));
  draw();
}

function shareList(items) {
  const name = h('input', { class: 'input', id: 'list-name', maxlength: 60, placeholder: 'e.g. Year 2 Term 1 final revision' });
  const m = modal({ title: 'Share a reading list', body: h('div', { class: 'stack' },
    h('p', { class: 'muted', text: `Anyone with the link sees these ${plural(Math.min(items.length, MAX_SHARED), 'item')}. Your name is not included.${items.length > MAX_SHARED ? ` A list holds ${MAX_SHARED}; the most recently saved go in.` : ''}` }),
    h('div', { class: 'field' }, h('label', { for: 'list-name', text: 'Name (optional)' }), name)),
  actions: [h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
    const n = name.value.trim();
    const p = new URLSearchParams({ ...(n ? { n } : {}), i: items.slice(0, MAX_SHARED).map((x) => x.id).join('.') });
    m.close();
    share({ title: n || 'ACCE Archive reading list', url: `${location.origin}${location.pathname}#/list?${p}` });
  } }, icon('share'), 'Share')] });
}

function sharedList(root, query, current) {
  const name = (query.get('n') || '').slice(0, 60) || 'Reading list';
  const ids = [...new Set((query.get('i') || '').split('.').filter((x) => /^[\w-]{1,120}$/.test(x)))].slice(0, MAX_SHARED);
  const found = ids.map((id) => recordFor(id)).filter((r) => r?.status === 'published').map(current);
  setTitle(name);
  fill(root, h('section', { class: 'page saved-page' }, h('div', { class: 'course-head' },
    h('div', { class: 'page-head' }, h('span', { class: 'eyebrow', text: 'Shared reading list' }), h('h1', { text: name }),
      h('p', { class: 'muted', text: [plural(found.length, 'item'), ids.length > found.length && `${ids.length - found.length} no longer available`].filter(Boolean).join(' · ') })),
    found.length ? h('button', { class: 'btn btn-primary', type: 'button', onclick: () => { const n = saveAll(found); toast(n ? `${plural(n, 'item')} saved on this device` : 'Already in your saved items', 'ok'); } }, icon('bookmark'), 'Save all') : null),
  found.length ? rows(found) : emptyState('bookmark', 'This list is empty', 'The items may have been withdrawn, or the link was cut short.', h('a', { class: 'btn btn-primary', href: '#/' }, 'Go to the archive'))));
}

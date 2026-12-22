/* ============================================================
   #/file/<id> - permanent link to one item. Links point at the
   catalogue record, so they survive moves between folders and
   storage providers. Falls back to resolving a Drive file's folder
   for material not yet catalogued.
   ============================================================ */
import { h, icon, emptyState, fill } from '../lib/dom.js';
import { fileMeta, trailFor, rootKeyOf } from '../services/drive.js';
import { getItem, itemHref, loadCatalog } from '../services/catalog.js';

export async function render({ root, params }) {
  const id = params[0];
  let alive = true;
  root.append(h('section', { class: 'page center-page' }, h('div', { class: 'stat stat-loading' }, h('span', { class: 'spinner' }), h('span', { text: 'Finding that item…' }))));
  (async () => {
    try {
      await loadCatalog();
      const item = await getItem(id);
      if (!alive) return;
      if (item?.status === 'published') return location.replace(`${itemHref(item)}?item=${encodeURIComponent(id)}`);
      if (item) throw new Error('withdrawn');
      const f = await fileMeta(id);
      const trail = f.parents?.[0] && await trailFor(f.parents[0]);
      if (!trail) throw new Error('not in the archive');
      const key = rootKeyOf(trail[0].id);
      if (alive) location.replace(`#/browse/${key}${trail.slice(1).map((t) => '/' + t.id).join('')}?file=${encodeURIComponent(id)}`);
    } catch {
      if (!alive) return;
      fill(root, h('section', { class: 'page narrow' }, navigator.onLine
        ? emptyState('alert', 'That item is not available', 'It may have been withdrawn from public view.', h('a', { class: 'btn btn-primary', href: '#/search' }, icon('search'), 'Search the archive'))
        : emptyState('alert', 'You are offline', 'This link needs a connection the first time.', h('button', { class: 'btn btn-primary', type: 'button', onclick: () => location.reload() }, icon('refresh'), 'Try again'))));
    }
  })();
  return () => { alive = false; };
}

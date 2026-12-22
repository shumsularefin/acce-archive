/* ============================================================
   Library: virtual browsing generated from catalogue metadata.
   #/library/<collection>/<value>/<value>/…  where the levels come from
   CONFIG.library (e.g. year/term → course → material type), and
   ?cur=<curriculum> narrows to one curriculum. Nothing here depends on
   Drive folders: re-filing an item is a metadata edit.
   ============================================================ */
import { CONFIG } from '../config.js';
import { TAXONOMY } from '../taxonomy.js';
import { h, icon, fmtSize, fmtSession, plural, emptyState, skeletonRows, fill, debounce, setTitle } from '../lib/dom.js';
import { segments } from '../lib/route.js';
import { natural, shelfOrder } from '../lib/titles.js';
import { loadLibrary, onCatalogChange, dimsFor, dimValue, dimLabel, courseHref, toEntry, NONE, DIM_NAME } from '../services/catalog.js';
import { isAdmin } from '../services/firebase.js';
import { openFromQuery } from './preview.js';
import { itemRow } from './rows.js';

const PAGE = 40;
export const rerender = () => window.dispatchEvent(new Event('acce:rerender'));
const submitHref = (o) => `#/submit?${new URLSearchParams(Object.entries(o).filter(([, v]) => v))}`;

function sortValues(dim, values, cmap) {
  const last = (v) => (v === NONE ? 1 : 0);
  const order = {
    level: (v) => TAXONOMY.levels.indexOf(v),
    type: (v) => Object.keys(TAXONOMY.types).indexOf(v),
    examKind: (v) => Object.keys(TAXONOMY.examKinds).indexOf(v)
  }[dim];
  return values.sort((a, b) => last(a) - last(b)
    || (order ? order(a) - order(b) : 0)
    || (['examYear', 'session'].includes(dim) ? b.localeCompare(a) : natural(dimLabel(dim, a, cmap), dimLabel(dim, b, cmap))));
}

export async function render({ root, params, query }) {
  const col = params[0] || '';
  const segs = segments(params[1]);
  let alive = true, shown = PAGE;
  root.append(h('section', { class: 'page' }, ...skeletonRows(6, 2)));

  const [items, cmap] = await loadLibrary();
  if (!alive) return;
  // Nothing catalogued yet (or no Firebase): the Drive folder view still works.
  if (!items.length) { location.replace(col && CONFIG.folders[col] ? `#/browse/${col}` : '#/'); return; }
  if (!CONFIG.folders[col]) return overview(root, items);

  const dims = dimsFor(col);
  const cur = query.get('cur') || '';
  const inCol = items.filter((i) => i.collection === col);
  const curricula = [...new Set(inCol.flatMap((i) => i.curricula || []))].sort().reverse();
  const scope = inCol.filter((i) => (!cur || (i.curricula || []).includes(cur)) && segs.every((v, k) => dimValue(i, dims[k]) === v));
  const qs = cur ? `?cur=${encodeURIComponent(cur)}` : '';
  const hrefAt = (n) => `#/library/${col}${segs.slice(0, n).map((v) => '/' + encodeURIComponent(v)).join('')}${qs}`;
  const title = segs.length ? dimLabel(dims[segs.length - 1], segs[segs.length - 1], cmap) : CONFIG.folders[col].name;
  setTitle(title);

  const curSel = curricula.length ? h('select', { class: 'input input-sm', 'aria-label': 'Curriculum', onchange: (e) => {
    const p = e.target.value;
    location.hash = `#/library/${col}${segs.map((v) => '/' + encodeURIComponent(v)).join('')}${p ? `?cur=${encodeURIComponent(p)}` : ''}`;
  } }, h('option', { value: '', text: 'All curricula' }), curricula.map((c) => h('option', { value: c, text: c }))) : null;
  if (curSel) curSel.value = cur;
  const filter = h('input', { class: 'input input-sm filter', type: 'search', placeholder: 'Filter here', 'aria-label': 'Filter items', dataset: { slashTarget: '1' } });

  const crumbs = h('nav', { class: 'crumbs', 'aria-label': 'Library path' },
    h('a', { href: '#/library', text: 'Library' }),
    [CONFIG.folders[col].name, ...segs.map((v, k) => dimLabel(dims[k], v, cmap))].flatMap((label, i, all) => [
      h('span', { class: 'sep', 'aria-hidden': 'true' }, icon('chevron')),
      i === all.length - 1 ? h('b', { text: label, 'aria-current': 'page' }) : h('a', { href: hrefAt(i), text: label })]));

  const groupsBox = h('div');
  const listBox = h('div', { class: 'results' });
  const listHead = h('div', { class: 'results-head' });

  fill(root, h('section', { class: 'page library' },
    h('div', { class: 'page-head' }, h('span', { class: 'eyebrow', text: segs.length ? DIM_NAME[dims[segs.length - 1]] : 'Collection' }), h('h1', { text: title }),
      h('p', { class: 'muted', text: `${plural(scope.length, 'item')}${cur ? ` in ${cur}` : ''}` })),
    h('div', { class: 'browser-bar glass' }, crumbs, h('div', { class: 'bar-tools' }, curSel, filter,
      h('a', { class: 'btn btn-quiet btn-sm', href: `#/browse/${col}`, title: 'The original Google Drive folders' }, icon('folder'), 'Folders'))),
    groupsBox, listHead, listBox));

  /* next level */
  if (segs.length < dims.length) {
    const dim = dims[segs.length];
    const counts = new Map();
    for (const i of scope) { const v = dimValue(i, dim); counts.set(v, (counts.get(v) || 0) + 1); }
    const values = sortValues(dim, [...counts.keys()], cmap);
    if (values.length > 1 || (values.length === 1 && values[0] !== NONE)) {
      fill(groupsBox, h('div', { class: 'section-head tight' }, h('h2', { text: `By ${DIM_NAME[dim].toLowerCase()}` })),
        h('div', { class: 'lib-groups' }, values.map((v, i) => h('a', { class: `lib-group ${v === NONE ? 'is-none' : ''}`, style: { '--i': Math.min(i, 24) },
          href: dim === 'courseCode' && v !== NONE && col !== 'qbank' ? courseHref(v) + qs : `#/library/${col}${[...segs, v].map((x) => '/' + encodeURIComponent(x)).join('')}${qs}` },
        h('span', { class: 'lg-ic' }, icon({ level: 'layers', courseCode: 'book', type: 'tag', examYear: 'clock', examKind: 'question', session: 'clock' }[dim] || 'folder')),
        h('span', { class: 'lg-main' }, h('span', { class: 'lg-name', text: dimLabel(dim, v, cmap) }), h('span', { class: 'lg-count', text: plural(counts.get(v), 'item') })),
        icon('chevron')))));
    }
  }

  /* items at this level */
  function paintList() {
    const words = filter.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const text = (i) => [i.title, i.file?.name, i.courseCode, cmap.get(i.courseCode)?.title, i.instructors, i.authors, i.examYear, ...(i.tags || [])].filter(Boolean).join(' ').toLowerCase();
    const list = scope.filter((i) => { const t = text(i); return words.every((w) => t.includes(w)); })
      .sort((a, b) => (a.courseCode === b.courseCode ? 0 : natural(a.courseCode || '~', b.courseCode || '~')) || shelfOrder(a, b));
    const atLeaf = segs.length >= dims.length;
    fill(listHead, h('h2', { class: 'h-sub', text: atLeaf ? 'Items' : `Everything in ${title}` }), h('span', { class: 'muted small', text: plural(list.length, 'item') }));
    if (!list.length) {
      const at = Object.fromEntries(segs.map((v, k) => [dims[k], v === NONE ? '' : v]));
      fill(listBox, words.length ? emptyState('search', 'Nothing matches that filter', '')
        : emptyState('folder', `Nothing in ${title} yet`, 'Every collection here was built by students. If you have something that belongs, add it for the next batch.',
          h('div', { class: 'row-center' }, h('a', { class: 'btn btn-primary', href: submitHref({ c: col, level: at.level, course: at.courseCode, type: at.type }) }, icon('upload'), 'Upload the first'),
            h('a', { class: 'btn btn-ghost', href: '#/wanted', text: 'See what is wanted' }))));
      return;
    }
    const entries = list.map((i) => toEntry(i, cmap));
    fill(listBox, ...list.slice(0, shown).map((it, i) => row(it, entries[i], entries, i)),
      list.length > shown ? h('button', { class: 'btn btn-ghost btn-block', type: 'button', onclick: () => { shown += PAGE; paintList(); } }, `Show more (${list.length - shown} left)`) : null);
  }

  const row = (it, e, entries, i) => itemRow(e, { i, list: entries, onChanged: rerender,
    path: [TAXONOMY.types[it.type], it.courseCode, it.examYear || fmtSession(it.session), it.file?.size ? fmtSize(it.file.size) : it.kind === 'link' ? 'Link' : ''].filter(Boolean).join(' · '),
    pills: [...(it.curricula || []).slice(0, 2).map((c) => h('span', { class: 'pill pill-quiet', text: c })),
      isAdmin() && it.curated === false ? h('span', { class: 'pill pill-warn', title: 'Details were inferred on import', text: 'Needs review' }) : null] });

  filter.addEventListener('input', debounce(() => { shown = PAGE; paintList(); }, 120));
  paintList();

  openFromQuery(query, (id) => { const i = items.find((x) => x.id === id); return i && toEntry(i, cmap); }, { onChanged: rerender });
  const off = onCatalogChange(() => { if (!filter.value && !document.querySelector('dialog[open]')) rerender(); });
  return () => { alive = false; off(); };
}

function overview(root, items) {
  const by = {};
  for (const i of items) by[i.collection] = (by[i.collection] || 0) + 1;
  fill(root, h('section', { class: 'page' },
    h('div', { class: 'page-head' }, h('span', { class: 'eyebrow', text: 'Library' }), h('h1', { text: 'Browse the catalogue' }),
      h('p', { class: 'muted', text: `${plural(items.length, 'item')} across ${Object.keys(by).length} collections.` })),
    h('div', { class: 'lib-groups' }, Object.entries(CONFIG.folders).map(([k, f], i) => h('a', { class: 'lib-group', href: `#/library/${k}`, style: { '--i': i } },
      h('span', { class: 'lg-ic' }, icon('layers')), h('span', { class: 'lg-main' }, h('span', { class: 'lg-name', text: f.name }), h('span', { class: 'lg-count', text: plural(by[k] || 0, 'item') })), icon('chevron'))))));
}

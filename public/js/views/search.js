/* ============================================================
   Whole-archive search with facets (course, material, year/term, format…).
   State lives in the URL so results can be shared.
   ============================================================ */
import { CONFIG } from '../config.js';
import { TAXONOMY } from '../taxonomy.js';
import { h, icon, fmtSize, fmtDate, debounce, relTime, emptyState, plural, fill } from '../lib/dom.js';
import { replaceHash } from '../lib/route.js';
import { natural } from '../lib/titles.js';
import { getIndex, KIND_LABEL } from '../services/drive.js';
import { allLinkItems, isStaff } from '../services/firebase.js';
import { buildDocs, buildCatalogDocs, search, facets, highlight, correct, findCourses } from '../lib/search.js';
import { loadCatalog, catalogStamp, courses, courseHref, dimLabel, onCatalogChange, toEntry } from '../services/catalog.js';
import { itemRow } from './rows.js';

const PAGE = 40;
let docsCache = null, docsStamp = 0, docsSource = '';

/** Search documents from the catalogue; before anything is catalogued, from a crawl of the Drive folders. */
async function loadDocs(fresh, onProgress) {
  const items = await loadCatalog({ fresh, full: fresh && isStaff() });     // only staff re-read every record
  if (items.length) {
    const stamp = catalogStamp();
    const cmap = await courses();
    if (!docsCache || docsSource !== 'catalog' || docsStamp !== stamp) {
      docsCache = buildCatalogDocs(items.map((i) => toEntry(i, cmap)));
      docsStamp = stamp; docsSource = 'catalog';
    }
    return { docs: docsCache, idx: { t: stamp }, source: 'catalog', cmap };
  }
  const [idx, links] = await Promise.all([getIndex({ fresh, onProgress }), allLinkItems()]);
  if (!docsCache || fresh || docsSource !== 'drive' || docsStamp !== idx.t) { docsCache = buildDocs(idx, links); docsStamp = idx.t; docsSource = 'drive'; }
  return { docs: docsCache, idx, source: 'drive', cmap: new Map() };
}
export { loadDocs };

const FILTERS = { root: 'c', course: 'course', type: 'type', level: 'level', year: 'y', kind: 'k' };   // state key -> address parameter
const FACET_MAX = 8;

export function render({ root, query }) {
  let alive = true, docs = null, cmap = new Map(), idxTime = 0, shown = PAGE;
  const state = { q: query.get('q') || '', sort: query.get('sort') || 'rel' };
  for (const [k, p] of Object.entries(FILTERS)) state[k] = query.get(p) || '';
  const wide = {};                                          // facet groups shown in full

  const input = h('input', { class: 'hero-input', type: 'search', value: state.q, placeholder: 'Course code, title, teacher, year…', 'aria-label': 'Search', enterkeyhint: 'search', autocomplete: 'off', dataset: { slashTarget: '1' } });
  const sortSel = h('select', { class: 'input input-sm', 'aria-label': 'Sort results', onchange: () => { state.sort = sortSel.value; update(); } },
    h('option', { value: 'rel', text: 'Best match' }), h('option', { value: 'new', text: 'Newest first' }), h('option', { value: 'name', text: 'Name A–Z' }));
  sortSel.value = ['rel', 'new', 'name'].includes(state.sort) ? state.sort : (state.sort = 'rel');
  const facetBox = h('aside', { class: 'facets glass', id: 'facets', 'aria-label': 'Filters' });
  const results = h('div', { class: 'results' });
  const summary = h('div', { class: 'results-head', role: 'status' });
  const active = h('div', { class: 'chip-row active-filters' });
  const hits = h('div', { class: 'course-hits' });
  const reindex = h('button', { class: 'btn btn-quiet btn-sm', type: 'button', onclick: () => boot(true) }, icon('refresh'), 'Refresh');
  // phones: filters stay folded so results are the first thing on screen
  const filterBtn = h('button', { class: 'btn btn-ghost btn-sm facet-toggle', type: 'button', 'aria-expanded': 'false', 'aria-controls': 'facets',
    onclick: () => { const open = facetBox.classList.toggle('open'); filterBtn.setAttribute('aria-expanded', String(open)); } }, icon('settings'), 'Filters');

  root.append(h('section', { class: 'page search-page' },
    h('h1', { class: 'sr-only', text: 'Search the archive' }),
    h('form', { class: 'hero-search glass', role: 'search', onsubmit: (e) => { e.preventDefault(); input.blur(); } }, icon('search'), input),
    h('div', { class: 'search-layout' }, facetBox, h('div', {}, hits, summary, active, results))));

  input.addEventListener('input', debounce(() => { state.q = input.value; update(); }, 140));
  // on phones the keyboard would cover the results of a shared search
  if (!state.q && matchMedia('(pointer: fine)').matches) input.focus();

  function syncUrl() {
    const p = new URLSearchParams();
    if (state.q) p.set('q', state.q);
    for (const [k, name] of Object.entries(FILTERS)) if (state[k]) p.set(name, state[k]);
    if (state.sort !== 'rel') p.set('sort', state.sort);
    replaceHash(`#/search${p.size ? '?' + p : ''}`);
  }

  function update() {
    if (!alive) return;
    shown = PAGE;
    syncUrl();
    paint();
  }

  const labelOf = (k, v) => ({ root: () => CONFIG.folders[v]?.name, type: () => TAXONOMY.types[v], kind: () => KIND_LABEL[v], level: () => dimLabel('level', v), course: () => cmap.get(v)?.title || v }[k]?.() || v);

  function paint() {
    if (!docs) return;
    let q = state.q, fixed = null;
    let out = search(docs, q, state, state.sort);
    if (q && !out.results.length && !search(docs, q).results.length && (fixed = correct(docs, q))) {
      const retry = search(docs, fixed, state, state.sort);
      if (retry.results.length) { out = retry; q = fixed; } else fixed = null;
    }
    const { tokens, results: list } = out;
    drawFacets(q);
    const found = state.course ? [] : findCourses(cmap, q);
    fill(hits, found.map((c) => h('a', { class: 'course-hit', href: courseHref(c.id) }, h('span', { class: 'lg-ic' }, icon('book')),
      h('span', { class: 'lg-main' }, h('span', { class: 'lg-name', text: c.title || c.id }), h('span', { class: 'lg-count', text: [c.title && c.id, c.level && dimLabel('level', c.level), plural(c.count, 'item')].filter(Boolean).join(' · ') })), icon('chevron'))));
    fill(summary,
      h('p', {}, h('strong', { text: list.length.toLocaleString() }), ` result${list.length === 1 ? '' : 's'}`,
        q ? [' for ', h('q', { text: q })] : null,
        fixed ? h('span', { class: 'muted small', text: ` · nothing matched “${state.q}”` }) : h('span', { class: 'muted small upd', text: idxTime ? ` · updated ${relTime(idxTime)}` : '' })),
      h('div', { class: 'results-tools' }, filterBtn, sortSel, reindex));
    const on = Object.keys(FILTERS).filter((k) => state[k]);
    fill(filterBtn, icon('settings'), 'Filters', on.length ? h('b', { text: on.length }) : null);
    fill(active, on.map((k) => h('button', { class: 'chip', type: 'button', 'aria-label': `Remove filter ${labelOf(k, state[k])}`, onclick: () => { state[k] = ''; update(); } }, labelOf(k, state[k]), icon('x'))));
    if (!list.length) {
      fill(results, emptyState('search', 'No matches', on.length ? 'Nothing matches with these filters.' : 'Try fewer words, or a course code like ACCE-301.',
        h('div', { class: 'row-center' },
          on.length ? h('button', { class: 'btn btn-primary', type: 'button', onclick: clearFilters }, 'Clear the filters') : null,
          h('a', { class: 'btn btn-ghost', href: '#/wanted' }, icon('question'), 'Ask for it'),
          h('a', { class: 'btn btn-ghost', href: '#/submit' }, icon('upload'), 'Have it? Upload it'))));
      return;
    }
    const entries = list.map((d) => d.f);
    fill(results, ...list.slice(0, shown).map((d, i) => resultRow(d, tokens, i, entries)),
      list.length > shown ? h('button', { class: 'btn btn-ghost btn-block', type: 'button', onclick: () => { shown += PAGE; paint(); } }, `Show more (${(list.length - shown).toLocaleString()} left)`) : null);
  }

  function clearFilters() { for (const k of Object.keys(FILTERS)) state[k] = ''; update(); }

  function resultRow(d, tokens, i, entries) {
    const f = d.f;
    const title = f.properties?.acce_title;
    const sub = f.item ? (f.fileName && f.fileName.replace(/\.[^.]+$/, '') !== f.item.title ? f.fileName : '') : (title ? f.name : '');
    return itemRow(f, { i, list: entries, name: marked(title || f.name, tokens), sub: sub ? marked(sub, tokens) : null, path: marked(f.path.join(' / '), tokens),
      pills: [d.type ? h('span', { class: 'pill', text: TAXONOMY.types[d.type] }) : h('span', { class: 'pill pill-quiet', text: KIND_LABEL[d.kind] })],
      meta: [f.size ? fmtSize(f.size) : '', f.createdTime ? fmtDate(f.createdTime) : ''].filter(Boolean).join(' · ') });
  }

  const marked = (text, tokens) => highlight(text, tokens).map((p) => (p.hit ? h('mark', { text: p.text }) : p.text));

  function drawFacets(q) {
    // each group counts what choosing another value in it would show: every other filter applies, its own does not
    const countsFor = (key) => facets(search(docs, q, { ...state, [key]: '' }).results)[key];
    const byCount = (a, b) => b[1] - a[1];
    const group = (label, key, sort = byCount) => {
      const entries = Object.entries(countsFor(key)).sort(sort);
      if (entries.length < 2 && !state[key]) return null;             // one choice is no choice
      const list = wide[key] ? entries : entries.filter(([k], i) => i < FACET_MAX || state[key] === k);
      return h('div', { class: 'facet', role: 'group', 'aria-label': label }, h('h4', { text: label }),
        h('div', { class: 'facet-opts' }, list.map(([k, n]) => h('button', {
          type: 'button', class: 'facet-opt', 'aria-pressed': String(state[key] === k),
          onclick: () => { state[key] = state[key] === k ? '' : k; update(); }
        }, h('span', { text: labelOf(key, k) }), h('b', { text: n.toLocaleString() }))),
        list.length < entries.length ? h('button', { class: 'link-btn facet-more', type: 'button', text: `${entries.length - list.length} more`, onclick: () => { wide[key] = true; drawFacets(q); } }) : null));
    };
    const any = Object.keys(FILTERS).some((k) => state[k]);
    fill(facetBox,
      h('div', { class: 'facet-head' }, h('h3', {}, icon('settings'), 'Refine'),
        any ? h('button', { class: 'link-btn', type: 'button', text: 'Clear', onclick: clearFilters }) : null),
      group('Collection', 'root'),
      group('Material', 'type'),
      group('Year / term', 'level', (a, b) => TAXONOMY.levels.indexOf(a[0]) - TAXONOMY.levels.indexOf(b[0])),
      group('Course', 'course'),
      group('Exam year', 'year', (a, b) => natural(b[0], a[0])),
      group('Format', 'kind'));
  }

  async function boot(fresh = false) {
    if (!docs || fresh) fill(results, h('div', { class: 'stat stat-loading' }, h('span', { class: 'spinner' }), h('span', { class: 'prog', text: 'Building the search index…' })));
    try {
      const out = await loadDocs(fresh, (p) => { if (alive) fill(results.querySelector('.prog'), `Indexed ${plural(p.files, 'file')} in ${plural(p.folders, 'folder')}…`); });
      if (!alive) return;
      docs = out.docs; cmap = out.cmap; idxTime = out.idx.t;
      paint();
    } catch (e) {
      if (alive) fill(results, emptyState('alert', 'Search is unavailable', e.message, h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => boot(true) }, 'Try again')));
    }
  }
  boot();
  const off = onCatalogChange(() => boot());
  return () => { alive = false; off(); };
}

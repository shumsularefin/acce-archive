/* ============================================================
   Command-palette style quick search ( / or Ctrl+K ).
   ============================================================ */
import { h, icon, modal, fill, plural } from '../lib/dom.js';
import { search, highlight, correct, findCourses } from '../lib/search.js';
import { courseHref } from '../services/catalog.js';
import { recent } from '../services/shelf.js';
import { openPreview, fileIcon } from './preview.js';

export async function openQuickSearch() {
  if (document.querySelector('.modal-qs')) return;
  const input = h('input', { class: 'qs-input', type: 'search', placeholder: 'Search the whole archive…', 'aria-label': 'Search', autocomplete: 'off', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'qs-list' });
  const list = h('div', { class: 'qs-list', role: 'listbox', id: 'qs-list', 'aria-label': 'Results' }, h('p', { class: 'muted small qs-hint', text: 'Loading the index…' }));
  const m = modal({
    title: 'Search',
    className: 'modal-qs',
    body: h('div', {}, h('div', { class: 'qs-bar' }, icon('search'), input, h('kbd', { text: 'Esc' })), list,
      h('div', { class: 'qs-foot' }, h('span', {}, h('kbd', { text: '↑' }), h('kbd', { text: '↓' }), ' to move'), h('span', {}, h('kbd', { text: 'Enter' }), ' to open'), h('a', { href: '#/search', class: 'link', text: 'Advanced search', onclick: () => m.close() })))
  });
  input.focus();

  let docs = [], cmap = new Map(), hits = [], sel = 0;       // hits: {href} for a course, {f, list} for an item
  const row = (i, ic, name, path) => h('button', { type: 'button', class: 'qs-item', role: 'option', id: `qs-${i}`, 'aria-selected': String(i === sel),
    onmouseenter: () => { sel = i; mark(); }, onclick: () => choose(i) }, ic,
  h('span', { class: 'qs-main' }, h('span', { class: 'qs-name' }, name), h('span', { class: 'qs-path', text: path })));

  function draw() {
    let q = input.value.trim();
    if (!q) {
      const last = recent().slice(0, 5);
      hits = last.map((f) => ({ f, list: last }));
      fill(list, last.length ? [h('p', { class: 'qs-label', text: 'Opened recently' }), last.map((f, i) => row(i, fileIcon(f), f.name, f.path.join(' / ')))]
        : h('p', { class: 'muted small qs-hint', text: `Type to search ${docs.length.toLocaleString()} files. Try a course name, a code or a year.` }));
      return mark();
    }
    let r = search(docs, q), fixed = null;
    if (!r.results.length && (fixed = correct(docs, q))) { r = search(docs, fixed); if (r.results.length) q = fixed; else fixed = null; }
    const found = findCourses(cmap, q, 2), top = r.results.slice(0, 8 - found.length), files = top.map((d) => d.f);
    hits = [...found.map((c) => ({ href: courseHref(c.id) })), ...files.map((f) => ({ f, list: files }))];
    sel = Math.min(sel, Math.max(hits.length - 1, 0));
    if (!hits.length) { fill(list, h('p', { class: 'muted small qs-hint', text: 'No matches. Try fewer letters, or a course code.' })); return mark(); }
    const marks = (t) => highlight(t, r.tokens).map((p) => (p.hit ? h('mark', { text: p.text }) : p.text));
    fill(list, fixed ? h('p', { class: 'qs-label', text: `Showing results for “${fixed}”` }) : null,
      found.map((c, i) => row(i, h('span', { class: 'ficon k-course' }, icon('book')), marks(c.title || c.id), [c.title && c.id, plural(c.count, 'item'), 'open the course'].filter(Boolean).join(' · '))),
      top.map((d, i) => row(found.length + i, fileIcon(d.f), marks(d.f.properties?.acce_title || d.f.name), d.f.path.join(' / '))),
      r.results.length > top.length ? h('a', { class: 'qs-more', href: `#/search?q=${encodeURIComponent(q)}`, onclick: () => m.close() }, `See all ${r.results.length.toLocaleString()} results`, icon('chevron')) : null);
    mark();
  }
  const mark = () => {
    list.querySelectorAll('.qs-item').forEach((el, i) => { el.setAttribute('aria-selected', String(i === sel)); if (i === sel) el.scrollIntoView({ block: 'nearest' }); });
    hits.length ? input.setAttribute('aria-activedescendant', `qs-${sel}`) : input.removeAttribute('aria-activedescendant');
  };
  const choose = (i) => { const hit = hits[i]; if (!hit) return; m.close(); hit.href ? location.hash = hit.href : openPreview(hit.f, { list: hit.list }); };

  let ready = false;                                        // keys work while the index loads: Enter then opens full search
  input.addEventListener('input', () => { sel = 0; if (ready) draw(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(sel + 1, hits.length - 1); mark(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(sel - 1, 0); mark(); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      if (hits.length) choose(sel);
      else if (input.value.trim()) { m.close(); location.hash = `#/search?q=${encodeURIComponent(input.value.trim())}`; }
    }
  });

  const { loadDocs } = await import('./search.js');
  try { ({ docs, cmap } = await loadDocs(false)); } catch (e) { fill(list, h('p', { class: 'muted small qs-hint', text: e.message })); return; }
  ready = true;
  draw();
}

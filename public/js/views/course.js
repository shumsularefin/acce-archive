/* ============================================================
   #/course/<code> - everything the archive has for one course, from
   every collection: books by cover, then notes, papers, solutions…
   Also shows what is missing, and who could fix that (you).
   ============================================================ */
import { TAXONOMY } from '../taxonomy.js';
import { h, icon, fmtSize, fmtSession, plural, emptyState, skeletonRows, fill, debounce, setTitle, share, toast } from '../lib/dom.js';
import { decodePart } from '../lib/route.js';
import { natural, shelfOrder } from '../lib/titles.js';
import { loadLibrary, onCatalogChange, courseHref, dimLabel, toEntry } from '../services/catalog.js';
import { isAdmin } from '../services/firebase.js';
import { saveAll } from '../services/shelf.js';
import { openFromQuery } from './preview.js';
import { itemRow, coverCard } from './rows.js';
import { rerender } from './library.js';

const PAGE = 30;
const PLURAL = { lecture: 'Lecture notes & slides', book: 'Books & reference texts', question: 'Question papers', solution: 'Solutions', lab: 'Lab manuals & reports', thesis: 'Theses & project reports', paper: 'Papers & articles', syllabus: 'Syllabus', notice: 'Notices & forms', software: 'Software', dataset: 'Datasets', media: 'Audio & video', other: 'Other material' };
const TYPE_IC = { lecture: 'slides', book: 'book', question: 'question', solution: 'check', lab: 'flask', thesis: 'cap', paper: 'doc', syllabus: 'list', media: 'video' };
/** What every course page should have; asked for when it is not there. */
export const ESSENTIAL = { question: 'past question papers', lecture: 'lecture notes', book: 'a textbook' };

export const submitFor = (code, { type = '', level = '', collection = '' } = {}) =>
  `#/submit?${new URLSearchParams(Object.entries({ c: collection, course: code, level, type }).filter(([, v]) => v))}`;

export async function render({ root, params, query }) {
  const code = decodePart(params[0]).toUpperCase();
  let alive = true;
  root.append(h('section', { class: 'page' }, ...skeletonRows(6, 2)));
  const [items, cmap] = await loadLibrary();
  if (!alive) return;
  const course = cmap.get(code);
  const all = items.filter((i) => i.courseCode === code);
  if (!course && !all.length) {
    fill(root, h('section', { class: 'page narrow' }, emptyState('book', `Nothing filed under ${code} yet`,
      items.length ? 'Check the code, or search for the course by name.' : 'The course list could not be loaded. Check your connection and try again.',
      h('div', { class: 'row-center' }, h('a', { class: 'btn btn-primary', href: `#/search?q=${encodeURIComponent(code)}` }, icon('search'), 'Search the archive'),
        h('a', { class: 'btn btn-ghost', href: submitFor(code) }, icon('upload'), 'Upload for this course')))));
    return () => { alive = false; };
  }

  const title = course?.title || code, level = course?.level || '';
  const collection = all.some((i) => i.collection === 'msc') || level.startsWith('MS') ? 'msc' : 'bsc';
  setTitle(course?.title ? `${code} ${course.title}` : code);
  const curricula = [...new Set(all.flatMap((i) => i.curricula || []))].sort().reverse();
  const cur = curricula.includes(query.get('cur')) ? query.get('cur') : '';
  const scope = all.filter((i) => !cur || (i.curricula || []).includes(cur)).sort(shelfOrder);
  const entries = new Map(scope.map((i) => [i.id, toEntry(i, cmap)]));
  const bytes = scope.reduce((n, i) => n + (i.file?.size || 0), 0);
  

  const curSel = curricula.length ? h('select', { class: 'input input-sm', 'aria-label': 'Curriculum', onchange: (e) => { location.hash = courseHref(code) + (e.target.value ? `?cur=${encodeURIComponent(e.target.value)}` : ''); } },
    h('option', { value: '', text: 'All curricula' }), curricula.map((c) => h('option', { value: c, text: c }))) : null;
  if (curSel) curSel.value = cur;
  const filter = h('input', { class: 'input input-sm filter', type: 'search', placeholder: 'Filter this course', 'aria-label': 'Filter items', dataset: { slashTarget: '1' } });
  const jump = h('nav', { class: 'chip-row type-jump', 'aria-label': 'Kinds of material' });
  const body = h('div', { class: 'course-body' });

  // neighbours within the same term, so a whole term can be walked through
  const term = [...cmap.values()].filter((c) => c.level === level && c.count && level).sort((a, b) => natural(a.id, b.id));
  const at = term.findIndex((c) => c.id === code);
  const near = (c, label) => (c ? h('a', { class: `near near-${label}`, href: courseHref(c.id) }, icon('chevron', label === 'prev' ? 'rot-180' : ''),
    h('span', {}, h('small', { text: label === 'prev' ? 'Previous course' : 'Next course' }), h('b', { text: c.title || c.id }))) : h('span'));

  fill(root, h('section', { class: 'page course' },
    h('nav', { class: 'crumbs', 'aria-label': 'Library path' },
      h('a', { href: '#/library', text: 'Library' }), sep(), h('a', { href: `#/library/${collection}`, text: TAXONOMY.collections[collection] }),
      level ? [sep(), h('a', { href: `#/library/${collection}/${level}`, text: dimLabel('level', level) })] : null, sep(), h('b', { text: code, 'aria-current': 'page' })),
    h('div', { class: 'course-head' },
      h('div', { class: 'page-head' },
        h('span', { class: 'eyebrow', text: course?.title ? code : 'Course' }), h('h1', { text: title }),
        h('p', { class: 'muted', text: [level && dimLabel('level', level), plural(scope.length, 'item'), bytes && fmtSize(bytes), course?.active === false && 'no longer offered'].filter(Boolean).join(' · ') })),
      h('div', { class: 'course-acts' },
        h('a', { class: 'btn btn-primary', href: submitFor(code, { level, collection }) }, icon('upload'), 'Add material'),
        scope.length ? h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => { const n = saveAll([...entries.values()]); toast(n ? `${plural(n, 'item')} saved on this device` : 'Already in your saved items', 'ok'); paint(); } }, icon('bookmark'), 'Save all') : null,
        h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => share({ title: `${code} ${course?.title || ''}`.trim(), url: location.href }) }, icon('share'), 'Share'))),
    h('div', { class: 'browser-bar glass' }, jump, h('div', { class: 'bar-tools' }, curSel, filter)),
    body,
    at >= 0 && term.length > 1 ? h('nav', { class: 'near-row', 'aria-label': 'Courses in the same term' }, near(term[at - 1], 'prev'), near(term[at + 1], 'next')) : null));

  const shown = {};
  function paint() {
    const words = filter.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const list = scope.filter((i) => { const t = `${i.title} ${i.file?.name || ''} ${i.examYear || ''} ${i.instructors || ''} ${i.authors || ''} ${(i.tags || []).join(' ')}`.toLowerCase(); return words.every((w) => t.includes(w)); });
    const groups = Object.keys(TAXONOMY.types).map((t) => [t, list.filter((i) => (TAXONOMY.types[i.type] ? i.type : 'other') === t)]).filter(([, l]) => l.length);
    const inOrder = groups.flatMap(([, l]) => l).map((i) => entries.get(i.id));     // Previous / Next follow the page
    fill(jump, groups.map(([t, l]) => h('button', { class: 'chip', type: 'button', onclick: () => document.getElementById(`g-${t}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, PLURAL[t], h('b', { text: l.length }))));
    const opts = (i) => ({ i, list: inOrder, onChanged: rerender });
    const missing = words.length || cur ? [] : Object.keys(ESSENTIAL).filter((t) => !all.some((i) => i.type === t));
    fill(body,
      groups.map(([t, l]) => {
        const max = shown[t] || PAGE;
        return h('section', { class: 'type-group', id: `g-${t}`, 'aria-label': PLURAL[t] },
          h('h2', {}, icon(TYPE_IC[t] || 'file'), PLURAL[t], h('span', { class: 'muted', text: l.length })),
          t === 'book' ? h('div', { class: 'covers' }, l.map((i, n) => coverCard(entries.get(i.id), { ...opts(n), name: i.title, meta: [i.authors, i.file?.size && fmtSize(i.file.size)].filter(Boolean)[0] || '' })))
            : h('div', { class: 'results' }, l.slice(0, max).map((i, n) => itemRow(entries.get(i.id), { ...opts(n), name: i.title,
              path: [i.examYear, TAXONOMY.examKinds[i.examKind], fmtSession(i.session), i.instructors, i.collection !== collection && TAXONOMY.collections[i.collection], i.file?.size ? fmtSize(i.file.size) : i.kind === 'link' ? 'Link' : ''].filter(Boolean).join(' · '),
              pills: [...(i.curricula || []).slice(0, 2).map((c) => h('span', { class: 'pill pill-quiet', text: c })), isAdmin() && i.curated === false ? h('span', { class: 'pill pill-warn', title: 'Details were inferred on import', text: 'Needs review' }) : null] })),
            l.length > max ? h('button', { class: 'btn btn-ghost btn-block', type: 'button', onclick: () => { shown[t] = max + PAGE; paint(); } }, `Show more (${l.length - max} left)`) : null));
      }),
      !list.length && words.length ? emptyState('search', 'Nothing in this course matches that', 'Try a shorter word, or search the whole archive.', h('a', { class: 'btn btn-ghost', href: `#/search?q=${encodeURIComponent(filter.value.trim())}` }, icon('search'), 'Search everywhere')) : null,
      missing.length ? h('div', { class: 'card glass gap-card' }, h('div', {}, h('h2', {}, icon('question'), 'Still missing here'),
        h('p', { class: 'muted', text: `No ${missing.map((t) => ESSENTIAL[t].replace(/^a /, '')).join(' or ')} for this course yet. If you have some, the next batch will thank you.` })),
      h('div', { class: 'chip-row' }, missing.map((t) => h('a', { class: 'btn btn-sm', href: submitFor(code, { type: t, level, collection }) }, icon('upload'), `Add ${ESSENTIAL[t]}`)),
        h('a', { class: 'btn btn-quiet btn-sm', href: `#/wanted?course=${encodeURIComponent(code)}` }, 'Ask for it'))) : null);
  }
  filter.addEventListener('input', debounce(paint, 120));
  paint();
  openFromQuery(query, (id) => entries.get(id) || (all.find((i) => i.id === id) && toEntry(all.find((i) => i.id === id), cmap)), { list: [...entries.values()], onChanged: rerender });
  const off = onCatalogChange(() => { if (!filter.value && !document.querySelector('dialog[open]')) rerender(); });
  return () => { alive = false; off(); };
}

const sep = () => h('span', { class: 'sep', 'aria-hidden': 'true' }, icon('chevron'));

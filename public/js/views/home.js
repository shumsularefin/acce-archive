/* ============================================================
   Landing page: hero search, continue where you left off, courses by
   term, collections, archive stats, recent additions.
   ============================================================ */
import { CONFIG } from '../config.js';
import { TAXONOMY } from '../taxonomy.js';
import { h, icon, fmtSize, relTime, plural, fill, store } from '../lib/dom.js';
import { firstName, natural } from '../lib/titles.js';
import { getIndex, cachedIndex } from '../services/drive.js';
import { loadLibrary, catalogStamp, courseHref, dimLabel, onCatalogChange, toEntry } from '../services/catalog.js';
import { fb } from '../services/firebase.js';
import { student } from '../services/student.js';
import { recent as recentlyOpened, saved, lastVisit } from '../services/shelf.js';
import { fileIcon } from './preview.js';
import { itemUrl, openOnClick } from './rows.js';

const COLLECTION_UI = {
  bsc:   { ic: 'book',     text: 'Course books, lecture material and papers for the undergraduate programme.' },
  msc:   { ic: 'cap',      text: 'Thesis work, advanced texts and graduate coursework.' },
  qbank: { ic: 'question', text: 'Term finals, in-course and viva questions sorted by year.' },
  misc:  { ic: 'flask',    text: 'Forms, notices, software, lab manuals and everything else.' }
};

export function render({ root, navigate }) {
  let alive = true;
  const first = firstName(fb.profile?.displayName || fb.user?.displayName || student.get()?.name);
  const before = lastVisit();

  const q = h('input', { class: 'hero-input', type: 'search', placeholder: 'Search books, courses, question papers…', 'aria-label': 'Search the archive', enterkeyhint: 'search' });
  const form = h('form', { class: 'hero-search glass', role: 'search', onsubmit: (e) => { e.preventDefault(); navigate(q.value.trim() ? `#/search?q=${encodeURIComponent(q.value.trim())}` : '#/search'); } },
    icon('search'), q, h('button', { class: 'btn btn-primary', type: 'submit', text: 'Search' }));

  // shortcuts to the kinds of material there actually is
  const typeChips = (types) => types.map((t) => h('a', { class: 'chip chip-link', href: `#/search?type=${t}`, text: TAXONOMY.types[t] }));
  const quick = h('div', { class: 'chip-row hero-chips' }, typeChips(['question', 'lecture', 'book']));
  const resume = h('div', { class: 'home-slot' });
  const termBox = h('div', { class: 'home-slot' });

  const stats = h('div', { class: 'stats' });
  const shelf = h('div', { class: 'shelf' }, Object.entries(CONFIG.folders).map(([key, f]) => {
    const ui = COLLECTION_UI[key] || { ic: 'folder', text: '' };
    return h('a', { class: 'program-box', href: `#/browse/${key}`, dataset: { key } },
      h('div', { class: 'pb-top' }, h('span', { class: 'pb-glyph' }, icon(ui.ic)), h('span', { class: 'pb-count', dataset: { count: key } })),
      h('h3', { text: f.name }), h('p', { text: ui.text }),
      h('span', { class: 'pb-go' }, h('span', { class: 'pb-verb', text: 'Open' }), icon('chevron')));
  }));
  const news = h('span');
  const recent = h('div', { class: 'recent-list' }, Array.from({ length: 5 }, () => h('div', { class: 'sk-row' }, h('span', { style: { width: '60%' } }))));

  root.append(h('section', { class: 'page home' },
    h('div', { class: 'hero' },
      h('div', { class: 'hero-copy' },
        h('span', { class: 'eyebrow eyebrow-pill' }, h('b', { text: 'GSTU' }), first ? `Welcome back, ${first}` : 'The departmental archive'),
        h('h1', { class: 'hero-title' }, 'Everything ACCE, ', h('em', { text: 'in one archive.' })),
        h('p', { class: 'hero-sub', text: 'Lecture notes, reference books, past questions, lab manuals and theses from every batch of Applied Chemistry & Chemical Engineering, GSTU.' }),
        form, quick),
      h('div', { class: 'hero-art', 'aria-hidden': 'true' },
        h('span', { class: 'crest' }, h('img', { src: 'assets/acce-logo.png', alt: '', width: 330, height: 330 })),
        h('span', { class: 'orbit orbit-1' }, icon('question'), 'Past questions'),
        h('span', { class: 'orbit orbit-2' }, icon('book'), 'Books & notes'),
        h('span', { class: 'orbit orbit-3' }, icon('cap'), 'Theses'))),
    resume,
    termBox,
    h('div', { class: 'section-head' }, h('h2', { text: 'Collections' }), h('a', { class: 'link', href: '#/search' }, 'Search everything', icon('chevron'))),
    shelf,
    stats,
    h('div', { class: 'home-split' },
      h('div', { class: 'card glass' },
        h('div', { class: 'section-head tight' }, h('h2', {}, icon('sparkle'), 'Recently added', news), h('a', { class: 'link', href: '#/search?sort=new', text: 'See all' })),
        recent),
      h('div', { class: 'card glass contribute-card' },
        h('h2', {}, icon('upload'), 'Help the archive grow'),
        h('p', { text: 'Have notes, slides, a question paper or a thesis the next batch should have? Upload it with your Google account. A reviewer checks every submission before it goes public.' }),
        h('ol', { class: 'steps' },
          h('li', {}, h('b', { text: 'Upload' }), h('span', { text: 'Drop in files or share a link, add the course.' })),
          h('li', {}, h('b', { text: 'Review' }), h('span', { text: 'Archive editors check it is genuine and relevant.' })),
          h('li', {}, h('b', { text: 'Publish' }), h('span', { text: 'It is filed in the right place for everyone.' }))),
        h('div', { class: 'chip-row' }, h('a', { class: 'btn btn-primary', href: '#/submit' }, icon('upload'), 'Upload material'),
          h('a', { class: 'btn btn-ghost', href: '#/wanted' }, 'See what is wanted'))))));

  const paint = (idx) => {
    if (!alive) return;
    const byRoot = {};
    let bytes = 0;
    for (const f of idx.files) { byRoot[f.root] = (byRoot[f.root] || 0) + 1; bytes += f.size; }
    root.querySelectorAll('[data-count]').forEach((el) => { el.textContent = plural(byRoot[el.dataset.count] || 0, idx.catalog ? 'item' : 'file'); });
    if (idx.catalog) {
      root.querySelectorAll('.program-box').forEach((a) => {
        const n = byRoot[a.dataset.key] || 0;
        // an empty collection is an invitation, not a dead end
        a.href = n ? `#/library/${a.dataset.key}` : `#/submit?c=${a.dataset.key}`;
        a.classList.toggle('is-empty', !n);
        a.querySelector('.pb-verb').textContent = n ? 'Open' : 'Be the first to add';
        if (!n) a.querySelector('.pb-count').textContent = 'Empty so far';
      });
      const n = {};
      for (const f of idx.files) n[f.item.type] = (n[f.item.type] || 0) + 1;
      fill(quick, typeChips(Object.keys(n).filter((t) => t !== 'other' && TAXONOMY.types[t]).sort((a, b) => n[b] - n[a]).slice(0, 5)));
    }
    fill(stats,
      stat(idx.files.length.toLocaleString(), idx.catalog ? 'items' : 'files'),
      idx.catalog ? stat(idx.courses.toLocaleString(), 'courses') : stat((idx.folders.length - Object.keys(CONFIG.folders).length).toLocaleString(), 'folders'),
      stat(fmtSize(bytes), 'of material'),
      stat(relTime(idx.t) || 'now', idx.catalog ? 'last updated' : 'last indexed'));
    const latest = [...idx.files].sort((a, b) => (b.createdTime || '').localeCompare(a.createdTime || '') || natural(a.name, b.name)).slice(0, 7);
    const fresh = before ? idx.files.filter((f) => Date.parse(f.createdTime) > before).length : 0;
    fill(news, fresh ? h('a', { class: 'pill pill-ok', href: '#/search?sort=new', text: `${fresh} new since your last visit` }) : null);
    fill(recent, ...(latest.length ? latest.map((f) => h('a', { class: 'recent-row', href: itemUrl(f), onclick: openOnClick(f, { list: latest }) },
      fileIcon(f), h('span', { class: 'rr-main' }, h('span', { class: 'rr-name', text: f.name }), h('span', { class: 'rr-path', text: f.path.join(' / ') })),
      h('span', { class: 'rr-when', text: relTime(f.createdTime) }))) : [h('p', { class: 'muted', text: 'Nothing indexed yet.' })]));
  };

  const fromDrive = () => {
    const cached = cachedIndex();
    if (cached) return paint(cached);
    fill(stats, h('div', { class: 'stat stat-loading' }, h('span', { class: 'spinner' }), h('span', { text: 'Indexing the archive…' })));
    getIndex({ onProgress: (p) => { if (alive) fill(stats.querySelector('.stat-loading span:last-child'), `Indexing the archive… ${p.files.toLocaleString()} files`); } })
      .then(paint)
      .catch(() => { if (alive) { fill(stats); fill(recent, h('p', { class: 'muted', text: 'Could not load recent additions.' })); } });
  };

  /* ---------- continue ---------- */
  const paintResume = () => {
    const opened = recentlyOpened().slice(0, 4), kept = saved().length;
    if (!opened.length && !kept) return fill(resume);
    fill(resume, h('div', { class: 'section-head' }, h('h2', { text: opened.length ? 'Pick up where you left off' : 'Your shelf' }),
      kept ? h('a', { class: 'link', href: '#/saved' }, plural(kept, 'saved item'), icon('chevron')) : null),
    opened.length ? h('div', { class: 'resume-row' }, opened.map((f) => h('a', { class: 'resume', href: itemUrl(f), onclick: openOnClick(f, { list: opened }) },
      fileIcon(f), h('span', { class: 'rr-main' }, h('span', { class: 'rr-name', text: f.name }), h('span', { class: 'rr-path', text: f.path[f.path.length - 1] || '' }))))) : null);
  };
  paintResume();

  /* ---------- courses by term ---------- */
  const paintTerms = (cmap) => {
    const list = [...cmap.values()].filter((c) => c.count);
    const levels = TAXONOMY.levels.filter((l) => list.some((c) => c.level === l));
    if (!levels.length) return fill(termBox);
    let level = store.get('acce.term');
    if (!levels.includes(level)) level = levels[0];
    const cards = h('div', { class: 'course-cards', id: 'term-courses', role: 'tabpanel' });
    const tabs = h('div', { class: 'term-tabs', role: 'tablist', 'aria-label': 'Year and term' }, levels.map((l) => h('button', {
      type: 'button', role: 'tab', class: 'chip', 'aria-controls': 'term-courses', dataset: { l }, title: dimLabel('level', l), onclick: () => pick(l)
    }, h('span', { class: 'term-long', text: dimLabel('level', l) }), h('span', { class: 'term-short', text: l.startsWith('MS') ? l : l.replace('-', '.') }))));
    tabs.addEventListener('keydown', (e) => {
      const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (!d) return;
      const next = levels[(levels.indexOf(level) + d + levels.length) % levels.length];
      pick(next); tabs.querySelector(`[data-l="${next}"]`).focus();
    });
    function pick(l) {
      level = l;
      store.set('acce.term', l);
      tabs.querySelectorAll('button').forEach((b) => { const on = b.dataset.l === l; b.setAttribute('aria-selected', String(on)); b.setAttribute('aria-pressed', String(on)); b.tabIndex = on ? 0 : -1; });
      cards.setAttribute('aria-label', `Courses in ${dimLabel('level', l)}`);
      fill(cards, list.filter((c) => c.level === l).sort((a, b) => natural(a.id, b.id)).map((c, i) => h('a', { class: 'course-card', href: courseHref(c.id), style: { '--i': i } },
        h('span', { class: 'cc-code', text: c.id }), h('strong', { text: c.title || c.id }),
        h('span', { class: 'cc-meta' }, plural(c.count, 'item'), c.types.book ? h('span', {}, icon('book'), plural(c.types.book, 'book')) : null, c.types.question ? h('span', {}, icon('question'), plural(c.types.question, 'paper')) : null))));
    }
    pick(level);
    fill(termBox, h('div', { class: 'section-head' }, h('h2', { text: 'Find your course' }), h('a', { class: 'link', href: '#/library' }, 'All collections', icon('chevron'))), tabs, cards);
  };

  // The catalogue is the source of truth once it exists; until then, crawl the Drive folders.
  const load = () => loadLibrary().then(([items, cmap]) => {
    if (!alive) return;
    if (!items.length) return fromDrive();
    paintTerms(cmap);
    paint({ catalog: true, files: items.map((i) => toEntry(i, cmap)), t: catalogStamp(), courses: new Set(items.map((i) => i.courseCode).filter(Boolean)).size });
  }).catch(fromDrive);
  load();
  const off = onCatalogChange(load);
  return () => { alive = false; off(); };
}

const stat = (value, label) => h('div', { class: 'stat' }, h('strong', { text: value }), h('span', { text: label }));

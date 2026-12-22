/* ============================================================
   Client-side search over the archive index.
   AND-matches every word against name, catalogue record and folder
   path, ranks name hits above path hits, and tolerates course codes
   written as "ACCE 3101", "acce-3101" or "acce3101".
   ============================================================ */
import { TAXONOMY } from '../taxonomy.js';
import { kindOf } from '../services/drive.js';
import { natural } from './titles.js';

const fold = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');
const words = (s) => fold(s).replace(/[_\-.()[\],/]+/g, ' ');
const squash = (s) => fold(s).replace(/[^a-z0-9ঀ-৿]+/g, '');
const YEAR = /\b(19[89]\d|20\d\d)\b/;

export function yearOf(f) {
  const p = f.properties || {};
  if (p.acce_year) return p.acce_year;
  if (f.examYear) return String(f.examYear);
  const m = YEAR.exec(`${f.name} ${(f.path || []).slice(-2).join(' ')}`);
  return m ? m[1] : '';
}

export function typeOf(f) {
  return f.properties?.acce_type || f.type || '';
}

export function buildDocs(index, links = []) {
  const docs = index.files.map((f) => {
    const p = f.properties || {};
    const rec = [p.acce_title, p.acce_course, p.acce_tags, p.acce_session, p.acce_curriculum, TAXONOMY.types[p.acce_type], TAXONOMY.examKinds[p.acce_kind]].filter(Boolean).join(' ');
    return doc(f, f.name, rec, f.path.join(' '));
  });
  for (const l of links) {
    const f = { ...l, kind: 'link', name: l.title, mimeType: 'link', root: l.collection, path: (l.folderPath || '').split(' / ').filter(Boolean), createdTime: l.approvedAt?.toDate?.().toISOString() || '' };
    docs.push(doc(f, l.title, [l.courseCode, l.courseTitle, (l.tags || []).join(' '), l.instructors, l.authors, l.description, TAXONOMY.types[l.type]].join(' '), f.path.join(' ')));
  }
  return docs;
}

/** Search documents from catalogue entries (services/catalog.js toEntry). */
export function buildCatalogDocs(entries) {
  return entries.map((e) => {
    const it = e.item;
    const rec = [it.courseCode, it.courseTitle || e.courseTitle, (it.tags || []).join(' '), it.session, (it.curricula || []).join(' '), it.instructors, it.authors,
      it.description, TAXONOMY.types[it.type], TAXONOMY.examKinds[it.examKind], e.fileName].filter(Boolean).join(' ');
    const d = doc(e, e.name || it.title, rec, e.path.join(' '));
    d.year = it.examYear ? String(it.examYear) : yearOf({ name: e.fileName, path: e.path });
    d.type = it.type || '';
    d.course = it.courseCode || '';
    d.level = it.level || '';
    return d;
  });
}

function doc(f, name, rec, path) {
  return {
    f, kind: kindOf(f), year: yearOf(f), type: typeOf(f),
    name: words(name), rec: words(rec), path: words(path),
    sq: squash(`${name} ${rec} ${path}`)
  };
}

export function tokenize(q) {
  return words(q).split(/\s+/).filter((t) => t.length > 0).slice(0, 8);
}

export function score(d, tokens) {
  let s = 0;
  for (const t of tokens) {
    if (d.name.includes(t)) s += (d.name.startsWith(t) || d.name.includes(' ' + t)) ? 5 : 3;
    else if (d.rec.includes(t)) s += 2.5;
    else if (d.path.includes(t)) s += 1;
    else if (t.length > 2 && d.sq.includes(squash(t))) s += 1.5;
    else return 0;
  }
  return s;
}

/**
 * @param docs   from buildDocs
 * @param q      free text
 * @param filters {root, kind, type, year, course, level}
 * @param sort   'rel' | 'new' | 'name'
 */
export function search(docs, q, filters = {}, sort = 'rel') {
  const tokens = tokenize(q);
  const out = [];
  for (const d of docs) {
    if (filters.root && d.f.root !== filters.root) continue;
    if (filters.kind && d.kind !== filters.kind) continue;
    if (filters.type && d.type !== filters.type) continue;
    if (filters.year && d.year !== filters.year) continue;
    if (filters.course && d.course !== filters.course) continue;
    if (filters.level && d.level !== filters.level) continue;
    const s = tokens.length ? score(d, tokens) : 1;
    if (s > 0) out.push({ d, s });
  }
  const newest = (a, b) => (b.d.f.createdTime || b.d.f.modifiedTime || '').localeCompare(a.d.f.createdTime || a.d.f.modifiedTime || '');
  if (sort === 'name') out.sort((a, b) => natural(a.d.name, b.d.name));
  else if (sort === 'new' || !tokens.length) out.sort(newest);
  else out.sort((a, b) => b.s - a.s || newest(a, b) || natural(a.d.name, b.d.name));
  return { tokens, results: out.map((x) => x.d) };
}

export function facets(results) {
  const count = (k) => results.reduce((m, d) => (d[k] ? (m[d[k]] = (m[d[k]] || 0) + 1, m) : m), {});
  const roots = results.reduce((m, d) => (m[d.f.root] = (m[d.f.root] || 0) + 1, m), {});
  return { root: roots, kind: count('kind'), type: count('type'), year: count('year'), course: count('course'), level: count('level') };
}

/* ---------- spelling ---------- */
const vocabularies = new WeakMap();
/** Every word in the archive with how often it occurs, built once per index. */
function vocabulary(docs) {
  let v = vocabularies.get(docs);
  if (!v) {
    v = new Map();
    for (const d of docs) for (const w of new Set(`${d.name} ${d.rec} ${d.path}`.split(/\s+/))) if (w.length > 3 && !/\d/.test(w)) v.set(w, (v.get(w) || 0) + 1);
    vocabularies.set(docs, v);
  }
  return v;
}

/** Edits between two words, counting a swap of neighbours as one; gives up beyond max. */
export function distance(a, b, max = 2) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2 = [], prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      row[j] = v;
      best = Math.min(best, v);
    }
    if (best > max) return max + 1;
    prev2 = prev; prev = row;
  }
  return prev[b.length];
}

/**
 * A corrected query when nothing matched because of a typo ("termodynamics" -> "thermodynamics"),
 * or null. Only words found nowhere in the archive are replaced.
 */
export function correct(docs, q) {
  let changed = false;
  const fixed = tokenize(q).map((t) => {
    if (t.length < 4 || /\d/.test(t) || docs.some((d) => score(d, [t]))) return t;
    const max = t.length < 6 ? 1 : 2;
    let best = null, bestRank = Infinity;
    for (const [w, n] of vocabulary(docs)) {
      // compare with the start of longer words too, so a half-typed word can be corrected
      const d = Math.min(distance(t, w, max), w.length > t.length + 1 ? distance(t, w.slice(0, t.length), max) + 0.5 : Infinity);
      const rank = d - Math.min(n, 99) / 1000;
      if (d <= max && rank < bestRank) { best = w; bestRank = rank; }
    }
    if (best) changed = true;
    return best || t;
  });
  return changed ? fixed.join(' ') : null;
}

/** Courses whose code or title matches every word (for "go to course" suggestions). */
export function findCourses(cmap, q, max = 3) {
  const tokens = tokenize(q);
  if (!tokens.length) return [];
  return [...cmap.values()].filter((c) => c.count).map((c) => {
    const title = words(c.title), text = `${words(c.id)} ${title}`, sq = squash(c.id);
    const joined = squash(q);
    if (joined.length > 2 && sq.includes(joined)) return [c, 3];
    if (!tokens.every((t) => text.includes(t))) return [c, 0];
    return [c, title.startsWith(tokens[0]) ? 2 : 1];
  }).filter(([, s]) => s).sort((a, b) => b[1] - a[1] || natural(a[0].id, b[0].id)).slice(0, max).map(([c]) => c);
}

/** Split text into [{text, hit}] for highlighting. */
export function highlight(text, tokens) {
  if (!tokens.length) return [{ text, hit: false }];
  const lower = text.toLowerCase();          // same length as text, so marks line up
  const marks = new Array(text.length).fill(false);
  for (const t of tokens) {
    let i = lower.indexOf(t);
    while (i >= 0 && t) { for (let j = i; j < i + t.length; j++) marks[j] = true; i = lower.indexOf(t, i + t.length); }
  }
  const parts = [];
  for (let i = 0; i < text.length; i++) {
    const last = parts[parts.length - 1];
    if (last && last.hit === marks[i]) last.text += text[i];
    else parts.push({ text: text[i], hit: marks[i] });
  }
  return parts;
}

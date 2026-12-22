/* ============================================================
   Making names readable: course titles recovered from folder names,
   context for titles that mean nothing alone ("Chapter 01", "Note"),
   natural ordering ("Chapter 2" before "Chapter 10") and first names.
   Pure functions - unit tested in tests/unit/titles.test.mjs.
   ============================================================ */

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
/** Compare the way people count: Chapter 2 < Chapter 10. */
export const natural = (a, b) => collator.compare(String(a || ''), String(b || ''));

/** How items are listed: newest exam first, then by title the way people count. */
export const shelfOrder = (a, b) => (b.examYear || 0) - (a.examYear || 0) || natural(a.title, b.title) || natural(a.file?.name, b.file?.name);

/** "BSc archive / 3.1 / ACCE 301 Fluid Mechanics / Books" + "ACCE-301" -> "Fluid Mechanics" */
export function courseTitleFrom(folders, code) {
  const [prefix, number] = String(code || '').split('-');
  if (!prefix || !number) return '';
  const re = new RegExp(`^\\s*${prefix}[\\s_-]*${number}\\b[\\s:_.–-]*(.+)$`, 'i');
  for (const f of folders || []) {
    const m = re.exec(f);
    if (m) return m[1].replace(/_+/g, ' ').replace(/\s+/g, ' ').trim();
  }
  return '';
}

/**
 * Every course the catalogue mentions, with the best title known for it:
 * the course catalogue first, then the records, then the Drive folder name.
 * @returns {Map<string, {id, title, level, program, active, count, types}>}
 */
export function deriveCourses(items, curated = []) {
  const map = new Map(curated.map((c) => [c.id, { ...c, title: c.title || '', level: c.level || '', count: 0, types: {} }]));
  for (const it of items) {
    if (!it.courseCode) continue;
    let c = map.get(it.courseCode);
    if (!c) map.set(it.courseCode, c = { id: it.courseCode, title: '', level: '', program: it.collection === 'msc' ? 'msc' : 'bsc', active: true, count: 0, types: {} });
    c.title ||= it.courseTitle || courseTitleFrom((it.legacyPath || it.folderPath || '').split(' / '), it.courseCode);
    c.level ||= it.level || '';
    c.count++;
    c.types[it.type] = (c.types[it.type] || 0) + 1;
  }
  return map;
}

// words that say what kind of file it is, not what it is about
const FILLER = new Set(('chapter chapters ch chap lecture lectures lec class note notes main set sets part parts print rest all unit units pp pdf ppt doc '
  + 'handwritten question questions slide slides sheet sheets book books copy merged full whole final midterm mid term page pages new old done '
  + 'st nd rd th and of the for on file scan untitled vol volume week day topic').split(' '));

/** True when a title carries no subject of its own, e.g. "Chapter 01", "2", "Note - Rest". */
export function isGeneric(title) {
  const words = String(title || '').toLowerCase().replace(/[^a-z\u0980-\u09ff]+/g, ' ').split(' ').filter((w) => w.length > 1);
  return words.every((w) => FILLER.has(w));
}

/** File-name titles without a single space, "a-textbook-of-fluid-mechanics", read better with them. */
export const readable = (title) => {
  const t = String(title || '');
  return !/\s/.test(t) && (t.match(/[-_+]/g) || []).length > 1 && /[a-z]{4}/i.test(t) ? t.replace(/[-_+]+/g, ' ').trim() : t;
};

/** The title to show where the course is not obvious from the page: "Fluid Mechanics – Chapter 01". */
export function displayTitle(item, course) {
  const title = readable(item.title) || 'Untitled';
  const subject = course?.title || item.courseTitle || item.courseCode;
  return subject && isGeneric(title) ? `${subject} – ${title}` : title;
}

const HONORIFIC = /^(md|mohd|mst|mrs?|ms|dr|prof|professor|engr|eng|sir)\.?$/i;
/** First name for greetings, skipping "Md.", "Dr." and the like. */
export function firstName(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  return parts.find((p) => !HONORIFIC.test(p) && p.replace(/\W/g, '').length > 1) || parts[0] || '';
}

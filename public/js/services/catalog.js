/* ============================================================
   The catalogue (Firestore items/*): the archive's source of truth.
   One record per work, with metadata plus a storage pointer.

   Built for the Firestore free tier (50k reads/day). Visitors never
   read the records one by one: admins publish a *snapshot*, i.e. every
   published record packed into a few catalogue/{n} documents. A visit
   costs 1 read (config/catalog), plus the chunks only when the snapshot
   version changed, plus only the records edited since (every write sets
   updatedAt; removals are status:"withdrawn" tombstones). Typically 2
   reads per visit, whatever the size of the archive.
   ============================================================ */
import { CONFIG } from '../config.js';
import { TAXONOMY } from '../taxonomy.js';
import { store } from '../lib/dom.js';
import { fb, fs, docs, initFirebase, isStaff } from './firebase.js';
import { getIndex } from './drive.js';
import { inferMeta } from '../lib/infer.js';
import { deriveCourses, displayTitle } from '../lib/titles.js';

const KEY = 'acce.catalog.v1';
const CHUNK_CHARS = 700_000;                 // keep each snapshot document well under Firestore's 1 MiB
const SYNC_EVERY = 120e3;                    // visitors: look for changes at most this often while they click around
const FIRST_LOAD_MS = 9000;                  // first visit on a poor connection: then fall back to the Drive folders
const TIME_FIELDS = ['approvedAt', 'updatedAt', 'withdrawnAt'];

let mem = null;                              // {items: Map<id, item>, live, snapVersion, cursor, snapshot, courses}
let syncing = null, lastSync = 0;
let courseMap = null, courseStamp = '';
let curatedCourses = null;                   // the courses collection, only read before there is a snapshot

function plain(id, data) {
  const o = { id, ...data };
  for (const k of TIME_FIELDS) if (o[k]?.toMillis) o[k] = o[k].toMillis();
  return o;
}

function persist() {
  if (!store.set(KEY, { items: [...mem.items.values()], live: mem.live, snapVersion: mem.snapVersion, cursor: mem.cursor, snapshot: mem.snapshot, courses: mem.courses || [] })) store.del(KEY);
}

function restore() {
  if (mem) return;
  const c = store.get(KEY);
  if (c?.items) mem = { items: new Map(c.items.map((i) => [i.id, i])), live: !!c.live, snapVersion: c.snapVersion || 0, cursor: c.cursor || 0, snapshot: c.snapshot || null, courses: c.courses || [] };
}

/** Time of the newest edit in a set of records: where the next incremental read starts. */
export const newestEdit = (items) => { let t = 0; for (const i of items) t = Math.max(t, i.updatedAt || 0); return t; };

/**
 * Bring the local copy up to date. Resolves to the Map of records, or null without Firebase.
 * full: read every record directly (staff tools only - costs one read per record).
 * Rejects when the server cannot be reached; the local copy is then left as it was.
 */
export function syncCatalog({ full = false } = {}) {
  if (!fb.ready) return Promise.resolve(null);
  if (syncing && !full) return syncing;
  // a full read must not be answered by an incremental one already under way
  const run = (syncing || Promise.resolve()).catch(() => {}).then(() => syncNow(full)).finally(() => { if (syncing === run) syncing = null; });
  return (syncing = run);
}

const readAll = async (F) => new Map((await F.getDocs(F.collection(fb.db, 'items'))).docs.map((d) => [d.id, plain(d.id, d.data())]));

async function syncNow(full) {
  const F = fs();
  restore();
  const before = signature();
  // config/catalog: live = browse from the catalogue (switched on by the first import, so a lone
  // approved submission never hides uncatalogued Drive files); snapshot = the published pack.
  const cfg = (await F.getDoc(F.doc(fb.db, 'config', 'catalog'))).data() || {};
  const live = !!cfg.live;
  const snap = cfg.snapshot ? { version: cfg.snapshot.version, chunks: cfg.snapshot.chunks || 0, builtAt: cfg.snapshot.builtAt?.toMillis?.() || 0, count: cfg.snapshot.count || 0, cursor: cfg.snapshot.cursor || 0 } : null;
  const empty = () => ({ items: new Map(), snapVersion: 0, cursor: 0, courses: [] });

  if (full) {
    const items = await readAll(F);
    // up to date with the published snapshot too, so the next sync has nothing to download again
    mem = { items, live, snapVersion: mem?.snapVersion || 0, cursor: newestEdit(items.values()), snapshot: snap, courses: mem?.courses || [] };
  } else if (!live) {
    mem = { ...(mem || empty()), live, snapshot: snap };
  } else if (snap?.version) {
    if (!mem || mem.snapVersion !== snap.version) {
      const docsIn = await Promise.all(Array.from({ length: snap.chunks }, (_, i) => F.getDoc(F.doc(fb.db, 'catalogue', String(i)))));
      const items = new Map();
      for (const d of docsIn) for (const it of d.data()?.items || []) items.set(it.id, it);
      // The cursor is the newest edit the snapshot contains, not the time it was built: an import writes
      // every record seconds before publishing, and those must not be read again by each visitor.
      mem = { items, live, snapVersion: snap.version, cursor: snap.cursor || newestEdit(items.values()) || snap.builtAt, snapshot: snap, courses: docsIn[0]?.data()?.courses || [] };
    }
    // records edited since the snapshot (or since this browser last looked)
    let last = null;
    for (;;) {
      const from = last ? F.startAfter(last) : F.startAt(F.Timestamp.fromMillis((mem.cursor || 0) + 1));
      const q = await F.getDocs(F.query(F.collection(fb.db, 'items'), F.orderBy('updatedAt'), from, F.limit(500)));
      for (const d of q.docs) mem.items.set(d.id, plain(d.id, d.data()));
      if (q.size) last = q.docs[q.size - 1];
      if (q.size < 500) break;
    }
    if (last) mem.cursor = Math.max(mem.cursor || 0, last.data().updatedAt.toMillis());
    mem.live = live; mem.snapshot = snap;
  } else if (!isStaff()) {
    // live but no snapshot yet: visitors keep browsing the Drive folders rather than reading
    // every record one by one (which would use up the free Firestore quota in a day)
    mem = { ...(mem || empty()), live: false, snapshot: null };
  } else {
    // staff, live but no snapshot published yet (only until an admin opens the Catalogue tab)
    const items = await readAll(F);
    mem = { items, live, snapVersion: 0, cursor: newestEdit(items.values()), snapshot: null, courses: mem?.courses || [] };
  }
  lastSync = Date.now();
  persist();
  if (signature() !== before) announce();
  return mem.items;
}

const signature = () => (mem ? `${mem.live}|${mem.snapVersion}|${mem.cursor}|${mem.items.size}` : '');
const announce = () => window.dispatchEvent(new Event('acce:catalog'));
/** Call fn when newer records arrive after a page was drawn from the saved copy. Returns the unsubscribe. */
export function onCatalogChange(fn) {
  window.addEventListener('acce:catalog', fn);
  return () => window.removeEventListener('acce:catalog', fn);
}

/** Records changed since the published snapshot (staff: decides when to republish). */
export function changesSinceSnapshot() {
  restore();
  if (!mem) return 0;
  const built = mem.snapshot?.builtAt || 0;
  return [...mem.items.values()].filter((i) => (i.updatedAt || 0) > built).length;
}

export const snapshotInfo = () => mem?.snapshot || null;

/**
 * Pack every published record into catalogue/{0..n} and point config/catalog at it (admins).
 * Run after an import, and whenever many records changed since the last one.
 */
export async function publishSnapshot() {
  const F = fs();
  const items = await syncCatalog({ full: true });
  const list = [...items.values()].filter((i) => i.status === 'published').map(compact);
  const chunks = [];
  let cur = [], size = 0;
  for (const it of list) {
    const n = JSON.stringify(it).length;
    if (cur.length && size + n > CHUNK_CHARS) { chunks.push(cur); cur = []; size = 0; }
    cur.push(it); size += n;
  }
  if (cur.length || !chunks.length) chunks.push(cur);
  const version = Date.now();
  // course titles travel in the first chunk, so visitors never read the courses collection
  const courseList = docs(await F.getDocs(F.collection(fb.db, 'courses'))).map(({ id, title, level, program, active, curricula }) => ({ id, title: title || '', level: level || '', program: program || '', active: active !== false, curricula: curricula || [] }));
  for (let i = 0; i < chunks.length; i++) await F.setDoc(F.doc(fb.db, 'catalogue', String(i)), i === 0 ? { version, items: chunks[i], courses: courseList } : { version, items: chunks[i] });
  const old = mem?.snapshot?.chunks || 0;
  await F.setDoc(F.doc(fb.db, 'config', 'catalog'), {
    snapshot: { version, chunks: chunks.length, count: list.length, builtAt: F.serverTimestamp(), cursor: newestEdit(items.values()) },
    updatedAt: F.serverTimestamp(), updatedBy: fb.user.email
  }, { merge: true });
  for (let i = chunks.length; i < old; i++) await F.deleteDoc(F.doc(fb.db, 'catalogue', String(i))).catch(() => {});
  await syncCatalog();
  return { records: list.length, chunks: chunks.length };
}

/** What visitors need from a record (drops staff bookkeeping to keep the snapshot small). */
function compact(it) {
  const { updatedBy, withdrawnReason, withdrawnAt, ...rest } = it;
  for (const k of Object.keys(rest)) if (rest[k] === '' || rest[k] === null || (Array.isArray(rest[k]) && !rest[k].length)) delete rest[k];
  return rest;
}

const published = () => (mem?.live ? [...mem.items.values()].filter((i) => i.status === 'published') : []);

/**
 * Published records. A copy saved on this device is returned at once and refreshed in the
 * background (onCatalogChange tells the page if anything is new); otherwise the first download
 * is awaited. Empty when the catalogue is not switched on yet or cannot be reached.
 * fresh: wait for the latest edits. full: staff, re-read every record.
 */
export async function loadCatalog({ fresh = false, full = false } = {}) {
  restore();
  const sync = () => initFirebase().then(() => syncCatalog({ full })).catch((e) => { console.info('Catalogue not refreshed:', e.code || e.message); });
  if (mem && !mem.live && !fresh && !full && !isStaff() && Date.now() - lastSync < SYNC_EVERY) return [];   // just asked: still off
  if (mem?.live && mem.items.size && !fresh && !full) {
    if (isStaff() || Date.now() - lastSync > SYNC_EVERY) sync();
  } else {
    await Promise.race([sync(), new Promise((r) => setTimeout(r, FIRST_LOAD_MS))]);
  }
  return published();
}

export const catalogLive = () => !!mem?.live;

/** Switch browsing/search between the catalogue and the raw Drive folders (admins). */
export async function setCatalogLive(live, extra = {}) {
  const F = fs();
  await F.setDoc(F.doc(fb.db, 'config', 'catalog'), { live, ...extra, updatedAt: F.serverTimestamp(), updatedBy: fb.user.email }, { merge: true });
  restore();
  if (mem) { mem.live = live; persist(); }
}

/** Changes whenever the local catalogue does (new snapshot or newer edits); also "last updated" time. */
export function catalogStamp() { return Math.max(mem?.cursor || 0, mem?.snapshot?.builtAt || 0); }

export function allRecords() { restore(); return mem ? [...mem.items.values()] : []; }

/** Published links filed under a Drive folder, from the local catalogue (no reads). */
export function linksIn(folderId) {
  restore();
  return mem?.live ? [...mem.items.values()].filter((i) => i.kind === 'link' && i.status === 'published' && i.folderId === folderId) : [];
}

/** The local record for an id, without a network call (null if not catalogued or not synced yet). */
export function recordFor(id) { restore(); return mem?.items.get(id) || null; }

export async function getItem(id) {
  restore();
  if (mem?.items.has(id)) return mem.items.get(id);
  if (!(await initFirebase())) return null;
  const F = fs();
  try { const s = await F.getDoc(F.doc(fb.db, 'items', id)); return s.exists() ? plain(s.id, s.data()) : null; } catch { return null; }
}

/** Staff edit of a record (rules: admins only). */
export async function saveItem(id, patch) {
  const F = fs();
  await F.setDoc(F.doc(fb.db, 'items', id), { ...patch, updatedAt: F.serverTimestamp(), updatedBy: fb.user.email }, { merge: true });
  const s = await F.getDoc(F.doc(fb.db, 'items', id));
  restore();
  if (mem) { mem.items.set(id, plain(id, s.data())); courseMap = null; persist(); }
}

/** The same edit to many records (admins). patch may be a function of the record. */
export async function saveItems(ids, patch, onProgress) {
  const F = fs();
  restore();
  for (let i = 0; i < ids.length; i += 400) {
    const batch = F.writeBatch(fb.db);
    for (const id of ids.slice(i, i + 400)) {
      const p = typeof patch === 'function' ? patch(mem?.items.get(id)) : patch;
      batch.set(F.doc(fb.db, 'items', id), { ...p, updatedAt: F.serverTimestamp(), updatedBy: fb.user.email }, { merge: true });
    }
    await batch.commit();
    onProgress?.(Math.min(i + 400, ids.length), ids.length);
  }
  courseMap = null;
  await syncCatalog();
}

/**
 * Every course, as Map code -> {id, title, level, count, types…}: the titles staff entered, filled
 * in from the records and folder names. No reads once there is a snapshot.
 */
export async function courses() {
  restore();
  let curated = mem?.courses || [];
  if (!curated.length && fb.ready && !mem?.snapshot) {
    const F = fs();
    curatedCourses ||= F.getDocs(F.collection(fb.db, 'courses')).then(docs, () => { curatedCourses = null; return []; });
    curated = await curatedCourses;
  }
  const stamp = `${signature()}|${curated.length}`;
  if (!courseMap || courseStamp !== stamp) { courseMap = deriveCourses(published(), curated); courseStamp = stamp; }
  return courseMap;
}

/** Records and courses together. Courses come from the records, so they must be asked for second. */
export async function loadLibrary(opts) {
  const items = await loadCatalog(opts);
  return [items, await courses()];
}

/* ---------- virtual hierarchy ---------- */
export const dimsFor = (collection) => CONFIG.library[collection] || CONFIG.library.default;
export const NONE = '_';

export function dimValue(item, dim) {
  const v = item[dim];
  return v === undefined || v === null || v === '' ? NONE : String(v);
}

export function dimLabel(dim, value, cmap) {
  if (value === NONE) return { level: 'General', courseCode: 'Other material', type: 'Uncategorised', examYear: 'Year not recorded', examKind: 'Other', session: 'Any session' }[dim] || 'Other';
  if (dim === 'level') return value.startsWith('MS') ? `MSc term ${value.slice(3)}` : `Year ${value[0]} · Term ${value[2]}`;
  if (dim === 'courseCode') { const c = cmap?.get(value); return c?.title ? `${value} · ${c.title}` : value; }
  if (dim === 'type') return TAXONOMY.types[value] || value;
  if (dim === 'examKind') return TAXONOMY.examKinds[value] || value;
  if (dim === 'session') return value.replace('-', '–');
  return value;
}

export const DIM_NAME = { level: 'Year / term', courseCode: 'Course', type: 'Material', examYear: 'Exam year', examKind: 'Exam', session: 'Session' };

export function libraryHref(item) {
  return `#/library/${item.collection}/${dimsFor(item.collection).map((d) => encodeURIComponent(dimValue(item, d))).join('/')}`;
}

/** The page a record is best seen on: its course when it has one, else its place in the library. */
export const courseHref = (code) => `#/course/${encodeURIComponent(code)}`;
export const itemHref = (item) => (item.courseCode ? courseHref(item.courseCode) : libraryHref(item));

/** Catalogue record -> the entry shape the preview, search and lists use. */
export function toEntry(it, cmap) {
  const link = it.kind === 'link';
  const dims = dimsFor(it.collection);
  return {
    id: it.id, item: it, storage: it.storage,
    name: displayTitle(it, cmap?.get(it.courseCode)), fileName: it.file?.name || '',
    courseTitle: cmap?.get(it.courseCode)?.title || it.courseTitle || '',
    mimeType: link ? 'link' : it.file?.mime || '', kind: link ? 'link' : undefined,
    size: it.file?.size || 0,
    createdTime: it.approvedAt ? new Date(it.approvedAt).toISOString() : '',
    modifiedTime: it.updatedAt ? new Date(it.updatedAt).toISOString() : '',
    root: it.collection,
    path: [CONFIG.folders[it.collection]?.name || it.collection,
      ...dims.map((d) => [d, dimValue(it, d)]).filter(([, v]) => v !== NONE).map(([d, v]) => dimLabel(d, v, cmap))],
    url: it.storage?.url
  };
}

/* ---------- import from Drive (admins) ---------- */
/** The inferred fields that differ from an unchecked record. Never blanks out something already known. */
export function betterGuess(record, inferred) {
  const out = {};
  for (const [k, v] of Object.entries(inferred)) {
    const blank = v === '' || v === null || v === false || (Array.isArray(v) && !v.length);
    if (!blank && JSON.stringify(v) !== JSON.stringify(record[k])) out[k] = v;
  }
  return out;
}

/**
 * Catalogue every file in the public Drive folders. New files get inferred metadata
 * (curated:false); records nobody has checked yet are inferred again, so better guesses reach
 * them too; checked records only get their file facts refreshed, so staff edits are never
 * overwritten; files that disappeared from Drive are marked status:"missing".
 */
export async function importFromDrive(onProgress, { allowMissing = false } = {}) {
  const F = fs();
  onProgress?.({ phase: 'crawl', files: 0 });
  const idx = await getIndex({ fresh: true, onProgress: (p) => onProgress?.({ phase: 'crawl', files: p.files }) });
  const existing = await syncCatalog({ full: true });
  const seen = new Set();
  const writes = [];
  let added = 0, updated = 0, missing = 0;

  for (const f of idx.files) {
    seen.add(f.id);
    const ex = existing.get(f.id);
    const file = { name: f.name, size: f.size, mime: f.mimeType, sha256: ex?.file?.sha256 || '' };
    const facts = { file, storage: { provider: 'drive', id: f.id }, folderId: f.parent, legacyPath: f.path.join(' / ') };
    if (!ex) {
      writes.push([f.id, { ...inferMeta(f), ...facts, kind: 'file', status: 'published', source: 'import', curated: false, contributor: '',
        approvedAt: f.createdTime ? F.Timestamp.fromDate(new Date(f.createdTime)) : F.serverTimestamp() }]);
      added++;
    } else {
      const guess = ex.curated === false && ex.source === 'import' ? betterGuess(ex, inferMeta(f)) : {};
      const changed = Object.keys(guess).length || ex.file?.name !== file.name || ex.file?.size !== file.size || ex.legacyPath !== facts.legacyPath || ex.status === 'missing';
      if (changed) {
        writes.push([f.id, { ...facts, ...(ex.status === 'missing' ? { status: 'published' } : {}), ...guess }]);
        updated++;
      }
    }
  }
  for (const ex of existing.values()) {
    if (ex.storage?.provider === 'drive' && ex.kind === 'file' && ex.status === 'published' && !seen.has(ex.id)) {
      writes.push([ex.id, { status: 'missing' }]);
      missing++;
    }
  }

  // Drive answers with empty folders when sharing is switched off: do not empty the archive for that
  const known = [...existing.values()].filter((i) => i.storage?.provider === 'drive' && i.kind === 'file' && i.status === 'published').length;
  if (!allowMissing && missing > 10 && missing > known * 0.3) {
    const err = new Error(`${missing} of ${known} catalogued files were not found in Drive. Usually that means a folder is no longer shared with “Anyone with the link”. Nothing was changed.`);
    err.code = 'mass-missing';
    throw err;
  }

  for (let i = 0; i < writes.length; i += 400) {
    const batch = F.writeBatch(fb.db);
    for (const [id, data] of writes.slice(i, i + 400)) {
      batch.set(F.doc(fb.db, 'items', id), { ...data, updatedAt: F.serverTimestamp(), updatedBy: fb.user.email }, { merge: true });
    }
    await batch.commit();
    onProgress?.({ phase: 'write', done: Math.min(i + 400, writes.length), total: writes.length });
  }
  // publish first: switching browsing over before visitors can read the snapshot would cost a read per record per visit
  let snap;
  try { snap = await publishSnapshot(); }
  catch (e) {
    if (e.code !== 'permission-denied') throw e;
    const err = new Error(`Saved ${writes.length} record changes, but the catalogue could not be published: the Firestore rules on the server are older than this site. Deploy firestore.rules (npm run deploy:rules), then run Import / sync again. Browsing keeps using the Drive folders until then.`);
    err.code = 'rules-outdated';
    throw err;
  }
  await setCatalogLive(true, { lastImport: { files: idx.files.length, added, updated, missing } });
  return { files: idx.files.length, added, updated, missing, snapshot: snap };
}

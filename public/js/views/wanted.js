/* ============================================================
   #/wanted - what the archive still needs. Two halves:
   gaps worked out from the catalogue (courses with no question papers,
   notes or book), and requests people make and back with a vote.
   Requests live in Firestore requests/*; they hold account ids only,
   never names or email addresses, because everyone can read them.
   ============================================================ */
import { TAXONOMY } from '../taxonomy.js';
import { h, icon, fill, plural, relTime, emptyState, modal, ask, toast, skeletonRows } from '../lib/dom.js';
import { natural } from '../lib/titles.js';
import { replaceHash } from '../lib/route.js';
import { loadLibrary, courseHref, dimLabel, recordFor } from '../services/catalog.js';
import { fb, fs, docs, initFirebase, isStaff, fsMessage } from '../services/firebase.js';
import { normCourse } from './metaform.js';
import { googleButton } from './signin.js';
import { ESSENTIAL, submitFor } from './course.js';

const LIMIT = 60;

export async function render({ root, query }) {
  let alive = true, cmap = new Map();
  const gaps = h('div', {}, ...skeletonRows(5, 3));
  const list = h('div', { class: 'stack' }, ...skeletonRows(3, 2));
  const askFor = (o) => requestForm(o, cmap, load);
  root.append(h('section', { class: 'page wanted-page' },
    h('div', { class: 'course-head' },
      h('div', { class: 'page-head' }, h('span', { class: 'eyebrow', text: 'Wanted' }), h('h1', { text: 'Help fill the gaps' }),
        h('p', { class: 'muted', text: 'What students are looking for, and what the catalogue shows is missing. If something here is on your drive or in your notes, it is worth five minutes.' })),
      h('div', { class: 'course-acts' }, h('button', { class: 'btn btn-primary', type: 'button', onclick: () => askFor({}) }, icon('plus'), 'Ask for something'))),
    h('h2', { class: 'block-title', text: 'Requests' }), list,
    h('h2', { class: 'block-title', text: 'Gaps in the catalogue' }), gaps));

  async function load() {
    if (!alive) return window.dispatchEvent(new Event('acce:rerender'));     // signing in redrew the page meanwhile
    if (!(await initFirebase())) { if (alive) fill(list, h('p', { class: 'muted', text: 'Requests need a connection. The gaps below come from the copy on this device.' })); return; }
    const F = fs();
    try {
      const rows = docs(await F.getDocs(F.query(F.collection(fb.db, 'requests'), F.orderBy('createdAt', 'desc'), F.limit(LIMIT))));
      if (!alive) return;
      const open = rows.filter((r) => r.status === 'open').sort((a, b) => b.voters.length - a.voters.length);
      const done = rows.filter((r) => r.status === 'done').slice(0, 6);
      fill(list, open.map(card), done.length ? h('h3', { class: 'h-sub', text: 'Recently found' }) : null, done.map(card),
        open.length || done.length ? null : emptyState('question', 'No requests yet', 'Looking for a paper, a manual or a set of notes that is not here? Ask, and others can back it.'));
    } catch (e) {
      if (!alive) return;
      const off = e.code === 'permission-denied';
      fill(list, h('p', { class: 'muted', text: off ? (isStaff() ? fsMessage(e) : 'Requests open soon. Meanwhile, the gaps below show what is missing.') : `Could not load requests: ${e.message}` }));
    }
  }

  function card(r) {
    const mine = fb.user && r.voters.includes(fb.user.uid), course = cmap.get(r.courseCode), done = r.status === 'done';
    const item = r.itemId && recordFor(r.itemId);
    return h('article', { class: `card glass wish ${done ? 'is-done' : ''}` },
      h('button', { class: 'vote', type: 'button', disabled: done, 'aria-pressed': String(!!mine), 'aria-label': `${plural(r.voters.length, 'person', 'people')} want this. ${mine ? 'Remove your vote' : 'I want this too'}`, onclick: () => vote(r, mine) },
        icon(done ? 'check' : 'chevron', done ? '' : 'rot-270'), h('b', { text: r.voters.length })),
      h('div', { class: 'wish-main' }, h('h3', { text: r.text }),
        h('p', { class: 'muted small' }, [r.courseCode ? h('a', { class: 'link', href: courseHref(r.courseCode), text: course?.title ? `${r.courseCode} · ${course.title}` : r.courseCode }) : null, r.courseCode ? ' · ' : '', TAXONOMY.types[r.type] ? `${TAXONOMY.types[r.type]} · ` : '', `asked ${relTime(r.createdAt)}`]),
        r.answer ? h('p', { class: 'small', text: r.answer }) : null),
      h('div', { class: 'wish-acts' },
        done && r.itemId ? h('a', { class: 'btn btn-sm', href: `#/file/${encodeURIComponent(r.itemId)}`, title: item?.title }, icon('eye'), 'Open it') : null,
        done ? null : h('a', { class: 'btn btn-sm', href: submitFor(r.courseCode, { type: r.type }) }, icon('upload'), 'I have it'),
        !done && isStaff() ? h('button', { class: 'btn btn-quiet btn-sm', type: 'button', onclick: () => resolve(r) }, icon('check'), 'Resolve') : null,
        !done && (isStaff() || r.uid === fb.user?.uid) ? h('button', { class: 'icon-btn sm', type: 'button', 'aria-label': 'Delete request', title: 'Delete', onclick: () => remove(r) }, icon('trash')) : null));
  }

  async function vote(r, mine) {
    if (!fb.user) return needAccount('Backing a request', () => vote(r, r.voters.includes(fb.user.uid)));
    const F = fs();
    try { await F.updateDoc(F.doc(fb.db, 'requests', r.id), { voters: mine ? F.arrayRemove(fb.user.uid) : F.arrayUnion(fb.user.uid) }); load(); }
    catch (e) { toast(fsMessage(e), 'error'); }
  }
  async function remove(r) {
    if (!(await ask({ title: 'Delete this request?', message: r.text, confirm: 'Delete', danger: true }))) return;
    const F = fs();
    try { await F.deleteDoc(F.doc(fb.db, 'requests', r.id)); toast('Deleted', 'ok'); load(); } catch (e) { toast(fsMessage(e), 'error'); }
  }
  function resolve(r) {
    const link = h('input', { class: 'input', id: 'rq-item', placeholder: 'Paste the item’s link from the archive' });
    const answer = h('input', { class: 'input', id: 'rq-answer', maxlength: 300, placeholder: 'e.g. Uploaded by the 2019 session' });
    const m = modal({ title: 'Mark as found', body: h('div', { class: 'stack' }, h('p', { class: 'muted', text: r.text }),
      h('div', { class: 'field' }, h('label', { for: 'rq-item', text: 'Item (optional)' }), link), h('div', { class: 'field' }, h('label', { for: 'rq-answer', text: 'Note, public (optional)' }), answer)),
    actions: [h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => {
      const F = fs(), v = link.value.trim(), itemId = itemIdIn(v);
      if (v && !recordFor(itemId)) return toast('No item in the archive has that link.', 'error');
      try { await F.updateDoc(F.doc(fb.db, 'requests', r.id), { status: 'done', itemId: itemId || '', answer: answer.value.trim(), resolvedBy: fb.user.uid, resolvedAt: F.serverTimestamp() }); m.close(); toast('Marked as found', 'ok'); load(); }
      catch (e) { toast(fsMessage(e), 'error'); }
    } }, icon('check'), 'Mark as found')] });
  }

  load();
  const [items, map] = await loadLibrary();
  if (!alive) return;
  cmap = map;
  drawGaps(gaps, items, cmap);
  const code = normCourse(query.get('course'));
  if (code) { replaceHash('#/wanted'); askFor({ courseCode: code }); }
  return () => { alive = false; };
}

/** The item id in an archive link, a Drive link, or on its own. */
export const itemIdIn = (link) => (/\/file\/d\/([\w-]+)/.exec(link) || /#\/file\/([\w-]+)/.exec(link) || /[?&]item=([\w-]+)/.exec(link) || /^([\w-]+)$/.exec(link) || [])[1] || '';

function drawGaps(box, items, cmap) {
  const list = [...cmap.values()].filter((c) => c.active !== false && c.count);
  if (!list.length) return fill(box, h('p', { class: 'muted', text: 'Gaps appear here once the catalogue is switched on.' }));
  const lacking = list.map((c) => ({ c, missing: Object.keys(ESSENTIAL).filter((t) => !c.types[t]) })).filter((x) => x.missing.length);
  const levels = [...new Set(lacking.map((x) => x.c.level))].sort((a, b) => TAXONOMY.levels.indexOf(a) - TAXONOMY.levels.indexOf(b));
  const have = (t) => list.filter((c) => c.types[t]).length;
  fill(box,
    h('div', { class: 'coverage' }, Object.keys(ESSENTIAL).map((t) => h('div', { class: 'card glass' }, h('strong', { text: `${have(t)} of ${list.length}` }), h('span', { class: 'muted small', text: `courses have ${ESSENTIAL[t]}` }),
      h('div', { class: 'bar' }, h('span', { style: { width: `${(have(t) / list.length) * 100}%` } }))))),
    levels.map((l) => h('details', { class: 'card glass gap-level', open: levels.length < 3 }, h('summary', {}, h('b', { text: l ? dimLabel('level', l) : 'Term not recorded' }), h('span', { class: 'muted small', text: plural(lacking.filter((x) => x.c.level === l).length, 'course') })),
      h('div', { class: 'gap-rows' }, lacking.filter((x) => x.c.level === l).sort((a, b) => natural(a.c.id, b.c.id)).map(({ c, missing }) => h('div', { class: 'gap-row' },
        h('a', { class: 'link', href: courseHref(c.id), text: c.title ? `${c.id} · ${c.title}` : c.id }),
        h('span', { class: 'chip-row' }, missing.map((t) => h('a', { class: 'chip', href: submitFor(c.id, { type: t, level: c.level }) }, icon('plus'), ESSENTIAL[t].replace(/^a /, ''))))))))));
}

function needAccount(what, then) {
  const err = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const m = modal({ title: 'Sign in with Google', body: h('div', { class: 'stack' }, h('p', { text: `${what} needs a Google account, so each person counts once. Your name and address are not shown.` }), err,
    googleButton({ errorEl: err, onDone: () => { m.close(); then(); } })) });
}

function requestForm(initial, cmap, done) {
  if (!fb.user) return needAccount('Asking for material', () => requestForm(initial, cmap, done));
  const text = h('input', { class: 'input', id: 'rq-text', maxlength: 160, placeholder: 'e.g. Term final questions, 2022 and 2023' });
  const code = h('input', { class: 'input mono', id: 'rq-code', maxlength: 16, placeholder: 'ACCE-301', list: 'rq-courses', autocomplete: 'off', value: initial.courseCode || '' });
  const type = h('select', { class: 'input', id: 'rq-type' }, h('option', { value: '', text: 'Any kind' }), Object.entries(TAXONOMY.types).map(([k, v]) => h('option', { value: k, text: v })));
  const err = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const fail = (t) => { err.textContent = t; err.hidden = false; };
  const send = h('button', { class: 'btn btn-primary', type: 'button', text: 'Post request' });
  const m = modal({ title: 'Ask for something', body: h('div', { class: 'stack' },
    h('div', { class: 'field' }, h('label', { for: 'rq-text', text: 'What are you looking for?' }), text),
    h('div', { class: 'grid-2' }, h('div', { class: 'field' }, h('label', { for: 'rq-code', text: 'Course code (optional)' }), code, h('datalist', { id: 'rq-courses' }, [...cmap.values()].map((c) => h('option', { value: c.id, label: c.title })))),
      h('div', { class: 'field' }, h('label', { for: 'rq-type', text: 'Material' }), type)),
    h('p', { class: 'fine', text: 'Everyone can read requests. Leave out names and phone numbers.' }), err), actions: [send] });
  send.onclick = async () => {
    const t = text.value.trim().replace(/\s+/g, ' '), c = code.value.trim() ? normCourse(code.value) : '';
    if (t.length < 5) return fail('Say what you are looking for in a few words.');
    if (c === null) return fail('Course code should look like ACCE-301.');
    send.disabled = true;
    const F = fs();
    try {
      await F.addDoc(F.collection(fb.db, 'requests'), { text: t, courseCode: c, type: type.value, uid: fb.user.uid, voters: [fb.user.uid], status: 'open', createdAt: F.serverTimestamp() });
      m.close(); toast('Request posted', 'ok'); done();
    } catch (e) { fail(fsMessage(e)); send.disabled = false; }
  };
}

/* ============================================================
   ACCE Archive - application shell
   Hash router, header/navigation, sign-in gate, theme, quick search.
   ============================================================ */
import { $, h, icon, store, toast, initials, fill, setTitle, closeDialogs, settling } from './lib/dom.js';
import { parseRoute, safeNext, page } from './lib/route.js';
import { fb, initFirebase, onSession, signOut, isStaff, getSettings, fs, saveProfile } from './services/firebase.js';
import { student, logVisit } from './services/student.js';
import { openQuickSearch } from './views/quicksearch.js';
import { loadBackend } from './services/backend.js';

const ROUTES = [
  { re: /^\/?$/, view: () => import('./views/home.js'), nav: 'home' },
  { re: /^\/library(?:\/(\w+))?((?:\/[^/]+)*)\/?$/, view: () => import('./views/library.js'), nav: 'home', title: 'Library' },
  { re: /^\/course\/([^/]+)\/?$/, view: () => import('./views/course.js'), nav: 'home', title: 'Course' },
  { re: /^\/browse\/(\w+)((?:\/[\w-]+)*)\/?$/, view: () => import('./views/browse.js'), nav: 'home', title: 'Folders' },
  { re: /^\/file\/([\w-]+)\/?$/, view: () => import('./views/file.js'), nav: 'home' },
  { re: /^\/search\/?$/, view: () => import('./views/search.js'), nav: 'search', title: 'Search' },
  { re: /^\/(saved|list)\/?$/, view: () => import('./views/saved.js'), nav: 'saved', title: 'Saved' },
  { re: /^\/wanted\/?$/, view: () => import('./views/wanted.js'), nav: 'wanted', title: 'Wanted' },
  { re: /^\/submit\/?$/, view: () => import('./views/submit.js'), nav: 'submit', auth: true, title: 'Upload' },
  { re: /^\/my\/?$/, view: () => import('./views/my.js'), nav: 'my', auth: true, title: 'My uploads' },
  { re: /^\/profile\/?$/, view: () => import('./views/profile.js'), nav: 'my', auth: true, title: 'Profile' },
  { re: /^\/admin(?:\/(\w+))?(?:\/([\w-]+))?\/?$/, view: () => import('./views/admin.js'), nav: 'admin', staff: true, title: 'Dashboard' },
  { re: /^\/about\/?$/, view: () => import('./views/about.js'), nav: 'about', title: 'About' },
  { re: /^\/signin\/?$/, view: () => import('./views/signin.js'), nav: 'signin', title: 'Sign in' }
];

const NAV = [
  { key: 'home', href: '#/', label: 'Home', ic: 'home' },
  { key: 'search', href: '#/search', label: 'Search', ic: 'search' },
  { key: 'saved', href: '#/saved', label: 'Saved', ic: 'bookmark' },
  { key: 'wanted', href: '#/wanted', label: 'Wanted', ic: 'question', tabbar: false },
  { key: 'submit', href: '#/submit', label: 'Upload', ic: 'upload' },
  { key: 'my', href: '#/my', label: 'My uploads', ic: 'inbox', auth: true, tabbar: false },
  { key: 'admin', href: '#/admin', label: 'Dashboard', ic: 'shield', staff: true }
];

const app = $('#app'), gate = $('#gate'), view = $('#view');
let cleanup = null, routeToken = 0, mode = null, pendingBadge = 0, activeNav = '';
let closeAccountMenu = () => {};
document.addEventListener('click', (e) => closeAccountMenu(e));

/* ---------- routing ---------- */
export const parseHash = () => parseRoute(location.hash);

export const navigate = (hash) => { if (location.hash === hash) render(); else location.hash = hash; };

/* Where each history entry was scrolled to, so Back returns to the same place in a list. */
history.scrollRestoration = 'manual';
const scrolls = new Map();
let entryKey = null;
const rememberScroll = () => { if (entryKey) scrolls.set(entryKey, window.scrollY); };
function enterEntry() {
  entryKey = history.state?.k || null;
  if (entryKey) return scrolls.get(entryKey) || 0;
  entryKey = Math.random().toString(36).slice(2);
  history.replaceState({ ...history.state, k: entryKey }, '');
  return 0;
}
/** Lists are drawn from saved data a moment after the page, so keep trying briefly. */
function restoreScroll(y, token) {
  window.scrollTo({ top: y, behavior: 'instant' });
  const until = performance.now() + 900;
  const again = () => {
    if (token !== routeToken || Math.abs(window.scrollY - y) < 4 || performance.now() > until) return;
    window.scrollTo({ top: y, behavior: 'instant' });
    requestAnimationFrame(again);
  };
  if (y) requestAnimationFrame(again);
}

function runCleanup() {
  try { cleanup?.(); } catch {}
  cleanup = null;
}

async function render() {
  if (mode !== 'app') return;
  const token = ++routeToken;
  const { path, query, anchor } = parseHash();
  const route = ROUTES.find((r) => r.re.test(path));
  if (!route) return location.replace('#/');
  const params = path.match(route.re).slice(1);
  const samePage = page.hash === location.hash;
  if (!samePage) rememberScroll();
  const firstPage = page.hash === null;
  page.hash = location.hash;
  const scrollY = samePage ? window.scrollY : enterEntry();

  runCleanup();
  drawNav(route.nav);
  setTitle(route.title);

  if ((route.auth && !fb.user) || (route.staff && !isStaff())) {
    if (!fb.settled) return waitForSignIn(token);
    return guard(path + (query.size ? `?${query}` : ''), route.auth ? 'contributor' : fb.user ? 'not-staff' : 'staff', token);
  }
  // the upload-service URL may come from config/settings (one cached read; never hold the page for long)
  if (route.auth || route.staff) await Promise.race([loadBackend().catch(() => {}), new Promise((r) => setTimeout(r, 2500))]);
  let mod;
  try { mod = await route.view(); }
  catch (e) { if (token === routeToken) pageError(e); return; }
  if (token !== routeToken) return;
  const swap = async () => {
    fill(view);
    try {
      const out = await mod.render({ root: view, params, query, anchor, path, navigate });
      if (token === routeToken) cleanup = typeof out === 'function' ? out : null;
      else if (typeof out === 'function') out();
    } catch (e) { if (token === routeToken) pageError(e); }
  };
  if (!samePage && document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const t = document.startViewTransition(swap);
    // rejects when the next page starts before the fade has: the page itself is still drawn
    t.ready.catch(() => {}); t.finished.catch(() => {});
    await t.updateCallbackDone;
  } else await swap();
  if (token !== routeToken) return;
  if (anchor) requestAnimationFrame(() => document.getElementById(anchor)?.scrollIntoView({ behavior: 'smooth' }));
  else restoreScroll(scrollY, token);
  // keyboard and screen-reader users continue from the new page, not from the link that is gone
  if (!firstPage && !samePage && !view.contains(document.activeElement) && !document.querySelector('dialog[open]')) view.focus({ preventScroll: true });
}

function pageError(e) {
  console.error(e);
  const offline = !navigator.onLine || /import|fetch/i.test(e.message);
  fill(view, h('section', { class: 'page narrow' }, h('div', { class: 'empty', role: 'alert' },
    h('div', { class: 'empty-ic' }, icon('alert')),
    h('h3', { text: offline ? 'This page could not be loaded' : 'Something went wrong on this page' }),
    h('p', { text: offline ? 'Check your connection and try again.' : 'Try again; if it keeps happening, tell the archive team what you were doing.' }),
    h('button', { class: 'btn btn-primary', type: 'button', onclick: () => location.reload() }, icon('refresh'), 'Try again'))));
}

/** A protected page opened before Firebase has said who is signed in. */
function waitForSignIn(token) {
  fill(view, h('section', { class: 'page narrow center-page' }, h('div', { class: 'stat stat-loading' }, h('span', { class: 'spinner' }), h('span', { text: 'Checking your sign-in…' }))));
  initFirebase().then(() => { if (token === routeToken) render(); });
}

/** Sign-in prompt (or "not on the team" notice) shown in place of a protected page. */
async function guard(next, kind, token) {
  const { signInPanel } = await import('./views/signin.js');
  if (token !== routeToken) return;
  fill(view, h('section', { class: 'page narrow center-page' }, signInPanel({ kind, next })));
}

/* ---------- header ---------- */
function drawNav(active = activeNav) {
  activeNav = active;
  const visible = NAV.filter((n) => (!n.auth || fb.user) && (!n.staff || isStaff()));
  const link = (n, cls) => h('a', { class: `${cls} ${n.key === active ? 'active' : ''}`, href: n.href, 'aria-current': n.key === active ? 'page' : null },
    icon(n.ic), h('span', { text: n.label }),
    n.key === 'admin' && pendingBadge ? h('b', { class: 'badge-dot', text: pendingBadge > 99 ? '99+' : pendingBadge }) : null);
  fill($('#main-nav'), ...visible.map((n) => link(n, 'nav-link')));
  fill($('#tabbar'), ...visible.filter((n) => n.tabbar !== false).map((n) => link(n, 'tab-link')));
}

function drawAccount() {
  const box = $('#account');
  if (!fb.user) return drawGuestAccount(box);
  const name = fb.profile?.displayName || fb.user.displayName || fb.user.email;
  const avatar = fb.user.photoURL
    ? h('img', { src: fb.user.photoURL, alt: '', referrerpolicy: 'no-referrer', onerror: (e) => e.target.replaceWith(h('span', { class: 'avatar-txt', text: initials(name) })) })
    : h('span', { class: 'avatar-txt', text: initials(name) });
  const menu = h('div', { class: 'menu', role: 'menu', hidden: true },
    h('div', { class: 'menu-head' }, h('strong', { text: name }), h('span', { text: fb.user.email }),
      fb.role ? h('span', { class: 'pill pill-ok' }, icon('shield'), ROLE_LABEL[fb.role] || fb.role) : null),
    isStaff() ? h('a', { href: '#/admin', role: 'menuitem' }, icon('shield'), 'Dashboard') : null,
    h('a', { href: '#/submit', role: 'menuitem' }, icon('upload'), 'Upload material'),
    h('a', { href: '#/my', role: 'menuitem' }, icon('inbox'), 'My uploads'),
    h('a', { href: '#/profile', role: 'menuitem' }, icon('user'), 'Profile'),
    ...commonMenu(),
    h('hr'),
    h('button', { type: 'button', role: 'menuitem', onclick: () => signOut().then(() => toast('Signed out', 'ok')) }, icon('logout'), 'Sign out'));
  fill(box, ...accountMenu(avatar, menu, 'Account menu'));
}

/** On small screens these have no room in the header. */
const commonMenu = () => [
  h('a', { href: '#/wanted', role: 'menuitem' }, icon('question'), 'Wanted material'),
  h('button', { type: 'button', role: 'menuitem', class: 'menu-theme', onclick: toggleTheme }, icon('sun'), 'Switch light / dark')
];

const ROLE_LABEL = { owner: 'Owner', admin: 'Editor (admin)', reviewer: 'Reviewer' };

/** Not signed in with Google: a visible Sign in button, plus the student's own menu if they entered with an ID. */
function drawGuestAccount(box) {
  const s = student.get();
  const signInBtn = h('a', { class: 'btn btn-sm head-signin', href: '#/signin' }, icon('user'), h('span', { text: 'Sign in' }));
  if (!s) { fill(box, signInBtn); return; }
  const menu = h('div', { class: 'menu', role: 'menu', hidden: true },
    h('div', { class: 'menu-head' }, h('strong', { text: s.name }), h('span', { text: `${s.sid} \u00b7 session ${s.session}\u2013${String(+s.session + 1).slice(2)}` }),
      h('span', { class: 'pill pill-info' }, 'Student access')),
    h('a', { href: '#/signin', role: 'menuitem' }, icon('upload'), 'Sign in with Google to upload'),
    h('a', { href: '#/signin?next=/admin', role: 'menuitem' }, icon('shield'), 'Staff & editor sign-in'),
    ...commonMenu(),
    h('hr'),
    h('button', { type: 'button', role: 'menuitem', onclick: () => { student.clear(); decide(); } }, icon('logout'), 'Not you? Change student'));
  fill(box, signInBtn, ...accountMenu(h('span', { class: 'avatar-txt', text: initials(s.name) }), menu, 'Student menu'));
}

function accountMenu(face, menu, label) {
  const btn = h('button', { class: 'avatar', type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-label': label }, face);
  const toggle = (open) => { menu.hidden = !open; btn.setAttribute('aria-expanded', String(open)); };
  btn.onclick = (e) => { e.stopPropagation(); toggle(menu.hidden); };
  closeAccountMenu = (e) => { if (!menu.hidden && !menu.contains(e.target)) toggle(false); };
  menu.addEventListener('click', (e) => { if (e.target.closest('a,button')) toggle(false); });
  menu.addEventListener('keydown', (e) => { if (e.key === 'Escape') { toggle(false); btn.focus(); } });
  return [btn, menu];
}

async function refreshStaffBadge() {
  pendingBadge = 0;
  if (!isStaff()) return;
  try {
    const F = fs();
    const snap = await F.getCountFromServer(F.query(F.collection(fb.db, 'submissions'), F.where('status', '==', 'pending')));
    pendingBadge = snap.data().count;
    drawNav();
  } catch {}
}

async function showAnnouncement() {
  if (!fb.ready) return;
  const s = await getSettings();
  const bar = $('#announce');
  if (s.announcement) { fill(bar, icon('info'), h('span', { text: s.announcement })); bar.hidden = false; }
  else bar.hidden = true;
}

/* ---------- theme ---------- */
// Follows the device setting until the visitor picks one.
const darkQuery = matchMedia('(prefers-color-scheme: dark)');
function applyTheme(t) {
  document.documentElement.dataset.theme = t;
  document.querySelectorAll('meta[name=theme-color]').forEach((m) => { m.content = t === 'light' ? '#f3f6fb' : '#050a16'; });
  $('#theme-btn use').setAttribute('href', t === 'light' ? '#i-moon' : '#i-sun');
  $('#theme-btn').title = t === 'light' ? 'Switch to dark view' : 'Switch to light view';
}
applyTheme(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
darkQuery.addEventListener?.('change', (e) => { if (!store.get('acce.theme')) applyTheme(e.matches ? 'dark' : 'light'); });
function toggleTheme() {
  const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  applyTheme(next);
  store.set('acce.theme', next);
}
$('#theme-btn').addEventListener('click', toggleTheme);

/* ---------- keyboard ---------- */
document.addEventListener('keydown', (e) => {
  if (mode !== 'app' || document.querySelector('dialog[open]')) return;
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
  if ((e.key === '/' && !typing) || (e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey))) {
    e.preventDefault();
    const local = e.key === '/' && view.querySelector('[data-slash-target]');
    local ? local.focus() : openQuickSearch();
  }
});
$('#search-trigger').addEventListener('click', () => openQuickSearch());

/* ---------- boot ---------- */
let identity = null, firebaseSeen = false;
function setMode(next) {
  $('#boot')?.remove();
  if (next === 'app') {
    if (fb.ready && !firebaseSeen) { firebaseSeen = true; showAnnouncement(); }
    const who = `${fb.user?.uid || student.get()?.sid || 'anon'}|${fb.role || ''}`;
    if (mode === 'app' && who === identity) return;          // same person: never redraw what they are reading or typing
    const justSignedIn = fb.user && !identity?.startsWith(fb.user.uid);
    identity = who;
    gate.hidden = true; fill(gate);
    app.hidden = false;
    mode = 'app';
    drawAccount();
    refreshStaffBadge();
    const next = justSignedIn && takeNext();
    if (next && '#' + next !== location.hash) { location.hash = '#' + next; return; }
    render();
  } else {
    if (mode === next) return;                               // don't wipe a half-filled form
    mode = next;
    routeToken++;
    closeDialogs(); runCleanup(); fill(view);                // stops live queries that belonged to the last person
    identity = page.hash = null;
    app.hidden = true;
    gate.hidden = false;
    import('./views/gate.js').then((g) => g.renderGate(gate, next));
  }
}

/** Where to go after Google sign-in completes (survives the redirect fallback). */
function takeNext() {
  try {
    const n = sessionStorage.getItem('acce.next');
    sessionStorage.removeItem('acce.next');
    return safeNext(n);
  } catch { return null; }
}

/**
 * Who gets in:
 *  - students: name + session + ID on this device (the default, no Google needed)
 *  - Google accounts (contributors, staff): straight in; contributors are asked
 *    for their details on the upload page, and students get them filled in.
 */
let autoProfiling = false;
function decide() {
  const s = student.get();
  if (fb.user) {
    if (autoProfiling) return;
    if (!fb.profile && s) {
      // fill the new account's profile from the student details first, so the upload page opens ready
      autoProfiling = true;
      saveProfile({ displayName: s.name, affiliation: 'student', session: s.session, studentId: s.sid })
        .catch((e) => console.info('Profile not saved:', e.code || e.message))
        .finally(() => { autoProfiling = false; setMode('app'); });
      return;
    }
    return setMode('app');
  }
  if (s) { logVisit(s); return setMode('app'); }
  setMode('student');
}

window.addEventListener('hashchange', () => {
  if (settling()) return;                                    // stepping back over a closed dialog
  if (location.hash === page.hash) return;                   // a dialog's own address closed: the page is still there
  closeDialogs();
  render();
});
window.addEventListener('acce:rerender', render);
window.addEventListener('beforeunload', rememberScroll);
window.addEventListener('acce:student', () => decide());

/* ---------- connection & offline copy ---------- */
function showConnection() {
  const bar = $('#offline');
  bar.hidden = navigator.onLine;
}
window.addEventListener('online', showConnection);
window.addEventListener('offline', showConnection);
showConnection();
// keeps the site itself (not the files in Drive) usable without a connection
if ('serviceWorker' in navigator && window.isSecureContext) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch((e) => console.info('Offline copy unavailable:', e.message)));
}

(async function boot() {
  if (history.state?.dlg) history.replaceState(null, '');     // reloaded with a dialog open: it is gone now
  onSession(() => decide());
  // A returning student is let in at once, as on the original site; Firebase loads in the background.
  // Otherwise give Firebase a moment so signed-in staff don't see the student form flash past.
  if (!student.get()) await Promise.race([initFirebase(), new Promise((r) => setTimeout(r, 1500))]);
  decide();
  // returning students: load the Firebase SDK once the first page has painted, so it never competes with it
  if (student.get()) await new Promise((r) => (window.requestIdleCallback || setTimeout)(r, { timeout: 2000 }));
  initFirebase().then((ready) => { if (!ready && fb.error) console.info('Running without Firebase:', fb.error); });
})();

/* ============================================================
   Hash routes: "#/search?q=R%26D" -> {path, query, anchor}.
   The query is split off before anything is decoded, so "&", "+", "%"
   and "?" inside a value survive. Pure - tests/unit/route.test.mjs.
   ============================================================ */
export function parseRoute(hash) {
  let raw = String(hash || '').replace(/^#/, '');
  // some chat apps escape the whole fragment ("#%2Ffile%2Fabc%3Fitem%3D1"): undo that once
  if (/^%2f/i.test(raw) || (/%3f/i.test(raw) && !raw.includes('?'))) raw = decodePart(raw);
  if (!raw.startsWith('/')) raw = '/' + raw;
  const [beforeAnchor, anchor = ''] = raw.split('#');
  const at = beforeAnchor.indexOf('?');
  return {
    path: at < 0 ? beforeAnchor : beforeAnchor.slice(0, at),
    query: new URLSearchParams(at < 0 ? '' : beforeAnchor.slice(at + 1)),
    anchor
  };
}

/** The address the page on screen was drawn for. */
export const page = { hash: null };
/** Change the address without loading a page (filters, tabs), keeping history state intact. */
export function replaceHash(hash) {
  history.replaceState(history.state, '', hash);
  page.hash = location.hash;
}

export function decodePart(s) { try { return decodeURIComponent(s); } catch { return s; } }

/** Path segments, each decoded on its own: "/a%2Fb/c" -> ["a/b", "c"]. */
export const segments = (path) => String(path || '').split('/').filter(Boolean).map(decodePart);

/** A page inside this site to continue to after sign-in, or null. Never another site, never the sign-in page. */
export function safeNext(next) {
  return typeof next === 'string' && /^\/(?!\/)[\w/-]*(\?[\w=&%.+-]*)?$/.test(next) && !next.startsWith('/signin') ? next : null;
}

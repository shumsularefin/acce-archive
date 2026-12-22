/* ============================================================
   How items look in lists: one row, one book cover, one save button.
   Shared by the library, course pages, search and the saved shelf.
   ============================================================ */
import { h, icon, fill, toast } from '../lib/dom.js';
import { kindOf } from '../services/drive.js';
import { thumbOf } from '../services/storage.js';
import { isSaved, toggleSaved } from '../services/shelf.js';
import { openPreview, fileIcon } from './preview.js';

export const itemUrl = (f) => `#/file/${encodeURIComponent(f.id)}`;

export function saveButton(f, { label = false, cls = 'icon-btn sm save-btn' } = {}) {
  const btn = h('button', { class: cls, type: 'button', dataset: { save: f.id }, onclick: (e) => {
    e.preventDefault(); e.stopPropagation();
    const on = toggleSaved(f);
    // the same item can be on screen twice (a list and its preview)
    document.querySelectorAll('[data-save]').forEach((b) => { if (b.dataset.save === f.id) b.dispatchEvent(new Event('acce:draw')); });
    toast(on ? 'Saved on this device' : 'Removed from your saved items', 'ok', 2200);
  } });
  const draw = () => {
    const on = isSaved(f.id);
    btn.setAttribute('aria-pressed', String(on));
    btn.title = on ? 'Remove from saved' : 'Save for later';
    btn.setAttribute('aria-label', `${on ? 'Remove from saved' : 'Save'}: ${f.name}`);
    fill(btn, icon(on ? 'bookmark-on' : 'bookmark'), label ? (on ? 'Saved' : 'Save') : null);
  };
  btn.addEventListener('acce:draw', draw);
  draw();
  return btn;
}

/** A click opens the preview; middle-click, "open in new tab" and "copy link" use the permanent link. */
export const openOnClick = (f, opts) => (e) => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
  e.preventDefault();
  openPreview(f, opts);
};

/**
 * @param f     catalogue entry (services/catalog.js toEntry) or Drive file
 * @param opts  {i, name, sub, path, pills, meta, list, onChanged}; list = the entries that Previous / Next step through
 */
export function itemRow(f, { i = 0, name = f.name, sub, path, pills = [], meta = '', list, onChanged } = {}) {
  return h('div', { class: 'result', style: { '--i': Math.min(i, 20) } },
    fileIcon(f),
    h('div', { class: 'result-main' },
      h('a', { class: 'result-name', href: itemUrl(f), onclick: openOnClick(f, { list, onChanged }) }, name),
      sub ? h('div', { class: 'result-sub' }, sub) : null,
      path ? h('div', { class: 'result-path' }, path) : null),
    pills.length || meta ? h('div', { class: 'result-meta' }, pills, meta ? h('span', { class: 'muted small', text: meta }) : null) : null,
    saveButton(f));
}

/** Books are recognised by their cover. Falls back to the file icon when Drive has no picture. */
export function coverCard(f, { i = 0, name = f.name, meta = '', list, onChanged } = {}) {
  const src = kindOf(f) === 'link' ? null : thumbOf(f);
  return h('div', { class: 'cover', style: { '--i': Math.min(i, 20) } },
    h('div', { class: 'cover-art' }, fileIcon(f),
      src ? h('img', { src, alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer', onerror: (e) => e.target.remove() }) : null),
    h('a', { class: 'cover-name', href: itemUrl(f), title: name, onclick: openOnClick(f, { list, onChanged }) }, name),
    h('div', { class: 'cover-foot' }, h('span', { text: meta }), saveButton(f)));
}

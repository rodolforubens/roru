// The views of a database (its items), like in Notion: a list (the tree), a table (a spreadsheet of
// the items and their properties), a board (kanban: a column per option of a select property,
// cards dragged between them), a gallery (a grid of the items' first pictures) or a canvas (cards put
// anywhere, see canvas.js). Also the properties
// block of an item's page, which shares the value editors with the table.
// A Branch property links a note to a branch of one of the space's repositories (notes as tasks).
import * as S from './notes-store.js?v=cd4e3a6';
import * as G from './git.js?v=cd4e3a6';
import { esc, icon, folderName, store, putBack, isSettling } from './util.js?v=cd4e3a6';
import { desktop, isMobile } from './platform.js?v=cd4e3a6';
import { localPath, sharedPath } from './projects.js?v=cd4e3a6';
import { pickEmoji } from './emoji.js?v=cd4e3a6';
import { mountCanvas, canvasMenuItems, canvasNew } from './canvas.js?v=cd4e3a6';

const $ = (sel, root = document) => root.querySelector(sel);

// Callbacks into the notes UI (see initViews).
let host = null;

// `h`: { mountTree(el, space, { parent, open }), noteMenu(id), deleteNotes(ids),
// moveToTopItems(ids) (the menu item that takes notes to the top of their space), folders() (of the
// current space), reveal({ kind: 'branch', id, repo }), gitChanged(repo), preview(id) (a page's first
// picture and the start of its text), peek(id, mode) (opens a note in a side or center peek),
// addImage(id, file) and addText(id, text) (what is pasted as an item), homeItems(database, view) (the menu items that show a view on the project's dashboard), showMenu,
// modal, confirmBox, toast }.
export function initViews(h) {
  host = h;
  // Delete removes the selected notes (after asking), Escape leaves a card's edit mode, or clears the
  // selection, or else leaves the focus mode (a peek over it closes first: see notes.js)
  addEventListener('keydown', e => {
    if (e.defaultPrevented || $('#modal-root').childElementCount || !$('#menu').hidden || picker) return;
    const f = [...mounted].find(x => x.focused && x.el.isConnected);
    // F11 puts a view in focus mode and takes it out (in the desktop app: in a browser, F11 is its
    // own full screen)
    if (e.key === 'F11' && desktop && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
      const c = f || focusTarget();
      if (c) { e.preventDefault(); setFocused(c, !f); }
      return;
    }
    if (e.target.closest?.('input, textarea, [contenteditable="true"]')) {
      // (the text of the page behind a view in focus mode, which a click in the view can focus, is not
      // being typed)
      if (!f || e.key !== 'Escape' || e.target.closest('input, textarea') || f.el.contains(e.target)) return;
    }
    // (a board's card in edit mode leaves it first)
    const ed = [...mounted].find(x => x.el.isConnected && x.editCard);
    if (ed && e.key === 'Escape') { e.preventDefault(); return leaveEdit(ed); }
    const c = [...mounted].find(x => x.el.isConnected && x.sel?.size);
    // (Escape is taken here, so it doesn't also close a peek)
    if (c && e.key === 'Escape') { e.preventDefault(); return select(c, []); }
    if (c && e.key === 'Delete') { e.preventDefault(); return host.deleteNotes(selection(c)); }
    if (f && e.key === 'Escape' && $('#peek').hidden) { e.preventDefault(); setFocused(f, false); }
  });
  // Pictures pasted with a gallery under the pointer (or clicked last, in front) become its items
  addEventListener('paste', e => {
    if (e.defaultPrevented || $('#modal-root').childElementCount) return;
    if (e.target.closest?.('input, textarea, [contenteditable="true"]')) return;
    const files = pictures(e.clipboardData?.files);
    if (!files.length) return;
    const c = galleryTarget();
    if (!c) return;
    e.preventDefault();
    addPictures(c, files);
  });
}

const pictures = list => [...(list || [])].filter(f => f.type.startsWith('image/'));

// The gallery a paste goes to: the view under the pointer, or else the one clicked last, if a gallery.
function galleryTarget() {
  const isGallery = x => x?.el.isConnected && x.el.getClientRects().length && activeView(S.getCollection(S.collectionKey(x.space, x.parent)), x)?.type === 'gallery';
  const hovered = [...mounted].filter(x => x.el.matches(':hover'));
  // (the innermost one, for a gallery shown in an item of another)
  const under = hovered.find(x => !hovered.some(y => y !== x && x.el.contains(y.el)));
  if (under) return isGallery(under) ? under : null;
  return isGallery(lastView) ? lastView : null;
}

// Pictures pasted or dropped on a gallery: each one an item at its end, with the picture in its page
// (its title, the file's name, unless it is a generic one like "image" or "Screenshot").
async function addPictures(c, files) {
  for (const file of files) {
    const base = (file.name || '').replace(/\.[^.]+$/, '').trim();
    const title = /^(image|img|screenshot.*|pasted.*|\d*)$/i.test(base) ? '' : base;
    const item = S.createNote({ space: c.space, parent: c.parent, title, props: newValues(c) });
    try {
      await host.addImage(item.id, file);
    } catch (err) {
      host.toast('Could not add the image', 'error', String(err.message || err));
    }
  }
}

// What is in the clipboard as a gallery's new item ("Paste" on its last tile): a picture, or else a text
// or a link (see addText in notes.js). A text copied with a picture of itself (from a spreadsheet or a
// text processor) goes in as text.
async function pasteItem(c) {
  if (!navigator.clipboard?.read) return host.toast('The clipboard can\'t be read here', 'error', 'Paste pictures with Ctrl+V instead');
  let file = null, text = '';
  try {
    for (const it of await navigator.clipboard.read()) {
      const type = it.types.find(t => t.startsWith('image/'));
      if (type && !file) file = new File([await it.getType(type)], `image.${type.slice(6).split('+')[0]}`, { type });
      if (!text && it.types.includes('text/plain')) text = (await (await it.getType('text/plain')).text()).trim();
    }
  } catch (err) {
    return host.toast('Could not read the clipboard', 'error', err.name === 'NotAllowedError' ? 'The access to it was not allowed' : String(err.message || err));
  }
  if (file && (!text || /^https?:\/\/\S+$/i.test(text))) return addPictures(c, [file]);
  if (!text) return host.toast('Nothing in the clipboard to add', 'info', 'Copy a picture, a link or a text first (files: drop them here, or Ctrl+V)');
  const item = S.createNote({ space: c.space, parent: c.parent, props: newValues(c) });
  try {
    await host.addText(item.id, text);
  } catch (err) {
    host.toast('Could not add the text', 'error', String(err.message || err));
  }
}

export const TYPES = {
  text: ['Text', 'text'], number: ['Number', 'hash'], select: ['Select', 'select'], multi: ['Multi-select', 'tags'],
  date: ['Date', 'calendar'], checkbox: ['Checkbox', 'checkbox'], url: ['URL', 'link'], branch: ['Branch', 'branch'],
};
const VIEWS = { list: ['List', 'list'], table: ['Table', 'table'], board: ['Board', 'board'], gallery: ['Gallery', 'gallery'], canvas: ['Canvas', 'canvas'] };
export const VIEW_KINDS = ['table', 'board', 'list', 'gallery', 'canvas']; // the order they are offered in for a new database
export const viewName = type => VIEWS[type][0];
const COLOR_NAMES = { gray: 'Gray', brown: 'Brown', orange: 'Orange', yellow: 'Yellow', green: 'Green', blue: 'Blue', purple: 'Purple', pink: 'Pink', red: 'Red' };
const hasOptions = p => p.type === 'select' || p.type === 'multi';
// The view a collection shows: the one it is pinned to (`c.pin`, the dashboard home's), else the
// database's active one.
const activeView = (col, c = null) => (c?.pin && col.views.find(v => v.id === c.pin)) || col.views.find(v => v.id === col.active) || col.views[0];
const propOf = (key, id) => S.getCollection(key).schema.find(p => p.id === id) || null;

// While a value or a title is being typed, repaints wait (they would throw the input away).
const editing = el => {
  const a = document.activeElement;
  return !!a && el.contains(a) && a.matches('input:not([data-done]):not(.cv-q), textarea');
};

// An input that edits a value in place: Enter or a click elsewhere saves, Escape cancels.
// `save(text)` is called when it was changed; the views repaint either way. With `done(how, text)`
// ('enter', 'escape' or 'blur'), that decides instead (see typeTitle).
function inlineInput(cell, input, initial, save, done = null) {
  cell.classList.add('editing');
  cell.replaceChildren(input);
  input.focus();
  if (input.type === 'text') input.select();
  const finish = how => {
    if (input.dataset.done) return;
    input.dataset.done = '1';
    input.blur();
    if (done) done(how, input.value.trim());
    else if (how !== 'escape' && input.value.trim() !== initial) save(input.value.trim());
    else repaintViews();
  };
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); finish('enter'); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish('escape'); }
  });
  // clicks in it stay in it (they don't open the note, or start another edit)
  for (const ev of ['click', 'mousedown', 'dblclick']) input.addEventListener(ev, e => e.stopPropagation());
  // (not when the window loses the focus: the typing goes on when it comes back)
  input.addEventListener('blur', () => { if (document.hasFocus()) finish('blur'); });
}

// =====================================================================
// Values
// =====================================================================

const dateFmt = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const chip = o => `<span class="opt c-${o.color || 'none'}">${esc(o.name)}</span>`;
const checkHtml = v => `<span class="cbx ${v ? 'on' : ''}">${v ? icon('check') : ''}</span>`;

export function valueHtml(p, v) {
  if (p.type === 'checkbox') return checkHtml(v);
  if (v == null || v === '') return '';
  switch (p.type) {
    case 'select': { const o = p.options.find(x => x.id === v); return o ? chip(o) : ''; }
    case 'multi': return [].concat(v).map(id => p.options.find(o => o.id === id)).filter(Boolean).map(chip).join('');
    case 'date': return esc(dateFmt.format(new Date(v + 'T00:00')));
    case 'number': return esc(Number(v).toLocaleString('en-US', { maximumFractionDigits: 10 }));
    case 'url': return `<span class="pv-url">${esc(v)}</span>`;
    case 'branch': return branchHtml(v);
    default: return esc(v);
  }
}

// The value as plain text (Markdown export): options by name, checkboxes as true, branches by name.
export function valueText(p, v) {
  if (v == null) return null;
  if (p.type === 'select') return p.options.find(o => o.id === v)?.name ?? null;
  if (p.type === 'multi') return [].concat(v).map(id => p.options.find(o => o.id === id)?.name).filter(Boolean);
  if (p.type === 'branch') return v.name;
  return v;
}

// Edits a note's value of a property in place: checkboxes toggle, options and branches open a
// picker, the rest becomes an input until Enter, Escape or a click elsewhere.
function editValue(cell, id, p) {
  const v = S.getNote(id)?.props?.[p.id];
  if (p.type === 'checkbox') return S.setProp(id, p.id, !v);
  if (hasOptions(p)) return optionPicker(cell, S.collectionOf(id), p.id, id);
  if (p.type === 'branch') return branchPicker(cell, p.id, id);
  const input = document.createElement('input');
  input.className = 'cell-input';
  input.type = p.type === 'date' ? 'date' : p.type === 'number' ? 'number' : 'text';
  input.spellcheck = false;
  input.value = v ?? '';
  inlineInput(cell, input, String(v ?? ''), text => {
    const val = p.type !== 'number' ? text : text === '' || !Number.isFinite(Number(text)) ? null : Number(text);
    S.setProp(id, p.id, val);
  });
}

// A note's title edited in a table cell (or a row of a list).
function editTitle(cell, id, done = null) {
  const n = S.getNote(id);
  if (!n) return;
  const input = document.createElement('input');
  input.className = 'cell-input';
  input.spellcheck = false;
  input.placeholder = 'Untitled';
  input.value = n.title;
  inlineInput(cell, input, n.title, text => S.renameNote(id, text), done);
}

// ---------- the option picker of select and multi-select values ----------

let picker = null;

// (`done`, if any, saves what was typed in it)
function closePicker() {
  if (!picker) return;
  const p = picker;
  picker = null;
  p.done?.();
  p.el.remove();
  removeEventListener('mousedown', p.outside, true);
}

// A picker below `anchor`: a search box and a list. It closes on Escape or a click elsewhere.
function popup(anchor, placeholder) {
  closePicker();
  const el = document.createElement('div');
  el.className = 'opt-pop';
  el.innerHTML = `<input class="opt-q" placeholder="${esc(placeholder)}" spellcheck="false"><div class="opt-list"></div>`;
  document.body.append(el);
  const r = anchor.getBoundingClientRect();
  el.style.left = Math.max(6, Math.min(r.left, innerWidth - el.offsetWidth - 6)) + 'px';
  el.style.top = (r.bottom + 4 + 300 < innerHeight ? r.bottom + 4 : Math.max(6, r.top - 4 - 300)) + 'px';
  const outside = e => { if (!el.contains(e.target) && !e.target.closest('#menu, .modal-back')) closePicker(); };
  addEventListener('mousedown', outside, true);
  picker = { el, outside };
  $('.opt-q', el).focus();
  return el;
}

// Sets values on several notes at once (the views repaint once).
const setAll = (ids, propId, valueOf) => S.batch(() => ids.forEach(id => S.setProp(id, propId, valueOf(id))));

// `ids`: one note, or the selected notes (an option is checked when all of them have it).
function optionPicker(anchor, key, propId, ids) {
  ids = [].concat(ids);
  const el = popup(anchor, 'Search for an option, or create one');
  const q = $('.opt-q', el);
  let shown = [];
  const valueOf = id => [].concat(S.getNote(id)?.props?.[propId] ?? []);
  const has = optId => ids.every(id => valueOf(id).includes(optId));

  const paint = () => {
    const p = propOf(key, propId);
    if (!p) return closePicker();
    const text = q.value.trim(), t = text.toLowerCase();
    shown = p.options.filter(o => o.name.toLowerCase().includes(t));
    const exact = p.options.some(o => o.name.toLowerCase() === t);
    $('.opt-list', el).innerHTML = (ids.length > 1 ? `<div class="opt-hint">For ${ids.length} notes</div>` : '')
      + shown.map(o => `<div class="opt-item ${has(o.id) ? 'on' : ''}" data-opt="${o.id}">
        ${chip(o)}<span class="spacer"></span>${has(o.id) ? icon('check') : ''}<button class="opt-more" data-more="${o.id}" title="Edit option">${icon('more')}</button></div>`).join('')
      + (text && !exact ? `<div class="opt-item opt-create" data-create>Create ${chip({ name: text, color: S.OPTION_COLORS[p.options.length % S.OPTION_COLORS.length] })}</div>` : '')
      + (!text && !p.options.length ? '<div class="opt-hint">Type to create the first option</div>' : '')
      + (ids.some(id => valueOf(id).length) ? '<div class="opt-item opt-clear" data-clear>Clear</div>' : '');
  };

  const pick = async optId => {
    const p = propOf(key, propId);
    if (p.type === 'select') {
      closePicker();
      return setAll(ids, propId, () => optId);
    }
    // multi-select: added to every note, or taken from every note when they all have it
    const all = has(optId);
    await setAll(ids, propId, id => (all ? valueOf(id).filter(x => x !== optId) : [...new Set([...valueOf(id), optId])]));
    q.value = '';
    paint();
  };
  const create = () => {
    const o = S.addOption(key, propId, q.value);
    if (o) pick(o.id);
  };

  el.addEventListener('mousedown', e => {
    if (e.target === q) return;
    e.preventDefault(); // keep typing in the search box
    const more = e.target.closest('[data-more]');
    if (more) {
      const rr = more.getBoundingClientRect();
      return host.showMenu(rr.right + 4, rr.top, optionMenuItems(key, propId, more.dataset.more, paint));
    }
    const it = e.target.closest('.opt-item');
    if (!it) return;
    if (it.dataset.opt) pick(it.dataset.opt);
    else if ('create' in it.dataset) create();
    else if ('clear' in it.dataset) { closePicker(); setAll(ids, propId, () => null); }
  });
  q.addEventListener('input', paint);
  q.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePicker(); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      const exact = shown.find(o => o.name.toLowerCase() === q.value.trim().toLowerCase());
      if (exact || shown.length === 1) pick((exact || shown[0]).id);
      else if (q.value.trim()) create();
    }
  });
  paint();
}

// Rename, color or delete an option (from the picker or a board column).
function optionMenuItems(key, propId, optId, after = () => {}) {
  const o = propOf(key, propId)?.options.find(x => x.id === optId);
  if (!o) return [];
  return [
    { label: 'Rename…', run: async () => { const r = await host.modal({ title: 'Rename option', input: o.name, ok: 'Rename' }); if (r) { S.updateOption(key, propId, optId, { name: r.value }); after(); } } },
    '-',
    ...S.OPTION_COLORS.map(c => ({ label: `${COLOR_NAMES[c]}${o.color === c ? '  ✓' : ''}`, run: () => { S.updateOption(key, propId, optId, { color: c }); after(); } })),
    '-',
    { label: 'Delete option…', danger: true, run: async () => {
      if (await host.confirmBox('Delete option', `Delete "${o.name}"? Notes that have it lose it.`, 'Delete')) { S.deleteOption(key, propId, optId); after(); }
    } },
  ];
}

// =====================================================================
// Branches
// =====================================================================

// The branches of each folder, read again after half a minute (null when it is not a repository).
const refsCache = new Map(); // folder -> { at, refs, promise }

function refsOf(repo, { fresh = false } = {}) {
  const c = refsCache.get(repo);
  if (c && !fresh && Date.now() - c.at < 30_000) return c.promise;
  const entry = { at: Date.now(), refs: c?.refs, promise: null };
  entry.promise = G.getRefs(repo).catch(() => null).then(refs => {
    const before = JSON.stringify(entry.refs ?? null);
    entry.refs = refs;
    if (JSON.stringify(refs) !== before) repaintViews();
    return refs;
  });
  refsCache.set(repo, entry);
  return entry.promise;
}

// What is known now (the views repaint when a read finishes). The web page has no Git: nothing.
function knownRefs(repo) {
  if (!desktop) return undefined;
  refsOf(repo);
  return refsCache.get(repo)?.refs;
}

// The branch with its state: checked out, commits to push and to pull, or gone. A click on it
// opens the repository at the branch.
// (a Branch value keeps the folder's shared path, the same on every computer: see projects.js)
function branchHtml(v) {
  v = { ...v, repo: localPath(v.repo) };
  const refs = knownRefs(v.repo);
  const b = refs?.local.find(x => x.name === v.name);
  const missing = refs !== undefined && !b;
  const state = b ? (b.current ? '<span class="brc-cur" title="Checked out"></span>' : '')
      + (b.ahead ? `<span class="up" title="Commits to push">↑${b.ahead}</span>` : '')
      + (b.behind ? `<span class="dn" title="Commits to pull">↓${b.behind}</span>` : '')
      + (b.gone ? '<span class="bad" title="Its upstream was deleted">gone</span>' : '')
    : missing ? '<span class="bad">not found</span>' : '';
  const title = `${v.name} in ${folderName(v.repo)}${b?.upstream ? `, tracking ${b.upstream}` : ''}${b?.current ? ' (checked out)' : ''}`;
  const multi = host.folders().length > 1;
  return `<span class="brc ${missing ? 'missing' : ''}" data-repo="${esc(v.repo)}" data-branch="${esc(v.name)}" title="${esc(title)}">`
    + `${icon('branch')}<span class="brc-name">${esc(v.name)}</span>${multi ? `<span class="brc-repo">${esc(folderName(v.repo))}</span>` : ''}${state}</span>`;
}

// A click on a branch chip opens it; returns whether it was one.
function openBranchChip(e) {
  const chip = e.target.closest('.brc');
  if (!chip) return false;
  e.stopPropagation();
  host.reveal({ kind: 'branch', id: chip.dataset.branch, repo: chip.dataset.repo });
  return true;
}

// The local branches of the space's repositories, to pick the one a note (or the selected notes)
// is about. Creating a branch is offered for one note only.
async function branchPicker(anchor, propId, ids) {
  ids = [].concat(ids);
  const id = ids[0];
  closePicker();
  const el = popup(anchor, 'Search for a branch');
  const q = $('.opt-q', el);
  if (!desktop) {
    $('.opt-list', el).innerHTML = '<div class="opt-hint">Branches are picked in the desktop app, which has the repositories</div>';
    return;
  }
  $('.opt-list', el).innerHTML = '<div class="opt-hint">Reading the branches…</div>';
  const repos = (await Promise.all(host.folders().map(async f => ({ repo: f, refs: await refsOf(f) })))).filter(r => r.refs);
  if (picker?.el !== el) return;
  const multi = repos.length > 1;
  let shown = [];
  const paint = () => {
    const vals = ids.map(x => S.getNote(x)?.props?.[propId]);
    const t = q.value.trim().toLowerCase();
    shown = repos.flatMap(({ repo, refs }) => refs.local.filter(b => b.name.toLowerCase().includes(t)).map(b => ({ repo, b })));
    let last = null;
    $('.opt-list', el).innerHTML = (ids.length > 1 ? `<div class="opt-hint">For ${ids.length} notes</div>` : `<div class="opt-item opt-create" data-create>${icon('plus')}Create a branch from this note…</div>`)
      + shown.map(({ repo, b }, i) => {
        const head = multi && repo !== last ? `<div class="opt-group">${esc(folderName(repo))}</div>` : '';
        last = repo;
        const on = vals.every(v => v && localPath(v.repo) === repo && v.name === b.name);
        return `${head}<div class="opt-item ${on ? 'on' : ''}" data-i="${i}">${icon('branch')}<span class="opt-branch">${esc(b.name)}</span>
          ${b.current ? '<span class="brc-cur" title="Checked out"></span>' : ''}<span class="spacer"></span>${on ? icon('check') : ''}</div>`;
      }).join('')
      + (!repos.length ? '<div class="opt-hint">The folders of this space have no Git repositories</div>' : !shown.length ? '<div class="opt-hint">No branch matches</div>' : '')
      + (vals.some(Boolean) ? '<div class="opt-item opt-clear" data-clear>Clear</div>' : '');
  };
  const pick = i => {
    const { repo, b } = shown[i];
    closePicker();
    setAll(ids, propId, () => ({ repo: sharedPath(repo), name: b.name }));
  };
  el.addEventListener('mousedown', e => {
    if (e.target === q) return;
    e.preventDefault();
    const it = e.target.closest('.opt-item');
    if (!it) return;
    if (it.dataset.i) pick(+it.dataset.i);
    else if ('create' in it.dataset) { const r = it.getBoundingClientRect(); closePicker(); createBranchFor(id, { propId, x: r.left, y: r.bottom }); }
    else if ('clear' in it.dataset) { closePicker(); setAll(ids, propId, () => null); }
  });
  q.addEventListener('input', paint);
  q.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePicker(); }
    else if (e.key === 'Enter' && shown.length) { e.preventDefault(); pick(0); }
  });
  paint();
}

// "Fix login bug" -> "fix-login-bug".
const slug = title => title.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50);

// Creates a branch for a note (named after its title, from the current HEAD of one of the space's
// repositories) and sets it as the note's Branch, adding that property when there is none yet.
// `x`, `y`: where to ask which repository, when there are several.
export async function createBranchFor(id, { propId = null, x = innerWidth / 2 - 120, y = 120 } = {}) {
  const n = S.getNote(id);
  if (!n) return;
  const repos = (await Promise.all(host.folders().map(async f => ((await refsOf(f)) ? f : null)))).filter(Boolean);
  if (!repos.length) return host.toast('The folders of this space have no Git repositories', 'warn');
  const repo = repos.length === 1 ? repos[0]
    : await new Promise(resolve => host.showMenu(x, y, repos.map(f => ({ label: `${folderName(f)}  —  ${f}`, run: () => resolve(f) }))));
  const current = (await refsOf(repo))?.local.find(b => b.current)?.name;
  const r = await host.modal({
    title: 'Create branch',
    message: `In ${folderName(repo)}, starting from ${current ? `"${current}"` : 'the current HEAD'}.`,
    input: `feature/${slug(n.title) || 'note-' + id.slice(0, 6)}`,
    check: { label: 'Check out the new branch', value: true, toggle: true },
    ok: 'Create branch',
  });
  if (!r) return;
  const name = r.value.replace(/\s+/g, '-');
  try {
    await G.git(repo, ['check-ref-format', '--branch', name]).catch(() => { throw new Error(`"${name}" is not a valid branch name`); });
    await G.git(repo, r.checked ? ['switch', '-c', name] : ['branch', name]);
  } catch (e) {
    return host.toast(`${folderName(repo)}: Could not create the branch`, 'error', String(e.message || e));
  }
  const key = S.collectionOf(id);
  const pid = propId || S.getCollection(key).schema.find(p => p.type === 'branch')?.id || S.addProperty(key, { name: 'Branch', type: 'branch' }).id;
  S.setProp(id, pid, { repo: sharedPath(repo), name });
  host.toast(`${folderName(repo)}: Branch "${name}" created${r.checked ? ' and checked out' : ''}`, 'ok');
  refsOf(repo, { fresh: true });
  host.gitChanged(repo);
}

// =====================================================================
// Properties
// =====================================================================

// Picks a type, then a name, and adds the property to the collection.
function addProperty(x, y, key, then = () => {}) {
  host.showMenu(x, y, Object.entries(TYPES).map(([type, [name]]) => ({
    label: name,
    run: async () => {
      const r = await host.modal({ title: `New ${name.toLowerCase()} property`, input: name, ok: 'Add property' });
      if (r) then(S.addProperty(key, { name: r.value, type }));
    },
  })));
}

function propMenu(x, y, key, p, view = null) {
  const sortable = view?.type === 'table';
  const schema = S.getCollection(key).schema, at = schema.findIndex(q => q.id === p.id);
  host.showMenu(x, y, [
    { label: 'Rename…', run: async () => { const r = await host.modal({ title: 'Rename property', input: p.name, ok: 'Rename' }); if (r) S.renameProperty(key, p.id, r.value); } },
    // (the order is also dragged by the property's name, in a page)
    ...(at > 0 ? [{ label: 'Move up', run: () => S.moveProperty(key, p.id, schema[at - 1].id) }] : []),
    ...(at >= 0 && at < schema.length - 1 ? [{ label: 'Move down', run: () => S.moveProperty(key, p.id, schema[at + 2]?.id ?? null) }] : []),
    '-',
    ...Object.entries(TYPES).filter(([t]) => t !== p.type).map(([t, [name]]) => ({ label: `Change type to ${name}`, run: () => S.setPropertyType(key, p.id, t) })),
    ...(sortable ? ['-',
      { label: 'Sort ascending', run: () => S.updateView(key, view.id, { sort: { prop: p.id, dir: 1 } }) },
      { label: 'Sort descending', run: () => S.updateView(key, view.id, { sort: { prop: p.id, dir: -1 } }) },
      ...(view.sort ? [{ label: 'Clear sort', run: () => S.updateView(key, view.id, { sort: null }) }] : [])] : []),
    ...(view && view.type !== 'list' ? [{ label: 'Hide in this view', run: () => S.updateView(key, view.id, { hidden: [...(view.hidden || []), p.id] }) }] : []),
    '-',
    { label: 'Delete property…', danger: true, run: async () => {
      if (await host.confirmBox('Delete property', `Delete "${p.name}" and its values in every note it belongs to?`, 'Delete')) S.deleteProperty(key, p.id);
    } },
  ]);
}

// ---------- the properties of a note's page ----------

const blocks = new Set(); // { el, id, dirty }

// Properties come from the note's collection: adding one here adds it to the pages next to it too.
export function renderProps(el, id) {
  let b = [...blocks].find(x => x.el === el);
  if (!b) {
    b = { el, id };
    blocks.add(b);
    bindProps(b);
  }
  b.id = id;
  paintProps(b);
}

function paintProps(b) {
  if (editing(b.el)) { b.dirty = true; return; }
  b.dirty = false;
  // only the items of a database have properties: the database's
  const key = S.collectionOf(b.id), n = S.getNote(b.id);
  b.el.hidden = !key;
  if (!key || !n) { b.el.innerHTML = ''; return; }
  const schema = S.getCollection(key).schema;
  b.el.classList.toggle('has', schema.length > 0);
  b.el.innerHTML = schema.map(p => {
    const v = valueHtml(p, n.props?.[p.id]);
    return `<div class="pp-row" data-row="${p.id}"><button class="pp-name" data-pp="${p.id}" draggable="true" title="Drag to move it">${icon(TYPES[p.type][1])}<span>${esc(p.name)}</span></button>
      <div class="pp-val pt-${p.type}" data-prop="${p.id}">${v || '<span class="pp-empty">Empty</span>'}</div></div>`;
  }).join('') + `<button class="pp-add" title="Adds a property to the database (all its items)">${icon('plus')}Add a property</button>`;
}

function bindProps(b) {
  b.el.addEventListener('click', e => {
    if (openBranchChip(e)) return;
    const key = S.collectionOf(b.id);
    const val = e.target.closest('.pp-val'), name = e.target.closest('.pp-name'), add = e.target.closest('.pp-add');
    if (val) return editValue(val, b.id, propOf(key, val.dataset.prop));
    const r = (name || add)?.getBoundingClientRect();
    if (name) return propMenu(r.left, r.bottom + 4, key, propOf(key, name.dataset.pp));
    if (add) addProperty(r.left, r.bottom + 4, key);
  });
  // A property is dragged by its name to another place; a line shows where it will land.
  let dragging = null;
  const clear = () => b.el.querySelectorAll('.drop-before, .drop-after').forEach(x => x.classList.remove('drop-before', 'drop-after'));
  const after = (row, e) => { const r = row.getBoundingClientRect(); return e.clientY > r.top + r.height / 2; };
  b.el.addEventListener('dragstart', e => {
    const name = e.target.closest?.('.pp-name');
    if (!name) return;
    dragging = name.dataset.pp;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', dragging);
  });
  b.el.addEventListener('dragover', e => {
    const row = dragging && e.target.closest('.pp-row');
    if (!row) return;
    e.preventDefault();
    clear();
    if (row.dataset.row !== dragging) row.classList.add(after(row, e) ? 'drop-after' : 'drop-before');
  });
  b.el.addEventListener('drop', e => {
    const row = dragging && e.target.closest('.pp-row');
    if (!row) return;
    e.preventDefault();
    const key = S.collectionOf(b.id), rows = [...b.el.querySelectorAll('.pp-row')];
    const before = after(row, e) ? rows[rows.indexOf(row) + 1]?.dataset.row ?? null : row.dataset.row;
    // (right before or after itself it stays where it is)
    if (row.dataset.row !== dragging && before !== dragging) S.moveProperty(key, dragging, before);
    dragging = null;
    clear();
  });
  b.el.addEventListener('dragend', () => { dragging = null; clear(); });
}

// =====================================================================
// Collections
// =====================================================================

const mounted = new Set(); // { el, space, parent, ctx, open(id, event), create(props, open), dirty }

// `opts`: { space, parent (the database), ctx ('inline' in a page's text, 'page' on its own, or
// 'home' on a dashboard), pin (a view to show alone, the dashboard home's: no other tabs, and
// choosing it doesn't change the view the database shows elsewhere), open(id, event),
// create(props, open) -> note }.
export function renderCollection(el, opts) {
  let c = [...mounted].find(x => x.el === el);
  if (!c) {
    c = { el, sel: new Set() };
    mounted.add(c);
    bindCollection(c);
    bindPager(c);
    el.addEventListener('pointerdown', () => { lastView = c; }, true); // (see focusTarget)
    // (kept as it scrolls: a view whose page goes away isn't drawn again to keep it, see scrolledTo)
    el.addEventListener('scroll', e => { if (c.view && e.target instanceof Element) saveScroll(c, e.target); }, true);
  }
  Object.assign(c, opts);
  // in focus mode, the items open as the database says for it (Ctrl+click: a new tab, as always)
  c.open = (id, e, from) => (c.focused && !(e?.ctrlKey || e?.metaKey) ? host.peek(id, focusOpenOf(c.parent)) : opts.open(id, e, from));
  // a new item gets the values the view's filters ask for, so it stays in the view (what the caller
  // gives, like a board's column, wins)
  c.create = (props, open) => opts.create({ ...newValues(c), ...props }, open);
  if (opts.createDatabase) c.createDatabase = (type, props, open) => opts.createDatabase(type, { ...newValues(c), ...props }, open);
  paint(c);
}

// Focus mode: a view takes the whole window, the tab bar included (`cv-focus`; the window's own
// buttons stay, and the empty part of the view's bar moves the window), until Escape, F11 (in the
// desktop app) or its button; not kept. Its items open in a peek, the database's choice for it
// (`focusOpen`: 'side' or 'center', the default).
const FOCUS_OPEN = { center: 'Center peek', side: 'Side peek' };
const focusOpenOf = id => S.getNote(id)?.focusOpen || 'center';

function setFocused(c, on) {
  c.focused = on;
  c.el.classList.toggle('cv-focus', on);
  if (on) placeFocus();
  paint(c); // (its button changes, and a canvas fits the room it has now)
}

// The room the window's buttons (minimize, maximize, close) take at the end of the view's bar.
function placeFocus() {
  const ctl = document.getElementById('winctl')?.getBoundingClientRect().width || 0;
  document.documentElement.style.setProperty('--focus-ctl', `${ctl}px`);
}

// The view F11 puts in focus mode: the one under the pointer, or clicked last, else the one of the
// database open on its own in front (a peek over the tab), else the first one shown there.
let lastView = null;
function focusTarget() {
  const shown = [...mounted].filter(x => x.el.isConnected && x.el.getClientRects().length);
  const front = $('#peek:not([hidden])') || $('#main');
  const inFront = shown.filter(x => front?.contains(x.el));
  const onScreen = x => { const r = x.el.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; };
  return shown.find(x => x.el.matches(':hover')) || inFront.find(x => x === lastView) || inFront.find(x => x.ctx === 'page')
    || inFront.find(onScreen) || shown.find(x => x === lastView) || null;
}

// After notes or collections changed; the ones being typed in wait until the typing ends.
// After an item's text changed: the views of its database show its picture and text again.
export function repaintItem(id) {
  const n = S.getNote(id);
  if (!n?.parent) return;
  snippets.delete(id);
  for (const c of mounted) if (!c.el.isConnected) mounted.delete(c); else if (c.parent === n.parent) paint(c);
}

export function repaintViews() {
  for (const c of mounted) if (c.el.isConnected) paint(c); else mounted.delete(c);
  for (const b of blocks) if (b.el.isConnected) paintProps(b); else blocks.delete(b);
}

// A database opened on its own can hide its icon and title ("full screen"), so its views take the
// page: per database, on this device (the page gets `np-focus`).
export const focusedDb = id => !!store('dbFocus')?.[id];
function toggleFocus(c) {
  const on = !focusedDb(c.parent), all = { ...store('dbFocus') };
  if (on) all[c.parent] = true;
  else delete all[c.parent];
  store('dbFocus', all);
  c.el.closest('.np')?.classList.toggle('np-focus', on);
  paint(c); // (a canvas fits the room it has now)
}

// The parts of a collection that scroll on their own (the body, where the view's height is bounded:
// focus mode, or a dashboard home with a max height).
const SCROLLERS = ['.cv-tabs', '.bd', '.vt-wrap', '.cv-body'];

// Where they were scrolled to, for this session, by the database, where it is shown and the view (the
// view tabs, by the database and where): a view drawn anew is put back there (see putBack in util.js),
// like a board's column after one of its cards was opened in its place (on a phone) and the board was
// gone back to, or a view picked again after another one. Not while one is being put back there, nor
// out of sight (not in the page yet, like a database's block being drawn): it would be at its start.
const scrolledTo = new Map();
const scrollKey = (c, sel, view = c.view) => `${c.parent} ${c.ctx} ${sel === '.cv-tabs' ? '' : view} ${sel}`;
function saveScroll(c, x = null) {
  for (const sel of SCROLLERS) {
    const el = x ? (x.matches(sel) ? x : null) : $(sel, c.el);
    if (el && !isSettling(el) && el.getClientRects().length) scrolledTo.set(scrollKey(c, sel), [el.scrollLeft, el.scrollTop]);
  }
}

function paint(c) {
  // (and while something is dragged on a canvas, or a table's column resized)
  if (editing(c.el) || c.canvas?.busy || c.resizing) { c.dirty = true; return; }
  c.dirty = false;
  const key = S.collectionKey(c.space, c.parent), col = S.getCollection(key), view = activeView(col, c);
  const items = S.childrenOf(c.space, c.parent);
  // the items the view's filters let through, and of those the ones the search finds (a canvas keeps
  // every item, the others dimmed: see dimCanvas); a new item whose title is typed on the view shows
  // until it is (see typeTitle)
  const shown = filtered(view, items, col.schema);
  let notes = view.type === 'canvas' ? items : found(c, shown, col.schema);
  if (c.keep && !notes.some(n => n.id === c.keep) && items.some(n => n.id === c.keep)) notes = items.filter(n => n.id === c.keep || notes.includes(n));
  const narrowed = searched(c) || shown !== items;
  // the search box keeps its focus and caret as the view is drawn again
  const q = $('.cv-q', c.el), typing = q && q === document.activeElement ? [q.selectionStart, q.selectionEnd] : null;
  // (a card in edit mode that isn't on the board anymore: gone, or another view shown)
  if (c.editCard && (view.type !== 'board' || !notes.some(n => n.id === c.editCard))) endEdit(c);
  // drawing again keeps where the board, the table and the view tabs were scrolled to (a card
  // dropped in a column further right would otherwise send the board back to its first column)
  if (c.view) saveScroll(c);
  // a canvas keeps the keys when it is drawn again
  const focused = !!$('.cvs', c.el)?.contains(document.activeElement);
  const was = c.view;
  c.view = view.id;
  // a view of a kind this version doesn't know (made by a newer one, on the web or another device)
  // shows the items as a list, so the database is still there
  const known = !!VIEWS[view.type];
  const drag = c.focused ? 'data-tauri-drag-region' : '';
  const bar = `<div class="cv-bar" ${drag}>
      <div class="cv-tabs" ${drag}>${(c.pin ? [view] : col.views).map(v => `<button class="cv-tab ${v === view ? 'on' : ''}" data-view="${v.id}">${icon(v.icon || VIEWS[v.type]?.[1] || 'table')}<span>${esc(v.name)}</span></button>`).join('')}
        ${c.pin ? '' : `<button class="cv-btn" data-cv="add-view" title="Add a view">${icon('plus')}</button>`}</div>
      <span class="spacer" ${drag}></span>
      <button class="cv-btn ${view.filters?.length ? 'on' : ''}" data-cv="filter" title="Filter the items by their properties">${icon('filter')}</button>
      ${c.searching ? `<label class="cv-search">${icon('search')}<input type="search" class="cv-q" placeholder="Search the items" spellcheck="false" value="${esc(c.q || '')}"><button class="cv-btn" data-cv="search-close" title="Close the search (Esc)">${icon('close')}</button></label>`
        : `<button class="cv-btn" data-cv="search" title="Search the items: their titles, properties and text">${icon('search')}</button>`}
      <button class="cv-btn" data-cv="focus-mode" title="${c.focused ? `Leave the focus mode (Esc${desktop ? ' or F11' : ''})` : `Focus mode: the view takes the whole window${desktop ? ' (F11)' : ''}`}">${icon(c.focused ? 'unfocus' : 'focus')}</button>
      ${c.ctx === 'page' && !c.focused ? `<button class="cv-btn" data-cv="focus" title="${focusedDb(c.parent) ? 'Show the title again' : 'Full screen: hide the icon and the title, so the views take the page'}">${icon(focusedDb(c.parent) ? 'shrink' : 'expand')}</button>` : ''}
      <button class="cv-btn" data-cv="view-menu" title="View options">${icon('more')}</button>
      <button class="btn-sm" data-cv="new">${icon('plus')}New</button>
    </div>${filtersHtml(col, view)}`;
  // A board drawn again keeps its scroller, only what is in it is new: Safari on iOS can take back a
  // position given to a scroller it has just made, so on a phone the board went back to its first
  // column (and the page up to what that column's height allows) each time it changed, like after a
  // new card's title was typed.
  const kept = known && view.type === 'board' && was === view.id ? $(':scope > .cv > .cv-body.cv-board > .bd', c.el) : null;
  if (kept) {
    const cv = $(':scope > .cv', c.el);
    cv.className = `cv cv-${c.ctx}`;
    $(':scope > .cv-filters', cv)?.remove();
    $(':scope > .cv-bar', cv).outerHTML = bar;
    for (const x of [...kept.parentElement.children]) if (x !== kept) x.remove();
  } else {
    c.el.innerHTML = `<div class="cv cv-${c.ctx}">${bar}<div class="cv-body cv-${known ? view.type : 'list'}"></div></div>`;
  }
  const body = $('.cv-body', c.el);
  if (!known) {
    body.innerHTML = `<div class="cv-empty">This view needs a newer version of the app: its items are shown as a list.</div><div class="cv-tree"></div>`;
    if (notes.length) host.mountTree($('.cv-tree', body), c.space, { parent: c.parent, open: c.open });
  } else if (view.type === 'list') {
    // (with a "New" at its end, like the table's: the item's title is typed in its row)
    body.innerHTML = `<div class="cv-tree"></div><button class="vt-new" data-cv="new-row">${icon('plus')}New</button>`;
    if (notes.length || c.ctx === 'panel') host.mountTree($('.cv-tree', body), c.space, { parent: c.parent, open: c.open, only: narrowed ? new Set(notes.map(n => n.id)) : null });
    else $('.cv-tree', body).innerHTML = `<div class="cv-empty">${items.length ? 'No items found' : 'No items yet'}</div>`;
  } else if (view.type === 'table') {
    body.innerHTML = tableHtml(col, view, notes);
  } else if (view.type === 'canvas') {
    mountCanvas(body, c, { key, view, items: notes, host, repaint: () => paint(c), focus: focused });
    dimCanvas(c, body, items, view, col.schema);
  } else if (view.type === 'gallery') {
    body.innerHTML = galleryHtml(view, notes);
    fillGallery(c, notes);
  } else {
    const html = boardHtml(col, view, notes, c.editCard), fresh = kept && document.createElement('template');
    if (fresh) fresh.innerHTML = html;
    const bd = fresh?.content.firstElementChild;
    if (bd?.matches('.bd')) {
      kept.className = bd.className;
      kept.replaceChildren(...bd.childNodes);
    } else {
      body.innerHTML = html;
    }
    if (view.stretch || PREVIEWS[view.preview]) fillSnippets(c, notes, !!PREVIEWS[view.preview]);
    if (view.stretch) showGaps(c);
  }
  // (a table, board or gallery the search or the filters left empty says so)
  if (narrowed && items.length && !notes.length && view.type !== 'list' && view.type !== 'canvas') body.insertAdjacentHTML('afterbegin', `<div class="cv-empty">${searched(c) ? 'No items found' : 'No items match the filters'}</div>`);
  for (const sel of SCROLLERS) {
    const x = $(sel, c.el);
    if (x && x !== kept && x !== kept?.parentElement) putBack(x, scrolledTo.get(scrollKey(c, sel)));
  }
  if (typing) {
    const box = $('.cv-q', c.el);
    box?.focus({ preventScroll: true });
    box?.setSelectionRange(...typing);
  }
  // the selection keeps the notes that are still shown (a canvas has a selection of its own)
  const here = new Set(!known || view.type === 'list' || view.type === 'canvas' ? [] : notes.map(n => n.id));
  c.sel = new Set([...(c.sel || [])].filter(id => here.has(id)));
  paintSelection(c);
}

// ---------- search ----------

// The search box of a view's bar (`c.q`, not kept): the items that have every word typed in their
// title, their properties' values or their text, accents and case aside. The texts are read as
// needed (`full` of host.preview), and the view is drawn again once they are.
const texts = new Map(); // id -> { stamp, text }
const reading = new Set();
const plain = s => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const wordsOf = c => plain(c.q || '').split(/\s+/).filter(Boolean);
const searched = c => !!(c.searching && wordsOf(c).length);

function found(c, notes, schema) {
  const words = searched(c) ? wordsOf(c) : [];
  if (!words.length) return notes;
  const wait = [];
  const out = notes.filter(n => {
    const meta = plain([n.title || '', ...schema.filter(p => p.type !== 'checkbox').flatMap(p => valueText(p, n.props?.[p.id]) ?? [])].join(' '));
    const rest = words.filter(w => !meta.includes(w));
    if (!rest.length) return true;
    if (n.kind === 'database') return false;
    const t = texts.get(n.id);
    if (t?.stamp !== S.textStamp(n.id)) { wait.push(n.id); return false; }
    return rest.every(w => t.text.includes(w));
  });
  readTexts(c, wait);
  return out;
}

function readTexts(c, ids) {
  ids = ids.filter(id => !reading.has(id));
  if (!ids.length) return;
  ids.forEach(id => reading.add(id));
  Promise.all(ids.map(id => host.preview(id).then(p => texts.set(id, { stamp: p.updated, text: plain(p.full || '') }), () => {})))
    .finally(() => {
      ids.forEach(id => reading.delete(id));
      if (searched(c) && c.el.isConnected) paint(c);
    });
}

// A canvas keeps its items where they are: the copies of the ones the search doesn't find or the
// filters leave out (and the canvas's own elements) are dimmed.
function dimCanvas(c, body, items, view, schema) {
  const shown = filtered(view, items, schema);
  if (!searched(c) && shown === items) return;
  const hits = new Set(found(c, shown, schema).map(n => n.id));
  body.querySelectorAll('.cvs-node').forEach(x => x.classList.toggle('cvs-miss', !hits.has(x.dataset.item)));
}

function openSearch(c) {
  c.searching = true;
  paint(c);
  $('.cv-q', c.el)?.focus();
}

function closeSearch(c) {
  c.searching = false;
  c.q = '';
  paint(c);
}

// ---------- filters ----------

// A view's filters (`filters`: [{ id, prop, op, value }], kept in the view, so on every device): the
// view shows the items that pass all of them, or any of them (`filterAny`). The title is filtered as
// the property 'title'. A filter without a value yet (or whose options are gone) doesn't count. Dates
// are compared with a day, or one said from today ('today', 'week-ago'…). They are shown as chips under
// the view's bar, each opening an editor (filterEditor) where its condition and value are changed.
const TITLE = { id: 'title', name: 'Name', type: 'title' };
const OPS = {
  text: [['has', 'contains'], ['not-has', 'does not contain'], ['is', 'is'], ['is-not', 'is not'], ['starts', 'starts with'], ['ends', 'ends with'], ['empty', 'is empty'], ['filled', 'is not empty']],
  number: [['eq', '='], ['ne', '≠'], ['gt', '>'], ['lt', '<'], ['ge', '≥'], ['le', '≤'], ['empty', 'is empty'], ['filled', 'is not empty']],
  select: [['is', 'is'], ['is-not', 'is not'], ['empty', 'is empty'], ['filled', 'is not empty']],
  multi: [['has', 'contains'], ['not-has', 'does not contain'], ['empty', 'is empty'], ['filled', 'is not empty']],
  date: [['is', 'is'], ['before', 'is before'], ['after', 'is after'], ['to', 'is on or before'], ['from', 'is on or after'], ['empty', 'is empty'], ['filled', 'is not empty']],
  checkbox: [['checked', 'is checked'], ['unchecked', 'is unchecked']],
  branch: [['has', 'contains'], ['not-has', 'does not contain'], ['is', 'is'], ['empty', 'is empty'], ['filled', 'is not empty']],
};
const opsOf = p => OPS[p.type === 'title' || p.type === 'url' ? 'text' : p.type] || OPS.text;
const NO_VALUE = new Set(['empty', 'filled', 'checked', 'unchecked']);
const RELATIVE = { today: 'Today', tomorrow: 'Tomorrow', yesterday: 'Yesterday', 'week-ago': 'One week ago', 'week-ahead': 'One week from now', 'month-ago': 'One month ago', 'month-ahead': 'One month from now' };
const SHIFTS = { tomorrow: [0, 1], yesterday: [0, -1], 'week-ago': [0, -7], 'week-ahead': [0, 7], 'month-ago': [-1, 0], 'month-ahead': [1, 0] };
const newId = () => crypto.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2);
const capital = s => s.charAt(0).toUpperCase() + s.slice(1);
const propIcon = p => (p.type === 'title' ? 'text' : TYPES[p.type]?.[1] || 'text');

// A date filter's day ("YYYY-MM-DD"), the relative ones counted from today.
function dayOf(value) {
  if (!RELATIVE[value]) return value;
  const d = new Date(), [months, days] = SHIFTS[value] || [0, 0];
  d.setMonth(d.getMonth() + months, d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const ruleProp = (schema, r) => (r.prop === 'title' ? TITLE : schema.find(p => p.id === r.prop) || null);
const optionIds = (p, value) => [].concat(value ?? []).filter(id => p.options?.some(o => o.id === id));

// Whether a filter counts: its property is there, its condition is one of its type's, and it has a value.
function ready(r, p) {
  if (!p || !opsOf(p).some(([op]) => op === r.op)) return false;
  if (NO_VALUE.has(r.op)) return true;
  if (hasOptions(p)) return optionIds(p, r.value).length > 0;
  if (p.type === 'number') return r.value !== '' && r.value != null && Number.isFinite(Number(r.value));
  if (p.type === 'date') return !!RELATIVE[r.value] || /^\d{4}-\d{2}-\d{2}$/.test(r.value || '');
  return !!String(r.value ?? '').trim();
}

// The filters of a view that count, with their properties.
const rulesOf = (view, schema) => (view.filters || []).map(r => [r, ruleProp(schema, r)]).filter(([r, p]) => ready(r, p));

function passes(r, p, n) {
  const v = p.type === 'title' ? n.title : n.props?.[p.id];
  const empty = v == null || v === '' || (Array.isArray(v) && !v.length);
  switch (r.op) {
    case 'empty': return empty;
    case 'filled': return !empty;
    case 'checked': return !!v;
    case 'unchecked': return !v;
  }
  if (p.type === 'select') return optionIds(p, r.value).includes(v) === (r.op === 'is');
  if (p.type === 'multi') return [].concat(v ?? []).some(x => optionIds(p, r.value).includes(x)) === (r.op === 'has');
  if (p.type === 'number') {
    if (empty) return r.op === 'ne';
    const a = Number(v), b = Number(r.value);
    return { eq: a === b, ne: a !== b, gt: a > b, lt: a < b, ge: a >= b, le: a <= b }[r.op] ?? true;
  }
  if (p.type === 'date') {
    if (empty) return false;
    const a = String(v).slice(0, 10), d = dayOf(r.value);
    return { is: a === d, before: a < d, after: a > d, to: a <= d, from: a >= d }[r.op] ?? true;
  }
  // text, URLs, titles and branches (by name), accents and case aside
  const s = plain(p.type === 'branch' ? v?.name ?? '' : v ?? '').trim(), q = plain(r.value).trim();
  return { has: s.includes(q), 'not-has': !s.includes(q), is: s === q, 'is-not': s !== q, starts: s.startsWith(q), ends: s.endsWith(q) }[r.op] ?? true;
}

// The notes a view's filters let through (the same list when it has none that count).
function filtered(view, notes, schema) {
  const rules = rulesOf(view, schema);
  if (!rules.length) return notes;
  return notes.filter(n => (view.filterAny ? rules.some(([r, p]) => passes(r, p, n)) : rules.every(([r, p]) => passes(r, p, n))));
}

// The values a new item made in a filtered view gets, so it stays in it, like in Notion: the ones the
// filters that name a value ask for (with any of them enough, the first one).
function filterValues(view, schema) {
  const out = {};
  for (const [r, p] of rulesOf(view, schema)) {
    if (p.type === 'title' || p.id in out) continue;
    let v = null;
    if (p.type === 'select' && r.op === 'is') v = optionIds(p, r.value)[0];
    else if (p.type === 'multi' && r.op === 'has') v = optionIds(p, r.value);
    else if (p.type === 'checkbox' && r.op === 'checked') v = true;
    else if ((p.type === 'text' || p.type === 'url') && ['is', 'has', 'starts', 'ends'].includes(r.op)) v = String(r.value).trim();
    else if (p.type === 'number' && ['eq', 'ge', 'le'].includes(r.op)) v = Number(r.value);
    else if (p.type === 'date' && ['is', 'to', 'from'].includes(r.op)) v = dayOf(r.value);
    if (v == null) continue;
    out[p.id] = v;
    if (view.filterAny) break;
  }
  return out;
}

const newValues = c => {
  const col = S.getCollection(S.collectionKey(c.space, c.parent));
  return filterValues(activeView(col, c), col.schema);
};

// What a filter's chip says: "Status: Done", "Name: contains roru", "Due: is before Today"…
function ruleLabel(r, p) {
  if (!ready(r, p)) return p.name;
  const op = opsOf(p).find(([o]) => o === r.op)[1];
  if (NO_VALUE.has(r.op)) return `${p.name}: ${op}`;
  const value = hasOptions(p) ? optionIds(p, r.value).map(id => p.options.find(o => o.id === id).name).join(', ')
    : p.type === 'date' ? RELATIVE[r.value] || dateFmt.format(new Date(r.value + 'T00:00'))
    : String(r.value).trim();
  return `${p.name}: ${p.type === 'select' && r.op === 'is' ? '' : `${op} `}${value}`;
}

// The row of chips under a view's bar, one per filter (the ones that count highlighted), with the
// choice between all and any of them, and a button to add one.
function filtersHtml(col, view) {
  const list = (view.filters || []).map(r => [r, ruleProp(col.schema, r)]).filter(([, p]) => p);
  if (!list.length) return '';
  return `<div class="cv-filters">
      ${list.length > 1 ? `<button class="cv-fchip cv-fmode" data-cv="filter-mode" title="Whether the items shown pass all the filters or any of them">${view.filterAny ? 'Any of' : 'All of'}${icon('down')}</button>` : ''}
      ${list.map(([r, p]) => `<button class="cv-fchip ${ready(r, p) ? 'on' : ''}" data-cv="filter-rule" data-rule="${esc(r.id)}" title="${ready(r, p) ? 'Change or remove the filter' : 'Give the filter a value: until then it shows every item'}">${icon(propIcon(p))}<span>${esc(ruleLabel(r, p))}</span>${icon('down')}</button>`).join('')}
      <button class="cv-fadd" data-cv="filter-add">${icon('plus')}Add filter</button>
    </div>`;
}

// The menu of the bar's filter button: a filter by a property (then its editor opens), or none.
function filterMenu(c, x, y) {
  const key = S.collectionKey(c.space, c.parent), col = S.getCollection(key), view = activeView(col, c);
  host.showMenu(x, y, [
    { label: 'Filter by', disabled: true, run: () => {} },
    ...[TITLE, ...col.schema].map(p => ({ label: p.name, run: () => addFilter(c, key, view.id, p) })),
    ...(view.filters?.length ? ['-', { label: 'Remove all filters', danger: true, run: () => S.updateView(key, view.id, { filters: null, filterAny: null }) }] : []),
  ]);
}

function addFilter(c, key, viewId, p) {
  const view = S.getCollection(key).views.find(v => v.id === viewId);
  if (!view) return;
  const r = { id: newId(), prop: p.id, op: opsOf(p)[0][0], value: hasOptions(p) ? [] : '' };
  S.updateView(key, viewId, { filters: [...(view.filters || []), r] });
  const chipEl = c.el.querySelector(`.cv-fchip[data-rule="${CSS.escape(r.id)}"]`);
  if (chipEl) filterEditor(chipEl, key, viewId, r.id);
}

function removeFilter(key, viewId, ruleId) {
  const view = S.getCollection(key).views.find(v => v.id === viewId);
  const rest = (view?.filters || []).filter(r => r.id !== ruleId);
  S.updateView(key, viewId, rest.length ? { filters: rest } : { filters: null, filterAny: null });
}

// (a press on the chip whose editor is open closes it, and doesn't open it again)
let closedRule = null;

// The editor of a filter, below its chip: its property, its condition and its value (options checked
// in a list, a day or one counted from today, or what is typed, applied as it is typed), and a button
// that removes it. The view follows each change; it closes on Escape, Enter or a click elsewhere.
function filterEditor(anchor, key, viewId, ruleId) {
  closePicker();
  const el = document.createElement('div');
  el.className = 'opt-pop flt-pop';
  document.body.append(el);
  const viewOf = () => S.getCollection(key).views.find(v => v.id === viewId);
  const ruleOf = () => viewOf()?.filters?.find(r => r.id === ruleId);
  const propNow = () => { const r = ruleOf(); return r ? ruleProp(S.getCollection(key).schema, r) : null; };
  const save = changes => {
    const v = viewOf();
    if (v?.filters?.some(r => r.id === ruleId)) S.updateView(key, viewId, { filters: v.filters.map(r => (r.id === ruleId ? { ...r, ...changes } : r)) });
  };
  // what is typed is applied a moment after the typing stops (or as the editor closes)
  let timer = 0, typed = null;
  const flush = () => {
    clearTimeout(timer);
    if (typed != null) save({ value: typed });
    typed = null;
  };

  const draw = () => {
    const r = ruleOf(), p = propNow();
    if (!r || !p) return closePicker();
    const needs = !NO_VALUE.has(r.op);
    let value = '';
    if (needs && hasOptions(p)) {
      const ids = optionIds(p, r.value);
      value = `<div class="opt-list">${p.options.map(o => `<div class="opt-item ${ids.includes(o.id) ? 'on' : ''}" data-opt="${esc(o.id)}">${chip(o)}<span class="spacer"></span>${ids.includes(o.id) ? icon('check') : ''}</div>`).join('') || '<div class="opt-hint">The property has no options yet</div>'}</div>`;
    } else if (needs && p.type === 'date') {
      const rel = RELATIVE[r.value] ? r.value : '';
      value = `<div class="flt-row"><select class="flt-sel flt-rel">${[['', 'Exact date'], ...Object.entries(RELATIVE)].map(([k, name]) => `<option value="${k}" ${k === rel ? 'selected' : ''}>${name}</option>`).join('')}</select>
        ${rel ? '' : `<input type="date" class="opt-q flt-in" value="${esc(r.value || '')}">`}</div>`;
    } else if (needs) {
      value = `<input class="opt-q flt-in" ${p.type === 'number' ? 'type="number" placeholder="A number"' : 'placeholder="Type a value"'} spellcheck="false" value="${esc(r.value ?? '')}">`;
    }
    el.innerHTML = `<div class="flt-head">${icon(propIcon(p))}<b>${esc(p.name)}</b>
        <select class="flt-sel flt-op">${opsOf(p).map(([o, name]) => `<option value="${o}" ${o === r.op ? 'selected' : ''}>${esc(capital(name))}</option>`).join('')}</select>
        <span class="spacer"></span><button class="opt-more flt-del" title="Remove the filter">${icon('trash')}</button></div>${value}`;
    const input = $('.flt-in', el);
    if (input && input.type !== 'date') {
      input.focus();
      // (the caret at the end; a number's box has no caret to place)
      if (input.type === 'text') input.setSelectionRange(input.value.length, input.value.length);
    }
  };

  el.addEventListener('change', e => {
    if (e.target.matches('.flt-op')) { flush(); save({ op: e.target.value }); draw(); }
    else if (e.target.matches('.flt-rel')) { save({ value: e.target.value }); draw(); }
    else if (e.target.matches('.flt-in[type="date"]')) save({ value: e.target.value });
  });
  el.addEventListener('input', e => {
    if (!e.target.matches('.flt-in') || e.target.type === 'date') return;
    typed = e.target.value;
    clearTimeout(timer);
    timer = setTimeout(flush, 250);
  });
  el.addEventListener('keydown', e => {
    if (e.key === 'Escape' || (e.key === 'Enter' && e.target.matches('.flt-in'))) {
      e.preventDefault();
      e.stopPropagation();
      closePicker();
    }
  });
  el.addEventListener('mousedown', e => {
    if (e.target.closest('select, input')) return;
    e.preventDefault(); // (keeps typing in the value)
    if (e.target.closest('.flt-del')) {
      closePicker();
      return removeFilter(key, viewId, ruleId);
    }
    const it = e.target.closest('.opt-item[data-opt]'), r = ruleOf(), p = propNow();
    if (!it || !r || !p) return;
    const ids = optionIds(p, r.value), id = it.dataset.opt;
    save({ value: ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id] });
    draw();
  });

  const outside = e => {
    if (el.contains(e.target) || e.target.closest('#menu, .modal-back')) return;
    if (e.target.closest(`.cv-fchip[data-rule="${CSS.escape(ruleId)}"]`)) closedRule = { id: ruleId, at: Date.now() };
    closePicker();
  };
  addEventListener('mousedown', outside, true);
  picker = { el, outside, done: flush };
  draw();
  const a = anchor.getBoundingClientRect();
  el.style.left = Math.max(6, Math.min(a.left, innerWidth - el.offsetWidth - 6)) + 'px';
  el.style.top = (a.bottom + 4 + 300 < innerHeight ? a.bottom + 4 : Math.max(6, a.top - 4 - 300)) + 'px';
}

// ---------- selection ----------

// Table rows, board cards and gallery tiles can be selected (a box drawn from an empty spot,
// Shift+click, the row's check); the context menu, Delete and dragging then act on all of them.
const ITEM = 'tr[data-note], .bd-card, .gl-tile', CARD = '.bd-card, .gl-tile';
const itemsOf = c => c.el.querySelectorAll(ITEM);

function paintSelection(c) {
  for (const it of itemsOf(c)) it.classList.toggle('selected', c.sel.has(it.dataset.note));
  const all = c.el.querySelector('[data-cv="select-all"]');
  const rows = c.el.querySelectorAll('tr[data-note]');
  all?.classList.toggle('on', !!rows.length && [...rows].every(r => c.sel.has(r.dataset.note)));
  c.el.querySelector('.cv')?.classList.toggle('has-sel', c.sel.size > 0);
}

function select(c, ids, { add = false } = {}) {
  c.sel = new Set([...(add ? c.sel : []), ...ids]);
  paintSelection(c);
}

function toggle(c, id) {
  if (c.sel.has(id)) c.sel.delete(id);
  else c.sel.add(id);
  paintSelection(c);
}

// The selected notes in the order they are shown.
const selection = c => [...itemsOf(c)].map(it => it.dataset.note).filter(id => c.sel.has(id));

// Draws a selection box from an empty spot of a table, a board or a gallery; with Shift or Ctrl it adds to
// the selection. A click without a drag clears it.
function boxSelect(c, e) {
  const body = e.target.closest('.cv-body');
  if (e.button !== 0 || !body?.matches('.cv-table, .cv-board, .cv-gallery')) return;
  if (e.target.closest('.bd-card, .gl-tile, td:not(.vt-fill), th, button, input, textarea, .bd-head, .bd-pin-row, a')) return;
  // (the drag keeps the focus where it is: a title being typed there ends, like with any click
  // elsewhere, so a new item left empty goes and one with a title stays)
  if (editing(c.el)) document.activeElement.blur();
  e.preventDefault();
  const add = e.shiftKey || e.ctrlKey || e.metaKey, base = add ? [...c.sel] : [];
  const x0 = e.clientX, y0 = e.clientY;
  const box = document.createElement('div');
  box.className = 'sel-box';
  let moved = false;
  const move = ev => {
    if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
    if (!moved) document.body.append(box);
    moved = true;
    const l = Math.min(x0, ev.clientX), t = Math.min(y0, ev.clientY), r = Math.max(x0, ev.clientX), b = Math.max(y0, ev.clientY);
    Object.assign(box.style, { left: l + 'px', top: t + 'px', width: r - l + 'px', height: b - t + 'px' });
    const hit = [...itemsOf(c)].filter(it => {
      const rr = it.getBoundingClientRect();
      return rr.left < r && rr.right > l && rr.top < b && rr.bottom > t;
    }).map(it => it.dataset.note);
    select(c, [...base, ...hit]);
  };
  const up = () => {
    removeEventListener('mousemove', move);
    removeEventListener('mouseup', up);
    box.remove();
    if (!moved && !add) select(c, []);
  };
  addEventListener('mousemove', move);
  addEventListener('mouseup', up);
}

// The context menu of several notes: set a property on all of them, open or delete them.
function bulkMenu(c, x, y) {
  const ids = selection(c), key = S.collectionKey(c.space, c.parent), col = S.getCollection(key);
  host.showMenu(x, y, [
    { label: `${ids.length} notes selected`, disabled: true, run: () => {} },
    '-',
    ...col.schema.map(p => p.type === 'checkbox' ? { label: `Set ${p.name}`, items: () => checkItems(ids, p) } : { label: `Set ${p.name}…`, run: () => bulkEdit(ids, key, p, x, y) }),
    ...(col.schema.length ? ['-'] : []),
    { label: `Open ${ids.length} notes in tabs`, run: () => ids.forEach(id => c.open(id, { ctrlKey: true }, 'table')) },
    { label: 'Clear the selection', run: () => select(c, []) },
    '-',
    ...host.moveToTopItems(ids),
    { label: `Delete ${ids.length} notes…`, danger: true, run: () => host.deleteNotes(ids) },
  ]);
}

const checkItems = (ids, p) => [
  { label: 'Check all', run: () => setAll(ids, p.id, () => true) },
  { label: 'Uncheck all', run: () => setAll(ids, p.id, () => null) },
];

// One value of a property for several notes: the pickers of options and branches take them all,
// checkboxes are checked or unchecked, the other types ask for the value.
function bulkEdit(ids, key, p, x, y) {
  const at = { getBoundingClientRect: () => ({ left: x, right: x, top: y, bottom: y }) };
  if (hasOptions(p)) return optionPicker(at, key, p.id, ids);
  if (p.type === 'branch') return branchPicker(at, p.id, ids);
  if (p.type === 'checkbox') return host.showMenu(x, y, checkItems(ids, p));
  const hint = { date: 'YYYY-MM-DD', number: 'A number', url: 'https://…' }[p.type] || '';
  host.modal({ title: `Set ${p.name}`, message: `For ${ids.length} notes. Leave it empty to clear it.`, input: '', placeholder: hint, allowEmpty: true, ok: 'Set' }).then(r => {
    if (!r) return;
    let v = r.value;
    if (p.type === 'number') v = v === '' || !Number.isFinite(Number(v)) ? null : Number(v);
    if (p.type === 'date' && v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) return host.toast('Dates are written as YYYY-MM-DD', 'error');
    setAll(ids, p.id, () => v);
  });
}

// ---------- table ----------

// Sort keys: empty values go last whatever the direction.
function sortKey(p, v) {
  if (v == null) return null;
  if (p.type === 'select') return p.options.findIndex(o => o.id === v);
  if (p.type === 'multi') return p.options.findIndex(o => o.id === [].concat(v)[0]);
  if (p.type === 'number') return v;
  if (p.type === 'checkbox') return v ? 1 : 0;
  if (p.type === 'branch') return v.name.toLowerCase();
  return String(v).toLowerCase();
}

function sorted(notes, view, schema) {
  const s = view.sort;
  if (!s) return notes;
  const p = schema.find(x => x.id === s.prop);
  if (s.prop !== 'title' && !p) return notes;
  const k = n => (s.prop === 'title' ? (n.title || '').toLowerCase() || null : sortKey(p, n.props?.[p.id]));
  return [...notes].sort((a, b) => {
    const x = k(a), y = k(b);
    if (x == null || y == null) return (x == null) - (y == null);
    return (x < y ? -1 : x > y ? 1 : 0) * s.dir;
  });
}

const sortMark = (view, id) => (view.sort?.prop === id ? icon(view.sort.dir > 0 ? 'up' : 'down', 'vt-sort') : '');

// The columns' widths: the view's (`widths`, dragged by the right edge of a column's header), else
// their kind's. The table lays its columns out at those widths (`table-layout: fixed`), what doesn't
// fit in a cell cut short; a last column takes the room left.
const MIN_TITLE = 120, MIN_COL = 60;
const colWidth = (view, p) => view.widths?.[p.id] ?? (p.type === 'title' ? 300 : p.type === 'checkbox' ? 100 : 170);

function tableHtml(col, view, notes) {
  const props = col.schema.filter(p => !view.hidden?.includes(p.id));
  const grip = id => `<span class="vt-rs" data-rs="${esc(id)}" title="Drag to resize the column (double-click: its usual width)"></span>`;
  const cols = [TITLE, ...props].map(p => `<col data-col="${esc(p.id)}" style="width:${colWidth(view, p)}px">`).join('') + '<col style="width:40px"><col>';
  const head = `<tr><th class="vt-title" data-head="title"><button class="vt-check" data-cv="select-all" title="Select all">${icon('check')}</button>${icon('text')}<span>Name</span>${sortMark(view, 'title')}${grip('title')}</th>`
    + props.map(p => `<th class="pt-${p.type}" data-head="${p.id}">${icon(TYPES[p.type][1])}<span>${esc(p.name)}</span>${sortMark(view, p.id)}${grip(p.id)}</th>`).join('')
    + `<th class="vt-addcol" data-cv="add-prop" title="Add a property">${icon('plus')}</th><th class="vt-end"></th></tr>`;
  const row = n => `<tr data-note="${n.id}">
      <td class="vt-title"><div class="vt-tcell"><button class="vt-check" data-cv="select" title="Select (Shift+click a row)">${icon('check')}</button>${icon(itemIcon(n))}<span class="vt-tt ${n.title ? '' : 'untitled'}" data-cv="edit-title">${esc(n.title || 'Untitled')}</span>
        <button class="vt-open" data-cv="open">Open</button></div></td>
      ${props.map(p => `<td class="vt-cell pt-${p.type}" data-prop="${p.id}">${valueHtml(p, n.props?.[p.id])}</td>`).join('')}<td class="vt-fill"></td><td class="vt-fill"></td></tr>`;
  return `<div class="vt-wrap"><table class="vt"><colgroup>${cols}</colgroup><thead>${head}</thead><tbody>${notes.length ? sorted(notes, view, col.schema).map(row).join('') : ''}</tbody></table>
    <button class="vt-new" data-cv="new-row">${icon('plus')}New</button></div>`;
}

// ---------- board ----------

// A stretched board's post-its leave room at the end of their last row: a "New" fills it (like the
// column's: a click adds an item there, its title typed on it; a right-click offers a database). It
// shows where there is room, so it is placed again when the board's size changes.
function showGaps(c) {
  c.gapsRo?.disconnect();
  const bd = c.el.querySelector('.bd-stretch');
  if (!bd) return;
  const place = () => {
    for (const cards of bd.querySelectorAll('.bd-cards')) {
      const gap = cards.querySelector('.bd-gap'), style = getComputedStyle(cards);
      if (!gap) continue;
      const cols = style.display === 'grid' ? style.gridTemplateColumns.split(' ').length : 0;
      const n = cards.querySelectorAll('.bd-card').length;
      gap.hidden = !cols || (n > 0 && n % cols === 0);
    }
  };
  place();
  c.gapsRo = new ResizeObserver(() => { if (bd.isConnected) place(); });
  for (const col of bd.querySelectorAll('.bd-col')) c.gapsRo.observe(col);
}

// The start of the items' text, shown on the post-its of a stretched board and on the cards of a
// board with a content preview (as each page is read). With a preview (`cover`), the picture a
// page's text starts with shows too (`lead`, not a picture further down): the CSS puts it by the
// preview's size, as a thumbnail beside the title (small), a banner over the card (large) or the
// upper part of a post-it.
const snippets = new Map(); // id -> { updated, cover, lead, text }
function fillSnippets(c, notes, cover) {
  for (const n of notes) {
    if (n.kind === 'database') continue;
    const put = p => {
      const card = c.el.querySelector(`.bd-card[data-note="${CSS.escape(n.id)}"]`);
      const el = card?.querySelector('.bd-sx');
      if (el) el.textContent = p?.text || '';
      if (!cover || !card || !p?.cover || !p.lead || card.querySelector('.bd-cv')) return;
      const img = Object.assign(document.createElement('img'), { className: 'bd-cv', alt: '', loading: 'lazy', draggable: false });
      img.onerror = () => img.remove();
      const url = S.fileUrl(p.cover);
      if (url?.then) url.then(u => { if (u) img.src = u; else img.remove(); });
      else img.src = url;
      card.prepend(img);
    };
    const hit = snippets.get(n.id);
    if (hit?.updated === S.textStamp(n.id)) put(hit);
    else host.preview(n.id).then(p => { snippets.set(n.id, p); put(p); }, () => {});
  }
}

// The pencil of a card: its title is edited right there (Enter or leaving it saves, Escape doesn't,
// Shift+Enter breaks the line).
// With `done(how, text)` ('enter', 'escape' or 'blur'), that decides instead (see typeTitle).
function renameCard(card, id, done = null) {
  const t = card?.querySelector('.bd-ct, .gl-ct');
  if (!t) return;
  const input = Object.assign(document.createElement('textarea'), { className: 'bd-ct-edit', value: S.getNote(id)?.title || '', rows: 1, placeholder: 'Untitled' });
  t.replaceWith(input);
  card.draggable = false;
  card.classList.add('renaming');
  const fit = () => { input.style.height = 'auto'; input.style.height = input.scrollHeight + 'px'; };
  let finished = false;
  const finish = how => {
    if (finished) return;
    finished = true;
    const v = input.value.trim();
    // (the board and the page stay where they are as the keyboard goes, unless the next card's title
    // is typed: its focus lets them go)
    const back = holdScroll(card);
    input.blur(); // (repaints wait while it has the focus)
    back();
    if (done) done(how, v);
    else if (how !== 'escape' && v !== (S.getNote(id)?.title || '')) S.renameNote(id, v);
    else repaintViews();
  };
  input.addEventListener('input', fit);
  input.addEventListener('keydown', e => {
    e.stopPropagation();
    // (Shift+Enter breaks the line instead: the textarea takes it)
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); finish('enter'); }
    else if (e.key === 'Escape') { e.preventDefault(); finish('escape'); }
  });
  // (not when the window loses the focus: the typing goes on when it comes back)
  input.addEventListener('blur', () => { if (document.hasFocus()) finish('blur'); });
  // clicks in it stay in it (they don't open the note)
  for (const ev of ['click', 'mousedown', 'pointerdown']) input.addEventListener(ev, e => e.stopPropagation());
  fit();
  input.focus();
  input.select();
}

// ---------- a board's card in edit mode ----------

// The pencil of a board's card puts it in edit mode (`c.editCard`): its title is typed at once, and
// every property the view shows is a field, the empty ones too, a click on one edits it there (like
// in an item's page). A click elsewhere, Escape, or Enter or Escape in the title leaves it, and the
// card shows only the properties that have a value again: the empty fields left as they were go.
const cardOf = (c, id) => c.el.querySelector(`.bd-card[data-note="${CSS.escape(id)}"]`);

function editCard(c, id) {
  // (what is being typed elsewhere in the view is saved first)
  const a = document.activeElement;
  if (a && c.el.contains(a) && a.matches('input, textarea')) a.blur();
  if (c.editCard && c.editCard !== id) leaveEdit(c);
  if (c.editCard !== id) {
    c.editCard = id;
    // (from the menus and pickers it opens, the card stays in edit mode)
    c.editOut = e => {
      if (!c.el.isConnected) return endEdit(c);
      if (cardOf(c, id)?.contains(e.target) || e.target.closest?.('.opt-pop, #menu, #modal-root')) return;
      leaveEdit(c);
    };
    addEventListener('pointerdown', c.editOut, true);
    paintCard(c, id);
  }
  editPart(c, id, 'title');
}

// Edits the title (`part` 'title') or a property of the card in edit mode. What was being typed on it
// is saved first, which draws the card again (still in edit mode), so the part is looked up after it.
function editPart(c, id, part) {
  const a = document.activeElement;
  if (a && c.el.contains(a) && a.matches('input, textarea')) a.blur();
  const card = cardOf(c, id);
  if (!card || c.editCard !== id) return;
  if (part === 'title') {
    return renameCard(card, id, (how, text) => {
      // Enter and Escape leave the edit mode; the focus going to a field, or elsewhere, doesn't by itself
      if (how !== 'blur') endEdit(c);
      if (how !== 'escape' && text !== (S.getNote(id)?.title || '')) S.renameNote(id, text);
      else paintCard(c, id);
    });
  }
  const p = propOf(S.collectionKey(c.space, c.parent), part), field = card.querySelector(`.bd-field[data-prop="${CSS.escape(part)}"] .bd-fv`);
  if (p && field) editValue(field, id, p);
}

// Leaves the edit mode: a value being typed is saved (its views drawn again), else the card alone is
// drawn again, so the click that left it still does what it does on the rest of the board.
function leaveEdit(c) {
  const id = c.editCard;
  if (!id) return;
  endEdit(c);
  const a = document.activeElement;
  if (a && cardOf(c, id)?.contains(a) && a.matches('input, textarea')) a.blur();
  else paintCard(c, id);
}

function endEdit(c) {
  removeEventListener('pointerdown', c.editOut, true);
  c.editCard = c.editOut = null;
}

// Draws one card of a board again (in edit mode or not), the rest of it as it is.
function paintCard(c, id) {
  const el = cardOf(c, id), n = S.getNote(id);
  const col = S.getCollection(S.collectionKey(c.space, c.parent)), view = activeView(col, c), g = groupProp(col, view);
  if (!el || !n || !g || view.type !== 'board' || c.dirty || editing(c.el)) return paint(c);
  el.outerHTML = cardHtml(n, shownOf(col, view, g), view, c.editCard === id);
  if (view.stretch || PREVIEWS[view.preview]) fillSnippets(c, [n], !!PREVIEWS[view.preview]);
  paintSelection(c);
}

// ---------- gallery ----------

// A gallery shows the items as tiles in a grid, each with the first picture of its page (else its
// icon on a color of its own) over its title, and a tile to add an item after the last one. `size`
// of the view ('small', 'medium', the default, or 'large') is how big the tiles are: squares the
// pictures are cropped to, or with `aspect` each picture's shape, in rows of one height that fill
// the width, like a photo library.
const SIZES = { small: 'Small', medium: 'Medium', large: 'Large' };
const sizeOf = view => (SIZES[view.size] ? view.size : 'medium');
const hueOf = text => [...(text || 'x')].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 360, 7);
const ratios = new Map(); // a picture -> its width / height, known once it has loaded
const ratioOf = id => ratios.get(snippets.get(id)?.cover) || 1;

function galleryHtml(view, notes) {
  const tile = n => `<div class="gl-tile" data-note="${n.id}" draggable="true" style="--h: ${hueOf(n.title || n.id)}; --ar: ${ratioOf(n.id)}">
      <div class="gl-pic">${icon(itemIcon(n), 'gl-ic')}</div>
      <div class="gl-ct ${n.title ? '' : 'untitled'}">${esc(n.title || 'Untitled')}</div>
      <button class="cv-btn bd-edit" data-cv="rename-card" title="Rename">${icon('pencil')}</button></div>`;
  // (the last thing in the rows of 'aspect' takes the room left in the last one, so its tiles keep their size)
  return `<div class="gl gl-${sizeOf(view)} ${view.aspect ? 'gl-aspect' : ''}">${notes.map(tile).join('')}
    <div class="gl-new"><div class="gl-pic">
      <button data-cv="new-tile" title="Add an item (right-click: a database; or paste or drop pictures here)">${icon('plus')}<span>New</span></button>
      <button data-cv="paste-tile" title="Add an item from the clipboard: a picture, a link or a text">${icon('paste')}<span>Paste</span></button></div></div><i class="gl-fill"></i></div>`;
}

// The tiles' pictures, as each page is read; a picture's shape is known when it has loaded.
function fillGallery(c, notes) {
  for (const n of notes) {
    if (n.kind === 'database') continue;
    const put = p => {
      const tile = c.el.querySelector(`.gl-tile[data-note="${CSS.escape(n.id)}"]`), pic = tile?.querySelector('.gl-pic');
      if (!pic || !p?.cover || pic.querySelector('img')) return;
      const img = Object.assign(document.createElement('img'), { alt: '', loading: 'lazy', draggable: false });
      img.onerror = () => img.remove();
      img.onload = () => {
        if (!img.naturalWidth || !img.naturalHeight) return;
        // (very wide or very tall pictures are cropped, or a row would be a sliver or a tower)
        const ar = Math.min(2.5, Math.max(0.5, img.naturalWidth / img.naturalHeight));
        ratios.set(p.cover, ar);
        tile.style.setProperty('--ar', ar);
        pic.classList.add('has-img');
      };
      const url = S.fileUrl(p.cover);
      if (url?.then) url.then(u => { if (u) img.src = u; else img.remove(); });
      else img.src = url;
      pic.append(img);
      // (the item has more pictures in its text: how many, small in a corner)
      if (p.images > 1) pic.insertAdjacentHTML('beforeend', `<span class="gl-more" title="${p.images} images in the page">+${p.images - 1}</span>`);
    };
    const hit = snippets.get(n.id);
    if (hit?.updated === S.textStamp(n.id)) put(hit);
    else host.preview(n.id).then(p => { snippets.set(n.id, p); put(p); }, () => {});
  }
}

// How much of the items' content a board's cards show (`preview` of the view; none by default): the
// start of their text, and the picture it starts with (see fillSnippets).
const PREVIEWS = { small: 'Small', large: 'Large' };

const groupProp = (col, view) => col.schema.find(p => p.id === view.groupBy && p.type === 'select') || col.schema.find(p => p.type === 'select') || null;

// The properties a board's cards show: the view's, but the one of the columns.
const shownOf = (col, view, g) => col.schema.filter(p => p.id !== g.id && !view.hidden?.includes(p.id));

// A card shows the properties that have a value; in edit mode (`edit`, see editCard) every one the
// view shows, the empty ones too, each a field with its name, ready to be filled.
function cardHtml(n, shown, view, edit = false) {
  const props = edit
    ? (shown.length ? `<div class="bd-fields">${shown.map(p => `<div class="bd-field" data-prop="${p.id}">
        <span class="bd-fn" title="${esc(p.name)}">${icon(TYPES[p.type][1])}<span>${esc(p.name)}</span></span>
        <div class="bd-fv pt-${p.type}">${valueHtml(p, n.props?.[p.id]) || '<span class="pp-empty">Empty</span>'}</div></div>`).join('')}</div>` : '')
    : shown.map(p => {
      const v = n.props?.[p.id];
      if (v == null || (p.type === 'checkbox' && !v)) return '';
      return `<div class="bd-prop pt-${p.type}">${p.type === 'checkbox' ? `${valueHtml(p, v)}<span>${esc(p.name)}</span>` : valueHtml(p, v)}</div>`;
    }).join('');
  return `<div class="bd-card ${edit ? 'bd-editing' : ''}" data-note="${n.id}" draggable="${!edit}"><div class="bd-ct ${n.title ? '' : 'untitled'}">${n.icon || n.kind === 'database' ? icon(itemIcon(n), 'bd-ic') : ''}${esc(n.title || 'Untitled')}</div>${props}
      ${(view.stretch || view.preview) && n.kind !== 'database' ? '<div class="bd-sx"></div>' : ''}<button class="cv-btn bd-edit" data-cv="rename-card" title="Edit">${icon('pencil')}</button></div>`;
}

// `editId`: the card in edit mode, if any.
function boardHtml(col, view, notes, editId = null) {
  const g = groupProp(col, view);
  if (!g) {
    return `<div class="cv-empty bd-empty"><p>A board shows the notes in columns, one for each option of a select property like Status.</p>
      <button class="btn-sm" data-cv="add-status">${icon('plus')}Add a Status property</button></div>`;
  }
  const shown = shownOf(col, view, g);
  const known = new Set(g.options.map(o => o.id));
  const cardsOf = optId => notes.filter(n => (optId ? n.props?.[g.id] === optId : !known.has(n.props?.[g.id])));
  const card = n => cardHtml(n, shown, view, n.id === editId);
  const label = o => (o ? chip(o) : `<span class="opt c-none">No ${esc(g.name)}</span>`);
  const column = (o, cards) => `<div class="bd-col" data-group="${o?.id || ''}">
      <div class="bd-head" ${o ? 'draggable="true" title="Drag to move the column"' : ''}>${label(o)}<span class="bd-n">${cards.length}</span>
        <button class="cv-btn bd-more" data-cv="group-menu" title="Group options">${icon('more')}</button>
        <button class="cv-btn bd-top" data-cv="new-top" title="Add a card at the top">${icon('plus')}</button></div>
      <div class="bd-cards">${cards.map(card).join('')}${view.stretch ? `<button class="bd-gap" data-cv="new-in" title="Add an item (right-click: a database)" hidden>${icon('plus')}<span>New</span></button>` : ''}</div>
      <button class="bd-new" data-cv="new-in">${icon('plus')}New</button></div>`;
  // Pinned groups leave the columns for a list on the right, like in Notion
  const pinned = new Set(view.pinned || []);
  const groups = [...(cardsOf(null).length ? [null] : []), ...g.options];
  const pins = groups.filter(o => pinned.has(o?.id ?? ''));
  // (stretched: the columns share the width, and a wide one shows its cards as post-its, side by side)
  // (a content preview's text shows on the cards in columns, not on post-its, which have their own;
  // its picture on both)
  return `<div class="bd ${view.stretch ? 'bd-stretch' : ''} ${PREVIEWS[view.preview] ? `bd-pv-${view.preview}` : ''}">${groups.filter(o => !pinned.has(o?.id ?? '')).map(o => column(o, cardsOf(o?.id ?? null))).join('')}
    <button class="bd-addcol" data-cv="add-group">${icon('plus')}Add a group</button>
    ${pins.length ? `<div class="bd-pinned"><div class="bd-pinned-head">${icon('pin')}Pinned groups</div>
      ${pins.map(o => `<div class="bd-pin-row" data-group="${o?.id ?? ''}" data-cv="pinned-group" title="Show its notes">${label(o)}<span class="bd-n">${cardsOf(o?.id ?? null).length}</span>
        <button class="cv-btn bd-unpin" data-cv="unpin" title="Show as a column">${icon('pin')}</button></div>`).join('')}</div>` : ''}
  </div>`;
}

// The notes of a pinned group, in a list to open them.
function pinnedPopup(anchor, c, groupId) {
  const key = S.collectionKey(c.space, c.parent), col = S.getCollection(key), g = groupProp(col, activeView(col, c));
  const known = new Set(g.options.map(o => o.id));
  const notes = S.childrenOf(c.space, c.parent).filter(n => (groupId ? n.props?.[g.id] === groupId : !known.has(n.props?.[g.id])));
  const el = popup(anchor, 'Search in this group');
  const q = $('.opt-q', el);
  let shown = [];
  const paint = () => {
    const t = q.value.trim().toLowerCase();
    shown = notes.filter(n => (n.title || 'Untitled').toLowerCase().includes(t));
    $('.opt-list', el).innerHTML = shown.slice(0, 300).map((n, i) => `<div class="opt-item" data-i="${i}">${icon('note')}<span class="opt-branch">${esc(n.title || 'Untitled')}</span></div>`).join('')
      + (shown.length > 300 ? `<div class="opt-hint">${shown.length - 300} more: search to find them</div>` : '')
      + (!shown.length ? '<div class="opt-hint">No notes</div>' : '')
      + `<div class="opt-item opt-create" data-new>${icon('plus')}New note in this group</div>`;
  };
  el.addEventListener('mousedown', e => {
    if (e.target === q) return;
    e.preventDefault();
    const it = e.target.closest('.opt-item');
    if (!it) return;
    closePicker();
    if (it.dataset.i) c.open(shown[+it.dataset.i].id, e, 'board');
    else c.create(groupId ? { [g.id]: groupId } : {});
  });
  q.addEventListener('input', paint);
  q.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePicker(); }
    else if (e.key === 'Enter' && shown.length) { e.preventDefault(); closePicker(); c.open(shown[0].id, e, 'board'); }
  });
  paint();
}

// A Status property with the usual options, for boards.
function addStatus(key) {
  const p = S.addProperty(key, { name: 'Status', type: 'select' });
  S.addOption(key, p.id, 'Not started', 'gray');
  S.addOption(key, p.id, 'In progress', 'blue');
  S.addOption(key, p.id, 'Done', 'green');
  return p;
}

// ---------- views ----------

// Adds a view to a database (a board gets a Status property when it has no select to group by).
export function addView(key, type) {
  const col = S.getCollection(key);
  const v = S.addView(key, type, VIEWS[type][0]);
  if (type === 'board') S.updateView(key, v.id, { groupBy: (groupProp(col, v) || addStatus(key)).id });
  return v;
}

// A switch for each property a view can show (not the one a board groups by), drawn like the values
// on its cards: a chip with the property's icon and name, colored like its first option (if any).
// They flip without closing the menu.
function visibilityItems(key, viewId, g) {
  const viewOf = () => S.getCollection(key).views.find(v => v.id === viewId);
  return S.getCollection(key).schema.filter(p => p.id !== g?.id).map(p => ({
    label: p.name,
    html: `<span class="opt c-${(p.type === 'select' || p.type === 'multi') && p.options[0]?.color || 'none'}">${icon(TYPES[p.type][1])}${esc(p.name)}</span>`,
    toggle: {
      on: !viewOf()?.hidden?.includes(p.id),
      set: on => {
        const hidden = (viewOf()?.hidden || []).filter(x => x !== p.id);
        S.updateView(key, viewId, { hidden: on ? hidden : [...hidden, p.id] });
      },
    },
  }));
}

// `c`: the collection shown (its `ctx`: where, 'inline' in a page's text or 'page' on its own).
function viewMenu(x, y, key, c) {
  const ctx = c.ctx;
  const page = S.getNote(S.getNote(key)?.parent);
  const col = S.getCollection(key), view = activeView(col, c);
  const selects = col.schema.filter(p => p.type === 'select');
  const g = view.type === 'board' ? groupProp(col, view) : null;
  host.showMenu(x, y, [
    { label: 'Rename view…', run: async () => { const r = await host.modal({ title: 'Rename view', input: view.name, ok: 'Rename' }); if (r) S.updateView(key, view.id, { name: r.value }); } },
    { label: view.icon ? 'Change icon…' : 'Add icon…', run: r => pickEmoji(r, view.icon, e => S.updateView(key, view.id, { icon: e })) },
    ...(view.type === 'board' && selects.length > 1 ? ['-', { label: 'Group by', items: () => selects.map(p => ({ label: `${p.name}${g?.id === p.id ? '  ✓' : ''}`, run: () => S.updateView(key, view.id, { groupBy: p.id }) })) }] : []),
    ...(view.type === 'canvas' ? ['-', ...canvasMenuItems(c, key, view, host)] : []),
    ...(view.type === 'gallery' ? ['-', { label: 'Size', items: () => Object.entries(SIZES).map(([m, name]) => ({ label: `${name}${sizeOf(view) === m ? '  ✓' : ''}`, run: () => S.updateView(key, view.id, { size: m === 'medium' ? null : m }) })) },
      { label: `Maintain aspect${view.aspect ? '  ✓' : ''}`, run: () => S.updateView(key, view.id, { aspect: view.aspect ? null : true }) }] : []),
    '-',
    { label: 'Add a property…', run: () => addProperty(x, y, key) },
    ...((view.type === 'table' || view.type === 'board') && col.schema.some(p => p.id !== g?.id) ? [{ label: 'Properties visibility', items: () => visibilityItems(key, view.id, g) }] : []),
    '-',
    ...(S.isDatabase(key) ? [
      { label: 'Open items in', items: () => host.openInMenu(key) },
      { label: 'Open items in focus mode', items: () => Object.entries(FOCUS_OPEN).map(([m, name]) => ({ label: `${name}${focusOpenOf(key) === m ? '  ✓' : ''}`, run: () => S.setFocusOpen(key, m) })) },
      '-',
    ] : []),
    // (the columns share the width; wide ones show their cards as post-its, side by side)
    ...(view.type === 'board' ? [{ label: `Stretch the columns${view.stretch ? '  ✓' : ''}`, run: () => S.updateView(key, view.id, { stretch: view.stretch ? null : true }) },
      // (the cards in columns show the start of the item's text; post-its keep their own)
      { label: 'Card preview', items: () => [['', 'None'], ...Object.entries(PREVIEWS)].map(([m, name]) => ({ label: `${name}${(PREVIEWS[view.preview] ? view.preview : '') === m ? '  ✓' : ''}`, run: () => S.updateView(key, view.id, { preview: m || null }) })) }] : []),
    { label: c.focused ? 'Leave the focus mode  (Esc)' : `Focus mode${desktop ? '  (F11)' : ''}`, run: () => setFocused(c, !c.focused) },
    // (this view alone on the project's dashboard)
    ...(S.isDatabase(key) ? host.homeItems(key, view.id) : []),
    ...(view.type === 'board' && view.pinned?.length ? [{ label: 'Unpin all groups', run: () => S.updateView(key, view.id, { pinned: null }) }] : []),
    // a database in a page's text can take the page's whole width (the text keeps its column)
    ...(ctx === 'inline' && page ? [{ label: `Full-width databases on this page${S.wideViewsOf(page.id) ? '  ✓' : ''}`, run: () => S.setWideViews(page.id, !S.wideViewsOf(page.id)) }] : []),
    '-',
    { label: 'Delete view…', danger: true, run: () => deleteView(key, view) },
    ...(S.isDatabase(key) ? [{ label: 'Delete database…', danger: true, run: () => host.deleteNotes([key]) }] : []),
  ]);
}

async function deleteView(key, view) {
  const col = S.getCollection(key);
  const last = col.views.length === 1;
  const ok = await host.confirmBox('Delete view', `Delete the view "${view.name}"? The items stay${last ? ', shown in a list' : ''}.`, 'Delete view');
  if (ok) S.deleteView(key, view.id);
}

// ---------- a phone's board: a column at a time ----------

// On a phone a board shows a column at a time: a sideways swipe follows the finger and, as it is let
// go, the board glides to the next or the previous column (a flick, or past half of one), else back,
// like pages; vertical swipes scroll the page (`touch-action: pan-y` on the board). It is done here and
// not with CSS scroll snapping, which Safari on iOS gets wrong: it takes a snapping scroller back to
// its start, or to its first column, when the scroller is given a position (the board drawn again,
// or gone back to), when its snapping is turned on, or around the keyboard (WebKit bugs 160622,
// 221240, 300086), so the board kept going back to its first column and the page to its top.
const paged = x => isMobile() && x.matches('.bd');

// Where the board's columns start (each one's left edge where the board's scroll padding puts it),
// and its end.
function stopsOf(bd) {
  const pad = parseFloat(getComputedStyle(bd).scrollPaddingLeft) || 0, max = bd.scrollWidth - bd.clientWidth;
  const left = bd.getBoundingClientRect().left - bd.scrollLeft;
  const stops = [...bd.querySelectorAll(':scope > .bd-col')].map(col => col.getBoundingClientRect().left - left - pad);
  return [...new Set([0, ...stops, max].map(x => Math.round(Math.min(max, Math.max(0, x)))))].sort((a, b) => a - b);
}
const nearestIn = (stops, x) => stops.reduce((best, s, i) => (Math.abs(s - x) < Math.abs(stops[best] - x) ? i : best), 0);
const nearestStop = bd => { const stops = stopsOf(bd); return stops[nearestIn(stops, bd.scrollLeft)]; };

const glides = new WeakMap(); // board -> the frame of its glide
function glideTo(bd, to) {
  cancelAnimationFrame(glides.get(bd));
  const from = bd.scrollLeft, start = performance.now(), ms = 260;
  if (Math.abs(to - from) < 1) return;
  const step = now => {
    const k = Math.min(1, (now - start) / ms);
    bd.scrollLeft = from + (to - from) * (1 - (1 - k) ** 3);
    if (k < 1) glides.set(bd, requestAnimationFrame(step));
    else glides.delete(bd);
  };
  glides.set(bd, requestAnimationFrame(step));
}

function bindPager(c) {
  let swipe = null; // { bd, x, y, left, pan (null until the swipe's way is known), moves: [[time, x]] }
  c.el.addEventListener('touchstart', e => {
    const bd = e.touches.length === 1 ? e.target.closest('.bd') : null;
    swipe = null;
    // (not in a field being typed in: the finger moves its caret)
    if (!bd || !paged(bd) || !c.el.contains(bd) || e.target.closest('input, textarea') || e.target.isContentEditable) return;
    cancelAnimationFrame(glides.get(bd));
    const t = e.touches[0];
    swipe = { bd, x: t.clientX, y: t.clientY, left: bd.scrollLeft, pan: null, moves: [[e.timeStamp, t.clientX]] };
  }, { passive: true });
  c.el.addEventListener('touchmove', e => {
    if (!swipe || e.touches.length !== 1) return;
    const t = e.touches[0], dx = t.clientX - swipe.x, dy = t.clientY - swipe.y;
    if (swipe.pan === null) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      swipe.pan = Math.abs(dx) > Math.abs(dy);
    }
    if (!swipe.pan) return;
    e.preventDefault(); // (the page doesn't scroll meanwhile)
    swipe.bd.scrollLeft = swipe.left - dx;
    swipe.moves.push([e.timeStamp, t.clientX]);
    if (swipe.moves.length > 8) swipe.moves.shift();
  }, { passive: false });
  c.el.addEventListener('touchend', e => {
    const s = swipe;
    swipe = null;
    if (!s?.pan) return;
    const stops = stopsOf(s.bd), from = nearestIn(stops, s.left);
    // the finger's speed over its last moves (px/ms; below 0: toward the next column)
    const recent = s.moves.filter(([t]) => t > e.timeStamp - 100), [t1, x1] = recent[0] || s.moves.at(-1), [t2, x2] = s.moves.at(-1);
    const v = (x2 - x1) / Math.max(1, t2 - t1);
    let to = nearestIn(stops, s.bd.scrollLeft);
    if (Math.abs(v) > 0.3) to = from + (v < 0 ? 1 : -1);
    glideTo(s.bd, stops[Math.max(0, Math.min(stops.length - 1, to))]);
  });
  // (a card held long enough is dragged instead: the board stays where the drag takes it)
  c.el.addEventListener('touchcancel', () => {
    const s = swipe;
    swipe = null;
    if (s?.pan) glideTo(s.bd, nearestStop(s.bd));
  });
}

// Where a view's scrollers and the ones around it are (the board's columns, the page), put back after
// something was dropped on it, or a card's title typed (`back()`): the view is drawn again, and Safari
// on iOS, which scrolled them while the card was held at an edge, or as the keyboard came and goes,
// could take them back to their start.
// (A phone's board goes to the column nearest to where it is, after the board scrolled by itself.)
function holdScroll(el) {
  const held = [];
  for (const x of [...el.querySelectorAll(SCROLLERS.join()), ...ancestors(el)]) {
    if (x === document.documentElement || x === document.body) continue; // (see the keyboard in mobile.js)
    const left = paged(x) ? nearestStop(x) : x.scrollLeft;
    if (left || x.scrollTop) held.push([x, [left, x.scrollTop]]);
  }
  return () => { for (const [x, at] of held) if (x.isConnected) putBack(x, at, 1000); };
}
function* ancestors(el) {
  for (let p = el.parentElement; p; p = p.parentElement) yield p;
}

// ---------- events ----------

function bindCollection(c) {
  const el = c.el;
  const keyOf = () => S.collectionKey(c.space, c.parent);

  // the search box: the view follows what is typed; Escape empties it, then closes it
  let searchTimer = 0;
  el.addEventListener('input', e => {
    if (!e.target.matches('.cv-q')) return;
    c.q = e.target.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => paint(c), 120);
  });
  el.addEventListener('keydown', e => {
    if (!e.target.matches('.cv-q') || e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    clearTimeout(searchTimer);
    if (c.q) { c.q = ''; paint(c); } else closeSearch(c);
  });

  el.addEventListener('click', e => {
    // (a card in edit mode doesn't open: its parts are edited as the button goes down, below; the
    // click that ends a column's resizing doesn't open its menu)
    if (e.target.closest('.bd-editing, .vt-rs') || Date.now() - (c.resizedAt || 0) < 300) return;
    if (openBranchChip(e)) return;
    const key = keyOf(), col = S.getCollection(key), view = activeView(col, c);
    const tab = e.target.closest('.cv-tab');
    if (tab) return c.pin || S.setActiveView(key, tab.dataset.view);
    const btn = e.target.closest('[data-cv]'), r = btn?.getBoundingClientRect();
    const id = e.target.closest('[data-note]')?.dataset.note;
    const colEl = e.target.closest('.bd-col');
    // Shift+click adds a row or a card to the selection (or takes it out)
    if (e.shiftKey && e.target.closest(ITEM)) return toggle(c, id);
    switch (btn?.dataset.cv) {
      case 'select': return toggle(c, id);
      case 'select-all': {
        const rows = [...el.querySelectorAll('tr[data-note]')].map(x => x.dataset.note);
        return select(c, rows.every(x => c.sel.has(x)) ? [] : rows);
      }
      case 'add-view': return host.showMenu(r.left, r.bottom + 4, Object.entries(VIEWS).map(([t, [name]]) => ({ label: `${name} view`, run: () => addView(key, t) })));
      case 'view-menu': return viewMenu(r.right - 220, r.bottom + 4, key, c);
      case 'focus': return toggleFocus(c);
      case 'focus-mode': return setFocused(c, !c.focused);
      case 'search': return openSearch(c);
      case 'search-close': return closeSearch(c);
      case 'filter': case 'filter-add': return filterMenu(c, r.left, r.bottom + 4);
      case 'filter-rule': {
        const rule = btn.dataset.rule;
        if (closedRule?.id === rule && Date.now() - closedRule.at < 600) { closedRule = null; return; }
        return filterEditor(btn, key, view.id, rule);
      }
      case 'filter-mode': return host.showMenu(r.left, r.bottom + 4, [
        { label: `All of the filters${view.filterAny ? '' : '  ✓'}`, run: () => S.updateView(key, view.id, { filterAny: null }) },
        { label: `Any of the filters${view.filterAny ? '  ✓' : ''}`, run: () => S.updateView(key, view.id, { filterAny: true }) },
      ]);
      case 'new':
        if (view.type === 'table') return newRow(c);
        if (view.type === 'board') { const g = groupProp(col, view); return c.create(g?.options[0] ? { [g.id]: g.options[0].id } : {}); }
        if (view.type === 'canvas') return canvasNew(c);
        return c.create({});
      case 'new-row': return newRow(c);
      // (a board's card goes in edit mode, its properties too; a gallery's tile is only renamed)
      case 'rename-card': return btn.closest('.bd-card') ? editCard(c, id) : renameCard(btn.closest(CARD), id);
      // (the tile after a gallery's last one: an item whose title is typed on its tile)
      case 'new-tile': return newRow(c);
      case 'paste-tile': return pasteItem(c);
      // (a column's buttons make a card that doesn't open: its title is typed on it)
      case 'new-in': { const g = groupProp(col, view); return typeTitle(c, c.create(colEl.dataset.group ? { [g.id]: colEl.dataset.group } : {}, 'none')); }
      // the "+" of a column's header: a card at the top of the column
      case 'new-top': {
        const g = groupProp(col, view), first = colEl.querySelector('.bd-card')?.dataset.note;
        const n = c.create(colEl.dataset.group ? { [g.id]: colEl.dataset.group } : {}, 'none');
        if (n && first) S.moveNote(n.id, n.parent ?? null, first);
        return typeTitle(c, n);
      }
      case 'add-prop': return addProperty(r.left, r.bottom + 4, key);
      case 'add-status': return S.updateView(key, view.id, { groupBy: addStatus(key).id });
      case 'add-group': {
        const g = groupProp(col, view);
        return host.modal({ title: `New ${g.name} option`, input: '', placeholder: 'Name', ok: 'Add' }).then(m => m && S.addOption(key, g.id, m.value));
      }
      case 'group-menu': {
        const group = colEl.dataset.group, pinned = view.pinned || [], g = groupProp(col, view);
        // (moving past the columns shown: the pinned groups are in the order too, but not on the board)
        const cols = g.options.filter(o => !pinned.includes(o.id)), at = cols.findIndex(o => o.id === group);
        const after = o => g.options[g.options.indexOf(o) + 1]?.id ?? null;
        return host.showMenu(r.left, r.bottom + 4, [
          ...(at > 0 ? [{ label: 'Move left', run: () => S.moveOption(key, g.id, group, cols[at - 1].id) }] : []),
          ...(at >= 0 && at < cols.length - 1 ? [{ label: 'Move right', run: () => S.moveOption(key, g.id, group, after(cols[at + 1])) }] : []),
          '-',
          { label: 'Pin group', run: () => S.updateView(key, view.id, { pinned: [...pinned.filter(x => x !== group), group] }) },
          ...(group ? ['-', ...optionMenuItems(key, groupProp(col, view).id, group)] : []),
        ]);
      }
      case 'unpin': {
        const group = btn.closest('.bd-pin-row').dataset.group, pinned = (view.pinned || []).filter(x => x !== group);
        return S.updateView(key, view.id, { pinned: pinned.length ? pinned : null });
      }
      case 'pinned-group': return pinnedPopup(btn, c, btn.dataset.group);
      case 'open': return c.open(id, e, view.type);
      case 'edit-title': return editTitle(btn, id);
    }
    const th = e.target.closest('th[data-head]');
    if (th) {
      const tr = th.getBoundingClientRect();
      if (th.dataset.head !== 'title') return propMenu(tr.left, tr.bottom + 2, key, propOf(key, th.dataset.head), view);
      return host.showMenu(tr.left, tr.bottom + 2, [
        { label: 'Sort ascending', run: () => S.updateView(key, view.id, { sort: { prop: 'title', dir: 1 } }) },
        { label: 'Sort descending', run: () => S.updateView(key, view.id, { sort: { prop: 'title', dir: -1 } }) },
        ...(view.sort ? [{ label: 'Clear sort', run: () => S.updateView(key, view.id, { sort: null }) }] : []),
      ]);
    }
    const cell = e.target.closest('td.vt-cell');
    if (cell) return editValue(cell, id, propOf(key, cell.dataset.prop));
    // a click on a gallery tile's title renames the item there (Ctrl+click still opens it)
    const title = e.target.closest('.gl-ct');
    if (title && !e.ctrlKey && !e.metaKey) {
      select(c, []);
      return renameCard(title.closest('.gl-tile'), id);
    }
    if (e.target.closest(CARD)) {
      select(c, []);
      return c.open(id, e, 'board');
    }
  });

  el.addEventListener('mousedown', e => boxSelect(c, e));

  // Table: a column's width is dragged by the right edge of its header (kept in the view, so on every
  // device); a double click there gives it back its usual width. The column follows the pointer, and
  // the view is written as it is let go.
  el.addEventListener('pointerdown', e => {
    const grip = e.button === 0 && e.target.closest('.vt-rs');
    if (!grip) return;
    const id = grip.dataset.rs, colTag = grip.closest('table').querySelector(`col[data-col="${CSS.escape(id)}"]`);
    if (!colTag) return;
    e.preventDefault(); // (no selection box, no text selected)
    e.stopPropagation();
    const x0 = e.clientX, w0 = Math.round(parseFloat(colTag.style.width) || grip.closest('th').offsetWidth);
    const min = id === 'title' ? MIN_TITLE : MIN_COL;
    let w = w0;
    c.resizing = true;
    grip.classList.add('on');
    document.body.classList.add('col-resizing');
    grip.setPointerCapture(e.pointerId);
    const move = ev => {
      w = Math.max(min, Math.round(w0 + ev.clientX - x0));
      colTag.style.width = w + 'px';
    };
    const up = () => {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', up);
      grip.removeEventListener('pointercancel', up);
      grip.classList.remove('on');
      document.body.classList.remove('col-resizing');
      c.resizing = false;
      c.resizedAt = Date.now();
      const key = keyOf(), view = activeView(S.getCollection(key), c);
      if (w !== w0) S.updateView(key, view.id, { widths: { ...view.widths, [id]: w } });
      else if (c.dirty) paint(c);
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up);
    grip.addEventListener('pointercancel', up);
  });
  el.addEventListener('dblclick', e => {
    const grip = e.target.closest('.vt-rs');
    if (!grip) return;
    const key = keyOf(), view = activeView(S.getCollection(key), c), id = grip.dataset.rs;
    if (view.widths?.[id] == null) return;
    const rest = { ...view.widths };
    delete rest[id];
    S.updateView(key, view.id, { widths: Object.keys(rest).length ? rest : null });
  });
  // A card in edit mode: its title or a property is edited where it is, as the button goes down (what
  // was being typed on it is saved then, drawing the card again, and the click would be lost)
  el.addEventListener('mousedown', e => {
    const part = e.button === 0 && e.target.closest('.bd-editing .bd-ct, .bd-editing .bd-fv');
    if (!part) return;
    e.preventDefault();
    editPart(c, part.closest('.bd-card').dataset.note, part.closest('.bd-field')?.dataset.prop || 'title');
  });

  // The context menu of a selected note acts on the whole selection; on another note, on that one.
  // On a "New" button, it offers a database as the new item (right inside this one) instead of a page.
  el.addEventListener('contextmenu', e => {
    const newBtn = e.target.closest('[data-cv="new"], [data-cv="new-in"], [data-cv="new-top"], [data-cv="new-row"], .gl-new [data-cv]');
    if (newBtn && !e.target.closest('.cvs')) {
      e.preventDefault();
      return newMenu(c, newBtn, e.clientX, e.clientY);
    }
    const tab = e.target.closest('.cv-tab');
    const item = e.target.closest(ITEM);
    if (!tab && !item) return;
    e.preventDefault();
    if (tab) {
      if (!c.pin) S.setActiveView(keyOf(), tab.dataset.view);
      return viewMenu(e.clientX, e.clientY, keyOf(), c);
    }
    if (c.sel.has(item.dataset.note) && c.sel.size > 1) return bulkMenu(c, e.clientX, e.clientY);
    select(c, [item.dataset.note]);
    host.showMenu(e.clientX, e.clientY, host.noteMenu(item.dataset.note));
  });
  el.addEventListener('auxclick', e => {
    const item = e.target.closest(ITEM);
    if (item && e.button === 1) c.open(item.dataset.note, { ctrlKey: true }, 'table');
  });

  // Board: drag cards to another column (sets the group; the room below a short column is its too,
  // for a card dragged from far down a tall one) or between cards (sets the order);
  // dragging a selected card takes the whole selection
  let drag = null, dragging = [];
  const clear = () => {
    el.querySelectorAll('.drop-before, .drop-end, .drop-under').forEach(x => x.classList.remove('drop-before', 'drop-end', 'drop-under'));
    el.querySelector('.bd-float')?.remove();
  };
  // The column a card is dragged to shows its name at the top of what is seen of it while its
  // header is scrolled out of sight (a copy of the header, over its cards like a sticky one: the
  // board scrolls sideways, so it is the header's scroller and a sticky header would stay put).
  const floatHead = colEl => {
    const head = colEl.matches('.bd-col') && colEl.querySelector('.bd-head');
    if (!head) return;
    // (what is seen: under the window's top and the top of every scroller the column is in)
    let top = 0;
    for (let p = colEl.parentElement; p; p = p.parentElement) {
      if (getComputedStyle(p).overflowY !== 'visible') top = Math.max(top, p.getBoundingClientRect().top);
    }
    const r = colEl.getBoundingClientRect();
    if (head.getBoundingClientRect().top >= top) return;
    const f = head.cloneNode(true);
    f.classList.add('bd-float');
    f.removeAttribute('draggable');
    f.removeAttribute('title');
    f.querySelectorAll('button').forEach(b => b.remove());
    colEl.append(f);
    f.style.top = Math.max(0, Math.min(top - r.top, r.height - f.offsetHeight)) + 'px';
  };
  // the column under the pointer, or the one whose room below it (down to the board's end) it is in
  const columnAt = e => e.target.closest('.bd-col') || [...(e.target.closest('.bd')?.querySelectorAll('.bd-col') || [])].find(x => {
    const r = x.getBoundingClientRect();
    return e.clientX >= r.left - 6 && e.clientX <= r.right + 6; // (half of the gap between the columns)
  });
  const target = e => {
    // a pinned group takes the cards at its end
    const pin = e.target.closest('.bd-pin-row');
    if (pin) return { colEl: pin, before: null, last: null };
    const colEl = columnAt(e);
    if (!colEl) return null;
    const cards = [...colEl.querySelectorAll('.bd-card')].filter(x => !dragging.includes(x.dataset.note));
    // (post-its side by side: the first one after the pointer, row by row)
    const grid = getComputedStyle(colEl.querySelector('.bd-cards')).display === 'grid';
    const before = cards.find(x => {
      const r = x.getBoundingClientRect();
      return grid ? e.clientY < r.top || (e.clientY < r.bottom && e.clientX < r.left + r.width / 2) : e.clientY < r.top + r.height / 2;
    }) || null;
    // (by its "New", its last thing: the column itself reaches the board's end while it is the target)
    const under = e.clientY > colEl.querySelector('.bd-new').getBoundingClientRect().bottom;
    return { colEl, before, last: cards[cards.length - 1] || null, under };
  };
  el.addEventListener('dragstart', e => {
    const card = e.target.closest('.bd-card');
    if (!card) return;
    drag = card.dataset.note;
    dragging = c.sel.has(drag) && c.sel.size > 1 ? selection(c) : [drag];
    for (const x of itemsOf(c)) if (dragging.includes(x.dataset.note)) x.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', drag);
  });
  el.addEventListener('dragover', e => {
    if (!drag) return;
    const t = target(e);
    clear();
    if (!t) return;
    e.preventDefault();
    if (t.before) t.before.classList.add('drop-before');
    else t.colEl.classList.add('drop-end');
    t.colEl.classList.toggle('drop-under', !!t.under);
    floatHead(t.colEl);
  });
  // (out of the view, nothing takes the card)
  el.addEventListener('dragleave', e => { if (drag && !el.contains(e.relatedTarget)) clear(); });
  el.addEventListener('drop', e => {
    if (!drag) return;
    const t = target(e);
    if (!t) return;
    e.preventDefault();
    const key = keyOf(), col = S.getCollection(key), g = groupProp(col, activeView(col, c));
    const ids = dragging;
    drag = null; // the board is drawn again, so "dragend" won't reach it
    dragging = [];
    // the order is kept among all the notes: after the column's last card means before the note that follows it
    let before = t.before?.dataset.note ?? null;
    if (!before && t.last) {
      const siblings = S.childrenOf(c.space, c.parent).filter(n => !ids.includes(n.id));
      before = siblings[siblings.findIndex(n => n.id === t.last.dataset.note) + 1]?.id ?? null;
    }
    const back = holdScroll(el);
    S.batch(() => ids.forEach(id => {
      S.moveNote(id, c.parent, before);
      S.setProp(id, g.id, t.colEl.dataset.group || null);
    }));
    back();
  });
  el.addEventListener('dragend', () => {
    drag = null;
    dragging = [];
    clear();
    el.querySelectorAll('.bd-card.dragging').forEach(x => x.classList.remove('dragging'));
    const bd = $('.bd', el);
    if (bd && paged(bd)) glideTo(bd, nearestStop(bd));
  });

  // Gallery: drag tiles between the others (sets the order); a selected one takes the whole selection
  let tile = null, tiles = [];
  const clearTiles = () => el.querySelectorAll('.gl .drop-before, .gl .drop-after').forEach(x => x.classList.remove('drop-before', 'drop-after'));
  // the tile the dragged ones go before (the first one after the pointer, row by row), or none: at the end
  const tileTarget = e => {
    if (!e.target.closest('.gl')) return null;
    const rest = [...el.querySelectorAll('.gl-tile')].filter(x => !tiles.includes(x.dataset.note));
    const before = rest.find(x => {
      const r = x.getBoundingClientRect();
      return e.clientY < r.top || (e.clientY < r.bottom && e.clientX < r.left + r.width / 2);
    }) || null;
    return { before, last: rest[rest.length - 1] || null };
  };
  el.addEventListener('dragstart', e => {
    const t = e.target.closest?.('.gl-tile');
    if (!t) return;
    tile = t.dataset.note;
    tiles = c.sel.has(tile) && c.sel.size > 1 ? selection(c) : [tile];
    // (after the browser took its picture of the tile)
    setTimeout(() => { for (const x of itemsOf(c)) if (tiles.includes(x.dataset.note)) x.classList.add('dragging'); });
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', tile);
  });
  el.addEventListener('dragover', e => {
    const t = tile && tileTarget(e);
    if (!t) return;
    e.preventDefault();
    clearTiles();
    if (t.before) t.before.classList.add('drop-before');
    else t.last?.classList.add('drop-after');
  });
  el.addEventListener('drop', e => {
    const t = tile && tileTarget(e);
    if (!t) return;
    e.preventDefault();
    const ids = tiles, before = t.before?.dataset.note ?? null;
    tile = null; // the gallery is drawn again, so "dragend" won't reach it
    tiles = [];
    const back = holdScroll(el);
    S.batch(() => ids.forEach(id => S.moveNote(id, c.parent, before)));
    back();
  });
  // pictures dropped on a gallery become its items (see addPictures)
  const galleryShown = () => !!el.querySelector(':scope > .cv > .cv-body.cv-gallery');
  el.addEventListener('dragover', e => {
    if (tile || !galleryShown() || ![...(e.dataTransfer?.items || [])].some(i => i.kind === 'file' && i.type.startsWith('image/'))) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
  });
  el.addEventListener('drop', e => {
    if (tile || !galleryShown()) return;
    const files = pictures(e.dataTransfer?.files);
    if (!files.length) return;
    e.preventDefault();
    e.stopPropagation();
    addPictures(c, files);
  });
  el.addEventListener('dragend', () => {
    tile = null;
    tiles = [];
    clearTiles();
    el.querySelectorAll('.gl-tile.dragging').forEach(x => x.classList.remove('dragging'));
  });

  // Board: drag a column by its header to reorder the columns (the order of the property's options)
  let dragCol = null;
  const clearCols = () => el.querySelectorAll('.bd-col.drop-left, .bd-col.drop-right').forEach(x => x.classList.remove('drop-left', 'drop-right'));
  const colTarget = e => {
    const colEl = e.target.closest('.bd-col');
    if (!colEl?.dataset.group || colEl.dataset.group === dragCol) return null;
    const r = colEl.getBoundingClientRect();
    return { colEl, left: e.clientX < r.left + r.width / 2 };
  };
  el.addEventListener('dragstart', e => {
    const head = e.target.closest('.bd-head[draggable]');
    if (!head || e.target.closest('.bd-card')) return;
    dragCol = head.closest('.bd-col').dataset.group;
    head.closest('.bd-col').classList.add('dragging-col');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', dragCol);
  });
  el.addEventListener('dragover', e => {
    if (!dragCol) return;
    const t = colTarget(e);
    if (!t) return;
    e.preventDefault();
    clearCols();
    t.colEl.classList.add(t.left ? 'drop-left' : 'drop-right');
  });
  el.addEventListener('drop', e => {
    if (!dragCol) return;
    const t = colTarget(e);
    if (!t) return;
    e.preventDefault();
    const key = keyOf(), col = S.getCollection(key), g = groupProp(col, activeView(col, c));
    const moving = dragCol;
    dragCol = null; // the board is drawn again, so "dragend" won't reach it
    // dropped on the right half: before the option that follows the target
    const rest = g.options.filter(o => o.id !== moving);
    const i = rest.findIndex(o => o.id === t.colEl.dataset.group);
    const back = holdScroll(el);
    S.moveOption(key, g.id, moving, t.left ? rest[i].id : rest[i + 1]?.id ?? null);
    back();
  });
  el.addEventListener('dragend', () => {
    dragCol = null;
    clearCols();
    el.querySelector('.bd-col.dragging-col')?.classList.remove('dragging-col');
  });
}

// The menu of a "New" button: a page (what a click makes) or a database right in this one (not a
// page holding one), with a first view of its kind. From a board's column, it goes in the column.
// Only the bar's "New" opens it, like a click: from a column or the table's last row, its title is
// typed right there.
function newMenu(c, btn, x, y) {
  const key = S.collectionKey(c.space, c.parent), col = S.getCollection(key), view = activeView(col, c);
  const g = view.type === 'board' ? groupProp(col, view) : null;
  const colEl = btn.closest('.bd-col');
  const group = colEl ? colEl.dataset.group || null : btn.dataset.cv === 'new' ? g?.options[0]?.id ?? null : null;
  const props = g && group ? { [g.id]: group } : {};
  const open = btn.dataset.cv === 'new' ? undefined : 'none';
  // (the "+" of a column's header puts it at the top of the column)
  const top = btn.dataset.cv === 'new-top' ? colEl?.querySelector('.bd-card')?.dataset.note : null;
  const place = n => {
    if (n && top) S.moveNote(n.id, n.parent ?? null, top);
    if (open === 'none') typeTitle(c, n);
  };
  host.showMenu(x, y, [
    { label: 'New page', run: () => place(c.create(props, open)) },
    ...(btn.closest('.gl-new') ? [{ label: 'Paste from the clipboard', run: () => pasteItem(c) }] : []),
    '-',
    ...VIEW_KINDS.map(t => ({ label: `New database: ${VIEWS[t][0].toLowerCase()}`, run: () => place(c.createDatabase?.(t, props, open)) })),
  ]);
}

// A new item that didn't open: its title is typed on its card or in its row (of a table or a list).
// Enter keeps it and adds the next one right below it (in the same column), typed the same way;
// Escape or an empty title takes the new item away (for good: it has nothing yet).
function typeTitle(c, n) {
  if (!n) return;
  const done = (how, text) => {
    if (c.keep === n.id) c.keep = null;
    if (!S.getNote(n.id)) return repaintViews();
    if (how === 'escape' || !text) return S.deleteForever(n.id);
    S.renameNote(n.id, text);
    if (how === 'enter') addBelow(c, n.id);
  };
  const at = CSS.escape(n.id), sel = `.bd-card[data-note="${at}"], .gl-tile[data-note="${at}"], tr[data-note="${at}"], .nt-row[data-note="${at}"]`;
  // (one the view's filters or search leave out shows while its title is typed: see paint)
  if (!c.el.querySelector(sel) && S.getNote(n.id)) {
    c.keep = n.id;
    paint(c);
  }
  const card = c.el.querySelector(`.bd-card[data-note="${at}"], .gl-tile[data-note="${at}"]`);
  if (card) return renameCard(card, n.id, done);
  const cell = c.el.querySelector(`tr[data-note="${at}"] .vt-tt, .nt-row[data-note="${at}"] .nt-title`);
  if (cell) {
    cell.closest('.nt-row')?.setAttribute('draggable', 'false');
    editTitle(cell, n.id, done);
  } else if (c.keep === n.id) c.keep = null;
}

// A new item right after `id`, in its column on a board.
function addBelow(c, id) {
  const key = S.collectionKey(c.space, c.parent), col = S.getCollection(key), view = activeView(col, c);
  const g = view.type === 'board' ? groupProp(col, view) : null, group = g && S.getNote(id)?.props?.[g.id];
  const siblings = S.childrenOf(c.space, c.parent);
  const next = siblings[siblings.findIndex(s => s.id === id) + 1]?.id ?? null;
  const n = c.create(group ? { [g.id]: group } : {}, 'none');
  if (n && next) S.moveNote(n.id, n.parent ?? null, next);
  typeTitle(c, n);
}

// The icon of an item: its own, or a database's or a page's.
const itemIcon = n => n.icon || (n.kind === 'database' ? 'table' : 'note');

// A new row of the table (or tile of the gallery), its title typed right there.
function newRow(c) {
  typeTitle(c, c.create({}, 'none'));
}

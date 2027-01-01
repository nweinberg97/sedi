// Sedi — Brainly: search, My Links (links, text files, PDFs in collapsible folders), and a free-form canvas
// of notes (rounded squares) and folders (which can hold folders).

import * as store from './store.js';
import * as lock from './lock.js';
import {
  h, icon, uuid, clamp, toast, modal, popover, closePopovers, editInline, stripHtml, relTime, confirmModal,
  colorFor, smartEmoji, mostCommonEmoji, prettyUrl, EMOJI_CHOICES, debounce, hashStr, listMode, safeUrl,
} from './util.js';
import { registerDrop, onDragStart, onDragEnd } from './dnd.js';
import { routeCard, reorder, byOrder, openEditor, typeIcon, TOOL_NAMES, flatten, cardChrome, openMoveDialog, trashCard, landed, withMic, dictateButton, viewTitle } from './cards.js';
import { revealCard } from './shell.js';
import { dictate as listen, canListen } from './speech.js'; // card mics: instant browser dictation
import { crunch } from './sound.js';
import { pickEmoji } from './emoji.js';
import { summaryFor, noteText, openSummary } from './summaries.js';
import { searchCards, placeOf } from './search.js';
import * as google from './google.js';
import { addTaskFrom } from './taskly.js';

let root, canvas, dash, searchInput, results, peekEl = null, hovered = null;
const NOTE = 118, FOLDER_W = 150, FOLDER_H = 112;
const NOTE_COLORS = ['#fdf0d8', '#ece5fb', '#dff0fb', '#e2f3e4', '#fde2da', '#eef0f3']; // defaults new notes are given
// Everything you can pick for a note: soft paper colors, light enough to write on.
const NOTE_PALETTE = ['#fdf0d8', '#fff6b8', '#ffe9c7', '#fde2da', '#fbe3ec', '#f1defa', '#ece5fb', '#dfe3ff', '#dff0fb', '#d8ecff', '#d4f1ec', '#e2f3e4', '#e8f6c9', '#f6e3d3', '#e6e0d8', '#eef0f3', '#ffffff'];
const MAX_PDF = 25e6;

const folders = () => store.get('brainFolders', []);
const folderById = id => folders().find(f => f.id === id);
const topFolders = () => folders().filter(f => !f.parentId || !folderById(f.parentId));
const childFolders = fid => folders().filter(f => f.parentId === fid);
const linkFolders = () => store.get('linkFolders', []);
const canvasNotes = () => store.cardsWhere(c => c.tool === 'brainly' && c.type !== 'link' && !c.meta?.folderId);
const folderNotes = fid => store.cardsWhere(c => c.tool === 'brainly' && c.type !== 'link' && c.meta?.folderId === fid);
const links = lfid => store.cardsWhere(c => c.tool === 'brainly' && c.type === 'link' && (c.meta?.linkFolderId || null) === (lfid || null)).sort(byOrder);
const descendants = fid => childFolders(fid).flatMap(f => [f.id, ...descendants(f.id)]);
export const palette = () => { const id = store.pref('brainPalette'); if (id === 'custom' && customPalette()) return customPalette(); return PALETTES.find(p => p.id === (RETIRED[id] || id)) || PALETTES[0]; };
// Your own palette: four folder colours you choose. Notes get very light tints of them, links deeper shades.
const mixHex = (a, b, t) => { const p = x => [1, 3, 5].map(i => parseInt(x.slice(i, i + 2), 16)); const A = p(a), B = p(b); return '#' + A.map((v, i) => Math.round(v + (B[i] - v) * t).toString(16).padStart(2, '0')).join(''); };
function customPalette() {
  const f = store.pref('customPalette');
  if (!Array.isArray(f) || f.length < 4 || !f.every(c => /^#[0-9a-f]{6}$/i.test(c))) return null;
  const folders = [...f, f[0], f[2]].slice(0, 6);
  return { id: 'custom', name: 'Yours', folders, notes: folders.map(c => mixHex(c, '#ffffff', 0.86)), links: folders.map(c => mixHex(c, '#1f2328', 0.28)) };
}
const mixWhite = (hex, t) => { const m = /^#?([0-9a-f]{6})$/i.exec(hex || ''); if (!m) return hex; const n = parseInt(m[1], 16); const c = [n >> 16, (n >> 8) & 255, n & 255].map(v => Math.round(v + (255 - v) * t)); return `#${c.map(v => v.toString(16).padStart(2, '0')).join('')}`; };
/** A note's colour: its own, or inside a folder a soft version of the folder's colour (so inside and the dots outside
 *  match), or else the palette's. */
export const noteColor = c => c.meta?.color || (c.meta?.folderId && folderById(c.meta.folderId) ? mixWhite(folderColor(folderById(c.meta.folderId)), 0.78) : palette().notes[hashStr(c.meta?.emoji || c.title) % palette().notes.length]);
/** A folder's colour: its own, or the palette's, by its place in the list. */
export const folderColor = f => f.color || palette().folders[Math.max(0, folders().findIndex(x => x.id === f.id)) % palette().folders.length];
const linkColor = (m, c) => m.color || palette().links[hashStr(m.host || c.title || '') % palette().links.length];
const kindOf = c => (c.meta?.pdf ? 'pdf' : c.meta?.upload ? 'upload' : c.meta?.file ? 'text' : c.type === 'link' ? 'link' : 'note');
const MAX_UPLOAD = 25e6;
/** What sort of file an upload is, from its type or extension. */
const FILE_KINDS = [
  ['image', /^image\//, /\.(png|jpe?g|gif|webp|heic|svg|avif)$/i, '🖼️', '#7FAEBE'],
  ['video', /^video\//, /\.(mp4|mov|webm|m4v)$/i, '🎬', '#A796CB'],
  ['audio', /^audio\//, /\.(mp3|m4a|wav|aac|ogg|flac)$/i, '🎵', '#C98E8E'],
  ['sheet', /spreadsheet|excel|csv/, /\.(xlsx?|csv|numbers|tsv)$/i, '📊', '#86AE95'],
  ['slides', /presentation|powerpoint/, /\.(pptx?|key)$/i, '📽️', '#C9A46E'],
  ['doc', /word|opendocument\.text|rtf/, /\.(docx?|pages|rtf|odt)$/i, '📝', '#8E9BC9'],
  ['archive', /zip|compressed|x-tar|x-7z/, /\.(zip|rar|7z|tar|gz)$/i, '🗜️', '#9AA3AD'],
];
const fileKind = up => FILE_KINDS.find(([, mime, ext]) => mime.test(up?.type || '') || ext.test(up?.name || '')) || ['file', null, null, '📄', '#9AA3AD'];
const fmtSize = n => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);

// ---------- Search (SD-S1 in place, SD-B6 everything else in a list) ----------
const query = () => (searchInput?.value || '').trim().toLowerCase();
const matches = (c, q = query()) => !q || q.split(/\s+/).every(w => `${c.title} ${flatten(c)} ${c.meta?.url || ''} ${c.meta?.pdf?.name || ''}`.toLowerCase().includes(w));
const folderMatches = (f, q = query()) => !q || f.name.toLowerCase().includes(q) || folderNotes(f.id).some(c => matches(c, q)) || childFolders(f.id).some(x => folderMatches(x, q));

export function mount(el) {
  root = el;
  searchInput = h('input', { class: 'search-input', type: 'search', placeholder: 'Search Brainly and the rest of Sedi', 'aria-label': 'Search everything' });
  results = h('div', { class: 'search-results', hidden: true });
  searchInput.addEventListener('input', debounce(() => runSearch(), 60));
  searchInput.addEventListener('keydown', e => { if (e.key === 'Escape') { searchInput.value = ''; runSearch(); } });
  searchInput.addEventListener('focus', () => { if (query()) results.hidden = false; });
  document.addEventListener('pointerdown', e => { if (results && !e.target.closest('.search')) results.hidden = true; });
  canvas = h('div', { class: 'brain-canvas', dataset: { drop: 'brainly-canvas', accept: 'card bfolder' }, 'data-canvas': '', 'data-navoro-sensitive': '' });
  dash = h('aside', { class: 'links-dash', 'aria-label': 'My links' });
  // Phones show one pane at a time: your notes, or your links. Desktop shows both side by side.
  const pane = store.pref('brainlyPane', 'notes');
  const paneBtn = (v, label) => h('button', { type: 'button', role: 'tab', class: v === pane ? 'on' : '', 'aria-selected': String(v === pane), onclick: e => {
    store.setPref('brainlyPane', v);
    root.querySelector('.brainly').dataset.pane = v;
    e.currentTarget.parentElement.querySelectorAll('button').forEach(b => { const on = b === e.currentTarget; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); });
  } }, label);
  const paneSwitch = h('div', { class: 'segmented brain-pane-switch', role: 'tablist', 'aria-label': 'Show' }, paneBtn('notes', 'Notes'), paneBtn('links', 'Links'));
  root.replaceChildren(h('div', { class: 'view brainly', dataset: { pane } },
    paneSwitch,
    h('div', { class: 'view-head brainly-head' },
      viewTitle('brainly'),
      h('div', { class: 'search' }, icon('search', 'search-icon'), searchInput, results),
      h('div', { class: 'brain-actions' },
        h('button', { class: 'btn primary sm', onclick: () => addNote() }, icon('plus'), 'Note'),
        h('button', { class: 'btn ghost sm', onclick: () => addFolder() }, icon('folder'), 'Folder'),
        h('button', { class: 'btn ghost sm pal-btn', title: 'Palette for folders, notes and links', 'data-navoro-id': 'brainly.palette', onclick: e => pickPalette(e.currentTarget) }, icon('palette'), 'Palette'))),
    h('div', { class: 'brain-body' }, dash, canvas, brainTools())));
  setupFileDrop();
  canvas.addEventListener('pointerover', e => { hovered = e.target.closest('.b-note, .b-folder'); });
  canvas.addEventListener('pointerleave', () => { hovered = null; });
  render();
}
export function unmount() { hidePeek(); }

/** The board's own toolbar, top right of the notes board: New note, New folder, and a ⋯ menu for Brainly's settings.
 *  Same look as Boardly's Add bar, laid flat, so the header keeps just the title and a centred search. */
function brainTools() {
  const tool = (cls, ic, label, tip, fn, key) => h('button', { class: `btool ${cls}`, type: 'button', 'aria-label': tip, onclick: fn },
    h('span', { class: 'bt-icon' }, icon(ic)), h('span', { class: 'bt-label' }, label),
    h('span', { class: 'btool-tip' }, h('strong', {}, tip), key ? h('kbd', {}, key) : null));
  return h('div', { class: 'btools', role: 'toolbar', 'aria-label': 'Add to Brainly' },
    tool('bt-note', 'pencil', 'Note', 'New note', () => addNote(), 'N'),
    tool('bt-folder', 'folder', 'Folder', 'New folder', () => addFolder()),
    h('span', { class: 'bt-sep', 'aria-hidden': 'true' }),
    tool('bt-more', 'more', 'More', 'Brainly settings', e => brainSettings(e.currentTarget)));
}
/** Locked notes and folders, all in one place: what's locked, open any of it, lock more, change the passcode. */
async function lockSettings() {
  closePopovers();
  if (!lock.hasPasscode()) {
    const ok = await confirmModal('Lock notes and folders', 'Locked notes and folders open only with your passcode. First, set one passcode and a question only you can answer, in case you forget it.', 'Set a passcode');
    if (ok && (await lock.askSetUp())) { lock.lockNow(); openLockedView(); }
    return;
  }
  openLockedView();
}
function openLockedView() {
  const box = h('div', { class: 'lv' });
  let m;
  const paint = () => {
    const lockedFolders = folders().filter(f => f.locked);
    const lockedNotes = store.cardsWhere(c => c.tool === 'brainly' && c.meta?.locked && !inLockedFolder(c));
    const row = (ic, name, sub, fn) => h('button', { class: 'lv-row', type: 'button', onclick: fn },
      h('span', { class: 'lv-ic' }, ic), h('span', { class: 'lv-text' }, h('strong', {}, name), sub ? h('small', {}, sub) : null), h('span', { class: 'lv-lock' }, icon('lock')));
    const empty = t => h('p', { class: 'lv-empty' }, t);
    box.replaceChildren(
      h('p', { class: 'lv-lede' }, 'These open only with your passcode. Atom, search and summaries never read them.'),
      h('div', { class: 'lv-sec' },
        h('div', { class: 'lv-sec-head' }, h('h4', {}, `Folders · ${lockedFolders.length}`), h('button', { class: 'chip sm', type: 'button', onclick: () => pickToLock('folder') }, icon('plus'), 'Lock a folder')),
        lockedFolders.length ? h('div', { class: 'lv-list' }, lockedFolders.map(f => row(folderEmoji(f), f.name, `${folderNotes(f.id).length} note${folderNotes(f.id).length === 1 ? '' : 's'}`, () => { m.close(); openFolderGuarded(f.id); })))
          : empty('No locked folders yet. A folder like Personal or Passwords is a good one to lock.')),
      h('div', { class: 'lv-sec' },
        h('div', { class: 'lv-sec-head' }, h('h4', {}, `Notes · ${lockedNotes.length}`), h('button', { class: 'chip sm', type: 'button', onclick: () => pickToLock('note') }, icon('plus'), 'Lock a note')),
        lockedNotes.length ? h('div', { class: 'lv-list' }, lockedNotes.map(n => row(n.meta?.emoji || '📝', n.title, n.meta?.folderId && folderById(n.meta.folderId) ? `In ${folderById(n.meta.folderId).name}` : null, () => { m.close(); openNote(n.id); })))
          : empty('No locked notes yet. Open any note and click Lock at the top, or pick one here.')),
      h('div', { class: 'lv-foot' },
        h('button', { class: 'chip ghost sm', type: 'button', onclick: async () => {
          if (!(await lock.askUnlock('to change the passcode'))) return;
          const next = await askNewPasscode();
          if (next && (await lock.changePasscode(next))) toast('Passcode changed.');
          lock.lockNow();
        } }, icon('gear'), 'Change passcode')));
  };
  // Pick a folder or note to lock, from a short list of the ones that aren't locked yet.
  const pickToLock = kind => {
    const items = kind === 'folder' ? folders().filter(f => !folderLocked(f.id)) : store.cardsWhere(c => c.tool === 'brainly' && c.type === 'note' && !c.meta?.locked);
    if (!items.length) { toast(kind === 'folder' ? 'Every folder is already locked.' : 'Every note is already locked.'); return; }
    let pm;
    pm = modal({ title: kind === 'folder' ? 'Lock a folder' : 'Lock a note', className: 'lv-pick',
      body: h('div', { class: 'lv-list' }, items.map(it => h('button', { class: 'lv-row', type: 'button', onclick: async () => {
        pm.close();
        if (kind === 'folder') await lockFolder(it.id); else await lock.lockNote(it.id, it.description || '');
        paint();
      } }, h('span', { class: 'lv-ic' }, kind === 'folder' ? folderEmoji(it) : (it.meta?.emoji || '📝')), h('span', { class: 'lv-text' }, h('strong', {}, kind === 'folder' ? it.name : it.title))))) });
  };
  paint();
  const off = store.on(() => { if (box.isConnected) paint(); });
  m = modal({ title: 'Locked notes and folders', body: box, className: 'lv-modal', onClose: () => off() });
}
function askNewPasscode() {
  return new Promise(res => {
    let val = null;
    const a = h('input', { class: 'field-input', type: 'password', placeholder: 'New passcode, at least 4 characters', autocomplete: 'off' });
    const b = h('input', { class: 'field-input', type: 'password', placeholder: 'Type it again', autocomplete: 'off' });
    const err = h('p', { class: 'lock-err', role: 'alert' });
    modal({ title: 'New passcode', className: 'lock-modal', body: h('div', { class: 'lock-body' }, a, b, err),
      actions: [{ label: 'Cancel', kind: 'ghost' }, { label: 'Save', kind: 'primary', onClick: () => {
        if (a.value.length < 4) { err.textContent = 'Use at least 4 characters.'; return true; }
        if (a.value !== b.value) { err.textContent = 'They don’t match.'; return true; }
        val = a.value; return false;
      } }], onClose: () => res(val) });
    setTimeout(() => a.focus(), 60);
  });
}
/** Brainly's settings. Kept to what's real today: the palette. This is where more settings go as they arrive. */
function brainSettings(anchor) {
  const pal = palette();
  const row = (ic, label, sub, fn, extra = null) => h('button', { class: 'bs-row', type: 'button', onclick: e => { e.stopPropagation(); fn(); } },
    h('span', { class: 'bs-ic' }, icon(ic)), h('span', { class: 'bs-text' }, h('strong', {}, label), sub ? h('small', {}, sub) : null), extra);
  popover(anchor, h('div', { class: 'bs-pop', role: 'menu', 'data-navoro-id': 'brainly.settings' },
    h('p', { class: 'bs-head' }, 'Brainly'),
    row('lock', 'Locked notes and folders', lock.hasPasscode() ? (() => { const nf = folders().filter(f => f.locked).length, nn = store.cardsWhere(c => c.tool === 'brainly' && c.meta?.locked && !inLockedFolder(c)).length; return `${nf} folder${nf === 1 ? '' : 's'} · ${nn} note${nn === 1 ? '' : 's'}`; })() : 'Keep private things private', () => lockSettings()),
    row('palette', 'Palette', pal.name, () => pickPalette(anchor),
      h('span', { class: 'pal-swatch bs-sw' }, h('span', { class: 'pal-f' }, ...pal.folders.slice(0, 3).map(c => h('i', { style: { background: c } })))))), { className: 'bs-pop-wrap' });
}

export function render() {
  if (!root?.isConnected) return;
  renderDash();
  renderCanvas();
  if (query()) runSearch(true);
}

function runSearch(quiet = false) {
  const q = query();
  if (!quiet) { renderDash(); renderCanvas(); }
  if (!q) { results.hidden = true; return; }
  const inBrainly = store.cardsWhere(c => c.tool === 'brainly' && matches(c, q)).length;
  // Elsewhere in Sedi: the same search as Atom's, so both find the same things in the same order.
  const others = searchCards(q, { limit: 40 }).map(r => r.c).filter(c => c.tool !== 'brainly').slice(0, 10);
  results.hidden = false;
  results.replaceChildren(
    h('div', { class: 'result-note' }, inBrainly ? `${inBrainly} match${inBrainly === 1 ? '' : 'es'} in Brainly, shown below. Everything else is hidden.` : 'No matches in Brainly.'),
    ...(others.length ? [h('div', { class: 'result-sub' }, 'Elsewhere in Sedi'), ...others.map(c => h('button', {
      class: 'result', onclick: () => { results.hidden = true; revealCard(c.id); },
    }, typeIcon(c.type), h('span', { class: 'result-title' }, c.title), h('span', { class: 'result-tool' }, placeOf(c))))] : []));
}

// ---------- My Links ----------
// Anything in My links can wear its own icon: an emoji, one or two letters, and a colour. Without one, Sedi picks.
function favicon(c) {
  const m = c.meta || {};
  const ic = m.icon;
  if (ic && (ic.emoji || ic.letter || ic.color)) {
    const color = ic.color || linkColor(m, c);
    if (ic.emoji) return h('span', { class: 'link-badge word-badge custom', style: { '--tint': color } }, ic.emoji);
    return h('span', { class: 'link-badge custom', style: { background: color, '--tint': color } }, (ic.letter || (m.host || c.title || '?')[0]).toUpperCase());
  }
  const kind = kindOf(c);
  // PDFs and pictures get an emoji from their name on a soft tint, like links: never a tiny blurry preview.
  if (kind === 'pdf') return h('span', { class: 'link-badge word-badge', style: { '--tint': m.color || '#D9825B' } }, smartEmoji(c.title.replace(/[-_.]+/g, ' '), null) || '📄');
  if (kind === 'text') return h('span', { class: 'link-badge', style: { background: '#9AA3AD' } }, '📄');
  if (kind === 'upload') {
    const [k, , , emoji, tint] = fileKind(m.upload);
    return h('span', { class: 'link-badge word-badge', style: { '--tint': m.color || tint } }, smartEmoji(c.title.replace(/[-_.]+/g, ' '), null) || emoji);
  }
  const letter = h('span', { class: 'link-badge', style: { background: linkColor(m, c), '--tint': linkColor(m, c) } }, (m.site || m.host || c.title || '?')[0].toUpperCase());
  // Worked out on this device from the address: the kind of site's emoji (news 📰, video 🎬, code 💻…), or one from the
  // link's own words (recipes 🍳, flights ✈️), or the site's first letter. Nothing is ever fetched from the site itself.
  const fromAddress = m.url ? prettyUrl(m.url).emoji : '';
  const word = fromAddress || smartEmoji(`${c.title} ${m.host || ''} ${(m.url || '').replace(/[/._-]+/g, ' ')}`, null);
  if (word) return h('span', { class: 'link-badge word-badge', style: { '--tint': linkColor(m, c) } }, word);
  return letter;
}

function renderDash() {
  const q = query();
  const input = h('input', { class: 'field-input sm', placeholder: 'Paste a link', 'aria-label': 'Paste a link', 'data-keep': 'link-input', 'data-navoro-id': 'brainly.paste-link' });
  input.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Enter' && input.value.trim()) { addLink(input.value.trim()); input.value = ''; }
  });
  input.addEventListener('paste', e => {
    const t = e.clipboardData.getData('text');
    if (/^https?:\/\//i.test(t.trim())) { e.preventDefault(); addLink(t.trim()); }
  });
  const fileIn = h('input', { type: 'file', multiple: true, hidden: true, onchange: e => { [...e.target.files].forEach(f => addUpload(f, null)); e.target.value = ''; } });
  const looseItems = links(null).filter(c => matches(c, q));
  const loose = h('div', { class: 'link-list loose', dataset: { drop: 'link-list', accept: 'card', lfolder: '' }, 'data-list': '' }, looseItems.map(linkEl));
  if (!looseItems.length && !q) loose.append(h('p', { class: 'empty-hint' }, 'Paste a link, or drop a PDF or text file here.'));
  const stack = h('div', { class: 'lf-stack', dataset: { drop: 'lfolder-stack', accept: 'lfolder', parent: '' }, 'data-list': 'grid' },
    lfChildren(null).filter(f => lfMatches(f, q)).map(linkFolderEl));
  dash.replaceChildren(
    h('div', { class: 'dash-head' }, h('h2', {}, 'My links'),
      h('button', { class: 'chip', title: 'Upload any file (up to 25 MB each)', onclick: () => fileIn.click() }, icon('upload'), 'Upload'),
      h('button', { class: 'chip new-lf', title: 'New folder', onclick: () => addLinkFolder(null) }, icon('folder'), 'Folder')),
    input, fileIn,
    h('div', { class: 'dash-scroll' }, loose, stack));
}

// Colours a link can wear: calm, distinct, readable as a soft tint.
const LINK_COLORS = ['#5B8FD6', '#4FA3A5', '#6FAE7A', '#C9A046', '#D9825B', '#C96B7E', '#9A7FD1', '#6E7A8A'];
function linkEl(c) {
  const m = c.meta || {};
  const kind = kindOf(c);
  // The icon is a button: click it to pick an emoji for this link.
  const badge = h('button', { class: 'link-badge-btn', type: 'button', title: 'Change icon', 'aria-label': `Change the icon for ${c.title}`, onclick: e => {
    e.stopPropagation();
    // A row of colours sits above the emoji: give the link its own colour, so links are easy to tell apart.
    const setColor = col => { store.updateCard(c.id, { meta: { color: col } }, { log: true, logLabel: col ? 'Changed colour' : 'Removed colour' }); closePopovers(); };
    const cur = store.getCard(c.id)?.meta?.color || null;
    const row = h('div', { class: 'ep-colors', role: 'group', 'aria-label': 'Link colour' },
      h('button', { class: `ep-color none ${cur ? '' : 'on'}`, type: 'button', title: 'No colour', 'aria-label': 'No colour', onclick: () => setColor(null) }),
      ...[...palette().links, ...LINK_COLORS.filter(c => !palette().links.includes(c))].map(col => h('button', { class: `ep-color ${cur === col ? 'on' : ''}`, type: 'button', title: 'Colour', 'aria-label': 'Colour', style: { '--sw': col }, onclick: () => setColor(col) })));
    pickEmoji(e.currentTarget, v => store.updateCard(c.id, { meta: { icon: { ...(store.getCard(c.id)?.meta?.icon || {}), emoji: v } } }, { log: true, logLabel: 'Changed icon' }), { top: row });
  } }, favicon(c));
  const el = h('div', { class: `link-card kind-${kind} ${m.color ? 'tinted' : ''}`, dataset: { drag: 'card', id: c.id }, tabindex: 0, title: m.url || m.pdf?.name || c.title, style: m.color ? { '--lc': m.color } : null },
    badge,
    h('span', { class: 'link-text' }, h('span', { class: 'link-title' }, c.title),
      h('span', { class: 'link-host' }, kind === 'link' ? icon('link', 'lh-ic') : null, kind === 'pdf' ? `PDF · ${fmtSize(m.pdf.size || 0)}` : kind === 'upload' ? `${(m.upload.name.split('.').pop() || 'File').toUpperCase()} · ${fmtSize(m.upload.size || 0)}` : kind === 'text' ? 'Text file' : m.site || (m.url ? prettyUrl(m.url).site : '') || m.host || 'Link',
        kind === 'link' ? h('span', { class: 'lh-go', 'aria-hidden': 'true' }, '↗') : null)));
  // SD-F4 / SD-L3: a click previews; the preview has the Open button.
  el.addEventListener('click', e => { if (!e.target.closest('button')) previewItem(el, c.id); });
  el.addEventListener('keydown', e => { if (e.key === 'Enter') previewItem(el, c.id); });
  hoverPreview(el, c);
  el.append(h('button', { class: 'link-task', 'aria-label': `Make a task: ${taskTitleFor(c)}`, title: `Make a task: “${taskTitleFor(c)}”`, onclick: e => { e.stopPropagation(); makeTaskFrom(c); } }, icon('checklist')),
    h('button', { class: 'card-del', 'aria-label': 'Delete', title: 'Delete (you can Undo)', onclick: e => { e.stopPropagation(); trashCard(c.id); } }, icon('x')));
  return el;
}

// From the outside, a folder shows one small dot per thing inside (notes, links and files, folders, each its
// own color), so you can tell at a glance how full it is and with what. Past a dozen, it's a count.
const DOT_MAX = 5; // one dot per thing inside, in its own color; past five it's a quiet "+N"
// Note papers are pale, so each dot uses a deeper shade of the same color to stay readable at 7px.
function deepen(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return hex;
  const n = parseInt(m[1], 16), r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  let hh = 0, s = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
  if (d) hh = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  hh = Math.round(hh * 60 + 360) % 360;
  if (l < 0.72) return hex; // already strong enough
  return `hsl(${hh} ${Math.round(Math.max(s * 100 > 5 ? 45 : 6, Math.min(s * 100, 65)))}% 58%)`;
}
/** A note's accent: the strong colour its dot shows. Its own colour if you set one, else its folder's, else the palette's. */
export const noteAccent = c => (c.meta?.color ? deepen(c.meta.color) : c.meta?.folderId && folderById(c.meta.folderId) ? folderColor(folderById(c.meta.folderId)) : deepen(noteColor(c)));
const dotColor = x => {
  if (x.folder) return x.color || '#A796CB';
  if (kindOf(x) === 'note') return noteAccent(x);
  return x.meta?.color || '#5a8fd6';
};
function dotsRow(items) {
  const kind = x => (x.folder ? 'folder' : kindOf(x) === 'note' ? 'note' : 'link');
  const extra = items.length - DOT_MAX;
  const shown = items.slice(0, extra > 0 ? DOT_MAX - 1 : DOT_MAX); // the "+N" takes the last dot's place
  const label = `${items.length} item${items.length === 1 ? '' : 's'}`;
  return h('div', { class: 'f-dots', role: 'img', 'aria-label': label, title: label },
    shown.map(x => h('i', { class: `fd fd-${kind(x)}`, style: { '--dot': dotColor(x) } })),
    extra > 0 ? h('span', { class: 'fd-more' }, `+${items.length - shown.length}`) : null);
}
const ICON_MAX = 4; // a peek at what's inside, like icons in a folder; past that it's a count
/** Mini icons of a folder's contents: each note's emoji, each link's icon, each subfolder's emoji. */
function iconsRow(items, max = ICON_MAX) {
  const shown = items.slice(0, max);
  return h('div', { class: 'f-icons', 'aria-hidden': 'true' },
    shown.map(x => {
      if (x.folder) return h('span', { class: 'fi fi-folder', title: x.name }, x.emoji || '🗂️');
      if (kindOf(x) === 'note') return h('span', { class: 'fi', title: x.title }, x.meta?.emoji || smartEmoji(x.title));
      const b = favicon(x); b.classList.add('fi-link'); return h('span', { class: 'fi', title: x.title }, b);
    }),
    items.length > max ? h('span', { class: 'fi-more' }, `+${items.length - max}`) : null);
}

// ---------- Link folders: squares in the column; open one in a glass folder view (folders can hold folders) ----------
const lfById = id => linkFolders().find(f => f.id === id);
const lfChildren = pid => linkFolders().filter(f => (f.parentId && lfById(f.parentId) ? f.parentId : null) === (pid || null));
const lfDescendants = id => lfChildren(id).flatMap(f => [f.id, ...lfDescendants(f.id)]);
const lfPath = f => { const names = [f.name]; let p = lfById(f.parentId), guard = 0; while (p && guard++ < 10) { names.unshift(p.name); p = lfById(p.parentId); } return names.join(' › '); };
const lfMatches = (f, q) => !q || f.name.toLowerCase().includes(q) || links(f.id).some(c => matches(c, q)) || lfChildren(f.id).some(x => lfMatches(x, q));
const lfEmoji = f => f.emoji || mostCommonEmoji(links(f.id).map(c => `${c.meta?.url || ''} ${c.title}`), '🔗');
const lfCount = f => { const n = links(f.id).length, k = lfChildren(f.id).length; return [n ? `${n} item${n === 1 ? '' : 's'}` : '', k ? `${k} folder${k === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ') || 'Empty'; };

const FOLDER_TINTS = ['#7FA7D9', '#86AE95', '#C9A46E', '#A796CB', '#C98E8E', '#7FAEBE'];
const folderTint = f => f.color || palette().folders[(Math.max(0, linkFolders().findIndex(x => x.id === f.id)) + 1) % palette().folders.length];
function linkFolderEl(f) {
  const all = links(f.id);
  const subs = lfChildren(f.id);
  const name = h('span', { class: 'lf-name', title: 'Double-click to rename' }, f.name);
  name.addEventListener('dblclick', e => { e.stopPropagation(); editInline(name, { onCommit: v => saveLinkFolder(f.id, { name: v }) }); });
  const tile = h('section', {
    class: 'lf-tile', tabindex: 0, role: 'button', 'aria-label': `${f.name}, ${lfCount(f)}. Open folder`, style: { '--fc': folderTint(f) },
    dataset: { drag: 'lfolder', id: f.id, lfolder: f.id, drop: 'lf-into', accept: 'card lfolder', into: f.id },
  },
  h('button', { class: 'lf-emoji', 'aria-label': 'Change folder emoji', title: 'Change emoji', onclick: e => { e.stopPropagation(); pickEmoji(e.currentTarget, v => saveLinkFolder(f.id, { emoji: v })); } }, lfEmoji(f)),
  h('div', { class: 'lf-tile-text' }, name, h('span', { class: 'lf-count' }, lfCount(f)),
    all.length || subs.length ? dotsRow([...subs.map(x => ({ folder: true, name: x.name, color: folderTint(x) })), ...all]) : null),
  h('button', { class: 'card-del', 'aria-label': `Delete folder ${f.name}`, title: 'Delete folder (what’s inside moves up a level)', onclick: e => { e.stopPropagation(); deleteLinkFolder(f); } }, icon('x')));
  tile.addEventListener('click', e => { if (!e.target.closest('button') && !name.isContentEditable) openLinkFolder(f.id, tile); });
  tile.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target === tile) openLinkFolder(f.id, tile); });
  return tile;
}

/** The glass folder: a frosted panel over a blurred page, like opening a folder on an iPhone home screen. */
let glass = null;
function openLinkFolder(fid, fromEl) {
  closeGlass(true);
  const backdrop = h('div', { class: 'glass-backdrop', role: 'dialog', 'aria-modal': 'true' });
  const panel = h('div', { class: 'glass-folder' });
  backdrop.append(panel);
  if (fromEl) {
    const r = fromEl.getBoundingClientRect();
    panel.style.setProperty('--from-x', `${r.left + r.width / 2 - innerWidth / 2}px`);
    panel.style.setProperty('--from-y', `${r.top + r.height / 2 - innerHeight / 2}px`);
  }
  backdrop.addEventListener('pointerdown', e => { if (e.target === backdrop) closeGlass(); });
  const fileIn = h('input', { type: 'file', multiple: true, hidden: true, onchange: e => { [...e.target.files].forEach(file => addUpload(file, glass?.fid)); e.target.value = ''; } });
  const paint = () => {
    const f = lfById(glass.fid);
    if (!f) return closeGlass();
    const parent = lfById(f.parentId);
    const title = h('input', { class: 'glass-title', value: f.name, size: Math.max(4, f.name.length + 1), 'aria-label': 'Folder name', spellcheck: false });
    title.addEventListener('input', () => { title.size = Math.max(4, title.value.length + 1); });
    title.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') title.blur(); if (e.key === 'Escape') { title.value = f.name; title.blur(); } });
    title.addEventListener('change', () => { const v = title.value.trim(); if (v && v !== f.name) saveLinkFolder(f.id, { name: v }); });
    const subs = lfChildren(f.id), items = links(f.id);
    // Folders and files sit in their own labelled rows, and folders look like folders (tab, colour, count).
    const folderRow = subs.length ? h('div', { class: 'glass-section' },
      h('span', { class: 'glass-section-label' }, icon('folder'), `Folders · ${subs.length}`),
      h('div', { class: 'glass-grid glass-folders', dataset: { drop: 'lfolder-stack', accept: 'lfolder', parent: f.id }, 'data-list': 'grid' }, subs.map(x => {
        const n = links(x.id).length + lfChildren(x.id).length;
        const t = h('div', { class: 'glass-item glass-sub', tabindex: 0, title: `${x.name}: ${lfCount(x)}`, dataset: { drag: 'lfolder', id: x.id, drop: 'lf-into', accept: 'card lfolder', into: x.id } },
          h('span', { class: 'folder-shape', style: { '--fc': folderTint(x) } }, h('span', { class: 'folder-emoji' }, lfEmoji(x)), n ? h('span', { class: 'folder-badge' }, n) : null),
          h('span', { class: 'glass-label' }, x.name),
          h('button', { class: 'glass-del', type: 'button', 'aria-label': `Delete folder ${x.name}`, title: 'Delete folder (what’s inside moves up a level)', onclick: e => { e.stopPropagation(); deleteLinkFolder(x); } }, icon('x')));
        t.addEventListener('click', e => { if (e.target.closest('.glass-del')) return; glass.fid = x.id; paint(); });
        t.addEventListener('keydown', e => { if (e.key === 'Enter') { glass.fid = x.id; paint(); } });
        return t;
      }))) : null;
    // Adding is right where the things are: three clear tiles lead the grid (a link, a file or PDF, a folder).
    const linkBox = h('div', { class: 'glass-add', hidden: !glass.adding }, icon('link'), (() => {
      const inp = h('input', { class: 'field-input sm glass-link-in', placeholder: 'Paste a link, then Enter', 'aria-label': `Add a link to ${f.name}`, inputmode: 'url' });
      inp.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Escape') { glass.adding = false; paint(); } if (e.key === 'Enter' && inp.value.trim()) { if (addLink(inp.value, f.id)) { inp.value = ''; toast(`Added to ${f.name}`); } } });
      inp.addEventListener('paste', () => setTimeout(() => { const v = inp.value.trim(); if (/^https?:\/\/\S+$/i.test(v) && addLink(v, f.id)) { inp.value = ''; toast(`Added to ${f.name}`); } }, 0));
      if (glass.adding) setTimeout(() => inp.focus(), 30);
      return inp;
    })());
    const tile = (ic, label, fn) => h('button', { class: 'glass-item glass-add-tile', type: 'button', onclick: fn }, h('span', { class: 'glass-icon add' }, icon(ic)), h('span', { class: 'glass-label' }, label));
    const grid = h('div', { class: 'glass-grid', dataset: { drop: 'link-list', accept: 'card', lfolder: f.id }, 'data-list': 'grid' },
      items.map(c => {
        const t = h('div', { class: 'glass-item', tabindex: 0, dataset: { drag: 'card', id: c.id }, title: c.meta?.url || c.title },
          h('span', { class: 'glass-icon' }, favicon(c)), h('span', { class: 'glass-label' }, c.title),
          h('button', { class: 'glass-del', type: 'button', 'aria-label': `Delete ${c.title}`, title: 'Delete (you can Undo)', onclick: e => { e.stopPropagation(); trashCard(c.id); } }, icon('x')));
        t.addEventListener('click', e => { if (e.target.closest('.glass-del')) return; previewItem(t, c.id); });
        hoverPreview(t, c);
        t.addEventListener('keydown', e => { if (e.key === 'Enter') previewItem(t, c.id); });
        return t;
      }),
      // Adding sits at the end of the grid, like the last tile in an app folder.
      tile('link', 'Add link', () => { glass.adding = !glass.adding; paint(); }),
      tile('upload', 'Add file', () => fileIn.click()),
      tile('folder', 'New folder', () => addLinkFolder(f.id)));
    if (!items.length && !subs.length) grid.prepend(h('p', { class: 'glass-empty' }, 'Nothing here yet. Add a link or a file, or drop one in.'));
    const fileRow = h('div', { class: 'glass-section glass-files' }, subs.length ? h('span', { class: 'glass-section-label' }, icon('link'), `Links & files · ${items.length}`) : null, linkBox, grid);
    panel.replaceChildren(
      h('div', { class: 'glass-top' },
        parent ? h('button', { class: 'glass-back', type: 'button', onclick: () => { glass.fid = parent.id; paint(); } }, icon('chevL'), parent.name) : h('span'),
        h('div', { class: 'glass-top-right' },
          h('button', { class: 'glass-close glass-dot', type: 'button', title: 'Change colour', 'aria-label': 'Change folder colour', style: { '--sw': folderTint(f) },
            onclick: e => pickFolderColor(e.currentTarget, { ...f, color: f.color || folderTint(f) }, col => { saveLinkFolder(f.id, { color: col }); backdrop.style.setProperty('--fc', col || folderTint({ ...f, color: null })); }) }),
          h('button', { class: 'glass-close', type: 'button', 'aria-label': 'Folder options', title: 'Move out, delete', onclick: e => {
            const item = (ic, label, fn, cls = '') => h('button', { class: `cm-item ${cls}`, type: 'button', onclick: ev => { ev.stopPropagation(); closePopovers(); fn(); } }, icon(ic), label);
            popover(e.currentTarget, h('div', { class: 'card-menu', role: 'menu' },
              parent ? item('chevL', `Move out of ${parent.name}`, () => { const to = lfById(parent.parentId) ? parent.parentId : null; saveLinkFolder(f.id, { parentId: to }); toast(`Moved ${f.name} to ${to ? lfById(to).name : 'My links'}`); }) : null,
              parent ? h('hr') : null,
              item('trash', 'Delete folder…', async () => {
                const n = lfAllItems(f.id).length, k = lfDescendants(f.id).length;
                const what = [n ? `${n} item${n === 1 ? '' : 's'}` : '', k ? `${k} folder${k === 1 ? '' : 's'}` : ''].filter(Boolean).join(' and ');
                const choice = await askDeleteFolder(f.name, what, parent ? `“${parent.name}”` : 'My links');
                const ff = lfById(glass?.fid);
                if (!choice || !ff) return;
                closeGlass();
                if (choice === 'keep') deleteLinkFolder(ff); else deleteLinkFolderAll(ff);
              }, 'danger')), { className: 'card-menu-pop glass-menu-pop' });
          } }, icon('more')),
          h('button', { class: 'glass-close', type: 'button', 'aria-label': 'Close folder', onclick: () => closeGlass() }, icon('x')))),
      // The folder's icon sits by its name; click it to change it and see the new one right away.
      h('div', { class: 'glass-head' },
        h('button', { class: 'glass-emoji', type: 'button', title: 'Change icon', 'aria-label': 'Change folder icon', onclick: e => pickEmoji(e.currentTarget, v => saveLinkFolder(f.id, { emoji: v })) }, lfEmoji(f)),
        title),
      h('p', { class: 'glass-sub-line' }, `${lfCount(f)}${parent ? ` · in ${lfPath(parent)}` : ''}`),
      // While something is being dragged, this strip takes it back out a level.
      h('div', { class: 'glass-out', dataset: { drop: 'lf-out', accept: 'card lfolder', to: f.parentId && parent ? parent.id : '' } },
        icon('chevL'), `Drop here to move out to ${parent ? parent.name : 'My links'}`),
      h('div', { class: 'glass-scroll' }, folderRow, fileRow),
      fileIn);
  };
  glass = { fid, backdrop, paint, unsub: store.on(() => glass && paint()) };
  backdrop.style.setProperty('--fc', folderTint(lfById(fid) || {}));
  document.body.append(backdrop);
  paint();
  requestAnimationFrame(() => backdrop.classList.add('in'));
}
function closeGlass(instant = false) {
  if (!glass) return;
  const g = glass; glass = null;
  g.unsub?.();
  if (instant) { g.backdrop.remove(); return; }
  g.backdrop.classList.remove('in'); g.backdrop.classList.add('out');
  setTimeout(() => g.backdrop.remove(), 260);
}
document.addEventListener('keydown', e => { if (e.key === 'Escape' && glass && !document.querySelector('.popover, .modal-backdrop')) closeGlass(); });

function moveIntoLinkFolder(id, lfid, index) {
  const c = store.getCard(id);
  if (!c) return false;
  if (c.tool === 'brainly' && c.type === 'link') {
    store.updateCard(id, { meta: { linkFolderId: lfid } }, { silent: true });
  } else {
    const url = (`${c.title} ${flatten(c)}`.match(/https?:\/\/\S+/) || [])[0];
    const meta = { linkFolderId: lfid, ...(url ? { url, host: prettyUrl(url).host } : { file: true }) };
    routeCard(id, { tool: 'brainly', type: 'link', meta });
    if (c.tool === 'brainly') store.updateCard(id, { type: 'link', meta }, { replaceMeta: true, silent: true });
  }
  reorder(links(lfid), id, index);
}
registerDrop('link-list', ({ id, data, index }) => moveIntoLinkFolder(id, data.lfolder || null, index));
// Drop a link on a folder to file it; drop a folder on a folder to nest it.
registerDrop('lf-into', {
  hit: ({ kind, x, y, rect }) => kind !== 'lfolder' || (x > rect.left + rect.width * 0.22 && x < rect.right - rect.width * 0.22 && y > rect.top + rect.height * 0.2 && y < rect.bottom - rect.height * 0.2),
  accepts: ({ kind, id, data }) => kind !== 'lfolder' || (id !== data.into && !lfDescendants(id).includes(data.into)),
  drop: ({ kind, id, data }) => {
    if (kind === 'lfolder') { saveLinkFolder(id, { parentId: data.into }); toast(`Moved into ${lfById(data.into)?.name}`); return; }
    moveIntoLinkFolder(id, data.into, null);
    toast(`Filed in ${lfById(data.into)?.name}`);
  },
});
// SD-F5: folders reorder by drag, in the column and inside a glass folder. Dropping in the column's
// folder grid also takes a folder back to the top level.
registerDrop('lfolder-stack', ({ kind, id, data, index }) => {
  if (kind !== 'lfolder') return false;
  const parentId = data.parent || null;
  if (parentId && (parentId === id || lfDescendants(id).includes(parentId))) return false;
  const list = linkFolders();
  const moving = list.find(f => f.id === id);
  if (!moving) return false;
  const rest = list.filter(f => f.id !== id);
  const sibs = rest.filter(f => (f.parentId && lfById(f.parentId) ? f.parentId : null) === parentId);
  const before = sibs[index ?? sibs.length];
  const at = before ? rest.indexOf(before) : (sibs.length ? rest.indexOf(sibs.at(-1)) + 1 : rest.length);
  rest.splice(at, 0, { ...moving, parentId });
  store.set('linkFolders', rest);
  if ((moving.parentId || null) !== parentId) toast(`Moved ${moving.name} to ${parentId ? lfById(parentId)?.name : 'My links'}`);
});
// Out of a folder, one level up (the strip at the top of the glass folder).
registerDrop('lf-out', ({ kind, id, data }) => {
  const to = data.to || null;
  if (kind === 'lfolder') saveLinkFolder(id, { parentId: to });
  else moveIntoLinkFolder(id, to, null);
  toast(`Moved out to ${to ? lfById(to)?.name : 'My links'}`);
});

function addLink(raw, lfid = null) {
  let url = raw.trim();
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  // A real web address: no spaces, and a host with a dot (or localhost).
  let ok = false;
  try { const u = new URL(url); ok = !/\s/.test(raw.trim()) && /^https?:$/.test(u.protocol) && (u.hostname.includes('.') || u.hostname === 'localhost'); } catch {}
  if (!ok) { toast('That doesn’t look like a link. To save a thought, add a note instead.'); return false; }
  const { host, title, site, emoji } = prettyUrl(url);
  return store.createCard({ type: 'link', tool: 'brainly', title, description: url, meta: { url, host, site, ...(emoji ? { icon: { emoji } } : {}), linkFolderId: lfid, order: links(lfid).length } }) || true;
}
async function addTextFile(file, lfid = null) {
  const text = await file.text();
  store.createCard({ type: 'link', tool: 'brainly', title: file.name.replace(/\.[^.]+$/, ''), description: text, meta: { file: true, linkFolderId: lfid, order: links(lfid).length } });
  toast(`Added ${file.name}`);
}
/** Any file: PDFs and text open in Sedi; everything else is kept on this device and opens in its own app. */
async function addUpload(file, lfid = null) {
  if (!file) return;
  if (file.size > MAX_UPLOAD) return toast(`“${file.name}” is ${fmtSize(file.size)}. The upload limit is 25 MB per file.`, { code: 'UPLOAD_TOO_LARGE' });
  if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') return addPdf(file, lfid);
  if ((/\.(txt|md|markdown)$/i.test(file.name) || file.type === 'text/plain' || file.type === 'text/markdown') && file.size <= 2e6) return addTextFile(file, lfid);
  const fileId = uuid();
  try { await store.putFile(fileId, file); } catch { return toast('Couldn’t save that file on this device. It may be out of space.', { code: 'STORAGE_FULL' }); }
  store.createCard({ type: 'link', tool: 'brainly', title: file.name.replace(/\.[^.]+$/, ''), description: '',
    meta: { upload: { fileId, name: file.name, size: file.size, type: file.type || '' }, linkFolderId: lfid, order: links(lfid).length } });
  toast(`Added ${file.name}`);
}
// Files only open in a tab when they're a type the browser shows safely (PDF, images, plain text),
// re-wrapped with that exact type. Anything else (HTML, SVG…) downloads instead, so it can never run as Sedi.
const VIEWABLE = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'text/plain']);
async function openUpload(up, download = false) {
  const blob = await store.getFile(up.fileId);
  if (!blob) return toast('That file isn’t on this device any more.');
  const viewable = !download && VIEWABLE.has(blob.type);
  const url = URL.createObjectURL(new Blob([blob], { type: viewable ? blob.type : 'application/octet-stream' }));
  const a = h('a', { href: url, target: '_blank', rel: 'noopener', ...(viewable ? {} : { download: up.name || 'file' }) });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60e3);
}
/** SD-F2: PDFs are saved on this device and included in Download data. */
async function addPdf(file, lfid) {
  if (!file) return;
  if (file.size > MAX_PDF) return toast(`${file.name} is over 25 MB. Smaller PDFs only, please.`, { code: 'UPLOAD_TOO_LARGE' });
  const fileId = uuid();
  try { await store.putFile(fileId, file); } catch { return toast('Couldn’t save that PDF on this device.'); }
  store.createCard({ type: 'link', tool: 'brainly', title: file.name.replace(/\.pdf$/i, ''), description: '', meta: { pdf: { fileId, name: file.name, size: file.size }, linkFolderId: lfid, order: links(lfid).length } });
  toast(`Added ${file.name}`);
}
function setupFileDrop() {
  dash.addEventListener('dragover', e => { if ([...e.dataTransfer.types].some(t => t === 'Files' || t === 'text/uri-list')) { e.preventDefault(); dash.classList.add('drop-over'); } });
  dash.addEventListener('dragleave', e => { if (!dash.contains(e.relatedTarget)) dash.classList.remove('drop-over'); });
  dash.addEventListener('drop', e => {
    e.preventDefault(); dash.classList.remove('drop-over');
    const target = e.target.closest('.lf-tile')?.dataset.id || null;
    const all = [...e.dataTransfer.files];
    all.forEach(f => addUpload(f, target));
    const uri = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
    if (!all.length && /^https?:\/\//i.test(uri?.trim() || '')) {
      const name = target ? linkFolders().find(x => x.id === target)?.name : null;
      if (addLink(uri.trim().split('\n')[0], target)) toast(name ? `Added to ${name}` : 'Added to My links');
    }
  });
}
// Paste a link anywhere in Brainly (not into a field) and it's saved to My links, with Undo.
document.addEventListener('paste', e => {
  if (!dash?.isConnected || document.querySelector('.modal-backdrop')) return;
  const t = e.target;
  if (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
  const text = (e.clipboardData?.getData('text/plain') || '').trim();
  if (!/^https?:\/\/\S+$/i.test(text)) return;
  e.preventDefault();
  const card = addLink(text);
  if (card) toast(`Added “${card.title || 'link'}” to My links`, { action: 'Undo', onAction: () => card.id && store.deleteCard(card.id) });
});
function saveLinkFolder(id, patch) { store.set('linkFolders', linkFolders().map(x => (x.id === id ? { ...x, ...patch } : x))); }
function addLinkFolder(parentId = null) {
  const f = { id: uuid(), name: 'New folder', ...(parentId ? { parentId } : {}) };
  store.set('linkFolders', [...linkFolders(), f]);
  if (parentId) { toast('Folder added. Click it to rename or fill it.'); return; }
  // Open the new folder right away with its name selected, ready to type.
  setTimeout(() => { const tile = dash.querySelector(`.lf-tile[data-id="${f.id}"]`); openLinkFolder(f.id, tile); setTimeout(() => { const t = document.querySelector('.glass-title'); t?.focus(); t?.select(); }, 280); }, 60);
}
export function deleteLinkFolder(f) {
  const up = f.parentId && lfById(f.parentId) ? f.parentId : null;
  const moved = links(f.id);
  moved.forEach(c => store.updateCard(c.id, { meta: { linkFolderId: up } }, { silent: true }));
  const prev = linkFolders();
  store.set('linkFolders', prev.filter(x => x.id !== f.id).map(x => (x.parentId === f.id ? { ...x, parentId: up } : x)));
  const where = up ? lfById(up)?.name : 'My links';
  toast(`Removed folder ${f.name}${moved.length || lfChildren(f.id).length ? `. What was inside moved to ${where}.` : ''}`, {
    action: 'Undo', onAction: () => { store.set('linkFolders', prev); moved.forEach(c => store.updateCard(c.id, { meta: { linkFolderId: f.id } }, { silent: true })); store.notify(); },
  });
}
const lfAllItems = fid => [fid, ...lfDescendants(fid)].flatMap(id => links(id));
/** Delete a folder, its folders, and every link and file in them. One Undo brings it all back. */
function deleteLinkFolderAll(f) {
  const prev = linkFolders(), gone = new Set([f.id, ...lfDescendants(f.id)]);
  const removed = lfAllItems(f.id).map(c => store.deleteCard(c.id, { silent: true })).filter(Boolean);
  store.set('linkFolders', prev.filter(x => !gone.has(x.id)));
  store.notify();
  toast(`Deleted ${f.name}${removed.length ? ` and ${removed.length} item${removed.length === 1 ? '' : 's'}` : ''}`, {
    action: 'Undo', onAction: () => { store.set('linkFolders', prev); removed.forEach(c => store.restoreCard(c)); store.notify(); },
  });
}
/** Deleting a folder that holds things asks one clear question: keep what's inside, or delete it all.
 *  Resolves 'keep', 'all', or null (cancelled). An empty folder just asks to confirm. */
function askDeleteFolder(name, what, where) {
  return new Promise(res => {
    let done = false;
    const pick = v => () => { done = true; res(v); };
    if (!what) {
      modal({ title: `Delete “${name}”?`, body: h('p', { class: 'muted' }, 'It’s empty. You can Undo right after.'),
        actions: [{ label: 'Cancel', kind: 'ghost', onClick: pick(null) }, { label: 'Delete folder', kind: 'danger', onClick: pick('all') }],
        onClose: () => { if (!done) res(null); } });
      return;
    }
    modal({ title: `Delete “${name}”?`, className: 'del-folder-modal',
      body: h('div', { class: 'del-choice' },
        h('p', { class: 'muted' }, `It holds ${what}. What should happen to them?`),
        h('p', { class: 'del-note' }, `Keep them: they move to ${where}, and only the folder goes.`),
        h('p', { class: 'del-note' }, 'Delete everything: the folder and all that’s in it go. You can Undo right after.')),
      actions: [{ label: 'Cancel', kind: 'ghost', onClick: pick(null) }, { label: 'Keep them', kind: 'ghost', onClick: pick('keep') }, { label: 'Delete everything', kind: 'danger', onClick: pick('all') }],
      onClose: () => { if (!done) res(null); } });
  });
}
export function trashLinkFolder(id) { const f = linkFolders().find(x => x.id === id); if (f) deleteLinkFolder(f); }

/** SD-F4 / SD-L3 / SD-A3: preview one link, PDF or text file. */
function previewItem(anchor, id) {
  const c = store.getCard(id);
  if (!c) return;
  const m = c.meta || {};
  const kind = kindOf(c);
  const title = h('input', { class: 'field-input sm', value: c.title, 'aria-label': 'Title' });
  withMic(title, { label: 'Dictate the title', subtle: true });
  title.addEventListener('change', () => title.value.trim() && store.updateCard(id, { title: title.value.trim() }, { log: true }));
  title.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') title.blur(); });
  const rows = [];
  if (kind === 'link') {
    rows.push(h('div', { class: 'peek-url' }, m.url),
      h('div', { class: 'peek-actions' },
        h('a', { class: 'btn sm primary', href: safeUrl(m.url), target: '_blank', rel: 'noopener noreferrer' }, icon('external'), 'Open link'),
        h('button', { class: 'chip', onclick: () => { closePopovers(); openMoveDialog(id); } }, icon('move'), 'Move to…')),
      h('label', { class: 'peek-toggle' },
        h('input', { type: 'checkbox', checked: linkPreviewsOn(), onchange: e => store.setPref('linkPreviews', e.target.checked) }),
        h('span', {}, h('b', {}, 'Page previews on hover. '), 'Shows a picture of the page when you hover a link. Uses WordPress.com’s screenshot service, which sees the link’s address (never your notes).')));
  } else if (kind === 'pdf') {
    const drive = h('input', { class: 'field-input sm', value: m.driveUrl || '', placeholder: 'Paste a Google Drive link', 'aria-label': 'Google Drive link' });
    drive.addEventListener('change', () => store.updateCard(id, { meta: { driveUrl: drive.value.trim() || null } }, { log: true, logLabel: 'Linked to Google Drive' }));
    drive.addEventListener('keydown', e => e.stopPropagation());
    const status = h('span', { class: 'muted small' });
    rows.push(h('div', { class: 'muted small' }, `${m.pdf.name} · ${fmtSize(m.pdf.size || 0)} · saved on this device`),
      h('div', { class: 'peek-actions' },
        h('button', { class: 'btn sm primary', onclick: () => openPdf(m.pdf) }, icon('external'), 'Open PDF'),
        h('button', { class: 'chip', onclick: () => { closePopovers(); openMoveDialog(id); } }, icon('move'), 'Move to…'),
        safeUrl(m.driveUrl) ? h('a', { class: 'chip', href: safeUrl(m.driveUrl), target: '_blank', rel: 'noopener noreferrer' }, icon('external'), 'Open in Drive')
          : h('button', { class: 'chip', onclick: async () => {
            status.textContent = 'Uploading to Google Drive…';
            try { const blob = await store.getFile(m.pdf.fileId); const url = await google.uploadToDrive(m.pdf.name, blob); store.updateCard(id, { meta: { driveUrl: url } }, { log: true, logLabel: 'Saved to Google Drive' }); status.textContent = 'Saved to Drive.'; }
            catch (err) { status.textContent = err.message; }
          } }, icon('upload'), 'Save to Google Drive')),
      h('label', { class: 'field-label' }, 'Google Drive link'), drive, status);
  } else if (kind === 'upload') {
    const up = m.upload;
    const [k] = fileKind(up);
    const media = h('div', { class: 'peek-media' });
    if (k === 'image') store.getFile(up.fileId).then(blob => { if (blob) media.append(h('img', { src: URL.createObjectURL(blob), alt: up.name })); });
    rows.push(media, h('div', { class: 'muted small' }, `${up.name} · ${fmtSize(up.size || 0)} · saved on this device`),
      h('div', { class: 'peek-actions' },
        h('button', { class: 'btn sm primary', onclick: () => openUpload(up) }, icon('external'), 'Open'),
        h('button', { class: 'chip', onclick: () => openUpload(up, true) }, icon('download'), 'Download'),
        h('button', { class: 'chip', onclick: () => { closePopovers(); openMoveDialog(id); } }, icon('move'), 'Move to…')));
  } else {
    rows.push(h('div', { class: 'peek-text' }, (c.description || '').slice(0, 700) || 'Empty file.'),
      h('div', { class: 'peek-actions' }, h('button', { class: 'chip', onclick: () => { closePopovers(); openEditor(id, { title: 'Text file' }); } }, icon('pencil'), 'Open'),
        h('button', { class: 'chip', onclick: () => { closePopovers(); openMoveDialog(id); } }, icon('move'), 'Move to…')));
  }
  const taskName = taskTitleFor(c);
  rows.push(h('div', { class: 'peek-task' },
    h('button', { class: 'chip task-chip', title: `Adds “${taskName}” to To do in Taskly`, onclick: () => { closePopovers(); makeTaskFrom(c); } }, icon('checklist'), 'Make a task'),
    h('span', { class: 'muted small' }, `“${taskName}”`)));
  rows.push(iconRow(c));
  rows.push(h('div', { class: 'peek-delete' }, h('button', { class: 'chip danger-text', type: 'button', onclick: () => { closePopovers(); trashCard(id); } }, icon('trash'), kind === 'link' ? 'Delete link' : 'Delete file')));
  popover(anchor, h('div', { class: 'item-peek' }, h('div', { class: 'item-peek-head' }, favicon(c), title), ...rows), { className: 'item-peek-pop' });
}
/** A task named for the thing: PDFs and files get reviewed, links get read. */
function taskTitleFor(c) {
  const kind = kindOf(c);
  const name = (c.title || c.meta?.host || 'this').trim();
  return kind === 'link' ? `Read article from ${name}` : `Review ${name}`;
}
function makeTaskFrom(c) {
  const m = c.meta || {};
  const description = m.url || (m.pdf ? `PDF in Brainly: ${m.pdf.name}` : m.upload ? `File in Brainly: ${m.upload.name}` : `From Brainly: ${c.title}`);
  const t = addTaskFrom({ title: taskTitleFor(c), description, meta: { fromCardId: c.id, ...(m.url ? { url: m.url } : {}) } });
  if (!t) return;
  toast(`Added to Taskly: ${t.title}`, { action: 'Show', onAction: () => revealCard(t.id) });
}
async function openPdf(pdf) {
  const blob = await store.getFile(pdf.fileId);
  if (!blob) return toast('That PDF isn’t on this device any more.');
  const url = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
  const w = window.open(url, '_blank', 'noopener');
  if (!w) {
    const a = h('a', { href: url, target: '_blank', rel: 'noopener' });
    document.body.append(a); a.click(); a.remove();
  }
  setTimeout(() => URL.revokeObjectURL(url), 60e3);
}

// ---------- Canvas: notes (rounded squares) + folders ----------
function renderCanvas() {
  hidePeek();
  const q = query();
  const cw = canvas.clientWidth || 900, ch = canvas.clientHeight || 600;
  const place = (el, x, y, w, hh) => { el.style.left = clamp(x ?? 24, 8, Math.max(8, cw - w - 8)) + 'px'; el.style.top = clamp(y ?? 24, 8, Math.max(8, ch - hh - 8)) + 'px'; return el; };
  const nodes = [
    ...topFolders().filter(f => folderMatches(f, q)).map(f => place(folderEl(f), f.x, f.y, FOLDER_W, FOLDER_H)),
    ...canvasNotes().filter(c => matches(c, q)).map(c => place(noteEl(c), c.meta?.x, c.meta?.y, NOTE, NOTE)),
  ];
  canvas.replaceChildren(...nodes);
  if (!nodes.length) canvas.append(h('div', { class: 'canvas-empty' }, q ? 'Nothing here matches.' : 'Start a note or a folder. Drag notes onto folders to file them.'));
}

// Locked things look like everything else on the board. When you lock one, its tile plays a short lock
// animation once, then goes back to normal: only opening it shows that it's locked.
// Waits until no window is open over the board, then plays once on that tile. The board can redraw while it
// plays, so a redrawn tile picks the animation up where it was (lockBadge).
let playing = { id: null, start: 0 };
function lockBadge(el, id) {
  const gone = Date.now() - playing.start;
  if (playing.id !== id || gone > 1500) return;
  const delay = `${-gone}ms`;
  const badge = h('span', { class: 'lock-flourish', 'aria-hidden': 'true', style: { animationDelay: delay } }, h('span', { class: 'lf-body', style: { animationDelay: delay } }, icon('lock')));
  badge.querySelector('svg')?.style.setProperty('animation-delay', delay);
  el.append(badge);
  setTimeout(() => badge.remove(), 1500 - gone);
}
export function markJustLocked(id) {
  const started = Date.now();
  const tryPlay = () => {
    if (Date.now() - started > 15000) return;
    const sel = `.b-note[data-id="${id}"], .b-folder[data-id="${id}"]`;
    if (document.querySelector('.modal-backdrop') || !document.querySelector(sel)) { setTimeout(tryPlay, 200); return; }
    setTimeout(() => { playing = { id, start: Date.now() }; const t = document.querySelector(sel); if (t) lockBadge(t, id); }, 250);
  };
  tryPlay();
}
addEventListener('sedi:locked', e => markJustLocked(e.detail));
function noteEl(c) {
  const emoji = h('button', { class: 'note-emoji', 'aria-label': 'Change emoji', title: 'Change emoji', onclick: e => { e.stopPropagation(); pickEmoji(e.currentTarget, v => store.updateCard(c.id, { meta: { emoji: v } })); } }, c.meta?.emoji || smartEmoji(c.title));
  // The first line and the last edit show only in the phone list (styles hide them on the desktop canvas).
  const locked = !!c.meta?.locked;
  const snip = locked ? '' : stripHtml(c.description || '').replace(/\s+/g, ' ').trim().slice(0, 140);
  const el = h('article', { class: 'b-note', dataset: { drag: 'card', id: c.id }, tabindex: 0, 'aria-label': locked ? `${c.title} (locked)` : c.title, style: { '--note': noteColor(c) } },
    emoji, h('span', { class: 'b-note-title' }, c.title),
    h('span', { class: 'b-note-snip' }, snip), h('span', { class: 'b-note-when' }, relTime(c.updatedAt)));
  // Duplicate on hover: the quickest way to start a new note from an old one.
  cardChrome(el, c, () => openNote(c.id), { onDuplicate: nid => { hidePeek(); duplicateNote(nid); } });
  // Speak into a note without opening it: a mic shows on hover, at the start of the card's bottom line.
  if (!locked) el.append(h('span', { class: 'b-note-mic' }, dictateButton(c.id)));
  el.removeAttribute('title');
  lockBadge(el, c.id);
  el.addEventListener('click', e => { if (e.sediOpened) return; if (!e.target.closest('button')) { hidePeek(); openNote(c.id); } });
  el.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target === el) openNote(c.id); });
  el.addEventListener('pointerenter', () => showPeek(el, c.id));
  el.addEventListener('pointerleave', hidePeek);
  return el;
}

const folderEmoji = f => f.emoji || mostCommonEmoji(folderNotes(f.id).map(n => `${n.title} ${stripHtml(n.description)}`), '🗂️');
function folderEl(f) {
  const notes = folderNotes(f.id).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)); // same order as inside the folder
  const subs = childFolders(f.id);
  const emoji = folderEmoji(f);
  const name = h('span', { class: 'bf-name' }, f.name);
  name.addEventListener('dblclick', e => { e.stopPropagation(); editInline(name, { onCommit: v => saveFolder(f.id, { name: v }) }); });
  const count = [notes.length ? `${notes.length} note${notes.length === 1 ? '' : 's'}` : '', subs.length ? `${subs.length} folder${subs.length === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ') || 'Empty';
  const el = h('div', {
    class: 'b-folder', tabindex: 0, style: { '--folder': folderColor(f) },
    dataset: { drag: 'bfolder', id: f.id, drop: 'brainly-folder', accept: 'card bfolder', folder: f.id },
  },
  h('div', { class: 'bf-tab' }),
  h('div', { class: 'bf-body' },
    h('button', { class: 'bf-emoji', 'aria-label': 'Change folder emoji', title: 'Change emoji', onclick: e => { e.stopPropagation(); pickEmoji(e.currentTarget, v => saveFolder(f.id, { emoji: v })); } }, emoji),
    name,
    (notes.length || subs.length) ? dotsRow([...subs.map(s => ({ folder: true, name: s.name, color: folderColor(s) })), ...notes]) : null,
    h('span', { class: 'bf-count' }, count)));
  el.addEventListener('click', e => { if (!e.target.closest('button') && !name.isContentEditable) openFolderGuarded(f.id); });
  el.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target === el) openFolderGuarded(f.id); });
  if (folderLocked(f.id)) el.setAttribute('aria-label', `${f.name} (locked)`);
  lockBadge(el, f.id);
  return el;
}

// ---------- Change a link's icon ----------
const ICON_COLORS = ['#8E9BC9', '#5a8fd6', '#7FAEBE', '#86AE95', '#C9A46E', '#d98a5f', '#C98E8E', '#c27ba0', '#A796CB', '#6b7280'];
function iconRow(c) {
  const id = c.id;
  const cur = () => store.getCard(id)?.meta?.icon || null;
  const set = patch => { const next = patch === null ? null : { ...(cur() || {}), ...patch }; store.updateCard(id, { meta: { icon: next } }, { log: true, logLabel: 'Changed icon' }); paint(); };
  const preview = h('span', { class: 'ic-preview' });
  const letter = h('input', { class: 'field-input sm ic-letter', maxlength: 2, placeholder: 'Ab', 'aria-label': 'Letters for the icon', value: cur()?.letter || '' });
  letter.addEventListener('keydown', e => e.stopPropagation());
  letter.addEventListener('input', () => { const v = letter.value.trim(); set({ letter: v || null, emoji: v ? null : cur()?.emoji || null }); });
  const swatches = h('div', { class: 'ic-colors', role: 'radiogroup', 'aria-label': 'Icon colour' });
  const paint = () => {
    const card = store.getCard(id); if (!card) return;
    preview.replaceChildren(favicon(card));
    const head = preview.closest('.item-peek')?.querySelector('.item-peek-head > .link-badge, .item-peek-head > .fav-wrap');
    if (head) head.replaceWith(favicon(card));
    swatches.replaceChildren(...ICON_COLORS.map(col => h('button', { class: `ic-swatch ${cur()?.color === col ? 'on' : ''}`, type: 'button', role: 'radio', 'aria-checked': String(cur()?.color === col), 'aria-label': `Colour ${col}`, style: { background: col }, onclick: () => set({ color: col }) })));
  };
  paint();
  return h('div', { class: 'peek-icon' },
    h('div', { class: 'ic-top' }, preview, h('b', {}, 'Icon'),
      h('button', { class: 'chip xs', type: 'button', onclick: e => { e.stopPropagation(); const a = e.currentTarget; pickEmoji(a, v => { set({ emoji: v, letter: null }); letter.value = ''; }); } }, 'Emoji…'),
      letter,
      h('button', { class: 'linkish ic-auto', type: 'button', title: 'Let Sedi pick again', onclick: () => { letter.value = ''; set(null); } }, 'Automatic')),
    swatches);
}

// ---------- Hover preview with summary (SD-V2, SD-I2) ----------
let peekTimer = null;
function showPeek(anchor, id) {
  clearTimeout(peekTimer);
  peekTimer = setTimeout(() => {
    if (document.body.classList.contains('is-dragging') || !anchor.isConnected) return;
    const c = store.getCard(id);
    if (!c || c.meta?.locked) return;
    hidePeek(false);
    const text = h('p', { class: 'note-peek-text' });
    const label = h('span', { class: 'note-peek-label' });
    const paint = s => { text.textContent = s.text; label.textContent = s.ai ? `AI summary · ${s.engine}` : 'Summary'; };
    paint(summaryFor(c));
    peekEl = h('div', { class: 'note-peek', role: 'tooltip' },
      h('span', { class: 'note-peek-swatch', style: { background: noteColor(c) } }),
      h('strong', {}, `${c.meta?.emoji || smartEmoji(c.title)} ${c.title}`), label, text,
      h('span', { class: 'muted small' }, 'Click to open the whole note'));
    document.body.append(peekEl);
    const r = anchor.getBoundingClientRect(), pr = peekEl.getBoundingClientRect();
    let left = r.right + 10;
    if (left + pr.width > innerWidth - 12) left = r.left - pr.width - 10;
    peekEl.style.left = Math.max(12, left) + 'px';
    peekEl.style.top = clamp(r.top, 12, innerHeight - pr.height - 12) + 'px';
    // No AI here: a hover never sends a note anywhere. An AI summary shows only if you asked for one before.
  }, 260);
}
// ---------- Website previews on hover (opt-in) ----------
// A browser app can't load another site's page itself, so the picture comes from WordPress.com's free
// screenshot service (mShots). That sends the link's address to WordPress.com, so it's off until you turn it on.
export const linkPreviewsOn = () => store.pref('linkPreviews') === true;
// Previews keep loading in the background once asked for, so moving the pointer away and back doesn't start over.
// The service answers with a small "generating" picture until the real one is ready, so ask again with a backoff.
const shots = new Map();
function pageShot(url, onState) {
  let st = shots.get(url);
  if (!st) {
    st = { ready: false, failed: false, tries: 0, src: '', subs: new Set() };
    shots.set(url, st);
    const tell = () => st.subs.forEach(fn => fn(st));
    const tryOnce = () => {
      const im = new Image();
      im.referrerPolicy = 'no-referrer';
      const src = shotUrl(url, st.tries ? Date.now() : 0);
      im.onload = () => {
        if (im.naturalWidth >= 600) { st.ready = true; st.src = src; tell(); return; }
        if (++st.tries > 10) { st.failed = true; tell(); return; }
        tell(); setTimeout(tryOnce, Math.min(1500 + st.tries * 700, 5000));
      };
      im.onerror = () => { if (++st.tries > 3) { st.failed = true; tell(); } else setTimeout(tryOnce, 2000); };
      im.src = src;
    };
    tryOnce();
  }
  st.subs.add(onState);
  onState(st);
}
const shotUrl = (url, retry = 0) => `https://s0.wp.com/mshots/v1/${encodeURIComponent(url)}?w=640&h=400${retry ? `&r=${retry}` : ''}`;
function hoverPreview(el, c) {
  if (kindOf(c) !== 'link' || !safeUrl(c.meta?.url) || !/^https?:/.test(c.meta.url)) return;
  el.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') showLinkPeek(el, c.id); });
  el.addEventListener('pointerleave', hidePeek);
  el.addEventListener('pointerdown', hidePeek);
}
function showLinkPeek(anchor, id) {
  clearTimeout(peekTimer);
  peekTimer = setTimeout(() => {
    if (document.body.classList.contains('is-dragging') || !anchor.isConnected || document.querySelector('.popover')) return;
    const c = store.getCard(id);
    if (!c) return;
    hidePeek();
    const m = c.meta || {};
    let shot = null;
    if (linkPreviewsOn()) {
      const img = h('img', { alt: '', referrerpolicy: 'no-referrer' });
      const wait = h('span', { class: 'link-shot-wait' }, 'Making a preview…');
      shot = h('div', { class: 'link-shot loading' }, img, wait);
      pageShot(m.url, st => {
        if (st.ready) { img.src = st.src; shot.classList.remove('loading'); }
        else if (st.failed) shot.replaceWith(h('p', { class: 'muted small' }, 'No preview for this page.'));
        else if (st.tries > 2) wait.textContent = 'Still making the preview. The first one for a page takes a few seconds.';
      });
    }
    peekEl = h('div', { class: 'note-peek link-peek', role: 'tooltip' },
      shot,
      h('strong', {}, c.title),
      h('span', { class: 'link-peek-host' }, m.host || ''),
      h('span', { class: 'muted small' }, linkPreviewsOn() ? 'Click for options, or open the link' : 'Click for options. Page previews are off (turn them on there).'));
    document.body.append(peekEl);
    const r = anchor.getBoundingClientRect(), pr = peekEl.getBoundingClientRect();
    let left = r.right + 10;
    if (left + pr.width > innerWidth - 12) left = r.left - pr.width - 10;
    peekEl.style.left = Math.max(12, left) + 'px';
    peekEl.style.top = clamp(r.top, 12, innerHeight - pr.height - 12) + 'px';
  }, 350);
}
function hidePeek() { clearTimeout(peekTimer); peekEl?.remove(); peekEl = null; }
onDragStart(() => hidePeek());

// ---------- Drops ----------
registerDrop('brainly-canvas', ({ kind, id, left, top, zone }) => {
  if (kind === 'bfolder') {
    if (listMode()) return false;
    saveFolder(id, { x: clamp(Math.round(left), 8, zone.clientWidth - FOLDER_W - 8), y: clamp(Math.round(top), 8, zone.clientHeight - FOLDER_H - 8), parentId: null });
    return;
  }
  const c = store.getCard(id);
  if (!c) return false;
  if (listMode() && c.tool === 'brainly' && c.type !== 'link' && !c.meta?.folderId) return false; // phones list notes; keep desktop positions
  const x = clamp(Math.round(left), 8, zone.clientWidth - NOTE - 8), y = clamp(Math.round(top), 8, zone.clientHeight - NOTE - 8);
  if (c.tool === 'brainly' && c.type !== 'link') store.updateCard(id, { meta: { x, y, folderId: null } }, { log: !!c.meta?.folderId, logLabel: 'Moved out of folder' });
  else {
    routeCard(id, { tool: 'brainly', type: 'note', meta: { x, y, emoji: smartEmoji(c.title) } });
    if (c.tool === 'brainly') store.updateCard(id, { type: 'note', meta: { x, y, emoji: smartEmoji(c.title) } }, { replaceMeta: true });
  }
});
registerDrop('brainly-folder', {
  // SD-V4: a folder can go inside another folder, but never inside itself.
  accepts: ({ kind, id, data }) => kind !== 'bfolder' || (id !== data.folder && !descendants(id).includes(data.folder)),
  drop: ({ kind, id, data }) => {
    const f = folderById(data.folder);
    if (kind === 'bfolder') {
      saveFolder(id, { parentId: data.folder });
      toast(`Moved ${folderById(id)?.name} into ${f?.name}`, { action: 'Undo', onAction: () => saveFolder(id, { parentId: null }) });
      return;
    }
    const c = store.getCard(id);
    if (!c) return false;
    if (c.tool === 'brainly' && c.type !== 'link') store.updateCard(id, { meta: { folderId: data.folder } }, { log: true, logLabel: `Filed in ${f?.name}` });
    else {
      routeCard(id, { tool: 'brainly', type: 'note', meta: { folderId: data.folder, emoji: smartEmoji(c.title) } });
      if (c.tool === 'brainly') store.updateCard(id, { type: 'note', meta: { folderId: data.folder } }, { replaceMeta: true });
    }
    toast(`Filed in ${f?.name || 'folder'}`);
    if (folderLocked(data.folder)) (async () => {
      if (!lock.isUnlocked() && !(await lock.askUnlock(`to put it in “${f?.name}”`))) { toast('It’s in the folder, but not locked yet. Open the folder with your passcode to lock it.'); return; }
      await sealFolderNotes(data.folder);
      if (!folderSession) lock.lockNow();
    })();
  },
});

// SD-V1: notes dragged out of an open folder window: the window fades so the canvas can take the drop.
let throughBackdrop = null;
onDragStart(d => {
  const bd = d.el.closest('.modal-backdrop');
  if (bd && d.el.closest('.folder-view')) { throughBackdrop = bd; bd.classList.add('drag-through'); }
});
onDragEnd(snap => {
  if (!throughBackdrop) return;
  const bd = throughBackdrop;
  throughBackdrop = null;
  bd.classList.remove('drag-through');
  if (snap.accepted) bd.querySelector('.modal-head .icon-btn')?.click();
});

// SD-A1: ⌘D / Ctrl D duplicates the note or folder under the pointer.
document.addEventListener('keydown', e => {
  if (!canvas?.isConnected || !(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'd' || !hovered?.isConnected) return;
  const t = e.target;
  if (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
  e.preventDefault();
  if (hovered.classList.contains('b-note')) duplicateNote(hovered.dataset.id);
  else duplicateFolder(hovered.dataset.id);
});

// ---------- Mutations ----------
function saveFolder(id, patch) { store.set('brainFolders', folders().map(f => (f.id === id ? { ...f, ...patch } : f))); }
/** The first grid cell that nothing (note or folder) already covers. */
function freeSpot() {
  const taken = [...canvasNotes().map(c => c.meta || {}), ...topFolders()].filter(p => p.x != null && p.y != null);
  const cols = Math.max(1, Math.floor(((canvas?.clientWidth || 800) - 32) / 160));
  for (let i = 0; i < 400; i++) {
    const x = 24 + (i % cols) * 156, y = 24 + Math.floor(i / cols) * 150;
    if (!taken.some(p => Math.abs(p.x - x) < 140 && Math.abs(p.y - y) < 130)) return { x, y };
  }
  return { x: 24, y: 24 };
}
export async function addNote(folderId = null) {
  const sealed = folderId && folderLocked(folderId) && lock.isUnlocked() ? { locked: true, cipher: await lock.seal(''), lockedBy: folderId } : {};
  const card = store.createCard({ type: 'note', tool: 'brainly', title: 'Untitled note', description: '', meta: { ...(folderId ? {} : freeSpot()), emoji: '📝', folderId, ...sealed } });
  openNote(card.id, true);
}
function addFolder(parentId = null) {
  const f = { id: uuid(), name: 'New folder', ...(parentId ? { parentId } : freeSpot()) };
  store.set('brainFolders', [...folders(), f]);
  if (!parentId) setTimeout(() => { const n = canvas.querySelector(`[data-folder="${f.id}"] .bf-name`); if (n) editInline(n, { onCommit: v => saveFolder(f.id, { name: v }) }); }, 60);
  return f;
}
export function duplicateNote(id) {
  const c = store.getCard(id);
  if (!c) return;
  const { summary, summaryOf, summaryBy, ...meta } = c.meta || {};
  void summary; void summaryOf; void summaryBy;
  const copy = store.createCard({ type: 'note', tool: 'brainly', title: `${c.title} copy`, description: c.description, meta: { ...meta, ...(meta.folderId ? {} : { x: (meta.x ?? 24) + 26, y: (meta.y ?? 24) + 26 }) } });
  landed(copy.id);
  toast(`Duplicated “${c.title}”`, { action: 'Undo', onAction: () => store.deleteCard(copy.id) });
  return copy;
}
function duplicateFolder(fid) {
  const created = [];
  const copyTree = (src, parentId, top) => {
    const nf = { ...src, id: uuid(), name: top ? `${src.name} copy` : src.name, parentId, ...(top && !parentId ? freeSpot() : {}) };
    created.push(nf);
    store.set('brainFolders', [...folders(), nf], { silent: true });
    folderNotes(src.id).forEach(n => store.createCard({ type: 'note', tool: 'brainly', title: n.title, description: n.description, meta: { ...n.meta, folderId: nf.id } }, { silent: true }));
    childFolders(src.id).filter(x => !created.includes(x)).forEach(ch => copyTree(ch, nf.id, false));
  };
  const src = folderById(fid);
  if (!src) return;
  copyTree(src, src.parentId || null, true);
  store.notify({ reason: 'duplicate-folder' });
  toast(`Duplicated ${src.name}`);
}
export function trashFolder(id) {
  const f = folderById(id);
  if (!f) return;
  const ids = [id, ...descendants(id)];
  const notes = store.cardsWhere(c => c.tool === 'brainly' && ids.includes(c.meta?.folderId));
  const prev = folders();
  notes.forEach(n => store.deleteCard(n.id, { silent: true }));
  store.set('brainFolders', prev.filter(x => !ids.includes(x.id)));
  crunch();
  const extra = [notes.length ? `${notes.length} note${notes.length === 1 ? '' : 's'}` : '', ids.length > 1 ? `${ids.length - 1} folder${ids.length === 2 ? '' : 's'}` : ''].filter(Boolean).join(' and ');
  toast(`Deleted ${f.name}${extra ? ` with ${extra}` : ''}`, {
    action: 'Undo', onAction: () => { store.set('brainFolders', prev); notes.forEach(n => store.restoreCard(n)); },
  });
}
/** Delete just the folder: its notes and folders move up a level (or onto the board). One Undo restores it. */
function unfileFolder(id) {
  const f = folderById(id);
  if (!f) return;
  const up = f.parentId && folderById(f.parentId) ? f.parentId : null;
  const prev = folders();
  const notes = folderNotes(id).map(n => ({ id: n.id, meta: { ...n.meta } }));
  notes.forEach(n => store.updateCard(n.id, { meta: { folderId: up, ...(up ? {} : freeSpot()) } }, { silent: true }));
  store.set('brainFolders', prev.filter(x => x.id !== id).map(x => (x.parentId === id ? { ...x, parentId: up, ...(up ? {} : freeSpot()) } : x)));
  const where = up ? `in “${folderById(up)?.name}”` : 'on the board';
  toast(`Deleted the folder “${f.name}”. What was inside is now ${where}.`, {
    action: 'Undo', onAction: () => { store.set('brainFolders', prev); notes.forEach(n => store.updateCard(n.id, { meta: { folderId: id, x: n.meta.x, y: n.meta.y } }, { silent: true })); store.notify(); },
  });
}
/** Copy formatted text right now (inside the click), so it lands on the clipboard before anything else takes focus. */
function copyNow(html, plain) {
  const box = h('div', { contenteditable: 'true', 'aria-hidden': 'true', style: { position: 'fixed', left: '-9999px', top: '0', whiteSpace: 'pre-wrap' } });
  box.innerHTML = html; // already sanitized above: the title is escaped and the body passes sanitize()
  document.body.append(box);
  const sel = getSelection(), saved = sel.rangeCount ? sel.getRangeAt(0) : null;
  const range = document.createRange(); range.selectNodeContents(box);
  sel.removeAllRanges(); sel.addRange(range);
  let ok = false;
  const onCopy = e => { if (!e.clipboardData) return; e.clipboardData.setData('text/html', html); e.clipboardData.setData('text/plain', plain); e.preventDefault(); };
  document.addEventListener('copy', onCopy, { once: true });
  try { ok = document.execCommand('copy'); } catch {}
  document.removeEventListener('copy', onCopy);
  sel.removeAllRanges(); if (saved) sel.addRange(saved);
  box.remove();
  return ok;
}
// Folder colors: a wide, calm palette, plus "Custom" for any color at all.
export const FOLDER_COLORS = ['#A796CB', '#8E9BC9', '#7FA3D6', '#7FAEBE', '#6FB5A8', '#86AE95', '#9DB86F', '#C9B85E', '#C9A46E', '#D99A6C', '#C98E8E', '#D98C9F', '#D1A0B8', '#B48CC9', '#9AA3AD', '#7C8591'];
// Palettes: matched sets for everything in Brainly. Folders get the deeper colours, notes a soft complementary set,
// and links a middle set for their badges. A palette is the default for anything you haven't coloured yourself;
// choosing one resets everything to it (with Undo), and any folder, note or link can still take a custom colour.
export const PALETTES = [
  { id: 'sedi', name: 'Sedi', folders: ['#8FBFE6', '#9FC9EC', '#93C6D6', '#AFC6EA', '#8FC7C2', '#A3BEDF'], notes: ['#FDF0CF', '#FBF3DC', '#FCECD2', '#F9F1D8', '#FDF5E2', '#F8ECD0'], links: ['#4F9BD6', '#3F9A72', '#C9A046', '#5FA8B8', '#D9825B', '#6E7A8A'] },
  { id: 'sky', name: 'Sky & sea', folders: ['#ACD1EF', '#8DBEE4', '#78A9D5', '#6D95BF', '#97C6D1', '#B4DBE6'], notes: ['#fbf1de', '#f7e9d6', '#fdf6e8', '#f3ead9', '#fcefe3', '#eef4fa'], links: ['#4F9BD6', '#2F7BBF', '#5FA8B8', '#C9A046', '#D9825B', '#6E7A8A'] },
  { id: 'tide', name: 'Tide', folders: ['#7DA0C6', '#86B2DA', '#8FBDC5', '#A2CDD6', '#B5D6F0', '#86ABB4'], notes: ['#f7ecdb', '#f9e9e0', '#dfecf3', '#f4ebe2', '#dff0f0', '#f7efe3'], links: ['#2F7BBF', '#3E8E9B', '#C9A046', '#5FA8B8', '#D9825B', '#4F9BD6'] },
  { id: 'glacier', name: 'Glacier', folders: ['#A9CBE6', '#8CC7D9', '#B9C7DA', '#9FB8D6', '#C3D9E8', '#7FB8E6'], notes: ['#f9f4ec', '#f4f0f7', '#f1f6f3', '#fbf6ef', '#f2f4f7', '#f7f1ee'], links: ['#4F9BD6', '#5FA8B8', '#8E9BC9', '#6E7A8A', '#C9A046', '#2F7BBF'] },
  { id: 'orchard', name: 'Orchard', folders: ['#96C0A1', '#B6CF9A', '#EBC472', '#E6AE94', '#ACCABA', '#CFBD8C'], notes: ['#fbf0d4', '#eef4e4', '#fbeae2', '#f7f3da', '#e5f2ec', '#f9f0df'], links: ['#3F9A72', '#8FB564', '#C9A046', '#D9825B', '#5FA8B8', '#6E7A8A'] },
  { id: 'lilac', name: 'Lilac', folders: ['#C3B8E3', '#B9C3EA', '#D0BEE0', '#BDB1DE', '#C9C8EC', '#B6BFE0'], notes: ['#f6f2fb', '#f1f3fc', '#f9f3f7', '#f3f0fa', '#f5f5fb', '#f8f4f0'], links: ['#8A73D0', '#5B8FD6', '#C96B9E', '#5FA8B8', '#C9A046', '#6E7A8A'] },
  { id: 'peach', name: 'Peach', folders: ['#F2C4A8', '#F0CFA0', '#EDB9A6', '#F3D3B5', '#E9C3B3', '#F1C99A'], notes: ['#fdf3ec', '#fdf6e9', '#fcefec', '#fbf5ee', '#fdf1e6', '#f9f1ef'], links: ['#D9825B', '#C9A046', '#C96B7E', '#4F9BD6', '#3F9A72', '#6E7A8A'] },
  { id: 'seafoam', name: 'Seafoam', folders: ['#A3D4CC', '#B2DCD3', '#9CCBD6', '#BCE0D5', '#A8D2DE', '#B5D8C8'], notes: ['#effaf7', '#f1f8fb', '#f6faf2', '#eef7f8', '#f4faf6', '#f1f6fa'], links: ['#3E8E9B', '#5FA8B8', '#3F9A72', '#4F9BD6', '#C9A046', '#6E7A8A'] },
  { id: 'dawn', name: 'Dawn', folders: ['#B7CDEB', '#F0C9B2', '#C8C0E6', '#F2D7A8', '#ACD3D4', '#E8BFC8'], notes: ['#fdf4ea', '#f2f4fc', '#fcf0f1', '#f1f8f6', '#fbf6e8', '#f5f1fa'], links: ['#4F9BD6', '#D9825B', '#8A73D0', '#C9A046', '#3E8E9B', '#C96B7E'] },
  { id: 'lagoon', name: 'Lagoon', folders: ['#9ED3E0', '#A9C9F0', '#8FD0CB', '#B7DDEB', '#A3BFE8', '#9FD8D5'], notes: ['#eef8fb', '#f0f5fd', '#effaf8', '#fdf6ea', '#f3f7fc', '#f0faf9'], links: ['#2F86A6', '#4F9BD6', '#3E8E9B', '#C9A046', '#D9825B', '#6E7A8A'] },
  { id: 'mint', name: 'Mint', folders: ['#A8E0C8', '#B6E3D9', '#C2E6C4', '#A0D8D2', '#BFE3E0', '#B3DCC2'], notes: ['#f0fbf5', '#f1faf8', '#f6fbef', '#eef9f9', '#fbf8ee', '#f2f7fb'], links: ['#3F9A72', '#3E8E9B', '#8FB564', '#4F9BD6', '#C9A046', '#6E7A8A'] },
  { id: 'periwinkle', name: 'Periwinkle', folders: ['#B3C2F0', '#A9B8E8', '#C3C9F2', '#B0CBEF', '#BDB5EA', '#A7C4E6'], notes: ['#f3f5fd', '#f1f3fc', '#f6f3fd', '#eef5fc', '#fdf7ee', '#f4f2fb'], links: ['#5B7FD6', '#8A73D0', '#4F9BD6', '#3E8E9B', '#C9A046', '#6E7A8A'] },
  { id: 'coral', name: 'Coral', folders: ['#F4B8A6', '#A9CDEB', '#F2C9A4', '#B6D9D6', '#EFB6B8', '#C4D2EE'], notes: ['#fdf2ee', '#f1f6fc', '#fdf6ec', '#f0f9f8', '#fcf1f2', '#f4f6fc'], links: ['#D9825B', '#4F9BD6', '#C9A046', '#3E8E9B', '#C96B7E', '#6E7A8A'] },
  { id: 'honey', name: 'Honey', folders: ['#F3D49A', '#F1C9A0', '#E9D9A6', '#F6DDB0', '#EBCB9C', '#F0E1B8'], notes: ['#fef8ea', '#fdf4ec', '#fbf8ec', '#fef9ef', '#fbf3e9', '#fdfaf1'], links: ['#C9A046', '#D9825B', '#4F9BD6', '#3F9A72', '#B98A6A', '#6E7A8A'] },
];
const PAL_ORDER = ['sedi', 'sky', 'seafoam', 'lagoon', 'mint', 'tide', 'glacier', 'periwinkle', 'lilac', 'peach', 'coral', 'honey', 'dawn', 'orchard'];
// Palettes that were retired keep working: anyone who chose one gets its closest new palette.
const RETIRED = { mist: 'glacier', sage: 'mint', sand: 'honey', harbor: 'tide', sunrise: 'peach', dusk: 'sky', lavender: 'lilac', meadow: 'mint', earth: 'orchard', stone: 'glacier', ink: 'tide', classic: 'sedi', twilight: 'lilac', citrus: 'orchard', blossom: 'dawn', slate: 'glacier', forest: 'mint', desert: 'honey' };
PALETTES.sort((a, b) => PAL_ORDER.indexOf(a.id) - PAL_ORDER.indexOf(b.id));
export const FOLDER_PALETTES = PALETTES.map(p => ({ name: p.name, colors: p.folders }));
function applyPalette(pal) {
  const before = { pref: store.pref('brainPalette'), folders: folders(), lfs: linkFolders(),
    cards: store.cardsWhere(c => c.tool === 'brainly' && c.meta?.color).map(c => ({ id: c.id, color: c.meta.color })) };
  store.setPref('brainPalette', pal.id);
  store.set('brainFolders', folders().map(({ color, ...f }) => f));
  store.set('linkFolders', linkFolders().map(({ color, ...f }) => f));
  before.cards.forEach(x => store.updateCard(x.id, { meta: { color: null } }, { silent: true, touch: false }));
  render();
  toast(`Brainly now uses ${pal.name}`, { action: 'Undo', onAction: () => {
    store.setPref('brainPalette', before.pref || null);
    store.set('brainFolders', before.folders); store.set('linkFolders', before.lfs);
    before.cards.forEach(x => store.updateCard(x.id, { meta: { color: x.color } }, { silent: true, touch: false }));
    render();
  } });
}
/** The palette picker: each palette shows its folder colours beside its note colours. */
function pickPalette(anchor) {
  const cur = palette().id;
  popover(anchor, h('div', { class: 'pal-pop' },
    h('p', { class: 'pal-head' }, 'Palette for folders, notes and links'),
    ...[...(customPalette() ? [customPalette()] : []), ...PALETTES].map(pal => h('button', { class: `pal-row ${pal.id === cur ? 'on' : ''}`, type: 'button', onclick: () => { closePopovers(); applyPalette(pal); } },
      h('span', { class: 'pal-swatch' },
        h('span', { class: 'pal-f' }, ...pal.folders.slice(0, 4).map(c => h('i', { style: { background: c } }))),
        h('span', { class: 'pal-n' }, ...pal.notes.slice(0, 4).map(c => h('i', { style: { background: c } })))),
      h('span', { class: 'pal-name' }, pal.name), pal.id === cur ? icon('check') : null)),
    h('button', { class: 'pal-make', type: 'button', onclick: () => { closePopovers(); makePalette(); } }, icon('palette'), h('span', {}, customPalette() ? 'Change your own palette…' : 'Make your own palette…')),
    h('p', { class: 'pal-foot' }, 'Choosing one resets colours to it. You can still give any folder, note or link its own colour.')));
}
// Colour words Sedi knows beyond the browser's own names; names come out soft so they sit well together.
const SOFT_WORDS = { seafoam: '#8FD3C1', sage: '#A9C3A6', mint: '#A8E0C8', sky: '#9CCBEE', blush: '#F2B8C0', sand: '#E3CFA8', butter: '#F3DE9A', peach: '#F4C2A1', lilac: '#C9B6E8', periwinkle: '#AEB9F0', coral: '#F4A896', lagoon: '#8FCFD9', clay: '#D9A58C', rose: '#EDB1BE', ocean: '#7FB3D9', forest: '#8FB59A', sun: '#F5CF7A', stone: '#B9BEC6', berry: '#C98BB2', honey: '#EFC97F' };
function colourFrom(text) {
  const t = (text || '').trim().toLowerCase();
  if (/^#?[0-9a-f]{6}$/.test(t)) return { hex: t.startsWith('#') ? t : `#${t}`, soft: false };
  if (/^#?[0-9a-f]{3}$/.test(t)) { const x = t.replace('#', ''); return { hex: '#' + [...x].map(c => c + c).join(''), soft: false }; }
  const word = t.replace(/\s+/g, '');
  if (SOFT_WORDS[word]) return { hex: SOFT_WORDS[word], soft: true, word };
  const ctx = document.createElement('canvas').getContext('2d');
  ctx.fillStyle = '#010203'; ctx.fillStyle = word;
  const got = ctx.fillStyle;
  if (!word || got === '#010203' || !/^#[0-9a-f]{6}$/.test(got)) return null;
  return { hex: mixHex(mixHex(got, '#9aa3ad', 0.18), '#ffffff', 0.45), soft: true }; // a named colour, softened to sit with the rest
}
/** Make your own palette: four colours, each from the colour picker, a hex code, or a colour's name. */
function makePalette() {
  const start = store.pref('customPalette') || palette().folders.slice(0, 4);
  const cols = [...start];
  const preview = h('div', { class: 'mp-preview' });
  const paintPreview = () => preview.replaceChildren(...cols.map((c, i) => h('div', { class: 'mp-folder', style: { '--f': c } },
    h('span', { class: 'mp-tab' }), h('span', { class: 'mp-note', style: { background: mixHex(c, '#ffffff', 0.86) } }), h('b', {}, ['Work', 'Home', 'Ideas', 'Travel'][i]))));
  const slot = i => {
    const picker = h('input', { type: 'color', class: 'mp-picker', value: cols[i], 'aria-label': `Colour ${i + 1}: pick on the colour wheel` });
    const text = h('input', { class: 'mp-text', type: 'text', value: cols[i].toUpperCase(), placeholder: 'seafoam, coral, #8FD3C1', 'aria-label': `Colour ${i + 1}: a name or hex code`, spellcheck: false });
    const note = h('small', { class: 'mp-note-line' });
    const sw = h('label', { class: 'mp-swatch', style: { '--c': cols[i] } });
    const set = (hex, from) => { cols[i] = hex.toLowerCase(); sw.style.setProperty('--c', cols[i]); if (from !== 'picker') picker.value = cols[i]; if (from !== 'text') text.value = cols[i].toUpperCase(); paintPreview(); };
    picker.addEventListener('input', () => { set(picker.value, 'picker'); note.textContent = ''; });
    text.addEventListener('input', () => { const c = colourFrom(text.value); text.classList.toggle('bad', !c && text.value.trim().length > 2); if (c) { set(c.hex, 'text'); note.textContent = c.word ? `Sedi’s ${c.word}: ${c.hex.toUpperCase()}` : c.soft ? `A soft ${text.value.trim().toLowerCase()}: ${c.hex.toUpperCase()}` : ''; } });
    text.addEventListener('keydown', e => e.stopPropagation());
    sw.append(picker);
    return h('div', { class: 'mp-slot' }, sw, h('div', { class: 'mp-fields' }, text, note));
  };
  const slots = h('div', { class: 'mp-slots' }, ...cols.map((_, i) => slot(i)));
  paintPreview();
  modal({ title: 'Make your own palette', className: 'mp-modal',
    body: h('div', { class: 'mp' },
      h('p', { class: 'muted' }, 'Pick four colours for your folders. Click a circle for the colour wheel, or type a hex code like #8FD3C1 or a name like seafoam or coral. Notes get a light tint of each, and links a deeper shade.'),
      slots, preview),
    actions: [{ label: 'Cancel', kind: 'ghost' }, { label: 'Use my palette', kind: 'primary', onClick: () => { store.setPref('customPalette', cols); applyPalette(customPalette()); } }] });
}
function pickFolderColor(anchor, f, save = col => saveFolder(f.id, { color: col })) {
  const pals = h('div', { class: 'pal-list' }, h('div', { class: 'pal-head' }, 'Palettes for everything'),
    ...PALETTES.map(pal => h('button', { class: 'pal-opt', type: 'button', title: `Use ${pal.name} for folders, notes and links`, onclick: () => { closePopovers(); applyPalette(pal); } },
      h('span', { class: 'pal-dots' }, ...pal.folders.slice(0, 4).map(c => h('i', { style: { background: c } })), ...pal.notes.slice(0, 2).map(c => h('i', { style: { background: c } }))), h('span', {}, pal.name))));
  const mine = palette().folders;
  const before = f.color || null;
  const pick = col => {
    save(col); closePopovers();
    toast('Folder colour changed', { action: 'Undo', duration: 8000, onAction: () => save(before) });
  };
  popover(anchor, h('div', { class: 'folder-color-pop' }, colorGrid([...mine, ...FOLDER_COLORS.filter(c => !mine.includes(c))], f.color || folderColor(f), pick), pals));
}
/** A grid of swatches plus a Custom swatch that opens the system color picker. */
export function colorGrid(colors, current, onPick, { size = '' } = {}) {
  const custom = h('input', { type: 'color', class: 'swatch-custom-input', value: /^#[0-9a-f]{6}$/i.test(current || '') ? current : '#a796cb', 'aria-label': 'Pick any color' });
  custom.addEventListener('change', () => onPick(custom.value));
  const isCustom = current && !colors.some(c => c.toLowerCase() === current.toLowerCase());
  return h('div', { class: `swatches wide ${size}` },
    colors.map(col => h('button', { class: `swatch ${size} ${col.toLowerCase() === (current || '').toLowerCase() ? 'on' : ''}`, type: 'button', style: { background: col }, 'aria-label': `Use color ${col}`, onclick: () => onPick(col) })),
    h('label', { class: `swatch swatch-custom ${size} ${isCustom ? 'on' : ''}`, title: 'Custom color', style: isCustom ? { background: current } : {} }, custom));
}

/** A folder's window: sub-folders, notes as squares (drag them out), and actions. */
/** A folder is locked if it, or any folder it sits in, is locked. */
function folderLocked(fid) {
  for (let f = folderById(fid), n = 0; f && n < 50; f = f.parentId && folderById(f.parentId), n++) if (f.locked) return true;
  return false;
}
const inLockedFolder = c => !!(c?.meta?.folderId && folderLocked(c.meta.folderId));
let folderSession = 0; // open locked folders; while one is open, its notes open without asking again
/** Seal every readable note in a folder (and its folders). Needs the key in memory. */
async function sealFolderNotes(fid) {
  const ids = [fid, ...descendants(fid)];
  for (const n of store.cardsWhere(c => c.tool === 'brainly' && ids.includes(c.meta?.folderId) && !c.meta?.locked)) {
    const cipher = await lock.seal(n.description || '');
    store.updateCard(n.id, { description: '', meta: { locked: true, cipher, lockedBy: fid } }, { silent: true });
  }
  store.notify();
}
async function lockFolder(fid) {
  const f = folderById(fid);
  if (!f) return;
  if (!lock.hasPasscode()) {
    const ok = await confirmModal(`Lock “${f.name}”?`, 'A locked folder, and every note in it, opens only with your passcode. You don’t have one yet, so next you’ll pick one, plus a question only you can answer in case you forget it.', 'Pick a passcode');
    if (!ok || !(await lock.askSetUp())) return;
  } else if (!lock.isUnlocked() && !(await lock.askUnlock(`to lock “${f.name}”`))) return;
  await sealFolderNotes(fid);
  markJustLocked(fid);
  saveFolder(fid, { locked: true });
  lock.lockNow();
  toast(`Locked “${f.name}”. It opens only with your passcode, and so does everything in it.`);
}
async function unlockFolder(fid) {
  const f = folderById(fid);
  if (!f) return;
  const ok = await confirmModal(`Remove the lock on “${f.name}”?`, 'The folder and its notes go back to normal: they open without a passcode, and Atom and search can read them again. Notes you locked one by one stay locked.', 'Remove lock');
  if (!ok || !(await lock.askUnlock(`“${f.name}”`))) return;
  for (const n of store.cardsWhere(c => c.meta?.lockedBy === fid)) {
    const html = await lock.open(n.meta.cipher);
    store.updateCard(n.id, { description: html, meta: { locked: false, cipher: null, lockedBy: null } }, { silent: true });
  }
  saveFolder(fid, { locked: false });
  store.notify();
  lock.lockNow();
  toast(`“${f.name}” isn’t locked any more.`);
}
/** Open a folder; a locked one asks for the passcode first, and locks again when its window closes. */
async function openFolderGuarded(fid) {
  if (!folderLocked(fid) || folderSession) return openFolder(fid);
  const f = folderById(fid);
  if (!(await lock.askUnlock(`“${f?.name || 'this folder'}”`))) return;
  folderSession += 1;
  await sealFolderNotes(fid); // anything that slipped in unlocked gets sealed now
  openFolder(fid, true);
}
function openFolder(fid, guarded = false) {
  const box = h('div', { class: 'folder-view' });
  let m;
  // Moving between folders keeps an unlocked session going; stepping into a locked folder from an unlocked one asks.
  const goFolder = id => {
    if (guarded) { folderSession += 1; m.close(); openFolder(id, true); return; }
    m.close();
    openFolderGuarded(id);
  };
  // The folder's own menu: the less-used actions live here, so the window itself stays calm.
  const folderMenu = (anchor, f) => {
    const item = (ic, label, fn, cls = '') => h('button', { class: `cm-item ${cls}`, type: 'button', onclick: e => { e.stopPropagation(); closePopovers(); fn(e); } }, icon(ic), label);
    popover(anchor, h('div', { class: 'card-menu', role: 'menu' },
      f.parentId && folderById(f.parentId) ? item('chevL', `Move out of “${folderById(f.parentId).name}”`, () => { const up = folderById(f.parentId); m?.close(); saveFolder(fid, up.parentId && folderById(up.parentId) ? { parentId: up.parentId } : { parentId: null, ...freeSpot() }); toast(`Moved “${f.name}” out of “${up.name}”`); }) : null,
      item('copy', 'Duplicate folder', () => duplicateFolder(fid)),
      item('palette', 'Change color', () => pickFolderColor(anchor, folderById(fid) || f)),
      (folderById(fid) || f).locked ? item('lock', 'Remove the lock…', () => { m?.close(); unlockFolder(fid); }) : folderLocked(fid) ? null : item('lock', 'Lock folder…', () => { m?.close(); lockFolder(fid); }),
      h('hr'),
      item('trash', 'Delete folder…', async () => {
        const nn = folderNotes(fid).length, nf = childFolders(fid).length;
        const what = [nn ? `${nn} note${nn === 1 ? '' : 's'}` : '', nf ? `${nf} folder${nf === 1 ? '' : 's'}` : ''].filter(Boolean).join(' and ');
        const up = f.parentId && folderById(f.parentId);
        const choice = await askDeleteFolder(f.name, what, up ? `“${up.name}”` : 'the board');
        if (!choice) return;
        m?.close();
        if (choice === 'keep') unfileFolder(fid); else trashFolder(fid);
      }, 'danger')), { className: 'card-menu-pop' });
  };
  const fill = () => {
    const f = folderById(fid);
    if (!f) { m?.close(); return; }
    const path = [];
    for (let p = f.parentId ? folderById(f.parentId) : null; p; p = folderById(p.parentId)) path.unshift(p);
    const subs = childFolders(fid);
    const notes = folderNotes(fid).sort((a, b2) => b2.updatedAt.localeCompare(a.updatedAt));
    // The name is editable right here.
    const name = h('input', { class: 'fv-name fv2-name', value: f.name, 'aria-label': 'Folder name', spellcheck: false });
    name.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') name.blur(); if (e.key === 'Escape') { name.value = f.name; name.blur(); } });
    name.addEventListener('change', () => { const v = name.value.trim(); if (v && v !== f.name) saveFolder(fid, { name: v }); });
    box.style.setProperty('--fc', folderColor(f));
    const count = [notes.length ? `${notes.length} note${notes.length === 1 ? '' : 's'}` : '', subs.length ? `${subs.length} folder${subs.length === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ') || 'Empty';
    // Inside, everything is a tile with its label underneath, like an app folder: folders first, then notes,
    // then the two "new" tiles at the end.
    const subTile = sf => {
      const inner = folderNotes(sf.id).slice(0, 4);
      const t = h('div', { class: 'fv2-item fv2-sub', tabindex: 0, title: `Open ${sf.name}` },
        h('span', { class: 'fv2-icon fv2-folder', style: { '--sc': folderColor(sf) } },
          inner.length ? h('span', { class: 'fv2-mini' }, inner.map(n => h('i', { style: { background: mixWhite(noteAccent(n), 0.55) } }, n.meta?.emoji || ''))) : h('span', { class: 'fv2-folder-emoji' }, folderEmoji(sf))),
        h('span', { class: 'fv2-label' }, sf.name));
      t.addEventListener('click', () => goFolder(sf.id));
      t.addEventListener('keydown', e => { if (e.key === 'Enter') goFolder(sf.id); });
      return t;
    };
    const noteTile = n => {
      const el = h('article', { class: 'fv2-item fv2-note', dataset: { drag: 'card', id: n.id }, tabindex: 0, title: n.meta?.locked ? `${n.title} (locked)` : n.title },
        h('span', { class: 'fv2-icon', style: { '--nc': mixWhite(noteAccent(n), 0.62), '--ac': noteAccent(n) } }, n.meta?.emoji || smartEmoji(n.title) || '📝'),
        h('span', { class: 'fv2-label' }, n.title || 'Untitled'));
      el.addEventListener('click', () => { hidePeek(); openNote(n.id); });
      el.addEventListener('keydown', e => { if (e.key === 'Enter') openNote(n.id); });
      el.addEventListener('pointerenter', () => showPeek(el, n.id));
      el.addEventListener('pointerleave', hidePeek);
      return el;
    };
    const addTile = (ic, label, fn) => h('button', { class: 'fv2-item fv2-add', type: 'button', onclick: fn }, h('span', { class: 'fv2-icon' }, icon(ic)), h('span', { class: 'fv2-label' }, label));
    box.className = 'folder-view fv2';
    box.replaceChildren(...[
      h('div', { class: 'fv2-top' },
        path.length ? h('button', { class: 'fv2-back', type: 'button', title: `Back to ${path.at(-1).name}`, onclick: () => goFolder(path.at(-1).id) }, icon('chevL'), h('span', {}, path.at(-1).name)) : h('span'),
        h('div', { class: 'fv2-actions' },
          notes.some(n => !n.meta?.locked) ? h('button', { class: 'fv2-btn', type: 'button', title: 'Summarize the notes in this folder', onclick: () => openSummary(notes, { heading: f.name }) }, icon('sparkle'), h('span', {}, 'Summarize')) : null,
          h('button', { class: 'fv2-btn fv2-dot', type: 'button', title: 'Change colour', 'aria-label': 'Change folder colour', style: { '--sw': folderColor(f) },
            onclick: e => pickFolderColor(e.currentTarget, f, col => { saveFolder(fid, { color: col }); }) }),
          h('button', { class: 'fv2-btn icon', type: 'button', 'aria-label': 'Folder options', title: 'Duplicate, colour, delete', onclick: e => folderMenu(e.currentTarget, f) }, icon('more')),
          h('button', { class: 'fv2-btn icon', type: 'button', 'aria-label': 'Close folder', onclick: () => m.close() }, icon('x')))),
      h('div', { class: 'fv2-head' },
        h('button', { class: 'fv2-emoji', type: 'button', title: 'Change icon', 'aria-label': 'Change folder icon', onclick: e => pickEmoji(e.currentTarget, v => saveFolder(fid, { emoji: v })) }, folderEmoji(f)),
        name, h('p', { class: 'fv2-count' }, count)),
      h('div', { class: 'fv2-grid' }, ...subs.map(subTile), ...notes.map(noteTile), addTile('plus', 'New note', () => addNote(fid)), addTile('folder', 'New folder', () => addFolder(fid))),
      !notes.length && !subs.length ? h('p', { class: 'fv2-empty' }, 'Nothing here yet. Add a note, or drag one in.') : null].filter(Boolean));
  };
  fill();
  const unsub = store.on(() => { if (!box.contains(document.activeElement) || document.activeElement?.tagName !== 'INPUT') fill(); });
  m = modal({ title: 'Folder', body: box, wide: true, className: 'folder-modal', onClose: () => { unsub(); hidePeek(); if (guarded) { folderSession = Math.max(0, folderSession - 1); if (!folderSession) lock.lockNow(); } } });
}

// ---------- Note editor: rich text, dictation, colour, linked docs ----------
const ALLOWED = new Set(['B', 'STRONG', 'I', 'EM', 'U', 'H3', 'H4', 'UL', 'OL', 'LI', 'P', 'BR', 'DIV', 'BLOCKQUOTE']);
export function sanitize(html) {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  const walk = node => {
    for (const ch of [...node.childNodes]) {
      if (ch.nodeType === 1) {
        if (!ALLOWED.has(ch.tagName)) { ch.replaceWith(...ch.childNodes); walk(node); return; }
        [...ch.attributes].forEach(a => ch.removeAttribute(a.name));
        walk(ch);
      } else if (ch.nodeType !== 3) ch.remove();
    }
  };
  walk(tpl.content);
  return tpl.innerHTML;
}
const DOC_KINDS = { gdoc: { label: 'Google Doc', test: /docs\.google\.com\/document/ }, gdrive: { label: 'Google Drive', test: /drive\.google\.com/ }, applenotes: { label: 'Apple Notes', test: /icloud\.com\/notes|^applenotes:|^mobilenotes:/ } };
const docKind = url => Object.entries(DOC_KINDS).find(([, v]) => v.test.test(url))?.[0] || 'link';

/** Open a note. A locked note asks for the passcode first, and its text is decrypted only into this window. */
export async function openNote(id, isNew = false, opts = {}) {
  const c = store.getCard(id);
  if (!c) return;
  if (!c.meta?.locked) return openNoteNow(id, isNew, opts, null);
  const viaFolder = folderSession && inLockedFolder(c) && lock.isUnlocked();
  if (!viaFolder && !(await lock.askUnlock(`“${c.title}”`))) return;
  let plain = '';
  try { plain = await lock.open(store.getCard(id)?.meta?.cipher); } catch { toast('Couldn’t open this note. Try the passcode again.'); lock.lockNow(); return; }
  return openNoteNow(id, isNew, opts, plain);
}
function openNoteNow(id, isNew = false, { expanded = false } = {}, plain = null) {
  const c = store.getCard(id);
  if (!c) return;
  let isLocked = plain != null;
  // The title wraps onto more lines instead of cutting off, so a long title is always readable in full.
  const title = h('textarea', { class: 'field-input title-input note-title-area', rows: 1, placeholder: 'Title', 'aria-label': 'Note title', 'data-navoro-id': 'note.title', spellcheck: true });
  title.value = isNew ? '' : c.title;
  const fitTitle = () => { title.style.height = 'auto'; title.style.height = `${title.scrollHeight}px`; };
  title.addEventListener('input', () => { if (/\n/.test(title.value)) title.value = title.value.replace(/\s*\n+\s*/g, ' '); fitTitle(); });
  title.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); editor.focus(); } });
  requestAnimationFrame(() => requestAnimationFrame(fitTitle));
  addEventListener('resize', fitTitle);
  withMic(title, { label: 'Dictate the title', subtle: true });
  const emojiBtn = h('button', { class: 'note-emoji lg', 'aria-label': 'Change emoji', onclick: e => pickEmoji(e.currentTarget, v => { store.updateCard(id, { meta: { emoji: v } }); emojiBtn.textContent = v; }) }, c.meta?.emoji || smartEmoji(c.title));
  const editor = h('div', { class: 'rich-editor', contenteditable: 'true', 'aria-label': 'Note body', role: 'textbox', 'aria-multiline': 'true', 'data-navoro-id': 'note.body' });
  const source = isLocked ? plain : c.description || '';
  editor.innerHTML = /<\/?[a-z][\s\S]*>/i.test(source) ? sanitize(source) : source.split('\n').map(l => `<div>${escapeHtml(l) || '<br>'}</div>`).join('');
  let lastPlain = isLocked ? sanitize(plain) : null;
  const cmd = (name, val) => { editor.focus(); document.execCommand(name, false, val); };
  const interim = h('span', { class: 'interim' });
  const wave = h('span', { class: 'wave', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'), h('i'), h('i'));
  const micStatus = h('div', { class: 'mic-status', hidden: true }, wave, h('span', {}, 'Listening'), interim);
  let session = null;
  const mic = h('button', { class: 'tool-btn mic', 'aria-label': 'Dictate', title: canListen ? 'Dictate into this note' : 'Voice input isn’t supported in this browser', disabled: !canListen, onclick: () => toggleMic() }, icon('mic'));
  function toggleMic() {
    if (session) { session.stop(); return; }
    mic.classList.add('on'); micStatus.hidden = false;
    session = listen({
      onInterim: t => (interim.textContent = t),
      onFinal: t => {
        interim.textContent = '';
        if (!t) return;
        editor.focus();
        const sel = getSelection();
        if (!editor.contains(sel.anchorNode)) { const r = document.createRange(); r.selectNodeContents(editor); r.collapse(false); sel.removeAllRanges(); sel.addRange(r); }
        document.execCommand('insertText', false, (editor.textContent.trim() ? ' ' : '') + t.charAt(0).toUpperCase() + t.slice(1) + (/[.!?]$/.test(t) ? '' : '.'));
      },
      onError: msg => toast(msg),
      onEnd: () => { session = null; mic.classList.remove('on'); micStatus.hidden = true; interim.textContent = ''; },
    });
  }
  // Formatting tools appear only when wanted: select some text and they show up, or press Aa to keep them out.
  const fmtBtn = (label, ic, fn) => h('button', { class: 'tool-btn', type: 'button', 'aria-label': label, title: label, onmousedown: e => e.preventDefault(), onclick: fn }, icon(ic));
  const fmt = h('span', { class: 'fmt-group' },
    fmtBtn('Bold', 'bold', () => cmd('bold')), fmtBtn('Italic', 'italic', () => cmd('italic')),
    fmtBtn('Heading', 'heading', () => cmd('formatBlock', 'H3')), fmtBtn('Bulleted list', 'list', () => cmd('insertUnorderedList')));
  const aa = h('button', { class: 'tool-btn aa-btn', type: 'button', 'aria-label': 'Formatting', title: 'Formatting: bold, italic, heading, list', 'aria-pressed': 'false', onmousedown: e => e.preventDefault(),
    onclick: () => { const on = !toolbar.classList.contains('fmt-pinned'); toolbar.classList.toggle('fmt-pinned', on); aa.setAttribute('aria-pressed', String(on)); } }, h('span', { class: 'aa' }, 'Aa'));
  const toolbar = h('div', { class: 'rich-toolbar' },
    mic, micStatus, h('span', { class: 'tool-sep' }), // voice comes first on the line
    aa, fmt,
    h('button', { class: 'tool-btn sum-btn', type: 'button', 'aria-label': 'Summarize this note', title: 'Summarize this note (only this note is read)', onclick: () => { const n = store.getCard(id); if (n) openSummary([n]); } }, icon('sparkle'), h('span', {}, 'Summarize')));
  const onSel = () => {
    if (!editor.isConnected) { document.removeEventListener('selectionchange', onSel); return; }
    const sel = document.getSelection();
    toolbar.classList.toggle('fmt-live', !!sel && !sel.isCollapsed && editor.contains(sel.anchorNode));
  };
  document.addEventListener('selectionchange', onSel);
  // Expanded mode: the note fills the screen, for writing at length. The same button brings it back.
  const expandBtn = h('button', { class: 'icon-btn sm note-expand', type: 'button', 'aria-label': 'Expand note', title: 'Expand', onclick: () => setExpanded(!noteModal.box.classList.contains('expanded')) }, icon('expand'));
  const setExpanded = on => {
    noteModal.box.classList.toggle('expanded', on);
    requestAnimationFrame(fitTitle);
    noteModal.box.closest('.modal-backdrop')?.classList.toggle('note-expanded', on);
    expandBtn.replaceChildren(icon(on ? 'minimize' : 'expand'));
    expandBtn.title = on ? 'Back to normal size' : 'Expand'; expandBtn.setAttribute('aria-label', on ? 'Back to normal size' : 'Expand note');
  };

  // SD-V2: the note's colour.
  // One swatch shows the note's color; tap it for the whole palette.
  const colors = h('button', { class: 'note-color-btn', type: 'button', title: 'Note color', 'aria-label': 'Note color', style: { background: noteColor(store.getCard(id)) },
    onclick: e => popover(e.currentTarget, colorGrid([...palette().notes, ...NOTE_PALETTE.filter(c => !palette().notes.includes(c))], noteColor(store.getCard(id)), col => { store.updateCard(id, { meta: { color: col } }, { touch: false }); colors.style.background = col; closePopovers(); })) });

  // SD-A2: linked docs. "Create Google Doc" makes a real doc in your Drive; any link can be attached too.
  const docList = h('div', { class: 'doc-links' });
  const docStatus = h('span', { class: 'muted small' });
  const paintDocs = () => {
    const list = store.getCard(id)?.meta?.docLinks || [];
    docList.replaceChildren(...list.map((d, i) => h('div', { class: 'doc-link' },
      h('span', { class: `doc-kind kind-${d.kind}` }, (DOC_KINDS[d.kind]?.label || 'Link')),
      safeUrl(d.url) ? h('a', { href: safeUrl(d.url), target: '_blank', rel: 'noopener noreferrer' }, d.title || d.url) : h('span', {}, d.title || d.url),
      h('button', { class: 'icon-btn xs', 'aria-label': 'Remove link', onclick: () => { store.updateCard(id, { meta: { docLinks: list.filter((_, j) => j !== i) } }); paintDocs(); } }, icon('x')))));
  };
  paintDocs();
  const linkIn = h('input', { class: 'field-input sm', placeholder: 'Paste a Google Docs, Drive or Apple Notes link', 'aria-label': 'Attach a link' });
  linkIn.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') attach(); });
  const attachRow = h('div', { class: 'note-docs-add', hidden: true }, linkIn, h('button', { class: 'chip', type: 'button', onclick: () => attach() }, icon('link'), 'Attach'));
  const showAttach = (hint = '') => { attachRow.hidden = false; linkIn.placeholder = hint || 'Paste a Google Docs, Drive or Apple Notes link'; setTimeout(() => linkIn.focus(), 30); };
  const attach = () => {
    const url = linkIn.value.trim();
    if (!url) return;
    const kind = docKind(url);
    store.updateCard(id, { meta: { docLinks: [...(store.getCard(id)?.meta?.docLinks || []), { kind, url, title: kind === 'gdoc' ? `${store.getCard(id)?.title || 'Note'} (Google Doc)` : DOC_KINDS[kind]?.label || prettyUrl(url).host || url }] } }, { log: true, logLabel: 'Linked a doc' });
    linkIn.value = ''; attachRow.hidden = true;
    docStatus.textContent = 'Linked.';
    paintDocs();
  };
  // One click, no setup: copy the note, open a new Google Doc with its title, paste.
  // (If a Google account is connected in the menu, Sedi creates the doc with the text already in it.)
  // Browsers only let a page open a tab during the click itself, so the tab opens first and everything
  // slow (creating the doc, copying) happens after.
  const createDoc = () => {
    save();
    const now = store.getCard(id);
    const createUrl = `https://docs.google.com/document/create?title=${encodeURIComponent(now.title || 'Note')}`;
    if (google.isSetUp() && store.pref('googleConnected')) {
      const tab = window.open('', '_blank');
      docStatus.textContent = 'Creating your Google Doc…';
      google.createDoc(now.title, noteText(now)).then(url => {
        store.updateCard(id, { meta: { docLinks: [...(now.meta?.docLinks || []), { kind: 'gdoc', url, title: `${now.title} (Google Doc)` }] } }, { log: true, logLabel: 'Created a Google Doc' });
        paintDocs(); docStatus.textContent = 'Created and linked.';
        if (tab) tab.location.href = url; else window.open(url, '_blank', 'noopener');
      }).catch(() => {
        if (tab) tab.location.href = createUrl;
        docStatus.textContent = 'Couldn’t create it automatically, so a blank doc opened. Your note is in Brainly to copy.';
      });
      return;
    }
    const html = `<h1>${escapeHtml(now.title || '')}</h1>${sanitize(now.description || '')}`;
    const plain = `${now.title}\n\n${noteText(now)}`;
    // Copy the whole note before the new tab opens. The async clipboard API finishes after the click,
    // and by then the new tab has taken focus, so browsers quietly refuse it and only the title made it
    // across. A synchronous copy of the formatted note finishes first, so the details come along.
    const copied = copyNow(html, plain);
    const paste = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘V' : 'Ctrl+V';
    if (!copied) { try { navigator.clipboard?.writeText(plain); } catch {} }
    window.open(createUrl, '_blank', 'noopener');
    docStatus.textContent = copied ? `Opened a new Google Doc with your note copied. Click into the doc and press ${paste} to paste the details.` : 'Opened a new Google Doc. Copy your note from here and paste it in.';
    toast(copied ? `Note copied. In the new Google Doc, press ${paste} to paste it in.` : 'Copy your note and paste it into the new doc.', { duration: 9000 });
    showAttach('Optional: paste the new doc’s address to keep it linked here');
  };
  const docs = h('div', { class: 'note-docs' },
    h('div', { class: 'note-docs-head' }, h('strong', {}, 'Docs'),
      h('button', { class: 'btn sm primary gdoc-btn', type: 'button', onclick: createDoc, title: 'Opens a new Google Doc with this note’s title and copies the note so you can paste it' }, h('span', { class: 'gdoc-mark', 'aria-hidden': 'true' }), 'Open as Google Doc'),
      h('button', { class: 'chip ghost', type: 'button', onclick: () => (attachRow.hidden ? showAttach() : (attachRow.hidden = true)) }, icon('link'), 'Attach a link')),
    docStatus,
    docList,
    attachRow);

  const save = () => {
    session?.stop();
    const before = store.getCard(id);
    if (!before) return;
    const t = title.value.trim() || firstText(editor) || 'Untitled note';
    const current = before.meta?.emoji;
    const emoji = current && current !== '📝' ? current : smartEmoji(`${t} ${editor.textContent}`, '📝');
    const html = sanitize(editor.innerHTML);
    if (isLocked) {
      // A locked note's text is saved only encrypted. Nothing readable is written to the device.
      if (before.title === t && lastPlain === html && current === emoji) return;
      lastPlain = html;
      lock.seal(html).then(cipher => store.updateCard(id, { title: t, description: '', meta: { emoji, cipher, locked: true } }, { log: true }))
        .catch(() => toast('Couldn’t save the locked note: it locked itself. Copy your text, unlock and try again.'));
      return;
    }
    if (before.title === t && before.description === html && current === emoji) return;
    store.updateCard(id, { title: t, description: html, meta: { emoji } }, { log: true });
  };
  // Lock or unlock this note, right from its window.
  const paintLock = () => {
    if (!lockBtn) return;
    lockBtn.classList.toggle('on', isLocked);
    lockBtn.replaceChildren(icon('lock'), h('span', {}, isLocked ? 'Locked' : 'Lock'));
    lockBtn.title = isLocked ? 'This note is locked. Click to remove the lock.' : 'Lock this note. It will open only with your passcode.';
    lockBtn.setAttribute('aria-label', isLocked ? 'Remove the lock' : 'Lock this note');
  };
  const lockBtn = c.tool === 'brainly' ? h('button', { class: `note-lock-btn ${isLocked ? 'on' : ''}`, type: 'button', onclick: async () => {
    if (!isLocked) {
      save();
      if (!(await lock.lockNote(id, sanitize(editor.innerHTML)))) return;
      isLocked = true; lastPlain = sanitize(editor.innerHTML);
      locking = true; noteModal.close();
      return;
    }
    const ok = await confirmModal('Remove the lock?', 'The note goes back to normal: it opens without a passcode, and Atom, search and summaries can read it again.', 'Remove lock');
    if (!ok) return;
    isLocked = false; lastPlain = null;
    store.updateCard(id, { description: sanitize(editor.innerHTML), meta: { locked: false, cipher: null } }, { log: true, logLabel: 'Unlocked' });
    toast('The lock is off.');
    paintLock();
  } }) : null;
  let locking = false;
  paintLock();
  editor.addEventListener('keydown', e => e.stopPropagation());
  title.addEventListener('keydown', e => e.stopPropagation());
  // Opened from inside a folder: a Back button returns to that folder (the folder stays open underneath).
  const inFolder = c.meta?.folderId && folderById(c.meta.folderId) && document.querySelector('.folder-modal') ? folderById(c.meta.folderId) : null;
  const backBar = inFolder ? h('button', { class: 'note-back', type: 'button', title: `Back to ${inFolder.name}`, onclick: () => noteModal.close() }, icon('chevL'), h('span', {}, inFolder.name)) : null;
  const noteModal = modal({
    title: '', wide: true, className: `note-modal ${inFolder ? 'has-back' : ''}`,
    body: h('div', { class: 'note-editor' }, h('div', { class: 'note-title-row' }, emojiBtn, title, c.tool === 'brainly' ? colors : null, expandBtn), toolbar, editor, docs),
    actions: [
      { label: 'Duplicate', kind: 'ghost', onClick: () => { save(); duplicateNote(id); } },
      { label: 'Move to…', kind: 'ghost', onClick: () => { save(); setTimeout(() => openMoveDialog(id), 200); } },
      { label: 'Done', kind: 'primary' },
    ],
    onClose: () => {
      session?.stop();
      if (!store.getCard(id)) { lock.lockNow(); return; }
      if (!locking) save();
      // A locked note forgets its key as soon as its window closes (after the last save is sealed).
      if ((isLocked || locking) && !folderSession) setTimeout(() => lock.lockNow(), 400);
      // A brand-new note that was closed without writing anything isn't kept.
      const c = store.getCard(id);
      if (isNew && c && (!c.title || c.title === 'Untitled note') && !stripHtml(c.description || '').trim()) store.deleteCard(id);
    },
  });
  if (backBar) noteModal.box.querySelector('.modal-head')?.prepend(backBar);
  if (lockBtn) { const head = noteModal.box.querySelector('.modal-head'); const x = head?.querySelector('.modal-close, [aria-label="Close"]'); x ? x.before(lockBtn) : head?.append(lockBtn); noteModal.box.classList.add('has-lock'); }
  if (expanded) setExpanded(true);
  noteModal.box.setAttribute('aria-label', `Note: ${store.getCard(id)?.title || 'Untitled'}`);
  if (isNew) setTimeout(() => title.focus(), 80);
}
const firstText = el => (el.innerText || '').trim().split('\n')[0].slice(0, 60);
const escapeHtml = s => s.replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

// Sedi — Boardly: life-category tabs with a fixed, free-form canvas of goal, task and note cards.

import * as store from './store.js';
import { attachDots } from './dotfield.js';
import { h, icon, uuid, clamp, toast, modal, popover, closePopovers, editInline, confirmModal, SOFT_COLORS, listMode, stripHtml } from './util.js';
import { openNote } from './brainly.js';
import { registerDrop, onDragStart, onDragEnd, onDragMove } from './dnd.js';
import { routeCard, openEditor, cardChrome, openMoveDialog, notesSnippet, duplicateCard, withMic, trashCard, viewTitle } from './cards.js';
import { crunch } from './sound.js';
import { sendListButton } from './builder.js';
import { openQuickView, openAreasView, deadlineOf } from './quickview.js';

const MAX_TABS = 10;
const SIZES = { goal: [208, 60], task: [208, 60], note: [240, 52] };
const LEFT = 96; // Where new cards start, clear of the in-canvas toolbar (SD-O4)
/** How far left a card can go. Only the Add toolbar is in the way, and only beside it: above and below it a
 *  card can go right up to the edge. (It used to be an invisible wall 96px in, the whole height of the board.) */
function leftLimit(y, hgt) {
  const tb = canvas?.parentElement?.querySelector('.vtools');
  if (!tb || listMode()) return 8;
  const t = tb.getBoundingClientRect(), c = canvas.getBoundingClientRect();
  if (!t.width) return 8;
  const top = t.top - c.top - 8, bottom = t.bottom - c.top + 8;
  return y < bottom && y + hgt > top ? Math.round(t.right - c.left + 10) : 8;
}
let root, tabBar, canvas, hoverCanvas = false;
const sel = new Set(); // SD-O1: selected card ids on the current tab

export const DEFAULT_TABS = [
  { name: 'Health', color: '#86AE95' }, { name: 'Relationships', color: '#C98E8E' }, { name: 'Work', color: '#8E9BC9' },
  { name: 'Chores', color: '#C9A46E' }, { name: 'Admin', color: '#9AA3AD' },
].map(t => ({ id: uuid(), ...t }));

const tabs = () => store.get('boardlyTabs', []);
function activeTab() {
  const list = tabs();
  const id = store.pref('boardlyTab');
  return list.find(t => t.id === id) || list[0];
}
const tabCards = tabId => store.cardsWhere(c => c.tool === 'boardly' && c.meta?.tabId === tabId);

let dots = null;
export function mount(el) {
  root = el;
  // data-list="x": tabs run left to right and can be dragged into a new order.
  tabBar = h('div', { class: 'tabs boardly-tabs', role: 'tablist', dataset: { drop: 'boardly-tabbar', accept: 'btab' }, 'data-list': 'x' });
  canvas = h('div', { class: 'board-canvas has-dots', tabindex: 0, 'aria-label': 'Board canvas. G adds a goal, T a task, N a note.', dataset: { drop: 'boardly-canvas', accept: 'card' }, 'data-canvas': '', 'data-drop-slack': '64' });
  // The dot pattern is drawn on a canvas so it can drift away from the pointer and ripple on a click.
  dots?.destroy();
  dots = attachDots(canvas);
  // SD-O4: Goal / Task / Note live inside the canvas as a vertical toolbar.
  // Hovering a button slides out a label that says exactly what it adds.
  const tool = (type, ic, label, hint, key) => h('button', { class: `vtool vt-${type}`, 'aria-label': `New ${label} (${key})`, onclick: () => addCard(type) },
    h('span', { class: 'vt-icon' }, icon(ic)), h('span', { class: 'vt-label' }, label),
    h('span', { class: 'vtool-tip' }, h('strong', {}, `New ${label.toLowerCase()}`), h('small', {}, hint), h('kbd', {}, key)));
  const toolbar = h('div', { class: 'vtools', role: 'toolbar', 'aria-label': 'Add to the board' },
    h('span', { class: 'vt-head' }, 'Add'),
    tool('goal', 'target', 'Goal', 'A big outcome, with SMART fields', 'G'),
    tool('task', 'checklist', 'Task', 'Something to tick off', 'T'),
    tool('note', 'pencil', 'Note', 'A thought or a reminder', 'N'));
  root.replaceChildren(h('div', { class: 'view boardly' },
    h('div', { class: 'view-head' }, viewTitle('boardly'),
      h('p', { class: 'view-note' }, 'Shift-click or drag a box to select several, then drag them together.'),
      h('button', { class: 'btn ghost sm areas-btn', type: 'button', title: 'Every life area at a glance, with deadlines', 'data-navoro-id': 'boardly.all-areas',
        onclick: () => openAreasView(tabs(), tabCards, c => (c.type === 'goal' ? openSmart(c.id) : c.type === 'note' ? openNote(c.id) : openEditor(c.id, { title: 'Task' })), t => { store.setPref('boardlyTab', t.id); sel.clear(); render(); }) }, icon('grid'), 'All areas')),
    tabBar,
    h('div', { class: 'canvas-wrap' }, canvas, toolbar)));
  wireTabTurns();
  canvas.addEventListener('pointerenter', () => (hoverCanvas = true));
  canvas.addEventListener('pointerleave', () => (hoverCanvas = false));
  canvas.addEventListener('pointerdown', startMarquee);
  // The board never scrolls; it's the size of the window. But the browser quietly scrolls a clipped box to
  // show whatever has focus (typing in a note near the bottom edge, say). Left that way, every card sits
  // offset from where it's saved, and jumps on the next redraw. So it always snaps back.
  canvas.addEventListener('scroll', () => {
    if (listMode() || getComputedStyle(canvas).overflowY !== 'hidden') return;
  });
  canvas.addEventListener('click', e => {
    const tile = e.target.closest('.tile');
    if (tile && e.shiftKey) { e.preventDefault(); toggleSel(tile.dataset.id); return; }
    if (!tile && !e.target.closest('.vtools') && !suppressClear) clearSel();
  });
  render();
}

// ---------- Selection (SD-O1) ----------
function paintSel() { canvas?.querySelectorAll('.tile').forEach(t => t.classList.toggle('selected', sel.has(t.dataset.id))); paintHint(); }
function toggleSel(id) { sel.has(id) ? sel.delete(id) : sel.add(id); paintSel(); }
function clearSel() { if (!sel.size) return; sel.clear(); paintSel(); }
function paintHint() {
  const hint = canvas?.querySelector('.sel-hint');
  if (hint) hint.textContent = sel.size > 1 ? `${sel.size} selected · drag any of them to move all · Esc to clear` : '';
}
function startMarquee(e) {
  if (listMode()) return;
  if (e.button !== 0 || (e.target !== canvas && !e.target.classList.contains('canvas-empty'))) return;
  const r = canvas.getBoundingClientRect();
  const sx = e.clientX, sy = e.clientY;
  let box = null;
  const additive = e.shiftKey;
  const before = new Set(sel);
  const move = ev => {
    if (!box && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return;
    if (!box) { box = h('div', { class: 'marquee' }); canvas.append(box); }
    const L = Math.min(sx, ev.clientX), T = Math.min(sy, ev.clientY), W = Math.abs(ev.clientX - sx), H = Math.abs(ev.clientY - sy);
    Object.assign(box.style, { left: L - r.left + 'px', top: T - r.top + 'px', width: W + 'px', height: H + 'px' });
    sel.clear();
    if (additive) before.forEach(id => sel.add(id));
    canvas.querySelectorAll('.tile').forEach(t => {
      const b = t.getBoundingClientRect();
      if (b.left < L + W && b.right > L && b.top < T + H && b.bottom > T) sel.add(t.dataset.id);
    });
    paintSel();
  };
  const up = () => {
    removeEventListener('pointermove', move); removeEventListener('pointerup', up);
    if (box) { box.remove(); suppressClear = true; setTimeout(() => (suppressClear = false), 0); }
  };
  addEventListener('pointermove', move); addEventListener('pointerup', up);
}
let suppressClear = false;

// Group drag: other selected tiles follow the one being dragged.
let group = null;
onDragStart(d => {
  if (!canvas?.isConnected || d.kind !== 'card' || !sel.has(d.id) || sel.size < 2) { group = null; return; }
  const els = [...sel].filter(id => id !== d.id).map(id => canvas.querySelector(`.tile[data-id="${CSS.escape(id)}"]`)).filter(Boolean);
  group = { d, els, ids: [...sel].filter(id => id !== d.id) };
  els.forEach(el => el.classList.add('following'));
  group.move = () => { if (live?.inside) return; const dx = d.x - d.sx, dy = d.y - d.sy; els.forEach(el => { el.style.transform = `translate(${dx}px, ${dy}px)`; }); };
  addEventListener('pointermove', group.move);
});
onDragEnd(snap => {
  if (!group) return;
  removeEventListener('pointermove', group.move);
  group.els.forEach(el => { el.style.transform = ''; el.classList.remove('following'); });
  if (snap.accepted && snap.zone?.dataset.drop === 'trash') {
    const removed = group.ids.map(id => store.deleteCard(id, { silent: true })).filter(Boolean);
    store.notify({ reason: 'group-trash' });
    sel.clear();
    if (removed.length) { crunch(); toast(`Also deleted ${removed.length} other selected card${removed.length === 1 ? '' : 's'}`, { action: 'Undo', onAction: () => removed.forEach(c => store.restoreCard(c)) }); }
  }
  group = null;
});

// ---------- Shortcuts (SD-O2): G / T / N on the canvas, ⌥G / ⌥T / ⌥N anywhere in Boardly ----------
document.addEventListener('keydown', e => {
  if (!canvas?.isConnected || e.metaKey || e.ctrlKey) return;
  const t = e.target;
  if (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || document.querySelector('.modal-backdrop')) return;
  if (e.key === 'Escape') { clearSel(); return; }
  if (e.code === 'KeyF' && !e.altKey && !e.shiftKey) { e.preventDefault(); toggleFocus(); return; }
  const type = { KeyG: 'goal', KeyT: 'task', KeyN: 'note' }[e.code];
  if (!type) return;
  e.preventDefault(); addCard(type);
});

// ---------- Drops ----------
registerDrop('boardly-canvas', ({ id, left, top, zone }) => {
  const card = store.getCard(id);
  const tab = activeTab();
  if (!card || !tab) return false;
  const type = ['goal', 'task', 'note'].includes(card.type) ? card.type : 'note';
  const [w0, hgt] = SIZES[type];
  const w = cardW(card) || w0;
  // A card dragged on its own board lands exactly where it was seen under the pointer.
  const seen = live?.d.id === id && live.inside && live.last;
  let y = seen ? Math.round(live.last.y) : clamp(Math.round(top), 8, maxY(hgt, zone.clientHeight));
  let x = seen ? Math.round(live.last.x) : clamp(Math.round(left), leftLimit(y, hgt), zone.clientWidth - w - 8);
  // Dropped right on top of another card: slide it just beside that card, so neither one hides the other.
  if (!(group && group.d.id === id)) ({ x, y } = clearOf(id, x, y, w, zone));
  const wasHere = card.tool === 'boardly' && card.meta?.tabId === tab.id;
  if (wasHere && listMode()) return false; // phones list the board; keep the desktop layout untouched
  const dx = x - (card.meta?.x ?? x), dy = y - (card.meta?.y ?? y);
  // Same-tab moves keep the card's own data (SMART fields, done state); other drops route like before.
  if (wasHere) store.updateCard(id, { meta: { x, y } });
  else routeCard(id, { tool: 'boardly', type, meta: { tabId: tab.id, x, y } });
  // SD-O1: the rest of the selection moves by the same amount.
  if (wasHere && group && group.d.id === id) {
    for (const oid of group.ids) {
      const o = store.getCard(oid);
      if (!o) continue;
      const [ow0, oh] = SIZES[o.type] || SIZES.note;
      const ow = cardW(o) || ow0;
      const oy = clamp((o.meta?.y ?? 24) + dy, 8, maxY(oh, zone.clientHeight));
      store.updateCard(oid, { meta: { x: clamp((o.meta?.x ?? 24) + dx, leftLimit(oy, oh), zone.clientWidth - ow - 8), y: oy } }, { silent: true });
    }
    store.notify({ reason: 'group-move' });
  }
});
registerDrop('boardly-tabbar', ({ id, index }) => {
  // Reorder in the order you see; that becomes the real order, so the ring starts from there.
  const list = rotated(tabs());
  rot = 0;
  const moving = list.find(t => t.id === id);
  if (!moving) return false;
  const rest = list.filter(t => t.id !== id);
  rest.splice(index ?? rest.length, 0, moving);
  if (rest.some((t, i) => t.id !== tabs()[i]?.id)) store.set('boardlyTabs', rest); else render();
});
registerDrop('boardly-tab', ({ id, data, zone }) => {
  const card = store.getCard(id);
  if (!card) return false;
  landInTab(zone);
  const type = ['goal', 'task', 'note'].includes(card.type) ? card.type : 'note';
  const pos = freeSpot(data.tab);
  routeCard(id, { tool: 'boardly', type, meta: { tabId: data.tab, ...pos }, log: 'Moved tab' });
  toast(`Moved to ${tabs().find(t => t.id === data.tab)?.name}`);
});
onDragStart(d => { if (d.el.classList.contains('note-card')) collapseNote(d.el); });

/** The lowest a card of this height can sit: the board fits the window and doesn't scroll. A card taller than
 *  the space left is pinned to the top, never pushed above it where it can't be reached. */
const maxY = (hgt, ch = canvas?.clientHeight || 600) => Math.max(8, ch - hgt - 8);

// Direct manipulation: inside the board the card itself moves under your pointer (no floating copy, no tilt).
// Drag it off the board and the floating copy takes over, so it can still go to another tool or the trash.
let live = null;
onDragStart(d => {
  if (!canvas?.isConnected || d.kind !== 'card' || !canvas.contains(d.el)) { live = null; return; }
  const el = d.el;
  const base = { left: parseFloat(el.style.left) || 0, top: parseFloat(el.style.top) || 0 };
  // A note that folds shut as it's picked up gets shorter; if you grabbed it low down, slide it so the
  // pointer is still on it instead of hanging below.
  const start = { ...base };
  const r0 = el.getBoundingClientRect();
  if (d.sy - r0.top > r0.height - 6) start.top += d.sy - r0.top - r0.height / 2;
  // Measure once, up front. Reading sizes on every move (right after moving the card) made the browser redo
  // the page's layout over and over, which is what made dragging stutter.
  const box = { w: el.offsetWidth, h: el.offsetHeight, cw: canvas.clientWidth, ch: canvas.clientHeight, rect: canvas.getBoundingClientRect() };
  const lim = { besideBar: leftLimit(0, 1e6), free: 8, bar: (() => { const tb = canvas.parentElement?.querySelector('.vtools'); if (!tb || listMode()) return null; const t = tb.getBoundingClientRect(); return t.width ? { top: t.top - box.rect.top - 8, bottom: t.bottom - box.rect.top + 8 } : null; })() };
  const left0 = y => (lim.bar && y < lim.bar.bottom && y + box.h > lim.bar.top ? lim.besideBar : lim.free);
  live = { d, el, base, inside: true };
  el.classList.add('live-drag');
  document.body.classList.add('board-live');
  live.move = () => {
    const cr = box.rect;
    // On the board, or just past its edge with nothing else there (dnd's drop slack): the card stays on the board.
    const inside = d.zone === canvas || (!d.zone && d.x >= cr.left && d.x <= cr.right && d.y >= cr.top && d.y <= cr.bottom);
    if (inside !== live.inside) {
      live.inside = inside;
      document.body.classList.toggle('board-live', inside);
      el.classList.toggle('live-drag', inside);
    }
    if (!inside) { el.style.transform = ''; return; }
    // The card moves by exactly as far as the pointer has, so it never jumps when picked up, and stays on the board.
    const y = clamp(start.top + d.y - d.sy, Math.min(8, start.top), Math.max(start.top, maxY(box.h, box.ch)));
    const x = clamp(start.left + d.x - d.sx, Math.min(left0(y), start.left), Math.max(start.left, box.cw - box.w - 8));
    live.last = { x, y };
    const t = `translate(${x - live.base.left}px, ${y - live.base.top}px)`;
    el.style.transform = t;
    if (group) group.els.forEach(o => { o.style.transform = t; });
  };
  live.move();
});
onDragMove(() => live?.move());
onDragEnd(snap => {
  if (!live) return;
  // Land where it was dropped: fold the drag offset into left/top before clearing it,
  // so the card never flashes back to its old spot for a frame before the board redraws.
  const m = /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(live.el.style.transform);
  if (m && live.inside && snap?.accepted !== false) {
    live.el.style.left = live.base.left + parseFloat(m[1]) + 'px';
    live.el.style.top = live.base.top + parseFloat(m[2]) + 'px';
    if (group) group.els.forEach(o => { o.style.left = (parseFloat(o.style.left) || 0) + parseFloat(m[1]) + 'px'; o.style.top = (parseFloat(o.style.top) || 0) + parseFloat(m[2]) + 'px'; });
  }
  live.el.classList.remove('live-drag');
  live.el.style.transform = '';
  document.body.classList.remove('board-live');
  live = null;
});

/** The card visibly goes into the tab you dropped it on: the floating copy flies into it and the tab gives a nod. */
function landInTab(tabEl) {
  const ghost = document.querySelector('.drag-ghost');
  if (!tabEl) return;
  tabEl.classList.remove('took'); void tabEl.offsetWidth; tabEl.classList.add('took');
  setTimeout(() => tabEl.classList.remove('took'), 700);
  if (!ghost || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const g = ghost.getBoundingClientRect(), t = tabEl.getBoundingClientRect();
  const fly = ghost.cloneNode(true);
  fly.classList.add('tab-fly');
  Object.assign(fly.style, { left: g.left + 'px', top: g.top + 'px', width: g.width + 'px', height: g.height + 'px', translate: 'none', transform: 'none', scale: '1', transformOrigin: 'center', transition: 'none' });
  document.body.append(fly);
  ghost.style.visibility = 'hidden';
  requestAnimationFrame(() => {
    fly.style.transition = 'transform .32s cubic-bezier(.3,.7,.2,1), opacity .32s ease';
    fly.style.transform = `translate(${t.left + t.width / 2 - (g.left + g.width / 2)}px, ${t.top + t.height / 2 - (g.top + g.height / 2)}px) scale(.12)`;
    fly.style.opacity = '0';
  });
  setTimeout(() => fly.remove(), 380);
}

/** If a card dropped at x,y would mostly cover another card, the nearest spot beside that card instead (below, right,
 *  above, then left). A small overlap is left alone: people tuck cards together on purpose. */
function clearOf(id, x, y, w, zone) {
  const dragged = zone.querySelector(`:scope > .tile[data-id="${CSS.escape(id)}"]`);
  const h0 = dragged?.offsetHeight || 68;
  const others = [...zone.querySelectorAll(':scope > .tile')].filter(el => el !== dragged).map(el => ({ x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight }));
  const overlap = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const me = { x, y, w, h: h0 };
  const hit = others.find(o => overlap(me, o) > 0.5 * Math.min(o.w * o.h, w * h0));
  if (!hit) return { x, y };
  const W = zone.clientWidth, H = zone.clientHeight, gap = 10;
  const tries = [{ x: hit.x, y: hit.y + hit.h + gap }, { x: hit.x + hit.w + gap, y: hit.y }, { x: hit.x, y: hit.y - h0 - gap }, { x: hit.x - w - gap, y: hit.y }];
  for (const t of tries) {
    const r = { ...t, w, h: h0 };
    if (r.y < 8 || r.y + h0 > H - 8 || r.x < leftLimit(r.y, h0) || r.x + w > W - 8) continue;
    if (!others.some(o => overlap(r, o) > 0.25 * Math.min(o.w * o.h, w * h0))) return { x: t.x, y: t.y };
  }
  // Crowded around it: the nearest open spot on the board.
  let best = null;
  for (let ty = 8; ty + h0 <= H - 8; ty += 12) {
    for (let tx = leftLimit(ty, h0); tx + w <= W - 8; tx += 12) {
      const r = { x: tx, y: ty, w, h: h0 };
      if (others.some(o => overlap(r, o) > 0.25 * Math.min(o.w * o.h, w * h0))) continue;
      const d = (tx - x) ** 2 + (ty - y) ** 2;
      if (!best || d < best.d) best = { x: tx, y: ty, d };
    }
  }
  return best ? { x: best.x, y: best.y } : { x, y };
}

/** The first spot on the board that no card covers, row by row, so a new card never lands on another. */
function freeSpot(tabId) {
  // What's on screen is what counts (positions can be squeezed on a narrower screen).
  const onScreen = canvas?.isConnected && activeTab()?.id === tabId ? [...canvas.querySelectorAll(':scope > .tile')] : [];
  const taken = onScreen.length ? onScreen.map(el => ({ x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight + 8 }))
    : tabCards(tabId).map(c => { const [w0, hh] = SIZES[c.type] || SIZES.note; return { x: c.meta?.x ?? 0, y: c.meta?.y ?? 0, w: cardW(c) || w0, h: hh + 16 }; });
  const cw = canvas?.clientWidth || 900, ch = canvas?.clientHeight || 600;
  for (let y = 24; y + 68 <= ch - 8; y += 84) {
    for (let x = LEFT + 8; x + 216 <= Math.max(cw - 8, LEFT + 230); x += 228) {
      if (!taken.some(t => x < t.x + t.w + 8 && x + 216 > t.x - 8 && y < t.y + t.h && y + 68 > t.y)) return { x, y };
    }
  }
  return { x: LEFT + 8, y: 24 };
}

// ---------- Render ----------
export function render() {
  if (!root?.isConnected) return;
  renderTabs();
  renderCanvas();
  requestAnimationFrame(paintLoop);
}

// The tabs loop like a carousel when there are more than fit: ‹ and › (or a sideways swipe or trackpad
// scroll) turn the ring by one, and the first tab comes round again after the last. Nothing moves by itself.
let rot = 0;
const rotated = list => (list.length ? [...list.slice(rot % list.length), ...list.slice(0, rot % list.length)] : list);
function renderTabs() {
  const list = tabs();
  const active = activeTab();
  rot = ((rot % (list.length || 1)) + (list.length || 1)) % (list.length || 1);
  const strip = h('div', { class: 'tab-strip' });
  strip.append(...rotated(list).map(t => {
    // Only the open category offers its color and delete buttons, so tapping any other tab always just opens it.
    const isActive = t.id === active?.id;
    const dot = isActive ? h('button', { class: 'tab-dot', style: { background: t.color }, 'aria-label': `Color for ${t.name}`, onclick: e => { e.stopPropagation(); pickColor(e.currentTarget, t); } })
      : h('span', { class: 'tab-dot', style: { background: t.color }, 'aria-hidden': 'true' });
    const name = h('span', { class: 'tab-name' }, t.name);
    const del = h('button', { class: 'tab-x icon-btn xs', 'aria-label': `Delete ${t.name}`, onclick: e => { e.stopPropagation(); deleteTab(t); } }, icon('x'));
    const tab = h('div', {
      class: `tab ${t.id === active?.id ? 'active' : ''}`, role: 'tab', tabindex: 0, 'aria-selected': String(t.id === active?.id),
      style: { '--tab-color': t.color }, dataset: { drop: 'boardly-tab', accept: 'card', tab: t.id, drag: 'btab', id: t.id }, title: 'Drag to reorder',
      onclick: e => {
        // Tapping the name of the tab you're already on renames it (works on touch, where double-tap is unreliable).
        if (t.id === active?.id) { if (e.target === name && !name.isContentEditable) rename(); return; }
        store.setPref('boardlyTab', t.id); sel.clear(); render();
      },
    }, dot, name, list.length > 1 && isActive ? del : null);
    // The first click of a double-click re-renders the tabs, so edit the fresh copy of this tab's name.
    const rename = () => {
      const fresh = [...tabBar.querySelectorAll('.tab')].find(x => x.dataset.tab === t.id)?.querySelector('.tab-name') || name;
      editInline(fresh, { onCommit: v => renameTab(t.id, v) });
    };
    name.title = 'Click the name of the active category to rename it';
    name.addEventListener('dblclick', e => { e.stopPropagation(); rename(); });
    tab.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target === tab) tab.click(); });
    return tab;
  }));
  const prev = h('button', { class: 'tab-turn prev icon-btn sm', type: 'button', 'aria-label': 'Show earlier categories', onclick: () => turnTabs(-1) }, icon('chevL'));
  const next = h('button', { class: 'tab-turn next icon-btn sm', type: 'button', 'aria-label': 'Show more categories', onclick: () => turnTabs(1) }, icon('chevR'));
  tabBar.replaceChildren(prev, strip, next);
  if (list.length < MAX_TABS) tabBar.append(h('button', { class: 'tab-add icon-btn sm', 'aria-label': 'Add category', 'data-navoro-id': 'boardly.add-category', onclick: addTab }, icon('plus')));
  else tabBar.append(h('span', { class: 'tab-limit muted small' }, '10 of 10'));
  if (active) tabBar.append(h('button', { class: `tab-focus chip ${focusOn() ? 'on' : ''}`, type: 'button', title: 'Focus: only priorities and what’s due soon stay bright (F)', 'data-navoro-id': 'boardly.focus', onclick: () => toggleFocus() }, icon('focus'), h('span', {}, 'Focus')));
  if (active) tabBar.append(h('button', { class: 'tab-quick chip', type: 'button', title: 'Priorities, what needs a look, and a short summary of each card', 'data-navoro-id': 'boardly.quick-view',
    onclick: () => openQuickView(active, () => tabCards(active.id), c => (c.type === 'goal' ? openSmart(c.id) : c.type === 'note' ? openNote(c.id) : openEditor(c.id, { title: 'Task' }))) }, icon('eye'), h('span', {}, 'Quick view')));
  if (active) tabBar.append(sendListButton(active.name, () => tabCards(active.id).filter(c => c.type !== 'note' || c.title), 'tab-send'));
}

// Only loop when the tabs don't all fit; otherwise they sit still in their own order.
function paintLoop() {
  const strip = tabBar?.querySelector('.tab-strip');
  if (!strip) return;
  const over = strip.scrollWidth > strip.clientWidth + 2;
  tabBar.classList.toggle('looping', over || rot !== 0);
  if (!over && rot !== 0 && !tabBar.classList.contains('turning')) { /* everything fits again: back to the real order */ rot = 0; renderTabs(); }
}
let turning = false;
function turnTabs(dir) {
  const strip = tabBar?.querySelector('.tab-strip');
  if (!strip || turning || tabs().length < 2) return;
  const first = strip.querySelector('.tab'), last = [...strip.querySelectorAll('.tab')].at(-1);
  const step = ((dir > 0 ? first : last)?.getBoundingClientRect().width || 120) + 2;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  turning = true;
  if (dir > 0) {
    // Slide left by one tab, then the first tab moves to the end.
    const done = () => { rot += 1; renderTabs(); turning = false; };
    if (reduce || !strip.animate) return done();
    strip.animate([{ transform: 'translateX(0)' }, { transform: `translateX(${-step}px)` }], { duration: 220, easing: 'cubic-bezier(.3,0,.2,1)' }).finished.then(done, done);
  } else {
    // The last tab comes round to the front, and the row slides right into place.
    rot -= 1; renderTabs();
    const fresh = tabBar.querySelector('.tab-strip');
    turning = false;
    if (reduce || !fresh?.animate) return;
    fresh.animate([{ transform: `translateX(${-step}px)` }, { transform: 'translateX(0)' }], { duration: 220, easing: 'cubic-bezier(.3,0,.2,1)' });
  }
}
// Sideways trackpad scroll or a swipe turns the ring, one tab per nudge.
function wireTabTurns() {
  let acc = 0, quiet = 0;
  tabBar.addEventListener('wheel', e => {
    if (!tabBar.classList.contains('looping')) return;
    const dx = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : (e.shiftKey ? e.deltaY : 0);
    if (!dx) return;
    e.preventDefault();
    if (Date.now() < quiet) return;
    acc += dx;
    if (Math.abs(acc) > 40) { turnTabs(Math.sign(acc)); acc = 0; quiet = Date.now() + 260; }
  }, { passive: false });
  let sw = null;
  tabBar.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' || !tabBar.classList.contains('looping')) return;
    sw = { x: e.clientX, y: e.clientY, id: e.pointerId };
  });
  tabBar.addEventListener('pointermove', e => {
    if (!sw || e.pointerId !== sw.id || document.body.classList.contains('is-dragging')) return;
    const dx = e.clientX - sw.x;
    if (Math.abs(dx) > 36 && Math.abs(dx) > Math.abs(e.clientY - sw.y)) { turnTabs(dx < 0 ? 1 : -1); sw.x = e.clientX; }
  });
  const stop = () => { sw = null; };
  tabBar.addEventListener('pointerup', stop); tabBar.addEventListener('pointercancel', stop);
  addEventListener('resize', paintLoop);
}

function renderCanvas() {
  const tab = activeTab();
  canvas.style.setProperty('--tab-color', tab?.color || '#8E9BC9');
  dots?.recolor();
  const cards = tab ? tabCards(tab.id) : [];
  const cw = canvas.clientWidth || 1000, ch = canvas.clientHeight || 600;
  // A board laid out on a wide screen, seen on a narrower one, gets squeezed against the right edge. Where that
  // would put one card on top of another, the later one steps down until it's clear (on screen only; the saved
  // layout is untouched, so it's back as it was on the wide screen).
  const placed = [];
  const order = [...cards].sort((p, q) => (p.meta?.y ?? 0) - (q.meta?.y ?? 0) || (p.meta?.x ?? 0) - (q.meta?.x ?? 0));
  const pos = new Map();
  for (const c of order) {
    const [w0, hh] = SIZES[c.type] || SIZES.note;
    const w = cardW(c) || w0, hgt = c.type === 'note' && c.description ? hh + 22 : hh + (c.description ? 10 : 0);
    const x = clamp(c.meta?.x ?? 24, 8, Math.max(8, cw - w - 8));
    // The board fits the window: a card saved lower than this window reaches is shown at the bottom edge,
    // stepping up past any card already there rather than piling on top of it. Its saved spot isn't changed.
    const lowest = maxY(hgt, ch);
    let y = clamp(c.meta?.y ?? 24, 8, lowest);
    const squeezed = x !== (c.meta?.x ?? 24);
    const hits = () => placed.some(r => x < r.x + r.w && x + w > r.x && y < r.y + r.h + 6 && y + hgt > r.y - 6);
    if (squeezed) for (let i = 0; i < 40 && hits(); i++) y = Math.min(y + 12, lowest);
    if (y === lowest && (c.meta?.y ?? 24) > lowest) for (let i = 0; i < 60 && hits() && y > 8; i++) y = Math.max(8, y - 12);
    placed.push({ x, y, w, h: hgt });
    pos.set(c.id, { x, y, w });
  }
  canvas.replaceChildren(dots.el, ...cards.map(c => {
    const { x, y, w } = pos.get(c.id);
    const el = c.type === 'note' ? noteEl(c) : tileEl(c);
    if (cardW(c)) el.style.width = w + 'px';
    el.append(widthHandle(el, c));
    el.style.left = x + 'px';
    el.style.top = y + 'px';
    return el;
  }), h('div', { class: 'sel-hint', 'aria-live': 'polite' }));
  // Card heights above are estimates. Now that they're drawn, nudge up any card that pokes past the bottom edge,
  // so every card is fully on the board (reads first, then writes: one layout).
  const hgts = [...canvas.querySelectorAll(':scope > .tile')].map(el => [el, el.offsetTop, el.offsetHeight]);
  for (const [el, top, hh] of hgts) if (top + hh > ch - 8) el.style.top = Math.max(8, ch - hh - 8) + 'px';
  [...sel].forEach(id => { if (!cards.some(c => c.id === id)) sel.delete(id); });
  paintSel();
  paintFocus(cards);
  if (!cards.length) canvas.append(h('div', { class: 'canvas-empty' }, `Add a goal, task or note to ${tab?.name || 'this category'}.${matchMedia('(hover: none)').matches ? '' : ' Shortcut: G, T or N.'}`));
}

// ---------- Focus (round 3): only priorities and what's due soon stay bright; everything else fades ----------
const focusOn = () => !!store.pref('boardlyFocus');
const SOON = 14 * 864e5;
const inFocus = c => !c.meta?.done && (c.meta?.priority === true || (() => { const d = deadlineOf(c); return d && d - Date.now() < SOON; })());
function toggleFocus(force) { store.setPref('boardlyFocus', force ?? !focusOn()); render(); }
function paintFocus(cards) {
  const on = focusOn();
  canvas.classList.toggle('focusing', on);
  canvas.parentElement?.querySelector('.focus-note')?.remove();
  tabBar?.querySelector('.tab-focus')?.classList.toggle('on', on);
  if (!on) { canvas.querySelectorAll('.faded').forEach(el => el.classList.remove('faded')); return; }
  const keep = cards.filter(inFocus);
  for (const el of canvas.querySelectorAll(':scope > [data-id]')) {
    const c = cards.find(x => x.id === el.dataset.id);
    if (!c) continue;
    const fade = !keep.includes(c);
    el.classList.toggle('faded', fade);
    if (fade && !el.querySelector('.focus-keep')) el.append(h('button', { class: 'focus-keep', type: 'button', title: 'Star it, so it stays in focus',
      onclick: e => { e.stopPropagation(); store.updateCard(c.id, { meta: { priority: true } }, { log: true, logLabel: 'Starred' }); } }, icon('star'), 'Keep'));
  }
  const n = keep.length;
  canvas.parentElement.prepend(h('div', { class: 'focus-note', role: 'status' }, icon('focus'),
    h('span', {}, n ? `Focus · ${n} in view: priorities and anything due within two weeks` : 'Focus · nothing starred or due soon. Hover a card and tap Keep.'),
    h('button', { class: 'chip', type: 'button', onclick: () => toggleFocus(false) }, 'Show everything')));
}

// Cards can be stretched sideways (within limits) so a longer title reads in full.
const MIN_W = 180, MAX_W = 440;
const cardW = c => (c.meta?.w ? clamp(c.meta.w, MIN_W, MAX_W) : 0);
function widthHandle(el, c) {
  const hd = h('div', { class: 'resize-handle tile-w', title: 'Drag to make wider', 'aria-hidden': 'true' });
  hd.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    e.stopPropagation(); e.preventDefault();
    const sx = e.clientX, sw = el.getBoundingClientRect().width, left = parseFloat(el.style.left) || 0;
    const maxHere = Math.min(MAX_W, canvas.clientWidth - left - 8);
    el.classList.add('resizing');
    const move = ev => { el.style.width = clamp(Math.round(sw + ev.clientX - sx), MIN_W, Math.max(MIN_W, maxHere)) + 'px'; };
    const up = () => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up);
      el.classList.remove('resizing');
      const w = Math.round(parseFloat(el.style.width));
      if (Math.abs(w - sw) > 2) store.updateCard(c.id, { meta: { w } });
    };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
  });
  hd.addEventListener('dblclick', e => { e.stopPropagation(); store.updateCard(c.id, { meta: { w: null } }); }); // back to the usual width
  return hd;
}

function titleSpan(c, { fit = true } = {}) {
  const t = h('span', { class: 'tile-title', title: c.title, dataset: fit ? { fit: c.title } : {} }, c.title);
  return t;
}

function tileEl(c) {
  const isGoal = c.type === 'goal';
  const lead = isGoal ? h('span', { class: 'tile-ic goal-ic' }, icon('target', 'type-icon'))
    : h('button', {
      class: `check ${c.meta?.done ? 'on' : ''}`, 'aria-label': c.meta?.done ? 'Mark not done' : 'Mark done', 'aria-pressed': String(!!c.meta?.done),
      onclick: e => { e.stopPropagation(); store.updateCard(c.id, { meta: { done: !c.meta?.done } }, { log: true, logLabel: c.meta?.done ? 'Reopened' : 'Completed' }); },
    }, icon('check'));
  const el = h('article', { class: `tile ${c.type}-card ${c.meta?.done ? 'done' : ''}`, dataset: { drag: 'card', id: c.id } },
    lead, h('div', { class: 'tile-main' }, titleSpan(c, { fit: false }), notesSnippet(c)));
  cardChrome(el, c, () => (isGoal ? openSmart(c.id) : openEditor(c.id, { title: 'Task' })));
  return el;
}

// ---------- Notes: a clean card; open it to write, or expand it to fill the screen ----------
// Notes open in the same note view as Brainly: rich text, formatting tools only when wanted, and an expanded mode.
function noteEl(c) {
  const first = stripHtml(c.description || '').replace(/\s+/g, ' ').trim();
  // The icon sits centred beside the note's title and first line, like the goal and task cards.
  const el = h('article', { class: 'tile note-card', dataset: { drag: 'card', id: c.id } },
    h('span', { class: 'tile-ic note-ic' }, icon('pencil', 'type-icon')),
    h('div', { class: 'note-body' },
      h('div', { class: 'note-head' }, titleSpan(c, { fit: false }),
        h('button', { class: 'icon-btn sm note-toggle', type: 'button', 'aria-label': 'Open note full screen', title: 'Open full screen', onclick: e => { e.stopPropagation(); openNote(c.id, false, { expanded: true }); } }, icon('expand'))),
      h('div', { class: 'note-preview' }, first || ' ')));
  cardChrome(el, c, () => openNote(c.id));
  return el;
}
function collapseNote() {} // notes no longer open inline on the board

// ---------- SMART goal modal ----------
const SMART = [
  ['specific', 'Specific', 'What exactly will you accomplish?'],
  ['measurable', 'Measurable', 'How will you know you’ve done it?'],
  ['achievable', 'Achievable', 'What makes this realistic right now?'],
  ['relevant', 'Relevant', 'Why does this matter to you?'],
  ['timebound', 'Time-bound', 'By when?'],
];
export function openSmart(id) {
  const c = store.getCard(id);
  if (!c) return;
  const s = c.meta?.smart || {};
  const title = h('input', { class: 'field-input title-input', value: c.title, 'aria-label': 'Goal title', 'data-navoro-id': 'goal.title' });
  withMic(title, { label: 'Dictate the goal', subtle: true });
  const fields = {};
  const grid = h('div', { class: 'smart-grid' }, SMART.map(([k, label, ph]) => {
    fields[k] = h('textarea', { class: 'field-input', rows: 2, placeholder: ph, 'aria-label': label });
    fields[k].value = s[k] || '';
    return h('div', { class: 'smart-field' }, h('label', { class: 'field-label' }, h('span', { class: 'smart-letter' }, label[0]), label.slice(1)), fields[k]);
  }));
  const notes = h('textarea', { class: 'field-input', rows: 3, placeholder: 'Notes', 'aria-label': 'Notes' });
  notes.value = c.description || '';
  const saveSmart = () => {
    const smart = Object.fromEntries(SMART.map(([k]) => [k, fields[k].value]));
    store.updateCard(id, { title: title.value.trim() || 'Untitled goal', description: notes.value, meta: { smart } }, { log: true });
  };
  // SMART help stays out of the way until you ask for it (or have already used it).
  const used = SMART.some(([k]) => (s[k] || '').trim());
  const smartBox = h('div', { class: 'smart-box', hidden: !used }, h('p', { class: 'muted small smart-why' }, 'Five quick questions that turn a wish into a plan. Answer any you like.'), grid);
  const smartBtn = h('button', { class: `chip smart-toggle ${used ? 'on' : ''}`, type: 'button', 'aria-expanded': String(used), onclick: () => {
    const open = smartBox.hidden; smartBox.hidden = !open; smartBtn.classList.toggle('on', open); smartBtn.setAttribute('aria-expanded', String(open));
    smartBtn.lastChild.textContent = open ? 'Hide SMART questions' : 'Shape it with SMART';
    if (open) setTimeout(() => fields.specific.focus(), 30);
  } }, icon('target'), used ? 'Hide SMART questions' : 'Shape it with SMART');
  modal({
    title: 'Goal', wide: true,
    body: h('div', { class: 'editor' }, title, h('div', { class: 'smart-row' }, smartBtn), smartBox, h('label', { class: 'field-label' }, 'Notes'), notes,
      h('p', { class: 'muted small' }, 'When it’s set, drag the goal to the Universal Board and into Timely’s Goals view to plan it out.')),
    // Duplicate and Move to save what you've typed first, so nothing is lost on the way.
    actions: [{ label: 'Delete', kind: 'ghost danger-text', onClick: () => trashCard(id) }, { label: 'Duplicate', kind: 'ghost', onClick: () => { saveSmart(); duplicateCard(id); } }, { label: 'Move to…', kind: 'ghost', onClick: () => { saveSmart(); setTimeout(() => openMoveDialog(id), 200); } }, { label: 'Cancel', kind: 'ghost' }, {
      label: 'Save goal', kind: 'primary', onClick: () => saveSmart(),
    }],
  });
}

// ---------- Mutations ----------
function addCard(type) {
  const tab = activeTab();
  if (!tab) return;
  const pos = freeSpot(tab.id);
  const [w, hh] = SIZES[type];
  pos.x = clamp(pos.x, leftLimit(pos.y, hh), (canvas.clientWidth || 900) - w - 8);
  pos.y = clamp(pos.y, 8, maxY(hh));
  const title = { goal: 'New goal', task: 'New task', note: 'New note' }[type];
  const card = store.createCard({ type, tool: 'boardly', title, meta: { tabId: tab.id, ...pos, ...(type === 'goal' ? { smart: {} } : {}) } });
  sel.clear(); sel.add(card.id);
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const t = canvas.querySelector(`[data-id="${card.id}"] .tile-title`);
    if (t) editInline(t, { onCommit: v => store.updateCard(card.id, { title: v }) });
  }));
}

function addTab() {
  const list = tabs();
  if (list.length >= MAX_TABS) return;
  const t = { id: uuid(), name: 'New category', color: SOFT_COLORS[list.length % SOFT_COLORS.length] };
  store.set('boardlyTabs', [...list, t]);
  store.setPref('boardlyTab', t.id);
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const name = tabBar.querySelector('.tab.active .tab-name');
    if (name) editInline(name, { onCommit: v => renameTab(t.id, v) });
  }));
}
function renameTab(id, name) { store.set('boardlyTabs', tabs().map(t => (t.id === id ? { ...t, name } : t))); }
async function deleteTab(t) {
  const n = tabCards(t.id).length;
  if (n && !(await confirmModal(`Delete ${t.name}?`, `This also deletes its ${n} card${n === 1 ? '' : 's'}.`, 'Delete', true))) return;
  const prevTabs = tabs(), prevActive = store.pref('boardlyTab');
  const removed = tabCards(t.id).map(c => store.deleteCard(c.id, { silent: true })).filter(Boolean);
  store.set('boardlyTabs', prevTabs.filter(x => x.id !== t.id));
  toast(`Deleted ${t.name}${removed.length ? ` and ${removed.length} card${removed.length === 1 ? '' : 's'}` : ''}`, {
    action: 'Undo', onAction: () => { store.set('boardlyTabs', prevTabs); removed.forEach(c => store.restoreCard(c)); store.setPref('boardlyTab', prevActive); },
  });
}
function pickColor(anchor, t) {
  const COLORS = ['#86AE95', '#C98E8E', '#8E9BC9', '#C9A46E', '#9AA3AD', '#A796CB', '#7FAEBE', '#B9A27E', '#D1A0B8', '#6F8F72'];
  popover(anchor, h('div', { class: 'swatches' }, COLORS.map(col => h('button', {
    class: `swatch ${col === t.color ? 'on' : ''}`, style: { background: col }, 'aria-label': `Use color ${col}`,
    onclick: () => { store.set('boardlyTabs', tabs().map(x => (x.id === t.id ? { ...x, color: col } : x))); closePopovers(); },
  }))));
}

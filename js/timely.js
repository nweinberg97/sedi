// Sedi — Timely: forward-only scheduling (day / week / month / reminders) and planning boards.
// Past one-off items move to a 30-day archive, then delete themselves to keep storage light.
// Routines (SD-T4) are cards with meta.recurrence; ticking one day adds that date to meta.doneDates.

import { holidaysOn } from './holidays.js';
import * as store from './store.js';
import { builderOn, toggleBuilder, sendButton, openSendMenu, taskPrompt, listPrompt, ship, shipButton, shipLabel, openShipSettings } from './builder.js';
import {
  h, icon, uuid, clamp, toast, modal, editInline, download, popover, closePopovers, hashStr, listMode,
  dateKey, parseKey, todayKey, addDays, addMonths, startOfWeek, fmtMinutes, fmtShortDate, MONTH_NAMES, DAY_NAMES, pad,
} from './util.js';
import { registerDrop, onDragStart, onDragEnd } from './dnd.js';
import { routeCard, reorder, byOrder, openEditor, typeIcon, trashCard, cardChrome, notesSnippet, withMic, truncate, clickToOpen, viewTitle } from './cards.js';
import { todoCards, todoCapacity, completeTask } from './taskly.js';
import { tick, checkSound } from './sound.js';
import { celebrate } from './celebrate.js';
import { dictate as listen, canListen } from './speech.js'; // card mics: instant browser dictation
import { extractWhen } from './commands.js';
import * as google from './google.js';
import { pickEmoji } from './emoji.js';
import { sanitize } from './brainly.js';
import { GLOSSARY, walkthroughQ } from './glossary.js';

export const SLOTS = ['morning', 'noon', 'afternoon', 'evening', 'night'];
export const SLOT_LABELS = { morning: 'Morning', noon: 'Noon', afternoon: 'Afternoon', evening: 'Evening', night: 'Night' };
const RECUR = { '': 'Does not repeat', daily: 'Every day (daily routine)', weekdays: 'Every weekday', weekly: 'Every week (weekly routine)', monthly: 'Every month (monthly routine)', monthStart: 'Start of every month', monthEnd: 'End of every month', custom: 'Custom…' };
const RECUR_SHORT = { daily: 'Daily', weekdays: 'Weekdays', weekly: 'Weekly', monthly: 'Monthly', monthStart: 'Start of month', monthEnd: 'End of month' };
// SD-T14: one-off item kinds. Stored as meta.itemType so it never collides with meta.kind ('reminder').
// Category = which part of life (a color). Type = what kind of thing (task, meeting…). Kept apart on purpose.
// Categories are yours: rename them, recolor them, add your own, remove the ones you don't use.
export const CAT_PALETTE = ['#2e9e6a', '#4a6fd1', '#c9822b', '#d0567f', '#7a5cc7', '#2f97b0', '#d9534f', '#8a9a2b', '#b5651d', '#5b6b82', '#e08ab6', '#3cb4a6'];
const DEFAULT_CATS = [['health', 'Health', 0], ['work', 'Work', 1], ['admin', 'Admin', 9], ['meals', 'Meals', 7], ['chores', 'Chores', 2], ['social', 'Social', 3], ['learning', 'Learning', 4], ['personal', 'Personal', 5]]
  .map(([id, name, i]) => ({ id, name, color: CAT_PALETTE[i] }));
/** Your categories, in order. Earlier renames (catNames) carry over. */
export function cats() {
  const saved = store.pref('cats');
  if (Array.isArray(saved)) {
    // Admin and Meals joined the standard set later: offer them once to lists made before.
    if (!store.pref('catsV2')) {
      store.setPref('catsV2', true);
      const add = DEFAULT_CATS.filter(d => ['admin', 'meals'].includes(d.id) && !saved.some(x => x.id === d.id || x.name?.toLowerCase() === d.name.toLowerCase()));
      if (add.length) { const next = [...saved, ...add]; store.setPref('cats', next); return next; }
    }
    return saved.filter(x => x && x.id && x.color);
  }
  const old = store.pref('catNames', {});
  return DEFAULT_CATS.map(c => ({ ...c, name: (old[c.id] || '').trim() || c.name }));
}
const saveCats = list => store.setPref('cats', list);
export const catOf = c => (c?.meta?.cat ? cats().find(x => x.id === c.meta.cat) : null);
export const catName = id => cats().find(x => x.id === id)?.name || '';
const catVars = color => ({ '--cat': color, '--cat-bg': `color-mix(in srgb, ${color} 13%, white)` });
const catClass = c => (catOf(c) ? 'cat' : '');
/** Paint a block, chip or dot in its category's color. */
function paintCat(el, c) { const k = catOf(c); if (k) Object.entries(catVars(k.color)).forEach(([p, v]) => el.style.setProperty(p, v)); return el; }

/** One small place to shape both lists: your types (names) and your categories (names, colors, add, remove). */
function openCatNames(anchorEl, onChange) {
  const tnames = { ...store.pref('typeNames', {}) };
  const box = h('div', { class: 'cat-names' });
  // Colors open right under the row (not a second pop-up, which would close this one).
  const swatchPicker = (anchor, current, onPick) => {
    const row = anchor.closest('.cat-name-row');
    const open = row.nextElementSibling?.classList.contains('cat-swatches');
    box.querySelectorAll('.cat-swatches').forEach(x => x.remove());
    if (open) return;
    row.after(h('div', { class: 'cat-swatches' }, CAT_PALETTE.map(col => h('button', { class: `cat-sw ${col === current ? 'on' : ''}`, type: 'button', style: { background: col }, 'aria-label': `Color ${col}`,
      onclick: e => { e.preventDefault(); box.querySelectorAll('.cat-swatches').forEach(x => x.remove()); onPick(col); } }))));
  };
  const paint = () => {
    const list = cats();
    const typeRows = Object.keys(TYPE_DEFAULTS).filter(k => !TYPE_DEFAULTS[k].span).map(k => {
      const input = h('input', { class: 'field-input sm', value: ITEM_TYPES[k].label, maxlength: 18, 'aria-label': `Name for ${TYPE_DEFAULTS[k].label}` });
      input.addEventListener('input', () => { tnames[k] = input.value.trim() === TYPE_DEFAULTS[k].label ? '' : input.value.trim(); store.setPref('typeNames', tnames); onChange?.(); });
      input.addEventListener('keydown', e => e.stopPropagation());
      return h('label', { class: 'cat-name-row' }, icon(TYPE_DEFAULTS[k].icon, 'type-row-ic'), input);
    });
    const catRows = list.map((c, i) => {
      const input = h('input', { class: 'field-input sm', value: c.name, maxlength: 18, 'aria-label': `Name for category ${c.name}` });
      input.addEventListener('input', () => { const l = cats(); l[i] = { ...l[i], name: input.value.trim() || c.name }; saveCats(l); onChange?.(); });
      input.addEventListener('keydown', e => e.stopPropagation());
      const dot = h('button', { class: 'cat-dot', type: 'button', style: { background: c.color }, title: 'Change color', 'aria-label': `Change the color of ${c.name}`,
        onclick: e => { e.preventDefault(); swatchPicker(e.currentTarget, c.color, col => { const l = cats(); l[i] = { ...l[i], color: col }; saveCats(l); onChange?.(); paint(); }); } });
      const del = h('button', { class: 'icon-btn xs', type: 'button', 'aria-label': `Remove ${c.name}`, title: 'Remove (blocks keep their place, just uncolored)',
        onclick: e => { e.preventDefault(); const l = cats().filter(x => x.id !== c.id); saveCats(l); onChange?.(); paint(); } }, icon('x'));
      return h('div', { class: 'cat-name-row' }, dot, input, del);
    });
    const newName = h('input', { class: 'field-input sm', placeholder: 'New category', maxlength: 18, 'aria-label': 'New category name' });
    let newColor = CAT_PALETTE.find(col => !list.some(c => c.color === col)) || CAT_PALETTE[list.length % CAT_PALETTE.length];
    const newDot = h('button', { class: 'cat-dot', type: 'button', style: { background: newColor }, 'aria-label': 'Pick a color', onclick: e => swatchPicker(e.currentTarget, newColor, col => { newColor = col; newDot.style.background = col; }) });
    const add = () => {
      const name = newName.value.trim();
      if (!name) { newName.focus(); return; }
      saveCats([...cats(), { id: `c${Date.now().toString(36)}`, name, color: newColor }]);
      onChange?.(); paint();
      box.querySelector('.cat-new input')?.focus();
    };
    newName.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') add(); });
    box.replaceChildren(
      h('strong', {}, 'Types and categories'),
      h('span', { class: 'cat-names-h' }, 'Types'), ...typeRows,
      h('span', { class: 'cat-names-h' }, 'Categories'), ...catRows,
      h('div', { class: 'cat-name-row cat-new' }, newDot, newName, h('button', { class: 'btn ghost xs', type: 'button', onclick: add }, 'Add')));
  };
  paint();
  popover(anchorEl, box, { className: 'cat-names-pop' });
}
const TYPE_DEFAULTS = { task: { label: 'Task', icon: 'checklist' }, meeting: { label: 'Meeting', icon: 'calendar' }, appointment: { label: 'Appointment', icon: 'clock' }, work: { label: 'Deep work', icon: 'target' }, event: { label: 'Event', icon: 'ticket' }, trip: { label: 'Trip', icon: 'plane', span: true }, conference: { label: 'Conference', icon: 'people', span: true } };
// Types can carry your own names too ("Class" instead of Appointment). The label is read fresh each time.
export const ITEM_TYPES = Object.fromEntries(Object.entries(TYPE_DEFAULTS).map(([k, t]) => [k, {
  ...t, get label() { return (store.pref('typeNames', {})[k] || '').trim() || t.label; },
}]));
const ARCHIVE_DAYS = 30;

let root, body, tbRight, planAdding = null;
let dayScroll = null;      // { key, top }: keeps your place in the day while things change
let zoom = null;           // { view: 'week'|'month', date, slot?, anim }: the zoomed-in period or day
const SLOT_HOURS = { morning: [5, 11], noon: [11, 13], afternoon: [13, 17], evening: [17, 21], night: [21, 29] }; // 29 = 5am next day
const hourLabel = hr => fmtMinutes((hr % 24) * 60);
// A day in Timely runs 5am to 5am, the way people actually live: 1am Saturday night is still "Saturday".
// The grid counts minutes from 5am ("grid minutes"); past midnight they belong to the next calendar date.
const DAY0 = 5 * 60;
const dayToday = () => dateKey(new Date(Date.now() - DAY0 * 60000)); // the day you're living in right now
const gridMin = start => (start - DAY0 + 1440) % 1440;
const fromGrid = (key, g) => (g + DAY0 >= 1440 ? { date: dateKey(addDays(parseKey(key), 1)), start: g + DAY0 - 1440 } : { date: key, start: g + DAY0 });
export const dayName = (key, { short = false } = {}) => { const d = parseKey(key); return `${key === todayKey() ? 'Today · ' : ''}${short ? DAY_NAMES[d.getDay()].slice(0, 3) : DAY_NAMES[d.getDay()]}, ${fmtShortDate(d)}`; };

// ---------- Queries ----------
const isSched = c => c.tool === 'timely' && !c.meta?.board;
const isPlan = c => c.tool === 'timely' && !!c.meta?.board;
const live = c => isSched(c) && !c.meta?.archivedAt;
const isRoutine = c => !!c.meta?.recurrence;
/** How often a routine comes round: 'day', 'week' or 'month'. A view shows the routines of its own size and bigger,
 *  so Weekly isn't filled with every daily habit and Monthly shows only what matters that month. Zooming into
 *  one day (or opening Daily) still shows everything. */
function routineLevel(m) {
  const r = m?.recurrence;
  if (!r) return null;
  if (r === 'daily' || r === 'weekdays') return 'day';
  if (r === 'weekly') return 'week';
  if (r === 'custom') { const u = m.repeat?.unit; return u === 'day' ? 'day' : u === 'week' ? 'week' : 'month'; }
  return 'month'; // monthly, monthStart, monthEnd, yearly
}
const LEVELS = { day: 0, week: 1, month: 2 };
const fitsView = (o, v) => { const l = routineLevel(o.card.meta); return !l || LEVELS[l] >= LEVELS[v]; };

// ---------- Selecting several things in the day, and moving them together ----------
// Like a good calendar: ⌘/Shift-click blocks, drag a box around them, or ⌘A for the whole day. Then drag any of
// them (they all move, keeping their spacing), drop them on ‹ › or Today (hold there to flip to that day), or use
// the bar: Move to Today / Tomorrow / a date, or Delete. Times stay the same. One Undo puts it all back.
const daySel = new Set();
let selectMode = false; // touch screens: after "Select", a tap picks instead of opening
const dayDiff = (a, b) => Math.round((parseKey(a) - parseKey(b)) / 86400000);
// The day (5am–5am) an item belongs to, and the earliest such day among several: "move to Tuesday" moves the
// group so its first day lands on Tuesday, whatever day you happen to be looking at.
const logicalDay = c => (c.meta.start != null && c.meta.start < DAY0 ? dateKey(addDays(parseKey(c.meta.date), -1)) : c.meta.date);
const baseDay = ids => ids.map(id => store.getCard(id)).filter(c => c?.meta?.date).map(logicalDay).sort()[0] || anchor();
function toggleDaySel(id) { daySel.has(id) ? daySel.delete(id) : daySel.add(id); paintDaySel(); }
function clearDaySel() { daySel.clear(); selectMode = false; paintDaySel(); }
function selectWholeDay() {
  const key = anchor(), nextKey = dateKey(addDays(parseKey(key), 1));
  occurrencesOn(key).filter(o => o.card.meta.start == null || o.card.meta.start >= DAY0).forEach(o => daySel.add(o.card.id));
  occurrencesOn(nextKey).filter(o => o.card.meta.start != null && o.card.meta.start < DAY0).forEach(o => daySel.add(o.card.id));
  paintDaySel();
}
function paintDaySel() {
  document.querySelectorAll('.timely .event-block, .timely .allday .t-chip').forEach(el => el.classList.toggle('selected', daySel.has(el.dataset.id)));
  document.querySelector('.timely')?.classList.toggle('selecting', selectMode || daySel.size > 0);
  let bar = document.querySelector('.sel-bar');
  if (!daySel.size && !selectMode) { bar?.remove(); return; }
  const n = daySel.size, from = n ? baseDay([...daySel]) : anchor(), today = dayToday();
  const to = k => h('button', { class: 'chip', type: 'button', disabled: !n, onclick: () => shiftItems([...daySel], dayDiff(k, baseDay([...daySel]))) });
  const date = h('input', { type: 'date', class: 'sel-date', 'aria-label': 'Move to a date', value: '' });
  date.addEventListener('change', () => { if (date.value) shiftItems([...daySel], dayDiff(date.value, baseDay([...daySel]))); });
  const next = h('div', { class: 'sel-bar', role: 'toolbar', 'aria-label': 'Selected items' },
    h('strong', {}, n ? `${n} selected` : 'Tap items to select'),
    h('span', { class: 'sel-sep' }),
    h('span', { class: 'muted small' }, 'Move to'),
    from !== today ? Object.assign(to(today), { textContent: 'Today' }) : null,
    Object.assign(to(dateKey(addDays(parseKey(from === today ? today : from), 1))), { textContent: from === today ? 'Tomorrow' : 'Next day' }),
    h('label', { class: 'chip sel-pick', title: 'Pick a date' }, icon('calendar'), 'Date…', date),
    h('button', { class: 'chip', type: 'button', disabled: !n, title: 'Star them: they stay when you Focus', onclick: () => {
      const ids = [...daySel], allOn = ids.every(id => starred(store.getCard(id) || {}));
      ids.forEach(id => store.updateCard(id, { meta: { priority: allOn ? null : true } }, { silent: true }));
      store.notify({ reason: 'update' }); paintDaySel();
      toast(allOn ? `Unstarred ${ids.length}` : `Starred ${ids.length}. They stay when you Focus.`);
    } }, icon('star'), 'Star'),
    h('button', { class: 'chip', type: 'button', disabled: !n, title: 'Move the selected later or earlier (⌥↓ / ⌥↑ nudges 15 minutes)', onclick: e => openPushBack(e.currentTarget) }, icon('clock'), 'Push…'),
    h('span', { class: 'sel-sep' }),
    h('button', { class: 'chip', type: 'button', onclick: selectWholeDay }, 'Select all'),
    h('button', { class: 'chip danger-text', type: 'button', disabled: !n, onclick: () => deleteItems([...daySel]) }, icon('trash'), 'Delete'),
    h('button', { class: 'icon-btn xs', type: 'button', 'aria-label': 'Done selecting', onclick: clearDaySel }, icon('x')));
  if (bar) bar.replaceWith(next); else document.body.append(next);
}
/** Move items by whole days (and optionally minutes), keeping their times. Routines keep their schedule. */
function shiftItems(ids, days, minutes = 0) {
  const prev = [], skipped = [];
  for (const id of ids) {
    const c = store.getCard(id);
    if (!c || !isSched(c)) continue;
    if (isRoutine(c)) { skipped.push(c); continue; }
    prev.push({ id, meta: { ...c.meta } });
    const m = c.meta, base = m.date || anchor();
    let date = base, start = m.start;
    if (m.start != null) {
      const abs = days * 1440 + m.start + minutes, shift = Math.floor(abs / 1440);
      date = dateKey(addDays(parseKey(base), shift)); start = abs - shift * 1440;
    } else date = dateKey(addDays(parseKey(base), days + Math.round(minutes / 1440)));
    const patch = { date, start };
    if (m.endDate) patch.endDate = dateKey(addDays(parseKey(m.endDate), dayDiff(date, base)));
    store.updateCard(id, { meta: patch }, { silent: true });
  }
  if (!prev.length) { if (skipped.length) toast('Routines stay on their schedule. Open one to change it.'); return; }
  store.notify({ reason: 'move' });
  const n = prev.length, first = store.getCard(prev[0].id)?.meta.date;
  daySel.clear(); selectMode = false; paintDaySel();
  toast(`Moved ${n} item${n === 1 ? '' : 's'}${days || Math.abs(minutes) >= 1440 ? ` to ${first === todayKey() ? 'today' : fmtShortDate(parseKey(first))}` : ''}${skipped.length ? ` (routines stay put)` : ''}`,
    { action: 'Undo', onAction: () => { prev.forEach(p => store.updateCard(p.id, { meta: p.meta }, { silent: true, replaceMeta: true })); store.notify({ reason: 'move' }); } });
}
function deleteItems(ids) {
  const gone = ids.map(id => store.deleteCard(id, { silent: true })).filter(Boolean);
  store.notify({ reason: 'delete' });
  daySel.clear(); selectMode = false; paintDaySel();
  toast(`Deleted ${gone.length}`, { action: 'Undo', onAction: () => gone.forEach(c => store.restoreCard(c)) });
}

// ---------- One day of a routine ----------
/** One day of a routine becomes its own item: the routine skips that day, and a copy takes its place.
 *  Every other day of the routine stays exactly as it was. Returns { copy, undo }. */
function splitRoutineDay(c, on) {
  const prev = { ...c.meta };
  store.updateCard(c.id, { meta: { skipDates: [...new Set([...(c.meta.skipDates || []), on])].sort() } }, { silent: true });
  const { recurrence, repeat, doneDates, skipDates, ...rest } = c.meta;
  const copy = store.createCard({ type: c.type, tool: 'timely', title: c.title, description: c.description || '', emoji: c.emoji,
    meta: { ...rest, date: on, done: !!doneDates?.includes(on), fromRoutine: c.id } }, { silent: true, log: false });
  const undo = () => { store.deleteCard(copy.id, { silent: true }); store.updateCard(c.id, { meta: prev }, { silent: true, replaceMeta: true }); store.notify({ reason: 'move' }); };
  return { copy, undo };
}
const dayWord = on => (on === todayKey() ? 'today' : `${DAY_NAMES[parseKey(on).getDay()]}`);
/** Change, move or skip one day of a routine, with one Undo. patch is applied to that day's copy; null skips the day. */
function changeRoutineDay(id, on, patch, { title, description } = {}) {
  const c = store.getCard(id);
  if (!c || !isRoutine(c) || !on) return false;
  const { copy, undo } = splitRoutineDay(c, on);
  if (patch === null) {
    store.deleteCard(copy.id, { silent: true });
    store.notify({ reason: 'delete' });
    toast(`Skipped “${truncate(c.title, 28)}” ${dayWord(on)} only. The routine carries on.`, { action: 'Undo', onAction: undo });
    return true;
  }
  store.updateCard(copy.id, { ...(title != null ? { title } : {}), ...(description != null ? { description } : {}), meta: { ...copy.meta, ...patch, recurrence: null, repeat: null } }, { replaceMeta: true, silent: true });
  store.notify({ reason: 'move' });
  toast(`Changed ${dayWord(on)} only. Every other day stays the same.`, { action: 'Undo', onAction: undo });
  return true;
}

// ---------- Push back: running late? Slide the day later (or earlier) in one go ----------
// "I woke up late": pick how much, and everything you haven't done yet moves by that much, keeping its spacing.
// Done things stay where they happened. A routine moves just for that day: the day is skipped on the routine and a
// one-off copy sits at the new time, so tomorrow's routine is untouched. One Undo puts it all back.
/** The timed things on a day's 5am–5am grid, with the calendar date each one sits on. */
function timedOnDay(key) {
  const nextKey = dateKey(addDays(parseKey(key), 1));
  return [
    ...occurrencesOn(key).filter(o => o.card.meta.start != null && o.card.meta.start >= DAY0 && !o.card.meta.endDate).map(o => ({ ...o, on: key, g: o.card.meta.start - DAY0 })),
    ...occurrencesOn(nextKey).filter(o => o.card.meta.start != null && o.card.meta.start < DAY0 && !o.card.meta.endDate).map(o => ({ ...o, on: nextKey, g: o.card.meta.start + 1440 - DAY0 })),
  ].sort((a, b) => a.g - b.g);
}
const fmtShift = m => { const a = Math.abs(m), hr = Math.floor(a / 60), mn = a % 60; return `${hr ? `${hr}h` : ''}${mn ? `${hr ? ' ' : ''}${mn}m` : ''}` || '0m'; };
/** Which items a push would move. scope: 'left' (not done), 'now' (not done and not over yet), 'sel' (the selection). */
function pushTargets(key, scope) {
  const all = timedOnDay(key);
  if (scope === 'sel') return all.filter(o => daySel.has(o.card.id));
  const nowG = gridMin(new Date().getHours() * 60 + new Date().getMinutes());
  return all.filter(o => !o.done && (scope !== 'now' || o.g + (o.card.meta.dur || 60) > nowG));
}
function pushBack(list, minutes) {
  if (!list.length || !minutes) return;
  const created = [], prev = [], swapped = new Map();
  for (const o of list) {
    let c = store.getCard(o.card.id);
    if (!c) continue;
    if (isRoutine(c)) {
      // Just this day: skip it on the routine, and put a one-off copy in its place.
      prev.push({ id: c.id, meta: { ...c.meta } });
      const id0 = c.id;
      c = splitRoutineDay(c, o.on).copy;
      created.push(c.id); swapped.set(id0, c.id);
    } else prev.push({ id: c.id, meta: { ...c.meta } });
    const abs = c.meta.start + minutes, shift = Math.floor(abs / 1440);
    store.updateCard(c.id, { meta: { date: dateKey(addDays(parseKey(c.meta.date), shift)), start: abs - shift * 1440 } }, { silent: true });
  }
  store.notify({ reason: 'move' });
  daySel.clear(); selectMode = false; paintDaySel();
  const n = list.length;
  toast(`Moved ${n} item${n === 1 ? '' : 's'} ${fmtShift(minutes)} ${minutes > 0 ? 'later' : 'earlier'}`, { action: 'Undo', onAction: () => {
    created.forEach(id => store.deleteCard(id, { silent: true }));
    prev.forEach(p => store.updateCard(p.id, { meta: p.meta }, { silent: true, replaceMeta: true }));
    store.notify({ reason: 'move' });
  } });
  return swapped;
}
// ---------- Focus: hide the noise, keep what matters ----------
// One switch (or F). What stays is decided for you, so there's nothing to sort first:
//   · anything you starred (one tap on the ☆), and
//   · things with a fixed time and other people or a promise in them: meetings, appointments, focus blocks, reminders,
//   · and whatever is happening right now.
// Everything else (plain tasks, events, routines, done things) fades back to a faint outline that still holds its
// time, so the day's shape stays honest. Star something to keep it; un-star a meeting to let it fade.
const FIXED_TYPES = new Set(['meeting', 'appointment', 'work', 'reminder']);
const focusOn = () => !!store.pref('dayFocus', false);
const starred = c => c.meta?.priority === true;
function matters(c, done, key) {
  if (done) return false;
  if (c.meta.priority === true) return true;
  if (c.meta.priority === false) return false;
  if (FIXED_TYPES.has(itemTypeOf(c))) return true;
  if (key === dayToday() && c.meta.start != null) {
    const n = new Date(), now = gridMin(n.getHours() * 60 + n.getMinutes()), g = gridMin(c.meta.start);
    if (g <= now && now < g + (c.meta.dur || 60)) return true;
  }
  return false;
}
const hiddenCount = key => [...timedOnDay(key), ...occurrencesOn(key).filter(o => o.card.meta.start == null)].filter(o => !matters(o.card, o.done, key)).length;
/** Focus, as a real on/off switch that says what it does. */
function focusSwitch(key) {
  const on = focusOn(), n = on ? hiddenCount(key) : 0;
  return h('button', { class: `focus-switch ${on ? 'on' : ''}`, type: 'button', role: 'switch', 'aria-checked': String(on), title: on ? 'Show everything again (F)' : 'Hide what can wait; keep meetings, deep work, reminders and starred things (F)', onclick: toggleFocus },
    h('span', { class: 'bs-track' }, h('span', { class: 'bs-knob' })),
    h('span', { class: 'fs-text' }, h('b', {}, 'Focus'), h('small', {}, on ? (n ? `on · ${n} hidden` : 'on') : 'show only what matters')));
}
/** While Focus is on, one calm line says so: what's showing, how much is tucked away, and the way back. */
function focusBanner(key) {
  if (!focusOn()) return null;
  const n = hiddenCount(key);
  return h('div', { class: 'focus-banner', role: 'status' },
    h('span', { class: 'fb-dot', 'aria-hidden': 'true' }),
    h('span', { class: 'fb-text' }, h('b', {}, 'Focus is on. '),
      'Showing meetings, appointments, focus time, reminders and anything starred.',
      n ? h('span', { class: 'fb-more' }, ` ${n} other thing${n === 1 ? ' is' : 's are'} faded: hover one and press Keep to bring it back.`) : null),
    h('button', { class: 'chip fb-off', type: 'button', onclick: toggleFocus }, 'Show everything'));
}
function focusButton(key, { compact = false } = {}) {
  const on = focusOn(), n = on ? hiddenCount(key) : 0;
  return h('button', { class: `chip ${compact ? '' : 'ghost'} focus-btn ${on ? 'on' : ''}`, type: 'button', role: 'switch', 'aria-checked': String(on), 'aria-label': 'Focus', title: on ? 'Show everything again (F)' : 'Focus: hide what can wait (F)', onclick: toggleFocus },
    icon('focus'), compact ? (on && n ? h('small', {}, n) : null) : h('span', { class: 'focus-label' }, on && n ? `Focus · ${n} hidden` : 'Focus'));
}
/** Touch screens: the day's other tools in one ⋯ menu, so the date and the main buttons keep their room. */
function openDayMore(anchorEl, key) {
  const item = (ic, label, run) => h('button', { class: 'menu-item', type: 'button', onclick: () => { closePopovers(); run(); } }, icon(ic), label);
  popover(anchorEl, h('div', { class: 'day-more' },
    item('clock', 'Push back…', () => openPushBack(anchorEl, key)),
    item('calendar', 'Send to calendar…', () => openSendToCalendar(anchorEl, key)),
    item('twinkle', 'Add a daily reminder', () => document.querySelector('.day-notes')?._add?.()),
    item('check', 'Select items', () => { selectMode = true; paintDaySel(); })), { className: 'day-more-pop' });
}
function toggleFocus() {
  const on = !focusOn();
  store.setPref('dayFocus', on);
  render();
  if (on) {
    const hidden = hiddenCount(anchor());
    if (!hidden) toast('Focus is on. Everything here already matters.', { duration: 3200 });
  }
}
/** Star / un-star: the one-tap way to say "this matters". On a meeting (which counts already), un-starring lets it fade. */
function togglePriority(id) {
  const c = store.getCard(id);
  if (!c) return;
  const auto = FIXED_TYPES.has(itemTypeOf(c));
  const next = c.meta.priority === true ? (auto ? false : null) : c.meta.priority === false ? null : true;
  store.updateCard(id, { meta: { priority: next } }, { log: next === true, logLabel: 'Starred' });
}
function starButton(c) {
  const on = starred(c);
  return h('button', { class: `card-tool star-tool ${on ? 'on' : ''}`, type: 'button', 'aria-pressed': String(on), 'aria-label': on ? 'Starred: tap to unstar' : 'Star: keep it in Focus', title: on ? 'Starred (stays in Focus)' : 'Star it: stays when you Focus', onclick: e => { e.stopPropagation(); togglePriority(c.id); } }, icon('star'));
}

// ---------- Daily reminders: a line that stays on top of the day ----------
// A quote, an intention, something to remember. It isn't a task: nothing to tick, and it never moves or archives.
// Each one shows every day by default; its ⋯ lets it show only on some weekdays, or only on one date.
// Kept as a small list in prefs: { id, text, days: null | [0..6], date: null | 'YYYY-MM-DD' }.
const dayNotes = () => store.pref('dayNotes', []);
const saveNotes = list => { store.setPref('dayNotes', list); };
const noteOn = (n, key) => (n.date ? n.date === key : !n.days?.length || n.days.includes(parseKey(key).getDay()));
const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
function noteWhen(n) {
  if (n.date) return `Only ${fmtShortDate(parseKey(n.date))}`;
  const d = n.days || [];
  if (!d.length || d.length === 7) return 'Every day';
  if (d.length === 5 && [1, 2, 3, 4, 5].every(x => d.includes(x))) return 'Weekdays';
  if (d.length === 2 && d.includes(0) && d.includes(6)) return 'Weekends';
  return WEEKDAY_ORDER.filter(x => d.includes(x)).map(x => DOW[x]).join(', ');
}
function patchNote(id, patch) { saveNotes(dayNotes().map(n => (n.id === id ? { ...n, ...patch } : n))); render(); }
function removeNote(id) {
  const before = dayNotes();
  saveNotes(before.filter(n => n.id !== id)); render();
  toast('Reminder removed', { action: 'Undo', onAction: () => { saveNotes(before); render(); } });
}
/** The reminders strip above the day. Empty: one quiet "+ Daily reminder" line. */
function dayNotesStrip(key) {
  const list = dayNotes().filter(n => noteOn(n, key))
    .sort((a, b) => (b.date ? 2 : b.days?.length ? 1 : 0) - (a.date ? 2 : a.days?.length ? 1 : 0)); // the most specific first
  const wrap = h('div', { class: `day-notes ${list.length ? '' : 'empty'}` });
  const startAdd = () => {
    const input = h('input', { class: 'day-note-input', placeholder: 'A quote, an intention, something to remember…', 'aria-label': 'New daily reminder', maxlength: 240 });
    let finished = false;
    const done = save => {
      if (finished) return; finished = true; // Enter re-renders, and the blur that follows must not add it twice
      const text = input.value.trim();
      if (save && text) { saveNotes([...dayNotes(), { id: uuid(), text, days: null, date: null }]); }
      render();
    };
    input.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); });
    input.addEventListener('blur', () => done(true));
    wrap.querySelector('.day-note-add')?.remove();
    wrap.append(h('div', { class: 'day-note adding' }, h('span', { class: 'dn-mark', 'aria-hidden': 'true' }, '✦'), input));
    input.focus();
  };
  list.forEach(n => {
    const text = h('span', { class: 'dn-text', title: 'Click to edit' }, n.text);
    text.addEventListener('click', () => editInline(text, { selectAll: false, onCommit: v => patchNote(n.id, { text: v }) }));
    wrap.append(h('div', { class: 'day-note', dataset: { id: n.id } },
      h('span', { class: 'dn-mark', 'aria-hidden': 'true' }, '✦'),
      text,
      h('button', { class: 'dn-when', type: 'button', title: 'Choose which days it shows', onclick: e => openNoteSettings(e.currentTarget, n, key) }, noteWhen(n)),
      h('button', { class: 'icon-btn xs dn-more', type: 'button', 'aria-label': 'Reminder settings', onclick: e => openNoteSettings(e.currentTarget, n, key) }, icon('more'))));
  });
  // With reminders showing, "Add another" lives in their ⋯ menu, so the strip is just the reminders.
  wrap._add = startAdd;
  return wrap;
}
/** ⋯ on a reminder: which days it shows, and delete. */
function openNoteSettings(anchorEl, note, key) {
  const box = h('div', { class: 'dn-pop' });
  const paint = () => {
    const n = dayNotes().find(x => x.id === note.id);
    if (!n) return closePopovers();
    const mode = n.date ? 'date' : n.days?.length && n.days.length < 7 ? 'days' : 'daily';
    const set = patch => { saveNotes(dayNotes().map(x => (x.id === n.id ? { ...x, ...patch } : x))); paint(); render(); };
    const opt = (v, label, patch) => h('button', { class: `chip ${mode === v ? 'on' : ''}`, type: 'button', onclick: () => set(patch) }, label);
    box.replaceChildren(...[
      h('strong', {}, 'Show this reminder'),
      h('div', { class: 'dn-modes' },
        opt('daily', 'Every day', { days: null, date: null }),
        opt('days', 'Some days', { date: null, days: n.days?.length && n.days.length < 7 ? n.days : [parseKey(key).getDay()] }),
        opt('date', `Only ${fmtShortDate(parseKey(key))}`, { date: key, days: null })),
      mode === 'days' ? h('div', { class: 'dn-days' }, WEEKDAY_ORDER.map(d => {
        const on = n.days.includes(d);
        return h('button', { class: `dn-day ${on ? 'on' : ''}`, type: 'button', 'aria-pressed': String(on), onclick: () => {
          const days = on ? n.days.filter(x => x !== d) : [...n.days, d];
          set({ days: days.length ? days.sort() : null });
        } }, DOW[d].slice(0, 2));
      })) : null,
      h('p', { class: 'muted small dn-hint' }, mode === 'daily' ? 'Shows at the top of every day.' : mode === 'days' ? 'Shows on the days you pick.' : 'Shows on this one day only.'),
      h('div', { class: 'dn-actions' },
        h('button', { class: 'chip', type: 'button', onclick: () => { closePopovers(); document.querySelector('.day-notes')?._add?.(); } }, icon('plus'), 'Add another'),
        h('button', { class: 'chip danger-text', type: 'button', onclick: () => { closePopovers(); removeNote(n.id); } }, icon('trash'), 'Delete'))].filter(Boolean));
  };
  paint();
  popover(anchorEl, box, { className: 'dn-popover' });
}

// Running behind? The day notices for you: once something you haven't ticked started an hour ago or more (within
// the last four hours), a quiet line offers to push the rest back. ✕ dismisses it for those items; it only comes
// back if something else falls an hour behind. Push back is always in ⋯ too.
// "Running behind?" is said once a day, quietly. It shows the first time Daily notices you've slipped; if you
// leave it, it stays for this visit only. × hides it for the day, and "Don't remind me" turns it off for good
// (Push back is always in the day's tools, so nothing is lost).
let nudgeThisVisit = null;
function behindNudge(key) {
  if (key !== dayToday() || store.pref('behindNudge') === false) return null;
  const n = new Date(), nowG = gridMin(n.getHours() * 60 + n.getMinutes());
  const off = store.pref('nudgeOff');
  if (off && typeof off === 'object' && off.day === key && off.all) return null;
  const late = timedOnDay(key).filter(o => !o.done && o.g <= nowG - 60 && o.g >= nowG - 240);
  if (!late.length) return null;
  if (nudgeThisVisit !== key) {
    if (store.pref('nudgeShown') === key) return null; // already said today, on an earlier visit
    store.setPref('nudgeShown', key);
    nudgeThisVisit = key;
  }
  const list = pushTargets(key, 'left');
  const hideToday = () => { store.setPref('nudgeOff', { day: key, all: true }); render(); };
  return h('div', { class: 'behind-nudge quiet', role: 'status' },
    icon('clock'),
    h('span', { class: 'bn-text' }, `${late.length === 1 ? `“${truncate(late[0].card.title, 26)}” slipped by.` : `${late.length} things slipped by.`} Push the rest back?`),
    h('button', { class: 'chip', type: 'button', onclick: () => { store.setPref('pushAmount', 30); pushBack(list, 30); hideToday(); } }, '30m'),
    h('button', { class: 'chip ghost', type: 'button', onclick: e => openPushBack(e.currentTarget, key) }, 'Other…'),
    h('button', { class: 'bn-off', type: 'button', title: 'Push back stays in the day’s tools', onclick: () => { store.setPref('behindNudge', false); toast('Got it. Push back is always in the day’s tools.'); render(); } }, 'Don’t remind me'),
    h('button', { class: 'icon-btn xs', type: 'button', 'aria-label': 'Hide for today', title: 'Hide for today', onclick: hideToday }, icon('x')));
}
// While you choose, the day shows the result: what would move slides to where it would land, faintly outlined.
function previewPush(list, m) {
  const grid = document.querySelector('.timely .day-grid');
  if (!grid) return;
  const hourH = parseFloat(getComputedStyle(grid).getPropertyValue('--hour')) || 48;
  const byId = new Map(list.map(o => [o.card.id, o.card]));
  grid.querySelectorAll('.event-block').forEach(b => {
    const c = m ? byId.get(b.dataset.id) : null, range = b.querySelector('.ev-range');
    b.classList.toggle('push-preview', !!c);
    b.style.translate = c ? `0 ${(m / 60) * hourH}px` : '';
    if (!range) return;
    if (range.dataset.was == null) range.dataset.was = range.textContent;
    // The times read where it would land, not where it is now.
    range.textContent = c ? `${fmtMinutes(c.meta.start + m)}–${fmtMinutes(c.meta.start + m + (c.meta.dur || 60))}` : range.dataset.was;
  });
}
const PUSH_QUICK = [-15, 15, 30, 60, 120];
const PUSH_MAX = 240;
const shiftWords = m => (m ? `${m > 0 ? '+' : '−'}${fmtShift(m)} ${m > 0 ? 'later' : 'earlier'}` : 'No change');
/** The Push back panel: one slider (left is earlier, right is later), a few one-tap amounts, and the day previews it live. */
function openPushBack(anchorEl, key = anchor()) {
  const isToday = key === dayToday();
  let scope = daySel.size ? 'sel' : 'left';
  let m = clamp(Number(store.pref('pushAmount', 60)) || 60, -PUSH_MAX, PUSH_MAX);
  const readout = h('strong', { class: 'pp-amount' });
  const range = h('input', { class: 'pp-range', type: 'range', min: -PUSH_MAX, max: PUSH_MAX, step: 5, value: m, 'aria-label': 'How much to move: left is earlier, right is later' });
  const quick = h('div', { class: 'pp-steps' });
  const scopeRow = h('div', { class: 'pp-scope' });
  const listBox = h('div', { class: 'pp-preview' });
  const go = h('button', { class: 'btn primary pp-go', type: 'button' });
  const paint = () => {
    const list = pushTargets(key, scope);
    readout.textContent = shiftWords(m);
    readout.classList.toggle('earlier', m < 0);
    range.value = m;
    range.style.setProperty('--fill-from', `${(Math.min(0, m) + PUSH_MAX) / (2 * PUSH_MAX) * 100}%`);
    range.style.setProperty('--fill-to', `${(Math.max(0, m) + PUSH_MAX) / (2 * PUSH_MAX) * 100}%`);
    quick.replaceChildren(...PUSH_QUICK.map(s => h('button', { class: `chip ${s === m ? 'on' : ''}`, type: 'button', onclick: () => { m = s; paint(); } }, `${s > 0 ? '+' : '−'}${fmtShift(s)}`)));
    const scopes = [daySel.size ? ['sel', `Selected (${daySel.size})`] : null, ['left', 'Everything not done'], isToday ? ['now', 'From now on'] : null].filter(Boolean);
    scopeRow.replaceChildren(...scopes.map(([v, l]) => h('button', { class: `chip ${scope === v ? 'on' : ''}`, type: 'button', onclick: () => { scope = v; paint(); } }, l)));
    const last = list[list.length - 1], lastEnd = last ? last.g + (last.card.meta.dur || 60) + m : 0;
    const routines = list.filter(o => isRoutine(o.card)).length;
    listBox.replaceChildren(...[
      list.length ? h('ul', { class: 'pp-list' },
        list.slice(0, 4).map(o => {
          const from = o.card.meta.start, to = ((from + m) % 1440 + 1440) % 1440;
          return h('li', {}, h('span', { class: 'pp-t' }, truncate(o.card.title, 26)), h('span', { class: 'pp-times' }, m ? [h('s', {}, fmtMinutes(from)), ' → '] : null, fmtMinutes(to)));
        }),
        list.length > 4 ? h('li', { class: 'muted small' }, `and ${list.length - 4} more`) : null)
        : h('p', { class: 'muted small' }, 'Nothing to move here.'),
      lastEnd > 1440 ? h('p', { class: 'pp-note' }, `The last one would end ${fmtMinutes((lastEnd + DAY0) % 1440)}, past the end of the day.`) : null,
      routines ? h('p', { class: 'pp-note muted' }, 'Routines move just for this day.') : null].filter(Boolean));
    go.disabled = !list.length || !m;
    go.textContent = !list.length ? 'Nothing to move' : !m ? 'Drag the slider to choose' : `Move ${list.length} ${m > 0 ? 'later' : 'earlier'} by ${fmtShift(m)}`;
    previewPush(list, m);
  };
  range.addEventListener('input', () => { m = Number(range.value); paint(); });
  range.addEventListener('keydown', e => e.stopPropagation()); // arrows move the slider, not the day
  go.addEventListener('click', () => { const list = pushTargets(key, scope); store.setPref('pushAmount', m); closePopovers(); pushBack(list, m); });
  const box = h('div', { class: 'push-pop', role: 'dialog', 'aria-label': 'Push back' },
    h('div', { class: 'pp-head' }, h('span', { class: 'pp-h' }, 'Push back'), readout),
    h('div', { class: 'pp-slider' }, range,
      h('div', { class: 'pp-ends', 'aria-hidden': 'true' }, h('span', {}, '← Earlier'), h('span', {}, 'Later →'))),
    quick, scopeRow, listBox, go);
  paint();
  box.append(h('label', { class: 'pb-remind' }, h('input', { type: 'checkbox', checked: store.pref('behindNudge') !== false, onchange: e => store.setPref('behindNudge', e.target.checked) }), 'Remind me once a day when I’m running behind'));
  const pop = popover(anchorEl, box, { className: 'push-popover' });
  const clean = pop._cleanup;
  pop._cleanup = () => { clean?.(); previewPush([], 0); };
}
/** On today's now line: grab "Push back" and drag down (later) or up (earlier). The day moves under your hand;
 *  let go to apply. A plain click opens the panel instead. */
function nowPushHandle(key) {
  const btn = h('button', { class: 'now-push', type: 'button', title: 'Drag down to push the rest of today later (up for earlier), or click for options' },
    icon('clock'), h('span', { class: 'np-label' }, 'Push back'), h('span', { class: 'np-grip', 'aria-hidden': 'true' }, '⇅'));
  btn.addEventListener('click', e => { e.stopPropagation(); if (e.detail === 0) openPushBack(btn, key); }); // keyboard
  btn.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    e.stopPropagation(); e.preventDefault();
    const grid = btn.closest('.day-grid'), hourH = parseFloat(getComputedStyle(grid).getPropertyValue('--hour')) || 48;
    const label = btn.querySelector('.np-label'), y0 = e.clientY, list = pushTargets(key, 'now');
    let m = 0, moved = false;
    btn.setPointerCapture?.(e.pointerId);
    const mv = ev => {
      const dy = ev.clientY - y0;
      if (!moved && Math.abs(dy) < 5) return;
      moved = true;
      document.body.classList.add('push-dragging'); btn.classList.add('dragging');
      m = clamp(Math.round(((dy / hourH) * 60) / 5) * 5, -PUSH_MAX, 12 * 60);
      btn.style.translate = `0 calc(-50% + ${(m / 60) * hourH}px)`;
      label.textContent = m ? `${shiftWords(m)} · ${list.length} item${list.length === 1 ? '' : 's'}` : 'Push back';
      previewPush(list, m);
    };
    const up = () => {
      btn.removeEventListener('pointermove', mv); btn.removeEventListener('pointerup', up); btn.removeEventListener('pointercancel', up);
      document.body.classList.remove('push-dragging'); btn.classList.remove('dragging');
      btn.style.translate = ''; label.textContent = 'Push back';
      lastMoveEnd = Date.now();
      if (!moved) return openPushBack(btn, key);
      previewPush([], 0);
      if (m && list.length) { store.setPref('pushAmount', m); pushBack(list, m); }
    };
    btn.addEventListener('pointermove', mv); btn.addEventListener('pointerup', up); btn.addEventListener('pointercancel', up);
  });
  return btn;
}
document.addEventListener('keydown', e => {
  if (!root?.isConnected || view() !== 'day' || mode() !== 'schedule' || document.querySelector('.modal-backdrop')) return;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable) return;
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') { e.preventDefault(); selectWholeDay(); }
  else if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'f') { e.preventDefault(); toggleFocus(); }
  else if (e.key === 'Escape' && (daySel.size || selectMode)) { clearDaySel(); }
  else if ((e.key === 'Backspace' || e.key === 'Delete') && daySel.size) { e.preventDefault(); deleteItems([...daySel]); }
  else if (e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp') && daySel.size) {
    // ⌥↓ / ⌥↑ nudge the selection 15 minutes later or earlier (add Shift for an hour). The selection stays.
    e.preventDefault();
    const keep = [...daySel], list = pushTargets(anchor(), 'sel');
    const swapped = pushBack(list, (e.key === 'ArrowDown' ? 1 : -1) * (e.shiftKey ? 60 : 15)) || new Map();
    keep.forEach(id => daySel.add(swapped.get(id) || id)); paintDaySel();
  }
});
addEventListener('hashchange', () => { if (daySel.size || selectMode) clearDaySel(); });


const slotOfMinutes = m => (m < 5 * 60 ? 'night' : m < 11 * 60 ? 'morning' : m < 13 * 60 ? 'noon' : m < 17 * 60 ? 'afternoon' : m < 21 * 60 ? 'evening' : 'night');

function recursOn(meta, key) {
  if (!meta.recurrence || !meta.date || key < meta.date) return false;
  const d = parseKey(key), base = parseKey(meta.date);
  switch (meta.recurrence) {
    case 'daily': return true;
    case 'weekdays': return d.getDay() >= 1 && d.getDay() <= 5;
    case 'weekly': return d.getDay() === base.getDay();
    case 'monthly': return d.getDate() === base.getDate();
    case 'monthStart': return d.getDate() === 1;
    case 'monthEnd': return addDays(d, 1).getDate() === 1;
    case 'custom': {
      const r = meta.repeat || {};
      if (r.until && key > r.until) return false;
      const every = Math.max(1, r.every || 1);
      if (r.unit === 'week') {
        const weeks = Math.round((startOfWeek(d) - startOfWeek(base)) / (7 * 864e5));
        const days = r.days?.length ? r.days : [base.getDay()];
        return weeks % every === 0 && days.includes(d.getDay());
      }
      if (r.unit === 'month') {
        const months = (d.getFullYear() - base.getFullYear()) * 12 + d.getMonth() - base.getMonth();
        return months % every === 0 && d.getDate() === base.getDate();
      }
      return Math.round((d - base) / 864e5) % every === 0;
    }
    default: return false;
  }
}
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const ICS_DOW = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
/** "Weekly", or for custom rules "Every 2 weeks · Mon, Wed". */
export function recurLabel(meta) {
  if (meta?.recurrence !== 'custom') return RECUR_SHORT[meta?.recurrence] || 'Routine';
  const r = meta.repeat || {}, n = Math.max(1, r.every || 1);
  const unit = { day: 'day', week: 'week', month: 'month' }[r.unit] || 'day';
  let out = n === 1 ? `Every ${unit}` : `Every ${n} ${unit}s`;
  if (unit === 'week' && r.days?.length) out += ` · ${[...r.days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map(d => DOW[d]).join(', ')}`;
  if (r.until) out += ` · until ${fmtShortDate(parseKey(r.until))}`;
  return out;
}
function rruleFor(meta) {
  if (meta.recurrence !== 'custom') return RRULE[meta.recurrence];
  const r = meta.repeat || {};
  const freq = { day: 'DAILY', week: 'WEEKLY', month: 'MONTHLY' }[r.unit] || 'DAILY';
  let rule = `FREQ=${freq};INTERVAL=${Math.max(1, r.every || 1)}`;
  if (r.unit === 'week' && r.days?.length) rule += `;BYDAY=${r.days.map(d => ICS_DOW[d]).join(',')}`;
  if (r.until) rule += `;UNTIL=${r.until.replace(/-/g, '')}T235959`;
  return rule;
}
/** Every N days/weeks/months, on chosen weekdays, until a date (or forever). */
function customRepeatFields(initial = {}, baseDate = todayKey()) {
  const r = { every: 1, unit: 'week', days: [parseKey(baseDate).getDay()], until: null, ...initial };
  const every = h('input', { class: 'field-input sm rp-every', type: 'number', min: 1, max: 99, value: r.every, 'aria-label': 'Repeat every' });
  const unit = h('select', { class: 'field-input sm', 'aria-label': 'Unit' }, [['day', 'days'], ['week', 'weeks'], ['month', 'months']].map(([v, l]) => h('option', { value: v, selected: r.unit === v }, l)));
  const days = new Set(r.days || []);
  const dayRow = h('div', { class: 'rp-days', role: 'group', 'aria-label': 'On these days' }, [1, 2, 3, 4, 5, 6, 0].map(d => h('button', {
    type: 'button', class: `rp-day ${days.has(d) ? 'on' : ''}`, 'aria-pressed': String(days.has(d)), title: DAY_NAMES[d],
    onclick: e => { days.has(d) ? days.delete(d) : days.add(d); e.currentTarget.classList.toggle('on', days.has(d)); e.currentTarget.setAttribute('aria-pressed', String(days.has(d))); preview(); },
  }, DAY_NAMES[d][0])));
  const ends = h('select', { class: 'field-input sm', 'aria-label': 'Ends' }, h('option', { value: '' }, 'Never ends'), h('option', { value: 'on', selected: !!r.until }, 'Ends on…'));
  const until = h('input', { class: 'field-input sm', type: 'date', min: baseDate, value: r.until || '', hidden: !r.until, 'aria-label': 'Ends on' });
  const sum = h('p', { class: 'rp-sum muted small' });
  const read = () => ({ every: Math.max(1, +every.value || 1), unit: unit.value, days: unit.value === 'week' ? [...days] : [], until: ends.value === 'on' && until.value ? until.value : null });
  const preview = () => { dayRow.hidden = unit.value !== 'week'; until.hidden = ends.value !== 'on'; sum.textContent = recurLabel({ recurrence: 'custom', repeat: read() }); };
  [every, unit, ends, until].forEach(x => x.addEventListener('input', preview));
  [every, unit, ends, until].forEach(x => x.addEventListener('change', preview));
  every.addEventListener('keydown', e => e.stopPropagation());
  const el = h('div', { class: 'rp-custom' },
    h('div', { class: 'rp-row' }, h('span', { class: 'rp-lbl' }, 'Every'), every, unit),
    dayRow,
    h('div', { class: 'rp-row' }, ends, until),
    sum);
  preview();
  return { el, read };
}
/** Everything happening on a day. Routine occurrences carry `done` when that day was ticked. */
export function occurrencesOn(key) {
  const spans = m => m.endDate && m.date && key > m.date && key <= m.endDate; // trips and conferences cover every day in between
  const out = store.cardsWhere(c => live(c) && !(c.meta.kind === 'reminder' && c.meta.done && !c.meta.recurrence) && (c.meta.recurrence ? recursOn(c.meta, key) : (c.meta.date === key || spans(c.meta))) && !(c.meta.recurrence && c.meta.skipDates?.includes(key)))
    .map(card => ({ card, date: key, done: card.meta.recurrence ? !!card.meta.doneDates?.includes(key) : !!card.meta.done }));
  const slotIdx = s => (s ? SLOTS.indexOf(s) : 9);
  return out.sort((a, b) => {
    const ma = a.card.meta, mb = b.card.meta;
    const ka = ma.start != null ? ma.start : slotIdx(ma.slot) * 300 + 1, kb = mb.start != null ? mb.start : slotIdx(mb.slot) * 300 + 1;
    return ka - kb;
  });
}
/** Tick or untick one day of a routine. The routine itself is never removed. */
export function toggleRoutineDay(id, key) {
  const c = store.getCard(id);
  if (!c) return;
  const done = new Set(c.meta.doneDates || []);
  const on = !done.has(key);
  on ? done.add(key) : done.delete(key);
  // Keep the list short: only the last 60 days matter.
  const cutoff = dateKey(addDays(new Date(), -60));
  store.updateCard(id, { meta: { doneDates: [...done].filter(k => k >= cutoff).sort() } }, { log: on, logLabel: 'Done for today' });
  if (on) { checkSound(); toast(`Done for ${key === todayKey() ? 'today' : fmtShortDate(parseKey(key))}. “${c.title}” comes back next time.`); }
}

// ---------- Maintenance: archive then purge ----------
export function runMaintenance() {
  const today = todayKey();
  const cutoff = Date.now() - ARCHIVE_DAYS * 864e5;
  let changed = false;
  for (const c of store.allCards()) {
    if (!isSched(c)) continue;
    const m = c.meta || {};
    if (m.archivedAt) {
      if (new Date(m.archivedAt).getTime() < cutoff) { store.deleteCard(c.id, { silent: true }); changed = true; }
      continue;
    }
    const pastOneOff = m.date && (m.endDate || m.date) < today && !m.recurrence && m.kind !== 'reminder';
    const doneReminder = m.kind === 'reminder' && m.done && !m.recurrence; // a routine reminder never archives itself
    if (pastOneOff || doneReminder) { store.updateCard(c.id, { meta: { archivedAt: new Date().toISOString() } }, { silent: true }); changed = true; }
  }
  if (changed) store.notify({ reason: 'maintenance' });
}

// ---------- View state ----------
const mode = () => store.pref('timelyMode', 'schedule');
const view = () => store.pref('timelyView', 'day');
const planBoard = () => store.pref('timelyPlan', 'projects');
function anchor() {
  const a = store.pref('timelyAnchor', dayToday());
  return a < dayToday() ? dayToday() : a;
}
let openedOnce = false;
const setAnchor = k => { store.setPref('timelyAnchor', k); render(); };

export function mount(el) {
  root = el;
  body = h('div', { class: 'timely-body', 'data-navoro-sensitive': '' });
  root.replaceChildren(h('div', { class: 'view timely' }, h('div', { class: 'timely-head' }), body));
  dayScroll = null; zoom = null;
  // Opening Sedi (or refreshing) always lands on today, at the current time.
  if (!openedOnce) { openedOnce = true; store.setPref('timelyAnchor', dayToday()); }
  render();
}

export function render() {
  if (!root?.isConnected) return;
  sizedFor = { layout: dayLayout(), w: innerWidth, h: innerHeight };
  const head = root.querySelector('.timely-head');
  const seg = (items, value, onPick, cls = '') => h('div', { class: `segmented ${cls}`, role: 'tablist' },
    items.map(([v, label]) => h('button', { class: v === value ? 'on' : '', role: 'tab', 'aria-selected': String(v === value), 'data-navoro-id': `timely.${v}`, onclick: () => onPick(v) }, label)));
  // SD-T1/T2/T3: Scheduling / Planning on top; the sub-views sit in a smaller, indented bar beneath.
  // One clear hierarchy: the tool, then the mode, then a single toolbar with the views (left) and what you can do (right).
  const tabs = (items, value, onPick) => h('div', { class: 'tl-tabs', role: 'tablist' },
    items.map(([v, label, ic]) => h('button', { class: `tl-tab ${v === value ? 'on' : ''}`, role: 'tab', 'aria-selected': String(v === value), onclick: () => { zoom = null; onPick(v); } }, icon(ic), label)));
  tbRight = h('div', { class: 'tb-right' });
  head.replaceChildren(
    h('div', { class: 'timely-top' },
      viewTitle('timely'),
      seg([['schedule', 'Scheduling'], ['plan', 'Planning']], mode(), v => { zoom = null; store.setPref('timelyMode', v); render(); }, 'mode-toggle'),
      h('span', { class: 'head-spacer' })),
    h('div', { class: 'timely-toolbar' },
      mode() === 'schedule'
        ? tabs([['day', 'Daily', 'sun'], ['week', 'Weekly', 'columns'], ['month', 'Monthly', 'grid'], ['reminders', 'Reminders', 'pin']], view(), v => { store.setPref('timelyView', v); render(); })
        : tabs([['projects', 'Projects', 'folder'], ['goals', 'Goals', 'flag']], planBoard(), v => { store.setPref('timelyPlan', v); render(); }),
      tbRight));
  if (mode() === 'plan') tbRight.append(...[
    h('div', { class: 'seg plan-layout-seg', role: 'group', 'aria-label': 'Layout' },
      [['columns', 'Columns'], ['cards', 'Cards']].map(([v, l]) => h('button', { type: 'button', class: planLayout(planBoard()) === v ? 'on' : '', 'aria-pressed': String(planLayout(planBoard()) === v),
        onclick: () => { store.setPref('planLayout', { ...store.pref('planLayout', {}), [planBoard()]: v }); render(); } }, l))),
    h('button', { class: `chip plan-focus ${planFocusOn() ? 'on' : ''}`, type: 'button', title: 'Show only the high-priority ones', 'data-navoro-id': 'timely.plan-focus', onclick: () => { store.setPref('planFocus', !planFocusOn()); render(); } }, icon('focus'), 'Focus'),
    planBoard() === 'goals' ? h('button', { class: 'chip ghost', onclick: () => openGoalGuide() }, icon('bulb'), 'How to set a good goal') : null,
    // Builder mode is a quiet switch, so it never reads like an action button.
    planBoard() === 'projects' ? h('button', { class: `builder-switch builder-chip ${builderOn() ? 'on' : ''}`, type: 'button', role: 'switch', 'aria-checked': String(builderOn()), title: 'Builder mode: repo, Ship and Ship all for software projects', onclick: () => toggleBuilder(render) }, h('span', { class: 'bs-track' }, h('span', { class: 'bs-knob' })), 'Builder mode') : null,
    // On a computer the "Add project" tile at the end of the board does this; phones keep a button.
    listMode() ? h('button', { class: 'btn sm primary', onclick: () => (planBoard() === 'goals' ? openGoalWizard(null) : addContainer('projects')) }, icon('plus'), planBoard() === 'goals' ? 'New goal' : 'Add project') : null].filter(Boolean));
  if (mode() === 'plan') return renderPlan();
  ({ day: renderDay, week: renderWeek, month: renderMonth, reminders: renderReminders })[view()]();
}

/** The date header that sits right above a calendar: big title, then ‹ › and Today. */
function navControl(label, step, { sub = '' } = {}) {
  const a = anchor(), atToday = view() === 'day' ? a === dayToday() : view() === 'week' ? a === todayKey()
    : parseKey(a).getMonth() === new Date().getMonth() && parseKey(a).getFullYear() === new Date().getFullYear();
  const go = k => { zoom = null; dayScroll = null; setAnchor(k); };
  const archive = archiveButton();
  if (archive) tbRight.append(archive);
  // Day tools live in the toolbar on a computer. Touch screens hide the toolbar: the day gets them in its own
  // action row (see renderDay), and the week keeps Send as an icon by the date.
  const desk = dayLayout() === 'desktop';
  const sendMini = (view() === 'week' || view() === 'month') && !desk ? h('button', { class: 'chip ghost send-cal-mini', type: 'button', hidden: true, 'aria-label': 'Send to calendar', title: 'Send to calendar', onclick: e => openSendToCalendar(e.currentTarget, a) }, icon('calendar')) : null;
  if (sendMini) requestAnimationFrame(() => { sendMini.hidden = !tbRight.isConnected || getComputedStyle(tbRight).display !== 'none'; });
  if (false) tbRight.append(h('button', { class: 'chip ghost send-cal-btn', type: 'button', title: 'Put this schedule in Google or Apple Calendar', onclick: e => openSendToCalendar(e.currentTarget, a) }, icon('calendar'), h('span', { class: 'send-label' }, 'Send to calendar')));
  return h('div', { class: 'cal-head' },
    h('div', { class: 'cal-title' }, h('h2', {}, label), sub ? h('span', { class: 'cal-sub' }, sub) : null),
    h('div', { class: 'cal-nav' },
      sendMini,
      // In the day view, dragging onto ‹ › or Today moves things to that day (keeping their times); hold there
      // and the view flips to that day, so you can drop at an exact time.
      h('button', { class: 'icon-btn cal-arrow', 'aria-label': 'Previous', disabled: atToday, onclick: () => go(step(-1)), ...(view() === 'day' ? { dataset: { drop: 'timely-shiftday', accept: 'card', to: step(-1), springClick: '' } } : {}) }, icon('chevL')),
      h('button', { class: 'icon-btn cal-arrow', 'aria-label': 'Next', onclick: () => go(step(1)), ...(view() === 'day' ? { dataset: { drop: 'timely-shiftday', accept: 'card', to: step(1), springClick: '' } } : {}) }, icon('chevR')),
      h('button', { class: 'chip cal-today', disabled: atToday, onclick: () => go(view() === 'day' ? dayToday() : todayKey()), ...(view() === 'day' ? { dataset: { drop: 'timely-shiftday', accept: 'card', to: dayToday(), springClick: '' } } : {}) }, 'Today')));
}
function archiveButton() {
  const n = store.cardsWhere(c => isSched(c) && c.meta?.archivedAt).length;
  return n ? h('button', { class: 'chip ghost', onclick: openArchive, title: 'Past items are kept for 30 days' }, icon('archive'), `Archive ${n}`) : null;
}
const itemTypeOf = c => (c.meta?.kind === 'reminder' ? 'reminder' : c.meta?.itemType || 'task');

// ---------- Daily ----------
/** Touch screens: stretch a calendar box down to just above the tab bar, so the screen is used and nothing scrolls. */
function fitBottom(el, min = 300) {
  if (!el?.isConnected) return;
  const host = document.querySelector('.view-host'), bar = document.querySelector('.navigator');
  const br = bar?.getBoundingClientRect(), hr = host?.getBoundingClientRect();
  let bottom = Math.min(br && br.height && br.top > innerHeight / 2 ? br.top : innerHeight, hr?.bottom || innerHeight);
  // Atom floats at the bottom centre: end the box above it rather than hiding a day under it.
  const at = document.querySelector('.assistant-token')?.getBoundingClientRect(), er = el.getBoundingClientRect();
  if (at && at.width && at.left < er.right && at.right > er.left && at.top < bottom) bottom = at.top - 4;
  el.style.setProperty('height', Math.max(min, bottom - el.getBoundingClientRect().top - 14) + 'px', 'important');
}
function markTouch(layout) {
  const v = root.querySelector('.timely');
  v?.classList.toggle('day-touch', layout !== 'desktop');
  v?.classList.toggle('day-compact', layout === 'compact');
  v?.classList.toggle('day-wide-touch', layout === 'tablet');
}
// The red "now" line moves by itself, minute by minute, and the day follows it: if the line was in view, the
// view scrolls with it so it stays where you're looking. When the day rolls over at 5am (or the laptop wakes up
// on a new day), the view redraws on the new day.
let lastToday = null, lastMinute = -1;
function tickNow() {
  if (document.hidden) return;
  const t = dayToday();
  if (lastToday && t !== lastToday && root?.isConnected) { lastToday = t; store.setPref('timelyAnchor', t); dayScroll = null; render(); return; }
  lastToday = t;
  const n = new Date(), mins = n.getHours() * 60 + n.getMinutes();
  if (mins === lastMinute) return;
  lastMinute = mins;
  document.querySelectorAll('.now-line').forEach(line => {
    const hh = +line.dataset.hourH;
    if (!hh) return;
    const box = line.closest('.day-scroll');
    const before = parseFloat(line.style.top) || 0, top = (gridMin(mins) / 60) * hh;
    const inView = box && before >= box.scrollTop && before <= box.scrollTop + box.clientHeight;
    line.style.top = top + 'px';
    line.querySelectorAll('.now-time').forEach(l => (l.textContent = fmtMinutes(mins)));
    if (inView && top - before > 0 && top - before < hh) box.scrollTop += top - before;
  });
}
setInterval(tickNow, 5000);
document.addEventListener('visibilitychange', tickNow);

// Resizing the window (or moving it to another screen) redraws Timely for the new size once you stop: the right
// layout (wide or narrow), hour heights that fit, and your place in the day kept.
let sizedFor = null, resizeTimer = 0;
addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (!root?.isConnected || document.querySelector('.popover, .modal-backdrop') || document.body.classList.contains('is-dragging')) return;
    const now = { layout: dayLayout(), w: innerWidth, h: innerHeight };
    if (sizedFor && now.layout === sizedFor.layout && Math.abs(now.h - sizedFor.h) < 40 && Math.abs(now.w - sizedFor.w) < 60) return;
    render();
  }, 180);
});
/** Which day layout fits this screen: 'compact' (phones, portrait tablets), 'tablet' (landscape touch), or 'desktop'. */
function dayLayout() {
  if (listMode()) return 'compact';
  const touch = matchMedia('(hover: none) and (pointer: coarse)').matches;
  if (!touch) return innerWidth <= 900 ? 'compact' : 'desktop'; // matches the stylesheet's narrow layout (900px)
  return innerWidth < 1000 || innerHeight > innerWidth ? 'compact' : 'tablet';
}
function renderDay() {
  const key = anchor();
  const d = parseKey(key);
  const label = `${key === dayToday() ? 'Today, ' : ''}${dayLayout() === 'compact' ? DAY_NAMES[d.getDay()].slice(0, 3) : DAY_NAMES[d.getDay()]} ${MONTH_NAMES[d.getMonth()].slice(0, 3)} ${d.getDate()}`;
  const occ = occurrencesOn(key);
  const nextKey = dateKey(addDays(d, 1)), nd = addDays(d, 1);
  // 5am today through 4:59am tomorrow. Things before 5am today belong to yesterday's day.
  const timed = [
    ...occ.filter(o => o.card.meta.start != null && o.card.meta.start >= DAY0).map(o => ({ ...o, g: o.card.meta.start - DAY0, on: key })),
    ...occurrencesOn(nextKey).filter(o => o.card.meta.start != null && o.card.meta.start < DAY0).map(o => ({ ...o, g: o.card.meta.start + 1440 - DAY0, on: nextKey })),
  ];
  const untimed = occ.filter(o => o.card.meta.start == null);
  const allDay = h('div', { class: `allday ${occ.some(o => o.card.meta.start == null) ? '' : 'empty'}`, dataset: { drop: 'timely-allday', accept: 'card', date: key } },
    h('span', { class: 'allday-label' }, 'Any time'),
    untimed.map(o => chip(o.card, { date: key, done: o.done })),
    h('button', { class: 'icon-btn xs', 'aria-label': 'Add an any-time item', onclick: () => quickAdd({ date: key }) }, icon('plus')));
  const scroll = h('div', { class: 'day-scroll', 'data-autoscroll': '' });
  const grid = h('div', { class: 'day-grid', dataset: { drop: 'timely-day', accept: 'card', date: key } });
  scroll.append(grid);
  // SD-T9 narrower day column, SD-T10 the day's to-do list beside it, SD-T11 Daily routine.
  const head = navControl(label, n => dateKey(addDays(parseKey(key), n)), { sub: `${occ.length ? `${occ.length} planned` : 'Nothing planned yet'}` });
  // Touch screens get a day built for fingers. Phones and portrait tablets: the day fills the screen, with one
  // "+ Add" and a "Plan" button by the date (the plan opens as a sheet). Landscape tablets keep the plan beside the
  // day, but both fill the screen and the add buttons collapse into one "+ Add".
  const layout = dayLayout();
  const onPhone = layout === 'compact';
  markTouch(layout);
  root.querySelector('.timely')?.classList.toggle('focus-on', focusOn());
  const phoneActions = onPhone ? h('div', { class: 'm-day-actions' },
    key !== dayToday() ? h('button', { class: 'chip m-today-btn', type: 'button', onclick: () => { zoom = null; dayScroll = null; setAnchor(dayToday()); } }, 'Today') : null,
    h('button', { class: 'chip m-plan-btn', type: 'button', onclick: () => openPlanSheet(key) }, icon('checklist'), 'Plans', todoCards().length ? h('small', {}, todoCards().length) : null),
    focusButton(key, { compact: true }),
    h('button', { class: 'chip m-more-btn', type: 'button', 'aria-label': 'More: select, push back, send to calendar', onclick: e => openDayMore(e.currentTarget, key) }, icon('more')),
    h('button', { class: 'btn sm primary m-add-btn', type: 'button', onclick: e => openItemForm(e.currentTarget, { type: 'task', date: key, pickDate: false }) }, icon('plus'), 'Add')) : null;
  const tabletAdd = layout === 'tablet' ? h('div', { class: 'm-day-actions' },
    focusButton(key),
    h('button', { class: 'chip m-more-btn', type: 'button', 'aria-label': 'More: select, push back, send to calendar', onclick: e => openDayMore(e.currentTarget, key) }, icon('more')),
    key !== dayToday() ? h('button', { class: 'chip m-today-btn', type: 'button', onclick: () => { zoom = null; dayScroll = null; setAnchor(dayToday()); } }, 'Today') : null,
    h('button', { class: 'btn sm primary m-add-btn', type: 'button', onclick: e => openItemForm(e.currentTarget, { type: 'task', date: key, pickDate: false }) }, icon('plus'), 'Add')) : null;
  if (tabletAdd) head.append(tabletAdd); // landscape tablets: Add sits on the date line, no extra row
  // Computers: one calm header across the top: the date on the left; Today, Focus, ⋯ and + Add on the right.
  // Everything else waits in ⋯ or shows up when it's useful (Push back when you're behind, the selection bar
  // when you select, Any time when something has no time).
  if (layout === 'desktop') tbRight.append(focusSwitch(key)); // Focus sits top right, on the same line as Daily … Reminders
  const nudge = behindNudge(key);
  body.replaceChildren(...[
    layout === 'desktop' ? actionRow(standardAdds(key), dayTools(key)) : null,
    h('div', { class: 'day-layout' },
      h('div', { class: 'day-col' }, head, focusBanner(key), phoneActions, nudge, dayNotesStrip(key), allDay, scroll),
      onPhone || (focusOn() && layout === 'desktop') ? null : sidePlan(key, { stack: layout === 'desktop' }))].filter(Boolean));

  // Size hours so 6am–8pm fills the visible window exactly.
  requestAnimationFrame(() => {
    // Phones: the day is part of the page's own scroll (no box scrolling inside a scrolling page), so the hour height is fixed.
    const phone = layout !== 'desktop'; // every touch layout: fixed, finger-sized hours, and the box fills the screen
    const hourH = phone ? (layout === 'compact' && listMode() ? 64 : 72) : Math.max(64, scroll.clientHeight / 12); // 15 minutes ≥ 14px, so short blocks stay grabbable // roomy enough that hour-long titles wrap (SD-B1)
    grid.style.setProperty('--hour', hourH + 'px');
    grid.style.height = hourH * 24 + 'px';
    for (let hr = 0; hr < 24; hr++) {
      const real = (hr * 60 + DAY0) % 1440;
      const midnight = real === 0;
      grid.append(h('div', { class: `hour-row ${midnight ? 'midnight' : ''}`, style: { top: hr * hourH + 'px', height: hourH + 'px' } },
        h('span', { class: 'hour-label' }, hr === 0 ? fmtMinutes(real) : fmtMinutes(real)),
        midnight ? h('span', { class: 'midnight-label' }, `${DAY_NAMES[nd.getDay()].slice(0, 3)} ${MONTH_NAMES[nd.getMonth()].slice(0, 3)} ${nd.getDate()}`) : null));
    }
    // Overlapping blocks sit side by side instead of on top of each other.
    const spans = timed.map(o => ({ o, a: o.g, b: o.g + (o.card.meta.dur || 60) })).sort((x, y) => x.a - y.a || y.b - x.b);
    let cluster = [], clusterEnd = -1;
    // Side by side, the way good calendars do it: each block takes the first free lane, then stretches across
    // any lanes to its right that are free for its whole time, so nothing is squeezed narrower than it needs.
    const flush = () => {
      const lanes = [];
      for (const sp of cluster) { let i = lanes.findIndex(end => end <= sp.a); if (i < 0) { i = lanes.length; lanes.push(0); } lanes[i] = sp.b; sp.lane = i; }
      cluster.forEach(sp => {
        sp.lanes = lanes.length;
        let span = 1;
        while (sp.lane + span < lanes.length && !cluster.some(o => o !== sp && o.lane === sp.lane + span && o.a < sp.b && o.b > sp.a)) span++;
        sp.span = span;
      });
      cluster = [];
    };
    for (const sp of spans) { if (sp.a >= clusterEnd && cluster.length) flush(); cluster.push(sp); clusterEnd = Math.max(clusterEnd, sp.b); }
    flush();
    for (const sp of spans) {
      const el = eventBlock(sp.o.card, hourH, sp.o.on, sp.o.done, sp.o.g);
      if (sp.lanes > 1) { el.style.setProperty('--lane', sp.lane); el.style.setProperty('--lanes', sp.lanes); el.style.setProperty('--span', sp.span); el.classList.add('in-lane'); }
      grid.append(el);
    }
    const nowMins = (() => { const n = new Date(); return n.getHours() * 60 + n.getMinutes(); })();
    // `g` is minutes from 5am on this day's grid.
    const addAt = (g, dur = 60) => {
      const at = fromGrid(key, g);
      const card = store.createCard({ type: 'event', tool: 'timely', title: 'New block', meta: { date: at.date, start: at.start, dur, itemType: 'task' } });
      requestAnimationFrame(() => requestAnimationFrame(() => {
        const el = body.querySelector(`[data-id="${card.id}"]`);
        el?.classList.add('just-added');
        const t = el?.querySelector('.ev-title');
        if (t) editInline(t, { onCommit: v => store.updateCard(card.id, { title: v }) });
      }));
    };
    const nowG = gridMin(nowMins);
    if (key === dayToday()) {
      grid.append(h('div', { class: 'now-line', dataset: { hourH, day: key }, style: { top: (nowG / 60) * hourH + 'px' } },
        h('button', { class: 'now-add', type: 'button', 'aria-label': 'Add something right now', title: 'Add something now', onclick: e => { e.stopPropagation(); const n = new Date(), at = Math.floor((n.getHours() * 60 + n.getMinutes()) / 5) * 5; if (phone) openItemForm(e.currentTarget, { type: 'task', date: todayKey(), start: at, pickDate: false }); else addAt(gridMin(at), 30); } },
          h('span', { class: 'now-time' }, fmtMinutes(nowMins))),
        // Where you look when you're late: hover the time and Push back is right there.
        nowPushHandle(key)));
    }
    // Start where you are in the day: right now for today (a little context above), 7am otherwise. Keep your place on updates.
    const startTop = key === dayToday() ? Math.max(0, (nowG / 60 - 1.25) * hourH) : 2 * hourH; // today: right now; other days: 7am
    const wantTop = dayScroll?.key === key ? dayScroll.top : startTop;
    // Phones: the hours fill the rest of the screen and scroll on their own, under a header that stays put.
    if (phone) {
      const host = document.querySelector('.view-host');
      if (host) host.scrollTop = 0;
      fitBottom(scroll, 320);
      // The plan beside the day (landscape tablets) ends where the day ends.
      const side = body.querySelector('.day-layout > .side-plan, .day-layout > .day-plan');
      if (side) { side.style.setProperty('height', (scroll.getBoundingClientRect().bottom - side.getBoundingClientRect().top) + 'px', 'important'); }
    }
    scroll.scrollTop = wantTop;
    // The box may not be laid out yet on the first render (phones); set it again once it is.
    requestAnimationFrame(() => { if (Math.abs(scroll.scrollTop - wantTop) > 2) scroll.scrollTop = wantTop; });
    scroll.addEventListener('scroll', () => { dayScroll = { key, top: scroll.scrollTop }; }, { passive: true });
    // Hover the day: after a short pause on a clearly empty spot, the free time under the pointer lights up with
    // a +. Passing over, or resting right next to a block, shows nothing, so grabbing a short block never turns
    // into adding a new one. A click adds only while the + is showing.
    const ghost = h('div', { class: 'slot-ghost', hidden: true }, h('span', { class: 'slot-ghost-pill' }, icon('plus'), h('span', { class: 'slot-ghost-time' })));
    grid.append(ghost);
    const slotAt = e => clamp(Math.floor(((e.clientY - grid.getBoundingClientRect().top) / hourH) * 2) * 30, 0, 23 * 60 + 30); // grid minutes
    const onEmpty = e => e.target === grid || e.target.classList.contains('hour-row') || e.target.closest('.slot-ghost');
    const nearBlock = e => [-10, 10].some(dy => document.elementsFromPoint(e.clientX, e.clientY + dy).some(n => n.classList?.contains('event-block')));
    let armed = null, armTimer = 0, lastSlot = -1;
    const disarm = () => { clearTimeout(armTimer); armed = null; lastSlot = -1; ghost.hidden = true; };
    const arm = (start, x) => {
      // Fit the free gap: up to half an hour, stopping at the next block in that column.
      const next = timed.map(o => o.g).filter(t => t > start && t < start + 30).sort((p, q) => p - q)[0];
      const len = (next ?? start + 30) - start;
      if (len < 15) return;
      armed = { start, len };
      ghost.hidden = false;
      ghost.style.top = (start / 60) * hourH + 'px';
      ghost.style.height = (len / 60) * hourH + 'px';
      ghost.querySelector('.slot-ghost-time').textContent = `Add at ${fmtMinutes((start + DAY0) % 1440)}`;
    };
    grid.addEventListener('pointermove', e => {
      if (document.body.classList.contains('is-dragging') || resizing) return; // the drag preview owns the ghost then
      if (!onEmpty(e) || nearBlock(e)) { disarm(); return; }
      const start = slotAt(e);
      if (start === lastSlot) return;
      disarm(); lastSlot = start;
      armTimer = setTimeout(() => arm(start, e.clientX), 320);
    });
    grid.addEventListener('pointerleave', () => { if (!document.body.classList.contains('is-dragging')) disarm(); });
    // Adding is a deliberate click on the lit spot: press and release in place. Letting go after a drag or a
    // resize (which the browser also reports as a click) never starts a new event.
    let press = null;
    grid.addEventListener('pointerdown', e => {
      press = onEmpty(e) && e.button === 0 && armed ? { x: e.clientX, y: e.clientY, t: Date.now(), slot: armed } : null;
    });
    grid.addEventListener('click', e => {
      if (!onEmpty(e)) return;
      const p = press; press = null;
      if (!p || Date.now() - lastMoveEnd < 450 || Math.hypot(e.clientX - p.x, e.clientY - p.y) > 6 || Date.now() - p.t > 700) return;
      disarm();
      // On a phone a tap opens the add sheet with that time filled in, so a stray tap never makes an event.
      if (phone) openItemForm(grid, { type: 'task', ...fromGrid(key, p.slot.start), pickDate: false });
      else {
        // An hour by default, or up to the next block if that comes sooner.
        const next = timed.map(o => o.g).filter(t => t > p.slot.start).sort((x, y) => x - y)[0];
        addAt(p.slot.start, Math.max(15, Math.min(60, (next ?? p.slot.start + 60) - p.slot.start)));
      }
    });
    // Drag a box across empty time to select every block it touches (with a mouse).
    if (!phone) grid.addEventListener('pointerdown', e => {
      if (e.button !== 0 || !onEmpty(e)) return;
      const gr = grid.getBoundingClientRect(), sx = e.clientX - gr.left, sy = e.clientY - gr.top;
      const keep = e.shiftKey || e.metaKey || e.ctrlKey ? new Set(daySel) : new Set();
      let box = null;
      const mv = ev => {
        const x = ev.clientX - gr.left, y = ev.clientY - gr.top;
        if (!box && Math.hypot(x - sx, y - sy) < 8) return;
        if (!box) { box = h('div', { class: 'day-marquee' }); grid.append(box); disarm(); press = null; }
        const L = Math.min(x, sx), T = Math.min(y, sy), W = Math.abs(x - sx), H = Math.abs(y - sy);
        Object.assign(box.style, { left: L + 'px', top: T + 'px', width: W + 'px', height: H + 'px' });
        daySel.clear(); keep.forEach(id => daySel.add(id));
        grid.querySelectorAll('.event-block').forEach(b => {
          const r = b.getBoundingClientRect(), bl = r.left - gr.left, bt = r.top - gr.top;
          if (bl < L + W && bl + r.width > L && bt < T + H && bt + r.height > T) daySel.add(b.dataset.id);
        });
        paintDaySel();
      };
      const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); if (box) { box.remove(); lastMoveEnd = Date.now(); } };
      addEventListener('pointermove', mv); addEventListener('pointerup', up);
    });
    paintDaySel();
    // Phones have no hover: a tap on an empty spot opens the add sheet straight away.
    if (phone) grid.addEventListener('click', e => { if (onEmpty(e) && !press && Date.now() - lastMoveEnd > 450) openItemForm(grid, { type: 'task', ...fromGrid(key, slotAt(e)), pickDate: false }); });
  });
}

/** The tick on anything scheduled. A routine is ticked for that day only; anything else is simply done. */
function routineTick(c, key, done) {
  const routine = isRoutine(c);
  return h('button', { class: `routine-tick ${done ? 'on' : ''}`, type: 'button', 'aria-label': done ? 'Mark not done' : routine ? 'Done for this day' : 'Mark done', 'aria-pressed': String(done),
    title: routine ? (done ? 'Done for this day' : 'Tick off this day (the routine stays)') : done ? 'Done. Click to undo' : 'Mark done',
    onclick: e => { e.stopPropagation(); routine ? toggleRoutineDay(c.id, key) : toggleDone(c.id); } }, icon('check'));
}
function toggleDone(id) {
  const c = store.getCard(id);
  if (!c) return;
  const on = !c.meta.done;
  store.updateCard(id, { meta: { done: on, completedAt: on ? new Date().toISOString() : null } }, { log: on, logLabel: 'Completed' });
  if (on) { checkSound(); toast(`Done: “${truncate(c.title, 32)}”`, { action: 'Undo', onAction: () => store.updateCard(id, { meta: { done: false, completedAt: null } }) }); }
}
// On a card a custom routine just says Custom; hover (or open it) for the full rule.
const routineTag = c => h('span', { class: 'routine-tag', title: recurLabel(c.meta) }, icon('repeat'), c.meta?.recurrence === 'custom' ? 'Custom' : recurLabel(c.meta));

function eventBlock(c, hourH, key, done, g = gridMin(c.meta.start)) {
  const m = c.meta;
  const dur = m.dur || 60;
  // Drawn at its true length, so a 15-minute block never covers the one after it.
  const px = Math.max(14, (dur / 60) * hourH - 2);
  // SD-B1: tall enough → title wraps (up to 2–3 lines); short blocks become a single clean row.
  const short = px < 40, tiny = px < 24;
  const lines = px >= 84 ? 3 : 2;
  const el = h('article', {
    class: `event-block ${short ? 'short' : ''} ${tiny ? 'tiny' : ''} ${catClass(c)} it-${itemTypeOf(c)} ${isRoutine(c) ? 'is-routine' : ''} ${done ? 'is-done' : ''} ${starred(c) ? 'is-starred' : ''} ${matters(c, done, key) ? '' : 'low'}`, dataset: { drag: 'card', id: c.id },
    style: { top: (g / 60) * hourH + 'px', height: px + 'px', '--lines': lines },
  },
  // Anything scheduled can be ticked off: routines for the day, everything else for good.
  ITEM_TYPES[itemTypeOf(c)]?.span ? null : routineTick(c, key, done),
  h('span', { class: 'ev-title' }, starred(c) ? icon('star', 'ev-star') : null, catClass(c) ? h('span', {}, icon(ITEM_TYPES[itemTypeOf(c)]?.icon || 'bell', 'ev-type'), c.title) : c.title),
  h('span', { class: 'ev-time' }, h('span', { class: 'ev-range' }, `${fmtMinutes(m.start)}–${fmtMinutes(m.start + dur)}`), isRoutine(c) ? routineTag(c) : null),
  !short && px >= 70 ? notesSnippet(c) : null,
  // Both edges stretch it: the top moves the start, the bottom moves the end. Tiny blocks are all grab.
  tiny ? null : h('div', { class: 'resize-handle top', 'aria-hidden': 'true' }),
  tiny ? null : h('div', { class: 'resize-handle', 'aria-hidden': 'true' }));
  // In Focus, a faded block shows its name and one button to keep it in view.
  if (focusOn() && !matters(c, done, key)) el.append(h('button', { class: 'keep-btn', type: 'button', title: 'Keep this in Focus (stars it)', onclick: e => { e.stopPropagation(); togglePriority(c.id); } }, icon('star'), 'Keep'));
  el.title = `${c.title} · ${fmtMinutes(m.start)}–${fmtMinutes(m.start + dur)}`;
  // Roomy blocks keep their hover tools; short ones stay clean so they're easy to grab.
  if (short) el.classList.add('bare');
  else cardChrome(el, c, () => openEventEditor(c.id, { on: key }), { actions: quickActions(c) });
  paintCat(el, c);
  selectable(el, c);
  // One way in, for every block, mouse or finger: click it to open its details (rename, change, delete there).
  if (short) clickToOpen(el, c, () => openEventEditor(c.id, { on: key })); // short blocks skip the card chrome but open and rename the same way
  // Stretch in 15-minute steps, from either edge.
  el.querySelectorAll('.resize-handle').forEach(handle => handle.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    e.stopPropagation(); e.preventDefault();
    resizing = true;
    const fromTop = handle.classList.contains('top');
    const sy = e.clientY, end = m.start + dur;
    let ns = m.start, nd = dur;
    const move = ev => {
      const delta = Math.round((((ev.clientY - sy) / hourH) * 60) / 15) * 15;
      if (fromTop) { ns = clamp(m.start + delta, 0, end - 15); nd = end - ns; el.style.top = ((g + ns - m.start) / 60) * hourH + 'px'; }
      else nd = clamp(dur + delta, 15, 24 * 60 - m.start);
      el.style.height = Math.max(14, (nd / 60) * hourH - 2) + 'px';
      el.querySelector('.ev-range').textContent = `${fmtMinutes(ns)}–${fmtMinutes(ns + nd)}`;
      el.classList.add('resizing');
    };
    const up = () => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up);
      resizing = false; lastMoveEnd = Date.now();
      el.classList.remove('resizing');
      if (ns !== m.start || nd !== dur) {
        if (isRoutine(c)) changeRoutineDay(c.id, key, { start: ns, dur: nd });
        else store.updateCard(c.id, { meta: { start: ns, dur: nd } });
      }
    };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
  }));
  if (isRoutine(c)) el.dataset.on = key;
  return el;
}

/** ⌘/Ctrl/Shift-click picks a block for moving together; in select mode (touch) a plain tap does. */
function selectable(el, c) {
  el.addEventListener('click', e => {
    const pick = e.metaKey || e.ctrlKey || e.shiftKey || selectMode;
    if (!pick || e.target.closest('button, .resize-handle, .editing') || view() !== 'day') return;
    e.preventDefault(); e.stopImmediatePropagation();
    toggleDaySel(c.id);
  }, true);
  if (daySel.has(c.id)) el.classList.add('selected');
}
function chip(c, { showTime = false, date = null, done = false } = {}) {
  const m = c.meta || {};
  const el = h('div', { class: `t-chip ${catClass(c)} it-${itemTypeOf(c)} ${isRoutine(c) ? 'is-routine' : ''} ${done ? 'is-done' : ''} ${starred(c) ? 'is-starred' : ''} ${date && !matters(c, done, date) ? 'low' : ''}`, dataset: { drag: 'card', id: c.id }, title: c.title },
    date && !ITEM_TYPES[itemTypeOf(c)]?.span ? routineTick(c, date, done) : null,
    showTime && m.start != null ? h('span', { class: 't-chip-time' }, fmtMinutes(m.start)) : null,
    starred(c) ? icon('star', 'ev-star') : null,
    h('span', { class: 't-chip-title' }, c.title),
    isRoutine(c) && !date ? icon('repeat', 'ev-repeat') : null);
  if (date) { selectable(el, c); el.dataset.drag = 'card'; el.dataset.id = c.id; if (isRoutine(c)) el.dataset.on = date; } // drag it to another hour, or onto Morning, Noon…
  el.addEventListener('click', e => { if (!e.target.closest('button')) openEventEditor(c.id, { on: date }); });
  return paintCat(el, c);
}

/** Hover actions for Timely cards: add to calendar, and repeat (turn it into a routine). */
function quickActions(c) {
  return [
    starButton(c),
    h('button', { class: 'card-tool', type: 'button', 'aria-label': 'Add to calendar', title: 'Add to your calendar…', onclick: e => { e.stopPropagation(); addToCalendar(e.currentTarget, c.id, { choose: true }); } }, icon('calendar')),
    h('button', { class: `card-tool ${isRoutine(c) ? 'on-routine' : ''}`, type: 'button', 'aria-label': 'Repeat', title: isRoutine(c) ? `Repeats ${recurLabel(c.meta).toLowerCase()}` : 'Repeat: make it a routine', onclick: e => { e.stopPropagation(); openRepeat(e.currentTarget, c.id); } }, icon('repeat')),
  ];
}
function openRepeat(anchorEl, id) {
  const c = store.getCard(id);
  if (!c) return;
  const pick = (v, repeat) => {
    const meta = { recurrence: v || null, repeat: v === 'custom' ? repeat : null };
    if (v && !c.meta.date) meta.date = todayKey();
    if (v && !c.meta.doneDates) meta.doneDates = [];
    const label = v ? recurLabel({ recurrence: v, repeat }).toLowerCase() : '';
    store.updateCard(id, { meta }, { log: true, logLabel: v ? `Repeats ${label}` : 'Stopped repeating' });
    closePopovers();
    toast(v ? `“${c.title}” now repeats ${label}. Ticking a day never deletes it.` : `“${c.title}” no longer repeats.`);
  };
  const custom = customRepeatFields(c.meta.recurrence === 'custom' ? c.meta.repeat : {}, c.meta.date || todayKey());
  const customBox = h('div', { class: 'rp-box', hidden: c.meta.recurrence !== 'custom' }, custom.el,
    h('button', { class: 'btn sm primary', type: 'button', onclick: () => pick('custom', custom.read()) }, 'Save repeat'));
  popover(anchorEl, h('div', { class: 'repeat-pop' },
    h('strong', {}, 'Repeat'),
    ...Object.entries(RECUR).map(([v, l]) => h('button', {
      class: `repeat-opt ${(c.meta.recurrence || '') === v ? 'on' : ''}`,
      onclick: () => { if (v === 'custom') { customBox.hidden = !customBox.hidden; return; } pick(v); },
    }, v === 'custom' ? icon('gear') : v ? icon('repeat') : icon('x'), l.replace(/ \(.*\)/, ''))),
    customBox));
}

// ---------- The day's side panel: Today's plan, or this week's or month's, to drag onto a time ----------
// Weekly and monthly plans are for deciding what; the day is for deciding when. Switching the panel lets
// you pull something from the week or the month straight onto an hour, without leaving the day.
const PLAN_NAMES = { today: 'Daily plan', week: 'Weekly plan', month: 'Monthly plan' };
function sidePlan(key, { onChange = render, scheduleOn = null, stack = false, side = 'daySide', first = 'today' } = {}) {
  // The same three plans beside the day, the week and the month. Each view remembers its own tab and opens on its
  // own plan the first time. Drag an item onto a tab to move it to that plan.
  const pick = store.pref(side, first);
  const which = pick === 'week' || pick === 'month' ? pick : 'today';
  const panel = which === 'week' ? periodPlanPanel('weekplan', null, '', '', { scheduleOn })
    : which === 'month' ? periodPlanPanel('monthplan', null, '', '', { scheduleOn }) : dayPlanPanel(key, { scheduleOn });
  const seg = h('div', { class: 'side-switch plan-switch', role: 'tablist', 'aria-label': 'Which plan' },
    [['today', 'Daily'], ['week', 'Weekly'], ['month', 'Monthly']].map(([v, label]) => {
      const n = planCount(v);
      return h('button', { class: `pt-${v} ${v === which ? 'on' : ''}`, role: 'tab', 'aria-selected': String(v === which), type: 'button',
        title: v === which ? PLAN_HELP[v] : `${PLAN_HELP[v]} Drop an item here to move it.`,
        dataset: v === which ? {} : { drop: 'plan-spine', accept: 'card', plan: v, springClick: '' },
        onclick: () => { store.setPref(side, v); onChange(); } },
        label, h('small', { class: n >= PLAN_LIMIT[v] ? 'full' : '' }, String(n)));
    }));
  return h('div', { class: 'side-plan' }, seg, panel);
}
const PLAN_HELP = { today: 'Your Daily plan: the same list as Taskly’s To do.', week: 'Your Weekly plan: the same list from week to week.', month: 'Your Monthly plan: bigger things, the same list every month.' };
/** How much each plan holds, so a plan stays a plan and not a backlog. */
export const PLAN_LIMIT = { today: 10, week: 15, month: 20 };
const sidePlanCards = v => (v === 'week' ? periodCards('weekplan') : v === 'month' ? periodCards('monthplan') : todoCards());
const planCount = v => sidePlanCards(v).filter(c => !c.meta?.done).length;
const planRoom = v => Math.min(PLAN_LIMIT[v], v === 'today' ? todoCapacity() : Infinity) - planCount(v);
const fullMsg = v => `Your ${PLAN_NAMES[v].toLowerCase()} is full (${PLAN_LIMIT[v]}). Finish or move something first.`;
/** Move a card to one of the three plans. Returns false (and says why) if that plan is full. */
export function moveToPlan(id, plan, { quiet = false } = {}) {
  const c = store.getCard(id);
  if (!c) return false;
  const already = plan === 'today' ? c.tool === 'taskly' && c.meta?.columnId === 'todo' : isPlanItem(c) && c.meta.board === (plan === 'month' ? 'monthplan' : 'weekplan');
  if (already) return true;
  if (planRoom(plan) <= 0) { toast(fullMsg(plan), { code: 'PLAN_FULL' }); return false; }
  if (plan === 'today') routeCard(id, { tool: 'taskly', type: 'task', meta: { columnId: 'todo', order: todoCards().length }, log: 'Added to today’s plan' });
  else {
    const kind = plan === 'month' ? 'monthplan' : 'weekplan';
    const meta = { board: kind, planKey: null, order: periodCards(kind).length, done: false };
    if (c.tool === 'timely') { const m = { ...c.meta }; PLAN_STRIP.forEach(k => delete m[k]); store.updateCard(id, { type: 'task', meta: { ...m, ...meta } }, { replaceMeta: true, log: true, logLabel: 'Added to plan' }); }
    else routeCard(id, { tool: 'timely', type: 'task', meta, log: 'Added to plan' });
  }
  if (!quiet) toast(`Moved “${truncate(c.title, 40)}” to your ${PLAN_NAMES[plan].toLowerCase()}`);
  return true;
}
/** The one row action every plan item has: ↔ Move to another plan, or give it a day and time. */
function planRowActions(c, here) {
  const others = ['today', 'week', 'month'].filter(v => v !== here);
  const move = h('button', { class: 'icon-btn xs plan-move', type: 'button', title: 'Move or schedule', 'aria-label': `Move or schedule “${c.title}”`, onclick: e => {
    e.stopPropagation();
    popover(e.currentTarget, h('div', { class: 'plan-move-pop', role: 'menu' },
      h('p', { class: 'pm-head' }, 'Move to'),
      ...others.map(v => h('button', { class: `pm-row pm-${v}`, type: 'button', role: 'menuitem', disabled: planRoom(v) <= 0, onclick: () => { closePopovers(); moveToPlan(c.id, v); } },
        h('span', { class: 'pm-dot' }), h('span', {}, PLAN_NAMES[v]), h('small', {}, planRoom(v) <= 0 ? 'Full' : `${planCount(v)} of ${PLAN_LIMIT[v]}`))),
      h('div', { class: 'pm-sep' }),
      h('button', { class: 'pm-row pm-when', type: 'button', role: 'menuitem', onclick: () => { closePopovers(); askWhen(c.id); } },
        icon('clock'), h('span', {}, 'Give it a day and time…'))));
  } }, icon('move'));
  return h('span', { class: 'plan-acts' }, move);
}
/** Asks when, then puts the item on the calendar. The same as dragging it onto a day, for when dragging isn't handy. */
function askWhen(id) {
  const c = store.getCard(id);
  if (!c) return;
  const day = h('input', { class: 'field-input', type: 'date', value: todayKey(), min: todayKey(), 'aria-label': 'Day' });
  const time = h('input', { class: 'field-input', type: 'time', step: 900, 'aria-label': 'Time (optional)' });
  let part = null;
  const parts = h('div', { class: 'aw-parts', role: 'radiogroup', 'aria-label': 'Part of the day' },
    ['morning', 'noon', 'afternoon', 'evening'].map(p => {
      const b = h('button', { class: 'chip', type: 'button', role: 'radio', 'aria-checked': 'false', onclick: () => {
        part = part === p ? null : p; time.value = '';
        parts.querySelectorAll('button').forEach(x => { const on = x === b && part === p; x.classList.toggle('on', on); x.setAttribute('aria-checked', String(on)); });
      } }, SLOT_LABELS[p] || p);
      return b;
    }));
  time.addEventListener('input', () => { if (time.value) { part = null; parts.querySelectorAll('button').forEach(x => { x.classList.remove('on'); x.setAttribute('aria-checked', 'false'); }); } });
  modal({ title: 'When?', className: 'ask-when',
    body: h('div', { class: 'aw-body' },
      h('p', { class: 'aw-what' }, c.title),
      h('label', { class: 'aw-field' }, h('span', {}, 'Day'), day),
      h('div', { class: 'aw-field' }, h('span', {}, 'Part of the day'), parts),
      h('label', { class: 'aw-field' }, h('span', {}, 'Or an exact time'), time),
      h('p', { class: 'aw-hint' }, 'Leave both empty for any time that day.')),
    actions: [{ label: 'Cancel', kind: 'ghost' }, { label: 'Put it on the calendar', kind: 'primary', onClick: () => {
      const date = day.value || todayKey();
      const [hh, mm] = (time.value || '').split(':').map(Number);
      const meta = time.value ? { date, start: hh * 60 + (mm || 0), dur: 30, slot: null, itemType: 'task' } : { date, start: null, slot: part, itemType: 'task' };
      placeSched(id, meta, 'Scheduled');
      toast(`“${truncate(c.title, 36)}” → ${fmtShortDate(parseKey(date))}${time.value ? ` · ${fmtMinutes(meta.start)}` : part ? ` · ${SLOT_LABELS[part] || part}` : ''}`);
    } }] });
}
/** A short how-to shown once per plan, then never again (the Help walkthroughs keep it). */
function planTip(v, text) {
  const seen = store.pref('planTipsSeen', {});
  if (seen[v]) return null;
  const tip = h('div', { class: 'plan-tip' }, h('span', {}, text),
    h('button', { class: 'plan-tip-x', type: 'button', 'aria-label': 'Got it', title: 'Got it', onclick: () => { store.setPref('planTipsSeen', { ...store.pref('planTipsSeen', {}), [v]: true }); tip.remove(); } }, icon('x')));
  return tip;
}
/** The add field, at the top of every plan. Says so when the plan is full. */
function planInput(v, placeholder, aria, onAdd, keep) {
  const full = planRoom(v) <= 0;
  const input = h('input', { class: 'field-input sm', placeholder: full ? `Full: ${PLAN_LIMIT[v]} things. Finish or move one first.` : placeholder, 'aria-label': aria, disabled: full, 'data-keep': keep });
  input.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || !input.value.trim()) return;
    if (planRoom(v) <= 0) { toast(fullMsg(v), { code: 'PLAN_FULL' }); return; }
    onAdd(input.value.trim());
    input.value = '';
  });
  return h('div', { class: 'plan-adder' }, withMic(input, { label: 'Dictate a plan item' }));
}

// ---------- Today's plan (SD-T10) = Taskly's To do column. One list, shown in both places. ----------
function dayPlanPanel(key, { scheduleOn = null } = {}) {
  const list = todoCards();
  const add = planInput('today', 'Add to today, then Enter', 'Add to today’s plan', text => {
    if (todoCards().length >= todoCapacity()) { toast('Taskly’s To do column is full. Finish or move something first.', { code: 'TASKLY_COLUMN_FULL' }); return; }
    store.createCard({ type: 'task', tool: 'taskly', title: text, meta: { columnId: 'todo', order: todoCards().length } });
  }, `plan-${key}`);
  return h('aside', { class: 'day-plan calm-plan plan-c-today', dataset: { drop: 'day-plan', accept: 'card' }, 'data-list': '' },
    h('div', { class: 'day-plan-head' },
      h('h3', {}, h('i', { class: 'plan-dot' }), 'Daily plan'),
      h('span', { class: 'pp-count', title: 'The same list as Taskly’s To do' }, `${list.length} of ${PLAN_LIMIT.today}`)),
    add,
    list.length ? planTip('today', 'Drag onto the calendar to give it a time. ↔ moves it or asks when.') : null,
    h('div', { class: 'day-plan-list' }, list.map(c => {
      const el = h('div', { class: 'plan-item', dataset: { drag: 'card', id: c.id } },
        h('button', { class: 'plan-check', 'aria-label': `Complete “${c.title}”`, onclick: e => { e.stopPropagation(); e.currentTarget.classList.add('on'); celebrate(e.currentTarget); setTimeout(() => completeTask(c.id), 520); } }, icon('check')),
        h('div', { class: 'plan-main' }, h('span', { class: 'plan-text' }, c.title), notesSnippet(c)),
        planRowActions(c, 'today'));
      return cardChrome(el, c, () => openEditor(c.id, { title: 'Plan item' }), { compact: true });
    })),
    list.length ? null : h('p', { class: 'plan-empty' }, 'Nothing for today yet.'));
}
/** Put a plan task on the day at the next free half hour (moves it from Taskly into Timely). */
function scheduleToday(id, key) {
  const now = new Date();
  const taken = occurrencesOn(key).filter(o => o.card.meta.start != null).map(o => [o.card.meta.start, o.card.meta.start + (o.card.meta.dur || 60)]);
  let start = key === todayKey() ? Math.ceil((now.getHours() * 60 + now.getMinutes() + 1) / 30) * 30 : 9 * 60;
  while (start < 23 * 60 && taken.some(([a, b]) => start < b && start + 30 > a)) start += 30;
  start = Math.min(start, 23 * 60);
  const c = store.getCard(id);
  placeSched(id, { date: key, start, dur: 30, slot: null, itemType: 'task' }, 'Scheduled');
  toast(`Scheduled “${c?.title}” at ${fmtMinutes(start)}`, { action: 'Undo', onAction: () => routeCard(id, { tool: 'taskly', type: 'task', meta: { columnId: 'todo', order: 0 } }) });
}
/** Give any plan item the next free half hour on a day (week and month plan items, from the phone's plan sheet). */
function scheduleAt(id, key) {
  const now = new Date();
  const taken = occurrencesOn(key).filter(o => o.card.meta.start != null).map(o => [o.card.meta.start, o.card.meta.start + (o.card.meta.dur || 60)]);
  let start = key === todayKey() ? Math.ceil((now.getHours() * 60 + now.getMinutes() + 1) / 30) * 30 : 9 * 60;
  while (start < 23 * 60 && taken.some(([a, b]) => start < b && start + 30 > a)) start += 30;
  start = Math.min(start, 23 * 60);
  const c = store.getCard(id);
  placeSched(id, { date: key, start, dur: 30, slot: null, itemType: 'task' }, 'Scheduled');
  toast(`Scheduled “${truncate(c?.title || '', 30)}” at ${fmtMinutes(start)}`);
}
/** Phones: the day's plan opens as a sheet over the day, and stays in step with changes. */
function openPlanSheet(key) {
  const holder = h('div', { class: 'plan-sheet' });
  const paint = () => holder.replaceChildren(sidePlan(key, { onChange: paint, scheduleOn: key }));
  paint();
  const off = store.on(() => repaintKeepingFocus(holder, paint));
  modal({ title: key === todayKey() ? 'Today’s plan' : `Plan · ${fmtShortDate(parseKey(key))}`, body: holder, className: 'sheet-modal', onClose: () => off() });
}

// Dropping a card on Today's plan puts it in Taskly's To do.
registerDrop('day-plan', ({ id, index }) => {
  const c = store.getCard(id);
  if (!c) return false;
  if (!(c.tool === 'taskly' && c.meta?.columnId === 'todo') && todoCards().length >= todoCapacity()) { toast('Taskly’s To do column is full.', { code: 'TASKLY_COLUMN_FULL' }); return false; }
  routeCard(id, { tool: 'taskly', type: 'task', meta: { columnId: 'todo', order: index ?? 0 }, log: 'Added to today’s plan' });
  reorder(todoCards(), id, index);
});

// Drop a card on a plan's edge to add it to that plan (hold there and that plan opens instead).
registerDrop('plan-spine', ({ id, data }) => moveToPlan(id, data.plan === 'month' ? 'month' : data.plan === 'week' ? 'week' : 'today'));

// ---------- Moving things on the day: see exactly where it will land ----------
let resizing = false, lastMoveEnd = 0, preview = null;
onDragStart(d => {
  if (!daySel.has(d.id) || daySel.size < 2) return;
  requestAnimationFrame(() => {
    d.ghost?.append(h('span', { class: 'group-badge' }, `${daySel.size}`));
    daySel.forEach(id => { if (id !== d.id) document.querySelectorAll(`.timely [data-id="${CSS.escape(id)}"]`).forEach(el => el.classList.add('following')); });
  });
});
onDragEnd(() => document.querySelectorAll('.timely .following').forEach(el => el.classList.remove('following')));
onDragStart(d => {
  if (d.kind !== 'card') return;
  const c = store.getCard(d.id);
  const dur = isSched(c) && c.meta.dur ? c.meta.dur : 60;
  const move = () => {
    const grid = document.querySelector('.day-grid');
    const ghost = grid?.querySelector('.slot-ghost');
    if (!grid || !ghost) return;
    const r = grid.getBoundingClientRect(), sr = grid.parentElement.getBoundingClientRect();
    const inside = d.x >= r.left && d.x <= r.right && d.y >= sr.top && d.y <= sr.bottom;
    if (!inside) { ghost.hidden = true; ghost.classList.remove('moving'); return; }
    const hourH = parseFloat(getComputedStyle(grid).getPropertyValue('--hour')) || 48;
    const g = clamp(Math.round((((d.y - d.gy - r.top) / hourH) * 60) / 15) * 15, 0, 24 * 60 - 15), start = (g + DAY0) % 1440;
    ghost.hidden = false; ghost.classList.add('moving');
    ghost.style.top = (g / 60) * hourH + 'px';
    ghost.style.height = Math.max(13, (dur / 60) * hourH - 2) + 'px';
    ghost.querySelector('.slot-ghost-time').textContent = `${fmtMinutes(start)}–${fmtMinutes(start + dur)}`;
  };
  preview = { move };
  addEventListener('pointermove', move);
});
onDragEnd(() => {
  lastMoveEnd = Date.now();
  if (!preview) return;
  removeEventListener('pointermove', preview.move);
  preview = null;
  document.querySelectorAll('.day-grid .slot-ghost').forEach(g => { g.hidden = true; g.classList.remove('moving'); });
});

// Scheduling drop zones
const schedMeta = (c, patch) => {
  const base = isSched(c) ? { ...c.meta } : {};
  delete base.archivedAt;
  return { ...base, ...patch };
};
function placeSched(id, patch, label, el = null) {
  const c = store.getCard(id);
  if (!c) return false;
  if (patch.date && patch.date < todayKey()) { toast('Timely only looks forward. Pick today or later.', { code: 'TIMELY_PAST_DATE' }); return false; }
  // Dragging one day of a routine moves that day only. Changing the routine itself is done in its details.
  const on = el?.dataset?.on;
  if (c.tool === 'timely' && isRoutine(c) && on) {
    const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
    return changeRoutineDay(id, on, clean);
  }
  if (c.tool !== 'timely') return routeCard(id, { tool: 'timely', type: 'event', meta: schedMeta(c, patch) });
  store.updateCard(id, { type: 'event', meta: schedMeta(c, patch) }, { replaceMeta: true, log: !!label, logLabel: label });
}
registerDrop('timely-day', ({ id, zone, y, gy, data, el }) => {
  const hourH = parseFloat(getComputedStyle(zone).getPropertyValue('--hour')) || 48;
  const top = y - gy - zone.getBoundingClientRect().top;
  const g = clamp(Math.round(((top / hourH) * 60) / 15) * 15, 0, 24 * 60 - 15);
  const at = fromGrid(data.date, g); // past midnight on the grid lands on the next calendar date
  const c = store.getCard(id);
  // Several selected: they all move by the same amount, keeping their spacing.
  if (daySel.has(id) && daySel.size > 1 && c?.meta?.date && c.meta.start != null) {
    shiftItems([...daySel], 0, dayDiff(at.date, c.meta.date) * 1440 + at.start - c.meta.start);
    return true;
  }
  const dur = isSched(c) && c.meta.dur ? c.meta.dur : 60;
  return placeSched(id, { date: at.date, start: at.start, dur, slot: null, kind: c?.meta?.kind === 'reminder' && isSched(c) ? 'reminder' : undefined }, 'Rescheduled', el);
});
registerDrop('timely-shiftday', ({ id, data }) => {
  const c = store.getCard(id);
  if (!c || !isSched(c) || !c.meta.date) return false;
  const ids = daySel.has(id) ? [...daySel] : [id];
  shiftItems(ids, dayDiff(data.to, baseDay(ids)));
  return true;
});
registerDrop('timely-allday', ({ id, data, el }) => placeSched(id, { date: data.date, start: null, slot: null }, 'Rescheduled', el));
registerDrop('timely-cell', {
  accepts: ({ data }) => data.date >= todayKey(),
  drop: ({ id, data, el }) => placeSched(id, { date: data.date, slot: data.slot, start: null }, 'Rescheduled', el),
});
registerDrop('timely-month', {
  accepts: ({ data }) => data.date >= todayKey(),
  drop: ({ id, data, el }) => placeSched(id, { date: data.date }, 'Rescheduled', el),
});
registerDrop('timely-reminders', ({ id }) => {
  const c = store.getCard(id);
  return placeSched(id, { kind: 'reminder', done: false, ...(isSched(c) ? {} : { date: null, start: null }) }, 'Made a reminder');
});

// ---------- Calm cells: dots and a count; the cards live in the zoom view ----------
const cellTitle = list => list.map(o => `${o.done ? '✓ ' : ''}${o.card.meta.start != null ? `${fmtMinutes(o.card.meta.start)} ` : ''}${o.card.title}`).join('\n');
/** A month day, readable at a glance: the first two things by time, in words, then how many more. */
function monthLines(list) {
  if (!list.length) return null;
  // Same order as the week: starred, then meetings and appointments, then the rest by time. Routines fold into one line.
  const routines = list.filter(o => isRoutine(o.card));
  const rank = o => (starred(o.card) ? 0 : ['meeting', 'appointment'].includes(itemTypeOf(o.card)) ? 1 : 2);
  const sorted = list.filter(o => !isRoutine(o.card)).sort((x, y) => rank(x) - rank(y) || (x.card.meta.start ?? -1) - (y.card.meta.start ?? -1));
  const MAX = 2;
  return h('div', { class: 'm-lines' },
    sorted.slice(0, MAX).map(o => paintCat(h('span', { class: `m-line ${catClass(o.card)} it-${itemTypeOf(o.card)} ${o.done ? 'is-done' : ''} ${starred(o.card) ? 'is-starred' : ''}` },
      o.card.meta.start != null ? h('b', {}, fmtMinutes(o.card.meta.start).replace(':00', '')) : null, h('span', {}, o.card.title)), o.card)),
    sorted.length > MAX ? h('span', { class: 'm-more' }, `+${sorted.length - MAX} more`) : null,
    routines.length ? h('span', { class: 'm-routines' }, icon('repeat'), routines.length === 1 ? routines[0].card.title : `${routines.length} routines`) : null);
}
function cellDots(list, { compact = false } = {}) {
  if (!list.length) return null;
  const MAX = compact ? 5 : 7;
  return h('div', { class: `cell-dots ${compact ? 'compact' : ''}` },
    compact ? null : h('b', { class: 'cell-n' }, list.length),
    h('span', { class: 'cd-row' },
      list.slice(0, MAX).map(o => paintCat(h('i', { class: `cd ${catClass(o.card)} it-${itemTypeOf(o.card)} ${isRoutine(o.card) ? 'is-r' : ''} ${o.done ? 'is-done' : ''}` }), o.card)),
      list.length > MAX ? h('em', {}, `+${list.length - MAX}`) : null));
}
/** The week at a glance: each cell shows what's in it by name, small, and each one can be dragged to another part
 *  of the day or another day. Past three, a quiet "+N" opens the cell. */
function weekChips(list, { max = 3, onMore = null } = {}) {
  if (!list.length) return null;
  // When there are more than fit, one row goes to "+N more" so it's never clipped out of sight.
  if (list.length > max && max > 1) max -= 1;
  const chips = list.slice(0, max).map(o => {
    const c = o.card, m = c.meta || {};
    const el = h('div', { class: `wk-chip ${catClass(c)} it-${itemTypeOf(c)} ${o.done ? 'is-done' : ''} ${starred(c) ? 'is-starred' : ''}`, dataset: { drag: 'card', id: c.id }, tabindex: 0, title: `${m.start != null ? `${fmtMinutes(m.start)} ` : ''}${c.title}` },
      starred(c) ? icon('star', 'wk-star') : null,
      m.start != null ? h('span', { class: 'wk-time' }, fmtMinutes(m.start).replace(/:00/, '')) : null,
      h('span', { class: 'wk-title' }, c.title));
    if (isRoutine(c) && o.date) el.dataset.on = o.date;
    el.addEventListener('click', e => { e.stopPropagation(); openEventEditor(c.id, { on: o.date }); });
    el.addEventListener('keydown', e => { if (e.key === 'Enter') { e.stopPropagation(); openEventEditor(c.id, { on: o.date }); } });
    return paintCat(el, c);
  });
  return h('div', { class: 'wk-chips' }, ...chips,
    list.length > max ? h('button', { class: 'wk-more', type: 'button', onclick: e => { e.stopPropagation(); onMore?.(); } }, `+${list.length - max} more`) : null);
}
/** Trips and conferences read as one thin bar across the days they cover. */
function spanBars(list, key) {
  return list.filter(o => o.card.meta.endDate).map(o => {
    const m = o.card.meta;
    return h('button', { class: `span-bar it-${itemTypeOf(o.card)} ${key === m.date ? 'span-start' : ''} ${key === m.endDate ? 'span-end' : ''}`, title: `${o.card.title} · ${fmtShortDate(parseKey(m.date))} – ${fmtShortDate(parseKey(m.endDate))}`, onclick: e => { e.stopPropagation(); openEventEditor(o.card.id); } },
      key === m.date || parseKey(key).getDay() === 1 ? h('span', {}, o.card.title) : null);
  });
}

// ---------- Weekly: a rolling week that starts today (SD-T13) ----------
const nowSlot = () => { const n = new Date(); return slotOfMinutes(n.getHours() * 60 + n.getMinutes()); };
const slotOf = c => c.meta.slot || (c.meta.start != null ? slotOfMinutes(c.meta.start) : null); // null = all day
/** Calm cells: routines fold into one "↻ 3 routines" pill, then at most `max` items and a count. */
function cellItems(list, key, { max = 2, showTime = true } = {}) {
  const routines = list.filter(o => isRoutine(o.card) && !ITEM_TYPES[o.card.meta.itemType]?.span);
  const rest = list.filter(o => !routines.includes(o));
  const out = [];
  if (routines.length >= 2) {
    const left = routines.filter(o => !o.done).length;
    out.push(h('span', { class: `routine-pill ${left ? '' : 'all-done'}`, title: routines.map(o => `${o.done ? '✓ ' : ''}${o.card.title}`).join('\n') }, icon('repeat'), `${routines.length} routines${left && left < routines.length ? ` · ${left} left` : !left ? ' · done' : ''}`));
  } else rest.unshift(...routines);
  rest.slice(0, max).forEach(o => out.push(chip(o.card, { showTime, date: key, done: o.done })));
  if (rest.length > max) out.push(h('span', { class: 'cell-more' }, `+${rest.length - max} more`));
  return out;
}
/** One row, in the same place in every view: the add buttons on the left, that view's tools on the right. */
function actionRow(buttons, tools = []) {
  return h('div', { class: 'action-row' }, h('div', { class: 'action-tools' }, tools.filter(Boolean)), addExpander(buttons));
}
/** One "+ Add". Hover it (or tab to it) and the kinds slide out beside it, one after another. It stays open while
 *  you fill in the little form you opened from it. */
function addExpander(buttons) {
  const items = h('div', { class: 'ax-items' }, buttons.map((b, i) => { b.style.setProperty('--i', buttons.length - 1 - i); return b; }));
  const el = h('div', { class: 'add-expander', role: 'group', 'aria-label': 'Add to your schedule' },
    items, h('button', { class: 'ax-btn', type: 'button', 'aria-label': 'Add', onclick: () => el.classList.toggle('pinned') }, icon('plus'), h('span', {}, 'Add')));
  const holdWhilePopover = () => {
    el.classList.add('pinned');
    const t = setInterval(() => { if (!document.querySelector('.popover')) { clearInterval(t); if (!el.matches(':hover')) el.classList.remove('pinned'); } }, 250);
  };
  items.addEventListener('click', () => setTimeout(holdWhilePopover, 0));
  // Not enough room beside the tools for the row of kinds? Open them as a list under Add instead, so nothing
  // squeezes, wraps onto a new line or jumps while you aim for it.
  const fit = () => {
    const row = el.parentElement, tools = row?.querySelector('.action-tools');
    const need = [...items.children].reduce((w, c) => w + c.scrollWidth + 6, 0);
    const room = row ? row.clientWidth - (tools?.offsetWidth || 0) - el.querySelector('.ax-btn').offsetWidth - 40 : 0;
    el.classList.toggle('drop', need > room);
  };
  el.addEventListener('pointerenter', fit);
  el.addEventListener('focusin', fit);
  el.querySelector('.ax-btn').addEventListener('pointerdown', fit);
  el.addEventListener('mouseleave', () => { if (!document.querySelector('.popover')) el.classList.remove('pinned'); });
  return el;
}
const toolBtn = (ic, label, onclick, title = '') => h('button', { class: 'day-tool', type: 'button', title: title || label, onclick }, icon(ic), h('span', {}, label));
const sendTool = key => toolBtn('calendar', 'Send to calendar', e => openSendToCalendar(e.currentTarget, key), 'Put this schedule in Google or Apple Calendar');
/** The Daily view's tools: what you'd reach for about the day, then the Focus switch. */
function dayTools(key) {
  return [
    toolBtn('clock', 'Push back', e => openPushBack(e.currentTarget, key), 'Running late? Move the rest of the day later (or earlier)'),
    toolBtn('twinkle', 'Daily reminder', () => document.querySelector('.day-notes')?._add?.(), 'A line on top of every day: a quote, an intention, something to remember'),
    sendTool(key),
  ];
}
/** The same one-word add buttons in Daily and Weekly. */
function standardAdds(date, slot = null) {
  return [
    h('button', { class: 'add-btn add-routine', type: 'button', onclick: e => openItemForm(e.currentTarget, { type: 'task', date, slot, routine: true, title: 'New routine' }) }, h('span', { class: 'add-btn-ic' }, icon('repeat')), 'Routine'),
    ...['task', 'meeting', 'appointment', 'work', 'event'].map(t => addBtn(t, e => openItemForm(e.currentTarget, { type: t, date, slot }))),
  ];
}
const addBtn = (type, onClick) => h('button', { class: `add-btn add-${type}`, type: 'button', onclick: onClick }, h('span', { class: 'add-btn-ic' }, icon(ITEM_TYPES[type].icon)), ITEM_TYPES[type].label);
/** Touch screens: one row with the period's plan (as a sheet, where there's no room beside the calendar) and one
 *  "+ Add" that offers the same choices as the desktop's row of add buttons. */
function touchActions(adds, { planLabel, planCount = 0, openPlan = null } = {}) {
  const addBtnEl = h('button', { class: 'btn sm primary m-add-btn', type: 'button', onclick: () => {
    popover(addBtnEl, h('div', { class: 'add-menu' }, adds), { className: 'add-menu-pop' });
  } }, icon('plus'), 'Add');
  return h('div', { class: 'm-day-actions' },
    openPlan ? h('button', { class: 'chip m-plan-btn', type: 'button', onclick: openPlan }, icon('checklist'), planLabel, planCount ? h('small', {}, planCount) : null) : null,
    addBtnEl);
}
/** Redraw a sheet after a change, keeping the cursor in the field you were typing in. */
function repaintKeepingFocus(holder, paint) {
  if (!holder.isConnected) return;
  const a = document.activeElement, keep = holder.contains(a) ? a?.dataset?.keep : null;
  if (holder.contains(a) && !keep) return; // typing somewhere without a key: leave it alone
  const val = keep ? a.value : '';
  paint();
  if (keep) { const f = holder.querySelector(`[data-keep="${keep}"]`); if (f) { f.value = val; f.focus(); } }
}
function planSheet(title, make) {
  const holder = h('div', { class: 'plan-sheet' });
  const paint = () => holder.replaceChildren(make());
  paint();
  const off = store.on(() => repaintKeepingFocus(holder, paint));
  modal({ title, body: holder, className: 'sheet-modal', onClose: () => off() });
}
/** Phones: the week as a calm list of days, like a calendar app's list view. Tap + to add to a day, tap an item
 *  to open it, hold and drag an item onto another day to move it. The week's plan opens as a sheet. */
function renderWeekPhone() {
  const ws = parseKey(anchor());
  const days = [...Array(7)].map((_, i) => addDays(ws, i));
  const label = days[0].getMonth() === days[6].getMonth() ? `${fmtShortDate(days[0])} – ${days[6].getDate()}` : `${fmtShortDate(days[0])} – ${fmtShortDate(days[6])}`;
  const today = todayKey();
  const head = navControl(label, n => dateKey(addDays(ws, 7 * n)), { sub: '' });
  const wk = weekPlanKey(ws), planN = periodCards('weekplan').filter(c => !c.meta.done).length;
  const actions = h('div', { class: 'm-day-actions' },
    anchor() !== today ? h('button', { class: 'chip m-today-btn', type: 'button', onclick: () => { zoom = null; setAnchor(today); } }, 'Today') : null,
    h('button', { class: 'chip m-plan-btn', type: 'button', onclick: () => {
      const holder = h('div', { class: 'plan-sheet' });
      const paint = () => holder.replaceChildren(periodPlanPanel('weekplan', wk, 'This week’s plan', `Week of ${fmtShortDate(parseKey(wk))}`, { scheduleOn: dateKey(ws) < today ? today : dateKey(ws) }));
      paint();
      const off = store.on(() => repaintKeepingFocus(holder, paint));
      modal({ title: 'Weekly plan', body: holder, className: 'sheet-modal', onClose: () => off() });
    } }, icon('checklist'), 'Weekly plan', planN ? h('small', {}, planN) : null));
  const list = h('div', { class: 'agenda' }, days.map(d => {
    const k = dateKey(d);
    const occ = occurrencesOn(k).filter(o => fitsView(o, 'week'));
    return h('section', { class: `ag-day ${k === today ? 'today' : ''}`, dataset: { drop: 'timely-month', accept: 'card', date: k }, 'data-list': '' },
      h('div', { class: 'ag-head' },
        h('span', { class: 'ag-name' }, k === today ? 'Today' : DAY_NAMES[d.getDay()]),
        h('span', { class: 'ag-date' }, `${MONTH_NAMES[d.getMonth()].slice(0, 3)} ${d.getDate()}`),
        h('span', { class: 'head-spacer' }),
        h('button', { class: 'icon-btn sm ag-add', type: 'button', 'aria-label': `Add to ${DAY_NAMES[d.getDay()]}`, onclick: e => openItemForm(e.currentTarget, { type: 'task', date: k, pickDate: false }) }, icon('plus'))),
      occ.length ? h('div', { class: 'ag-items' }, occ.map(o => chip(o.card, { showTime: true, date: k, done: o.done })))
        : h('p', { class: 'ag-empty' }, 'Nothing planned'));
  }));
  body.replaceChildren(h('div', { class: 'week-phone' }, head, actions, list));
}

function renderWeek() {
  if (listMode()) return renderWeekPhone();
  const ws = parseKey(anchor());
  const days = [...Array(7)].map((_, i) => addDays(ws, i));
  const label = days[0].getMonth() === days[6].getMonth() ? `${fmtShortDate(days[0])} – ${days[6].getDate()}` : `${fmtShortDate(days[0])} – ${fmtShortDate(days[6])}`;
  const today = todayKey();
  const curSlot = nowSlot();
  const byDay = Object.fromEntries(days.map(d => [dateKey(d), occurrencesOn(dateKey(d)).filter(o => fitsView(o, 'week'))]));
  const head = navControl(label, n => dateKey(addDays(ws, 7 * n)), { sub: 'Click a day or a part of it to see the times. Drag a plan item onto a free slot.' });
  const wk = weekPlanKey(ws);
  const layout = dayLayout();
  markTouch(layout);
  const makePlan = () => { const holder = h('div', { class: 'plan-holder' }); const paint = () => holder.replaceChildren(sidePlan(today, { onChange: paint, side: 'weekSide', first: 'week' })); paint(); return holder; };
  if (layout !== 'desktop') head.append(touchActions(standardAdds(today), layout === 'compact'
    ? { planLabel: 'Weekly plan', planCount: periodCards('weekplan').filter(c => !c.meta.done).length, openPlan: () => planSheet('Weekly plan', () => periodPlanPanel('weekplan', wk, 'This week’s plan', `Week of ${fmtShortDate(parseKey(wk))}`, { scheduleOn: dateKey(ws) < today ? today : dateKey(ws) })) } : {}));
  const host = h('div', { class: 'zoom-host week-main' }, head, glanceGrid(days, byDay));
  body.replaceChildren(...[
    layout === 'desktop' ? actionRow(standardAdds(today), [sendTool(anchor())]) : null,
    h('div', { class: 'period-layout' }, host, layout === 'compact' ? null : makePlan())].filter(Boolean));
  if (zoom?.view === 'week') host.append(zoomPanel());
}
// ---------- Week at a glance: each day a column; Any time on top, then the parts of the day ----------
const DAY_A = 8 * 60, DAY_B = 21 * 60, FREE_MIN = 60;
/** Free windows of an hour or more between 8am and 9pm, around what's already timed. */
function freeWindows(timed) {
  const spans = timed.map(o => [o.card.meta.start, o.card.meta.start + (o.card.meta.dur || 60)]).sort((a, b) => a[0] - b[0]);
  const out = [];
  let t = DAY_A;
  for (const [a, b] of spans) { if (a - t >= FREE_MIN) out.push([t, Math.min(a, DAY_B)]); t = Math.max(t, b); if (t >= DAY_B) break; }
  if (DAY_B - t >= FREE_MIN) out.push([t, DAY_B]);
  return out.filter(([a, b]) => b - a >= FREE_MIN);
}
const partOf = c => (c.meta.start != null ? slotOfMinutes(c.meta.start) : c.meta.slot || null);
const hrs = m => (m >= 60 ? `${Math.round(m / 30) / 2}h`.replace('.5h', '½h') : `${m}m`);
/** One calm row per thing: its title, in its category's colour. Times live in the zoomed-in view. */
function glanceChip(o, k) {
  const c = o.card;
  const el = h('div', { class: `wk-chip wg-chip ${catClass(c)} it-${itemTypeOf(c)} ${o.done ? 'is-done' : ''} ${c.meta.start != null ? 'timed' : ''}`, dataset: { drag: 'card', id: c.id }, tabindex: 0,
    title: `${c.meta.start != null ? `${fmtMinutes(c.meta.start)}–${fmtMinutes(c.meta.start + (c.meta.dur || 60))} ` : ''}${c.title}` },
    starred(c) ? icon('star', 'wk-star') : null, h('span', { class: 'wk-title' }, c.title));
  if (isRoutine(c)) el.dataset.on = k;
  el.addEventListener('click', e => { e.stopPropagation(); openEventEditor(c.id, { on: k }); });
  el.addEventListener('keydown', e => { if (e.key === 'Enter') { e.stopPropagation(); openEventEditor(c.id, { on: k }); } });
  return paintCat(el, c);
}
function glanceGrid(days, byDay) {
  const today = todayKey(), nowM = new Date().getHours() * 60 + new Date().getMinutes(), curSlot = nowSlot();
  const showsToday = days.some(d => dateKey(d) === today);
  const grid = h('div', { class: 'wk2' });
  // Row labels once, on the left, so every day lines up: Any time, then the five parts of the day.
  grid.append(h('div', { class: 'wk2-corner' }));
  for (const d of days) {
    const k = dateKey(d), past = k < today, isToday = k === today;
    grid.append(h('button', { class: `wk2-head ${isToday ? 'today' : ''} ${past ? 'past' : ''}`, type: 'button', disabled: past, title: past ? '' : `See all of ${DAY_NAMES[d.getDay()]}, with times`, onclick: e => openZoom('week', k, null, e.currentTarget) },
      h('span', { class: 'wk2-name' }, isToday ? 'Today' : DAY_NAMES[d.getDay()].slice(0, 3)), h('strong', {}, d.getDate()), h('span', { class: 'wk2-hol' }, holidayTag(k) || '')));
  }
  // What a busy cell shows first: starred things, then fixed times with other people (meetings, appointments),
  // then tasks. Routines fold into one quiet chip, and the rest wait behind "+N more".
  const rank = o => (starred(o.card) ? 0 : ['meeting', 'appointment'].includes(itemTypeOf(o.card)) ? 1 : 2);
  const chipsFor = (items, k, max, more) => {
    const routines = items.filter(o => isRoutine(o.card));
    const rest = items.filter(o => !isRoutine(o.card)).sort((a, b) => rank(a) - rank(b) || (a.card.meta.start ?? 9999) - (b.card.meta.start ?? 9999));
    const room = max - (routines.length ? 1 : 0);
    const shown = rest.length > room ? rest.slice(0, Math.max(1, room - 1)) : rest;
    const hidden = rest.length - shown.length;
    return [...shown.map(o => glanceChip(o, k)),
      routines.length ? h('button', { class: 'wk2-routines', type: 'button', title: routines.map(o => o.card.title).join(', '), onclick: e => { e.stopPropagation(); more(); } }, icon('repeat'), routines.length === 1 ? routines[0].card.title : `${routines.length} routines`) : null,
      hidden ? h('button', { class: 'wk-more', type: 'button', onclick: e => { e.stopPropagation(); more(); } }, `+${hidden} more`) : null];
  };
  grid.append(h('div', { class: 'wk2-label any' }, 'Any time'));
  for (const d of days) {
    const k = dateKey(d), past = k < today;
    const loose = byDay[k].filter(o => partOf(o.card) === null);
    const cell = h('div', { class: `week-cell week-allday wk2-cell any ${k === today ? 'today' : ''} ${past ? 'past' : ''}`, dataset: { drop: 'timely-cell', accept: 'card', date: k, slot: '' }, 'data-list': '', title: past ? '' : 'Any time · click to add' },
      spanBars(loose, k), ...chipsFor(loose.filter(o => !o.card.meta.endDate), k, 2, () => openZoom('week', k, null, cell)).map(el => (el?.classList?.contains('wk-chip') ? (el.classList.add('pill'), el) : el)));
    if (!past) cell.addEventListener('click', e => { if (!e.target.closest('.wk-chip, .span-bar, button')) openItemForm(cell, { type: 'event', date: k, slot: null, allDay: true }); });
    grid.append(cell);
  }
  const nightUsed = days.some(d => byDay[dateKey(d)].some(o => partOf(o.card) === 'night'));
  for (const slot of SLOTS) {
    if (slot === 'night' && !nightUsed && !(showsToday && curSlot === 'night')) continue;
    const [h0, h1] = SLOT_HOURS[slot];
    const nowRow = showsToday && slot === curSlot;
    grid.append(h('div', { class: `wk2-label ${nowRow ? 'now' : ''}` }, SLOT_LABELS[slot], nowRow ? h('span', { class: 'wk2-now-tag' }, 'Now') : null));
    for (const d of days) {
      const k = dateKey(d), past = k < today, isToday = k === today;
      const items = byDay[k].filter(o => partOf(o.card) === slot).sort((a, b) => (a.card.meta.start ?? 9999) - (b.card.meta.start ?? 9999));
      // Free time in this part: its hours, less what's timed in it and what's waiting in it (30 minutes each,
      // or their own length), and less what has already gone by today.
      let from = h0 * 60, to = Math.min(h1, 24) * 60;
      if (isToday) from = Math.max(from, Math.ceil(nowM / 15) * 15);
      let free = Math.max(0, to - from);
      for (const o of items) {
        const m = o.card.meta;
        if (m.start != null) free -= Math.max(0, Math.min(to, m.start + (m.dur || 60)) - Math.max(from, m.start));
        else free -= m.dur || 30;
      }
      free = Math.max(0, Math.round(free / 30) * 30);
      const firstGap = (() => {
        let t = from;
        for (const o of items.filter(o => o.card.meta.start != null)) { if (o.card.meta.start - t >= 30) return t; t = Math.max(t, o.card.meta.start + (o.card.meta.dur || 60)); }
        return to - t >= 30 ? t : null;
      })();
      const isNow = isToday && slot === curSlot;
      const cell = h('div', { class: `week-cell wk2-cell ${isToday ? 'today' : ''} ${isNow ? 'now' : ''} ${past ? 'past' : ''} ${items.length ? 'has-items' : ''}`, dataset: { drop: 'timely-cell', accept: 'card', date: k, slot }, 'data-list': '',
        title: past ? '' : `${DAY_NAMES[d.getDay()]} ${SLOT_LABELS[slot].toLowerCase()} · click to see the times` },
        ...chipsFor(items, k, 3, () => openZoom('week', k, slot, cell)),
        !past && !items.length && free >= 60 && firstGap != null ? h('button', { class: 'wk2-free', type: 'button', title: `Add something at ${fmtMinutes(firstGap)}, or drop a plan item here`,
          dataset: { drop: 'timely-free', accept: 'card', date: k, start: firstGap },
          onclick: e => { e.stopPropagation(); openItemForm(e.currentTarget, { type: 'task', date: k, start: firstGap }); } }, h('span', {}, 'Free'), h('small', {}, hrs(free))) : null);
      if (!past) cell.addEventListener('click', e => { if (!e.target.closest('.wk-chip, button')) openZoom('week', k, slot, cell); });
      grid.append(cell);
    }
  }
  return grid;
}
registerDrop('timely-free', {
  accepts: ({ data }) => data.date >= todayKey(),
  drop: ({ id, data, el }) => placeSched(id, { date: data.date, start: +data.start, slot: slotOfMinutes(+data.start) }, `Scheduled for ${fmtMinutes(+data.start)}`, el),
});

export const weekPlanKey = d => dateKey(startOfWeek(d instanceof Date ? d : parseKey(d)));
export const monthPlanKey = d => { const x = d instanceof Date ? d : parseKey(d); return `${x.getFullYear()}-${pad(x.getMonth() + 1)}`; };

// ---------- Monthly ----------
function renderMonth() {
  const a = parseKey(anchor());
  const first = new Date(a.getFullYear(), a.getMonth(), 1);
  const gridStart = startOfWeek(first);
  const today = todayKey();
  const grid = h('div', { class: 'month-grid' });
  for (const n of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']) grid.append(h('div', { class: 'month-dow' }, n));
  const weeks = Math.ceil(((first.getDay() + 6) % 7 + new Date(a.getFullYear(), a.getMonth() + 1, 0).getDate()) / 7);
  grid.style.setProperty('--weeks', weeks);
  for (let i = 0; i < weeks * 7; i++) {
    const d = addDays(gridStart, i);
    const k = dateKey(d);
    const occ = k >= today ? occurrencesOn(k).filter(o => fitsView(o, 'month')) : [];
    const inMonth = d.getMonth() === a.getMonth();
    const cell = h('div', {
      class: `month-cell ${inMonth ? '' : 'out'} ${k < today ? 'past' : ''} ${k === today ? 'today' : ''} ${occ.length ? 'has-items' : ''}`, role: 'button', tabindex: 0,
      title: k < today ? '' : (cellTitle(occ) || `${DAY_NAMES[d.getDay()]}, ${fmtShortDate(d)} · click to zoom in`),
      dataset: { drop: 'timely-month', accept: 'card', date: k },
    }, h('span', { class: 'month-num' }, d.getDate()),
    holidayTag(k),
    spanBars(occ, k),
    monthLines(occ.filter(o => !o.card.meta.endDate)));
    if (k >= today) {
      cell.append(h('button', { class: 'cell-add icon-btn xs', 'aria-label': `Add to ${DAY_NAMES[d.getDay()]}, ${fmtShortDate(d)}`, title: 'Add something to this day', onclick: e => { e.stopPropagation(); openItemForm(e.currentTarget, { type: 'task', date: k }); } }, icon('plus')));
      cell.addEventListener('click', e => { if (!e.target.closest('button')) openZoom('month', k, null, cell); });
      cell.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target === cell) openZoom('month', k, null, cell); });
    }
    grid.append(cell);
  }
  const label = `${MONTH_NAMES[a.getMonth()]} ${a.getFullYear()}`;
  const head = navControl(label, n => { const m = addMonths(a, n); return dateKey(m < new Date() && n < 0 ? new Date() : m); }, { sub: 'Monthly routines only. Click a day to see everything.' });
  const host = h('div', { class: 'zoom-host month-main' }, head, grid);
  const first0 = dateKey(a < parseKey(today) ? parseKey(today) : a);
  const adds = () => [
    h('button', { class: 'add-btn add-routine', type: 'button', title: 'Something you do every month: on the 1st, the last day, or the same date', onclick: e => openItemForm(e.currentTarget, { type: 'task', date: first0, routine: true, title: 'New monthly routine', repeat: 'monthStart' }) }, h('span', { class: 'add-btn-ic' }, icon('repeat')), 'Routine'),
    addBtn('appointment', e => openItemForm(e.currentTarget, { type: 'appointment', date: first0 })),
    addBtn('trip', e => openSpanForm(e.currentTarget, 'trip', first0)),
    addBtn('meeting', e => openItemForm(e.currentTarget, { type: 'meeting', date: first0 })),
    addBtn('conference', e => openSpanForm(e.currentTarget, 'conference', first0)),
    h('button', { class: 'add-btn add-task', type: 'button', onclick: e => openItemForm(e.currentTarget, { type: 'event', date: first0 }) }, h('span', { class: 'add-btn-ic' }, icon(ITEM_TYPES.event.icon)), ITEM_TYPES.event.label),
  ];
  const layout = dayLayout();
  markTouch(layout);
  const mk = monthPlanKey(a);
  const makePlan = () => { const holder = h('div', { class: 'plan-holder' }); const paint = () => holder.replaceChildren(sidePlan(todayKey(), { onChange: paint, side: 'monthSide', first: 'month' })); paint(); return holder; };
  if (layout !== 'desktop') (listMode() ? head.after.bind(head) : head.append.bind(head))(touchActions(adds(), layout === 'compact'
    ? { planLabel: 'Monthly plan', planCount: periodCards('monthplan').filter(c => !c.meta.done).length, openPlan: () => planSheet('Monthly plan', () => periodPlanPanel('monthplan', mk, `${MONTH_NAMES[a.getMonth()]} plan`, 'Goals and to-dos for the month', { scheduleOn: first0 })) } : {}));
  body.replaceChildren(...[
    layout === 'desktop' ? actionRow(adds(), [sendTool(anchor())]) : null,
    h('div', { class: 'period-layout' }, host, layout === 'compact' ? null : makePlan())].filter(Boolean));
  if (layout !== 'desktop' && !listMode()) requestAnimationFrame(() => fitBottom(grid, 360));
  if (zoom?.view === 'month') host.append(zoomPanel());
}

// ---------- Zoom: open a period of a weekday, or a whole day of the month, right in place ----------
function openZoom(v, date, slot, fromEl) {
  if (date < todayKey()) return;
  const host = fromEl?.closest('.zoom-host');
  let origin = '50% 50%';
  if (host && fromEl) {
    const hr = host.getBoundingClientRect(), cr = fromEl.getBoundingClientRect();
    origin = `${cr.left - hr.left + cr.width / 2}px ${cr.top - hr.top + cr.height / 2}px`;
  }
  zoom = { view: v, date, slot, anim: true, origin };
  render();
}
function closeZoom() {
  const panel = body.querySelector('.zoom-panel');
  if (!panel) { zoom = null; return render(); }
  panel.classList.add('closing');
  setTimeout(() => { zoom = null; render(); }, 180);
}
document.addEventListener('keydown', e => { if (e.key === 'Escape' && zoom && !document.querySelector('.modal-backdrop, .popover') && root?.isConnected) closeZoom(); });
function zoomHours() {
  if (zoom.view === 'month' || !zoom.slot) return [...Array(18)].map((_, i) => i + 6); // 6am–11pm
  const [a, b] = SLOT_HOURS[zoom.slot];
  return [...Array(b - a)].map((_, i) => (a + i) % 24);
}
function zoomPanel() {
  const { date, slot, view: v } = zoom;
  const all = occurrencesOn(date);
  const whole = v === 'month' || !slot; // a month day, or a weekday opened from its name
  const inScope = o => (whole ? true : slotOf(o.card) === slot);
  const occ = all.filter(inScope);
  const hours = zoomHours();
  const untimed = occ.filter(o => o.card.meta.start == null);
  const timed = occ.filter(o => o.card.meta.start != null);
  const outside = whole ? timed.filter(o => !hours.includes(Math.floor(o.card.meta.start / 60))) : [];
  const nowM = new Date().getHours() * 60 + new Date().getMinutes();
  const isToday = date === todayKey();
  const addRowFor = (meta, placeholder) => {
    const input = h('input', { class: 'zoom-input', placeholder, 'aria-label': placeholder, 'data-keep': `zoom-${date}-${meta.start ?? 'any'}` });
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter' && input.value.trim()) {
        store.createCard({ type: 'event', tool: 'timely', title: input.value.trim(), meta: { date, itemType: 'task', ...meta } });
        input.value = '';
      }
      if (e.key === 'Escape') { e.stopPropagation(); input.blur(); }
    });
    return withMic(input, { label: 'Dictate it' });
  };
  const hourRow = hr => {
    const items = timed.filter(o => Math.floor(o.card.meta.start / 60) % 24 === hr);
    const past = isToday && (hr + 1) * 60 <= nowM && hr >= 5;
    const current = isToday && Math.floor(nowM / 60) === hr;
    const row = h('div', { class: `zoom-hour ${past ? 'past' : ''} ${current ? 'current' : ''}`, dataset: { drop: 'timely-hour', accept: 'card', date, start: hr * 60 } },
      h('span', { class: 'zh-time' }, hourLabel(hr)),
      h('div', { class: 'zh-items' }, items.map(o => chip(o.card, { showTime: true, date, done: o.done }))),
      h('button', { class: 'zh-add', type: 'button', 'aria-label': `Add at ${hourLabel(hr)}`, onclick: e => {
        e.stopPropagation();
        const slotEl = row.querySelector('.zh-items');
        if (slotEl.querySelector('.zoom-input')) return slotEl.querySelector('.zoom-input').focus();
        const field = addRowFor({ start: hr * 60, dur: 60, slot: null }, `What’s at ${hourLabel(hr)}?`);
        slotEl.append(field);
        field.querySelector('input').focus();
      } }, icon('plus'), h('span', {}, 'Add')));
    if (current) row.append(h('span', { class: 'zh-now', style: { top: `${((nowM % 60) / 60) * 100}%` } }));
    return row;
  };
  const title = v === 'month' ? dayName(date).replace('Today · ', 'Today, ') : `${dayName(date).replace('Today · ', 'Today, ')}`;
  const sub = whole ? `${occ.length ? `${occ.length} planned` : 'Nothing planned yet'}` : `${SLOT_LABELS[slot]} · ${hourLabel(SLOT_HOURS[slot][0])}–${hourLabel(SLOT_HOURS[slot][1])}`;
  const panel = h('section', { class: `zoom-panel ${zoom.anim ? 'opening' : ''}`, style: { transformOrigin: zoom.origin }, role: 'dialog', 'aria-label': `${title}, ${sub}` },
    h('header', { class: 'zoom-head' },
      h('button', { class: 'zoom-back', type: 'button', onclick: closeZoom }, icon('chevL'), v === 'month' ? 'Month' : 'Week'),
      h('div', { class: 'zoom-title' }, h('strong', {}, title), h('span', {}, sub)),
      v === 'week' ? h('div', { class: 'zoom-slots', role: 'tablist' }, SLOTS.map(sl => h('button', { class: `zs ${sl === slot ? 'on' : ''}`, role: 'tab', 'aria-selected': String(sl === slot), title: sl === slot ? '' : `Drop here to move it to ${SLOT_LABELS[sl].toLowerCase()}, or hold to open it`, dataset: { drop: 'timely-cell', accept: 'card', date, slot: sl }, 'data-spring-click': '', onclick: () => { zoom = { ...zoom, slot: sl, anim: false }; render(); } }, SLOT_LABELS[sl]))) : null,
      h('button', { class: 'icon-btn sm', 'aria-label': 'Close', onclick: closeZoom }, icon('x'))),
    h('div', { class: 'zoom-body' },
      h('div', { class: 'zoom-any', dataset: { drop: 'timely-cell', accept: 'card', date, slot: v === 'week' ? slot : '' } },
        h('span', { class: 'zh-time' }, v === 'week' && slot ? 'Any time' : 'All day'),
        h('div', { class: 'zh-items' }, untimed.map(o => chip(o.card, { date, done: o.done })), addRowFor(v === 'week' && slot ? { slot, start: null } : { start: null, slot: null }, v === 'week' && slot ? `Something for this ${SLOT_LABELS[slot].toLowerCase()}…` : 'Something for this day…'))),
      outside.length ? h('div', { class: 'zoom-any' }, h('span', { class: 'zh-time' }, 'Outside'), h('div', { class: 'zh-items' }, outside.map(o => chip(o.card, { showTime: true, date, done: o.done })))) : null,
      h('div', { class: 'zoom-hours' }, hours.map(hourRow))));
  if (zoom.anim) { zoom.anim = false; }
  requestAnimationFrame(() => panel.querySelector('.zoom-hour.current')?.scrollIntoView({ block: 'center' }));
  return panel;
}
registerDrop('timely-hour', {
  accepts: ({ data }) => data.date >= todayKey(),
  drop: ({ id, data }) => { const c = store.getCard(id); return placeSched(id, { date: data.date, start: +data.start, dur: isSched(c) && c.meta.dur ? c.meta.dur : 60, slot: null }, 'Rescheduled'); },
});

// ---------- Weekly and monthly plans (separate from Taskly; only Today's plan is Taskly's To do) ----------
// Daily, Weekly and Monthly plans: three lists of things to do, by how big they are. None is tied to one
// particular date: the Weekly plan is the same list whichever week you're looking at, and the same for the
// Monthly plan. An item stays in its plan until you give it a day (drag it onto one, or tap its clock).
const PLAN_BOARDS = new Set(['weekplan', 'monthplan']);
const isPlanItem = c => c.tool === 'timely' && PLAN_BOARDS.has(c.meta?.board);
const periodCards = (kind = 'weekplan') => store.cardsWhere(c => isPlanItem(c) && c.meta.board === kind).sort((a, b) => (!!a.meta.done - !!b.meta.done) || byOrder(a, b));
// Writing the week like on paper: "Wed morning run", "Thu dentist 2pm", "Sat all day hike". A line that names a day
// lands on that day of the week you're looking at (in its part of the day, at its time, or all day); a line without
// a day stays in the plan. Nothing is guessed beyond the words you typed.
const DAY_WORDS = { sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, weds: 3, wednesday: 3, thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6 };
export function parseWeekLine(text, weekStart) {
  let rest = ` ${text} `;
  let date = null, slot = null, allDay = false, start = null;
  const ws = weekStart instanceof Date ? weekStart : parseKey(weekStart);
  let m = /\s(today|tonight|tomorrow|sun(?:day)?|mon(?:day)?|tue(?:s|sday)?|wed(?:s|nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?)\b\.?/i.exec(rest);
  if (m) {
    const w = m[1].toLowerCase();
    if (w === 'today' || w === 'tonight') date = todayKey();
    else if (w === 'tomorrow') date = dateKey(addDays(new Date(), 1));
    else { const dow = DAY_WORDS[w]; const d = [...Array(7)].map((_, i) => addDays(ws, i)).find(x => x.getDay() === dow); date = d ? dateKey(d) : null; }
    if (w === 'tonight') slot = 'evening';
    rest = rest.replace(m[0], ' ');
  }
  if (!date) return null;
  if ((m = /\s(?:all[\s-]?day)\b/i.exec(rest))) { allDay = true; rest = rest.replace(m[0], ' '); }
  if ((m = /\s(?:in the\s+|at\s+)?(morning|noon|lunch(?:time)?|afternoon|evening|night)\b/i.exec(rest))) {
    const w = m[1].toLowerCase(); slot = w.startsWith('lunch') ? 'noon' : w; rest = rest.replace(m[0], ' ');
  }
  const t = extractWhen(rest.trim());
  if (t.when?.start != null) { start = t.when.start; rest = ` ${t.rest} `; slot = null; allDay = false; }
  const title = rest.replace(/\s{2,}/g, ' ').replace(/^[\s,.:-]+|[\s,.:-]+$/g, '');
  if (!title) return null;
  return { date, slot: allDay ? null : slot, start, title: title[0].toUpperCase() + title.slice(1) };
}

function periodPlanPanel(kind, key, heading, sub, { scheduleOn = null } = {}) {
  kind = kind === 'monthplan' ? 'monthplan' : 'weekplan';
  const v = kind === 'monthplan' ? 'month' : 'week';
  const week = v === 'week';
  const label = week ? 'Weekly plan' : 'Monthly plan';
  const list = periodCards(kind);
  const done = list.filter(c => c.meta.done).length;
  const add = planInput(v, week ? 'Add to this week, then Enter' : 'Add to this month, then Enter', `Add to your ${label.toLowerCase()}`, text => {
    const placed = week ? parseWeekLine(text, startOfWeek(parseKey(anchor()))) : null;
    if (placed && placed.date >= todayKey()) {
      const meta = { date: placed.date, itemType: 'task', ...(placed.start != null ? { start: placed.start, dur: 60 } : placed.slot ? { slot: placed.slot } : {}) };
      store.createCard({ type: 'event', tool: 'timely', title: placed.title, meta }, { log: true });
      toast(`${placed.title} → ${DAY_NAMES[parseKey(placed.date).getDay()].slice(0, 3)} · ${placed.start != null ? fmtMinutes(placed.start) : placed.slot ? SLOT_LABELS[placed.slot] : 'All day'}`);
    } else store.createCard({ type: 'task', tool: 'timely', title: text, meta: { board: kind, planKey: null, order: list.length, done: false } });
  }, `pp-${kind}`);
  const items = list.map(c => {
    const el = h('div', { class: `plan-item ${c.meta.done ? 'is-done' : ''}`, dataset: { drag: 'card', id: c.id } },
      h('button', { class: `plan-check ${c.meta.done ? 'on' : ''}`, 'aria-label': c.meta.done ? `Mark “${c.title}” not done` : `Complete “${c.title}”`, onclick: e => {
        e.stopPropagation();
        const btn = e.currentTarget, was = !!c.meta.done;
        btn.classList.toggle('on', !was); el.classList.toggle('is-done', !was);
        if (!was) celebrate(btn);
        setTimeout(() => store.updateCard(c.id, { meta: { done: !was } }, { log: !was, logLabel: 'Completed' }), was ? 0 : 450);
      } }, icon('check')),
      h('div', { class: 'plan-main' }, h('span', { class: 'plan-text' }, c.title), notesSnippet(c)),
      c.meta.done ? null : planRowActions(c, v));
    return cardChrome(el, c, () => openEditor(c.id, { title: 'Plan item' }), { compact: true });
  });
  const clearDone = done ? h('button', { class: 'chip xs pp-clear', type: 'button', title: 'Remove the ticked items (you can Undo)', onclick: () => {
    const gone = list.filter(c => c.meta.done).map(c => store.deleteCard(c.id, { silent: true })).filter(Boolean);
    store.notify({ reason: 'delete' });
    toast(`Cleared ${gone.length} done`, { action: 'Undo', onAction: () => gone.forEach(c => store.restoreCard(c)) });
  } }, `Clear ${done} done`) : null;
  const open = list.length - done;
  return h('aside', { class: `day-plan period-plan calm-plan plan-${kind} plan-c-${v}`, dataset: { drop: 'period-plan', accept: 'card', kind, key: '' }, 'data-list': '' },
    h('div', { class: 'day-plan-head' },
      h('h3', { title: PLAN_HELP[v] }, h('i', { class: 'plan-dot' }), label),
      h('span', { class: `pp-count ${open >= PLAN_LIMIT[v] ? 'full' : ''}`, title: `${done} done · holds up to ${PLAN_LIMIT[v]}` }, `${open} of ${PLAN_LIMIT[v]}`)),
    add,
    list.length ? planTip(v, 'Drag onto the calendar to give it a time. ↔ moves it or asks when.') : null,
    h('div', { class: 'day-plan-list' }, items),
    list.length ? null : h('p', { class: 'plan-empty' }, week ? 'Nothing this week yet.' : 'Nothing this month yet.'),
    clearDone ? h('div', { class: 'pp-foot' }, clearDone) : null);
}
const PLAN_STRIP = ['date', 'start', 'dur', 'slot', 'kind', 'recurrence', 'archivedAt', 'containerId', 'doneDates', 'itemType', 'columnId', 'completedAt', 'reviewUntil'];
registerDrop('period-plan', ({ id, index, data }) => {
  const c = store.getCard(id);
  if (!c) return false;
  const kind = data.kind === 'monthplan' ? 'monthplan' : 'weekplan';
  const v = kind === 'monthplan' ? 'month' : 'week';
  if (!(isPlanItem(c) && c.meta.board === kind) && planRoom(v) <= 0) { toast(fullMsg(v), { code: 'PLAN_FULL' }); return false; }
  const meta = { board: kind, planKey: null, order: index ?? periodCards(kind).length, done: false };
  if (c.tool === 'timely') {
    const m = { ...c.meta }; PLAN_STRIP.forEach(k => delete m[k]);
    store.updateCard(id, { type: 'task', meta: { ...m, ...meta } }, { replaceMeta: true, log: true, logLabel: 'Added to plan' });
  } else routeCard(id, { tool: 'timely', type: 'task', meta, log: 'Added to plan' });
  reorder(periodCards(kind).filter(x => !x.meta.done), id, index);
});

/** Small time editor for the monthly view. */
function openTimePopover(anchorEl, id) {
  const c = store.getCard(id);
  if (!c) return;
  const m = c.meta || {};
  const time = h('input', { class: 'field-input sm', type: 'time', value: m.start != null ? `${pad(Math.floor(m.start / 60))}:${pad(m.start % 60)}` : '', 'aria-label': 'Time' });
  const date = daySelect(m.date && m.date >= todayKey() ? m.date : todayKey());
  const durs = [5, 10, 15, 20, 30, 45, 60, 90, 120, 180];
  const dur = h('select', { class: 'field-input sm', 'aria-label': 'Length' }, durs.map(v => h('option', { value: v, selected: (m.dur || 60) === v }, v < 60 ? `${v} min` : `${v / 60} hr`)));
  const save = () => {
    const [hh, mm] = time.value.split(':').map(Number);
    const start = time.value ? hh * 60 + mm : null;
    store.updateCard(id, { meta: { start, dur: start != null ? +dur.value : m.dur, slot: start != null ? null : m.slot || null, ...(isRoutine(c) ? {} : { date: date.value || m.date }) } }, { log: true, logLabel: 'Rescheduled' });
    closePopovers();
  };
  popover(anchorEl, h('div', { class: 'time-pop' },
    h('strong', {}, c.title),
    h('div', { class: 'time-pop-row' }, field('Time', time), field('Length', dur)),
    isRoutine(c) ? h('p', { class: 'muted small' }, 'Changing a routine’s time changes it from today on.') : field('Date', date),
    h('div', { class: 'time-pop-actions' },
      h('button', { class: 'chip ghost', onclick: () => { closePopovers(); openEventEditor(id); } }, 'More details'),
      h('button', { class: 'btn sm primary', onclick: save }, 'Save'))));
  setTimeout(() => time.focus(), 40);
}

// ---------- New items and routines ----------
function timeFields(start = null) {
  const time = h('input', { class: 'field-input sm', type: 'time', value: start != null ? `${pad(Math.floor(start / 60))}:${pad(start % 60)}` : '', 'aria-label': 'Time' });
  const dur = h('select', { class: 'field-input sm', 'aria-label': 'Length' }, [5, 10, 15, 20, 30, 45, 60, 90, 120, 180].map(v => h('option', { value: v, selected: v === 60 }, v < 60 ? `${v} min` : `${v / 60} hr`)));
  const read = () => { const [hh, mm] = time.value.split(':').map(Number); return time.value ? hh * 60 + mm : null; };
  return { time, dur, read };
}
/** Trips and conferences cover several days. */
function openSpanForm(anchorEl, type, date = todayKey()) {
  const t = ITEM_TYPES[type];
  const title = h('input', { class: 'field-input sm', placeholder: type === 'trip' ? 'Lisbon' : 'Design Week 2026', 'aria-label': 'Name' });
  const from = daySelect(date);
  const to = daySelect(dateKey(addDays(parseKey(date), type === 'trip' ? 3 : 1)));
  const where = h('input', { class: 'field-input sm', placeholder: type === 'trip' ? 'Hotel, flight number… (optional)' : 'Venue, badge pickup… (optional)', 'aria-label': 'Details' });
  const save = () => {
    let a = from.value, b = to.value;
    if (b < a) [a, b] = [b, a];
    store.createCard({ type: 'event', tool: 'timely', title: title.value.trim() || t.label, description: where.value.trim(),
      meta: { date: a, endDate: b > a ? b : null, start: null, slot: null, itemType: type } });
    closePopovers();
    toast(`${t.label} added: ${fmtShortDate(parseKey(a))}${b > a ? ` – ${fmtShortDate(parseKey(b))}` : ''}`);
  };
  [title, where].forEach(x => x.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') save(); }));
  popover(anchorEl, h('div', { class: 'form-pop' },
    h('strong', { class: 'form-pop-title' }, h('span', { class: `add-btn-ic add-${type}` }, icon(t.icon)), `New ${t.label.toLowerCase()}`),
    field('Name', title),
    h('div', { class: 'time-pop-row' }, field('From', from), field('To', to)),
    field('Details', where),
    h('button', { class: 'btn sm primary', onclick: save }, `Add ${t.label.toLowerCase()}`)));
  setTimeout(() => title.focus(), 40);
}
/** A day picker that reads like a person would say it: “Tuesday, Oct 13”. Next 60 days, plus any date. */
function daySelect(value) {
  const t = parseKey(todayKey());
  const keys = [...Array(60)].map((_, i) => dateKey(addDays(t, i)));
  if (value && !keys.includes(value)) keys.push(value);
  const sel = h('select', { class: 'field-input sm day-select', 'aria-label': 'Day' },
    keys.map(k => h('option', { value: k, selected: k === value }, k === todayKey() ? `Today, ${fmtShortDate(parseKey(k))}` : dayName(k))),
    h('option', { value: '__pick' }, 'Another date…'));
  const picker = h('input', { type: 'date', class: 'day-select-native', min: todayKey(), tabindex: -1, 'aria-hidden': 'true' });
  let last = value;
  sel.addEventListener('change', () => {
    if (sel.value !== '__pick') { last = sel.value; return; }
    sel.value = last;
    try { picker.showPicker(); } catch { picker.focus(); }
  });
  picker.addEventListener('change', () => {
    if (!picker.value) return;
    if (![...sel.options].some(o => o.value === picker.value)) sel.insertBefore(h('option', { value: picker.value }, dayName(picker.value)), sel.lastChild);
    sel.value = last = picker.value;
  });
  const wrap = h('span', { class: 'day-select-wrap' }, sel, picker);
  Object.defineProperty(wrap, 'value', { get: () => sel.value });
  return wrap;
}
/** SD-T14 / SD-T17: a one-off Task, Meeting, Appointment or Work session, with an optional exact time. */
function openItemForm(anchorEl, { type = 'task', date = todayKey(), slot = null, start: startAt = null, pickDate = true, title: heading, routine = false, allDay = false, repeat = 'daily' } = {}) {
  const typeSel = h('select', { class: 'field-input sm', 'aria-label': 'Type' }, Object.entries(ITEM_TYPES).filter(([, t]) => !t.span).map(([v, t]) => h('option', { value: v, selected: v === type }, t.label)));
  const title = h('input', { class: 'field-input sm', placeholder: routine ? 'Morning stretch' : { task: 'Pick up the dry cleaning', meeting: 'Sync with Sam', appointment: 'Dentist', work: 'Budget draft' }[type], 'aria-label': 'Title' });
  const dateIn = daySelect(date);
  const dayText = h('span', {}, dayName(date));
  const dayHead = h('span', { class: 'form-pop-day' }, icon('calendar'), dayText, slot ? h('span', { class: 'muted' }, ` · ${SLOT_LABELS[slot]}`) : startAt != null ? h('span', { class: 'muted' }, ` · ${fmtMinutes(startAt)}`) : null);
  dateIn.querySelector('select').addEventListener('change', () => { if (dateIn.value !== '__pick') dayText.textContent = dayName(dateIn.value); });
  const { time, dur, read } = timeFields(startAt);
  // The part of the day follows the time you picked (3:30pm → Afternoon), so the two never disagree.
  const slotFor = mins => (mins == null ? null : slotOfMinutes(mins));
  const slotSel = h('select', { class: 'field-input sm', 'aria-label': 'Part of day' }, [h('option', { value: '', selected: allDay }, 'All day'), ...SLOTS.map(s => h('option', { value: s, selected: !allDay && s === (slot || slotFor(startAt) || 'morning') }, SLOT_LABELS[s]))]);
  const sync = () => { slotSel.disabled = !!time.value; dur.disabled = !time.value; };
  time.addEventListener('input', sync); sync();
  // Routines: how often, from the same choices as everywhere else.
  const recSel = routine ? h('select', { class: 'field-input sm', 'aria-label': 'Repeat' }, Object.entries(RECUR).filter(([v]) => v && v !== 'custom').map(([v, l]) => h('option', { value: v, selected: v === repeat }, l.replace(/ \(.*\)/, '')))) : null;
  if (routine) { time.value = '07:00'; sync(); }
  const save = () => {
    const start = read();
    // A start- or end-of-month routine begins on its first real day, so calendars show it from the right date.
    let on = dateIn.value || date;
    if (routine && (recSel.value === 'monthStart' || recSel.value === 'monthEnd')) { let d = parseKey(on); while (!recursOn({ recurrence: recSel.value, date: on }, dateKey(d))) d = addDays(d, 1); on = dateKey(d); }
    store.createCard({ type: 'event', tool: 'timely', title: title.value.trim() || (routine ? 'Routine' : ITEM_TYPES[typeSel.value].label),
      meta: { date: on, itemType: typeSel.value, start, dur: start != null ? +dur.value : undefined, slot: start != null ? null : (slotSel.value || null),
        ...(routine ? { recurrence: recSel.value, doneDates: [] } : {}) } });
    closePopovers();
    if (routine) toast(`Routine added. It repeats ${(RECUR[recSel.value] || recurLabel({ recurrence: recSel.value })).replace(/ \(.*\)/, '').toLowerCase().replace(/^start/, 'at the start').replace(/^end/, 'at the end')}.`);
  };
  title.addEventListener('keydown', e => { if (e.key === 'Enter') save(); });
  popover(anchorEl, h('div', { class: 'form-pop' },
    h('strong', {}, heading || `New ${ITEM_TYPES[type].label.toLowerCase()}`),
    dayHead,
    field('What', title), routine ? field('Repeats', recSel) : field('Type', typeSel),
    pickDate ? field(routine ? 'Starting' : 'Day', dateIn) : null,
    h('div', { class: 'time-pop-row' }, field('Time (optional)', time), field('Length', dur)),
    field('Otherwise, part of the day', slotSel),
    h('div', { class: 'form-pop-actions' },
      h('button', { class: 'btn sm ghost', type: 'button', onclick: () => closePopovers() }, 'Cancel'),
      h('button', { class: 'btn sm primary', onclick: save }, 'Add'))));
  setTimeout(() => title.focus(), 40);
}
// ---------- Reminders: a cork board of sticky notes (SD-T19/T20/T21) ----------
const STICKY = ['#fff3a3', '#ffd7c2', '#d6f0b8', '#c9e8fb', '#e7d6f7'];
let remDraft = { when: null, label: '' };
let justPinned = null, refocusPad = false;
function quickWhen(kind, hours) {
  const n = new Date();
  const at = (d, hh, mm = 0) => ({ date: dateKey(d), start: hh * 60 + mm });
  switch (kind) {
    case '1h': { const t = new Date(n.getTime() + 36e5); return { ...at(t, t.getHours(), Math.round(t.getMinutes() / 5) * 5 % 60), label: 'In 1 hour' }; }
    case 'tonight': return { ...at(n.getHours() >= 20 ? addDays(n, 1) : n, 20), label: n.getHours() >= 20 ? 'Tomorrow 8pm' : 'Tonight 8pm' };
    case 'morning': return { ...at(addDays(n, 1), 9), label: 'Tomorrow 9am' };
    case 'weekend': { const d = addDays(n, ((6 - n.getDay() + 7) % 7) || 7); return { ...at(d, 10), label: `Saturday 10am` }; }
    case 'slider': { const t = new Date(n.getTime() + hours * 36e5); return { ...at(t, t.getHours(), 0), label: hours < 24 ? `In ${hours} hour${hours === 1 ? '' : 's'}` : `In ${Math.round(hours / 24 * 10) / 10} days` }; }
    default: return null;
  }
}
function renderReminders() {
  const rem = store.cardsWhere(c => live(c) && c.meta.kind === 'reminder' && !c.meta.done);
  const nowMs = Date.now();
  const due = c => (c.meta.date ? parseKey(c.meta.date).getTime() + (c.meta.start ?? 23 * 60 + 59) * 60e3 : Infinity);
  rem.sort((a, b) => due(a) - due(b) || byOrder(a, b));
  // Lanes so the board reads at a glance: what's late, what's today, what's coming, what repeats.
  const t0 = parseKey(todayKey()).getTime(), DAY = 864e5;
  const laneOf = c => {
    if (isRoutine(c)) return 'routines';
    if (!c.meta.date) return 'someday';
    const d = due(c);
    if (d < nowMs) return 'overdue';
    if (d < t0 + DAY) return 'today';
    if (d < t0 + 2 * DAY) return 'tomorrow';
    if (d < t0 + 7 * DAY) return 'week';
    return 'later';
  };
  const LANES = [['overdue', 'Overdue'], ['today', 'Today'], ['tomorrow', 'Tomorrow'], ['week', 'This week'], ['later', 'Later'], ['someday', 'No date'], ['routines', 'Routines']];
  const lanes = Object.fromEntries(LANES.map(([k]) => [k, []]));
  rem.forEach(c => lanes[laneOf(c)].push(c));

  const prevScroll = body.querySelector('.cork')?.scrollTop || 0;
  const board = h('div', { class: 'cork', dataset: { drop: 'timely-reminders', accept: 'card' } }, composerSticky());
  for (const [k, label] of LANES) {
    if (!lanes[k].length) continue;
    board.append(h('section', { class: `lane lane-${k}` },
      h('h3', { class: 'lane-tag' }, label, h('span', { class: 'lane-n' }, lanes[k].length)),
      h('div', { class: 'lane-notes' }, lanes[k].map(c => stickyEl(c, k === 'overdue')))));
  }
  if (!rem.length) board.append(h('p', { class: 'cork-empty' }, 'Nothing pinned yet. Write one on the blank note, or drop any card here.'));
  const overdueN = lanes.overdue.length;
  const unsent = rem.filter(c => c.meta.date && !c.meta.sentToApple && !isRoutine(c));
  const head = h('div', { class: 'cal-head' }, h('div', { class: 'cal-title' }, h('h2', {}, 'Reminders'),
    h('span', { class: 'cal-sub' }, `${rem.length} open${overdueN ? ` · ${overdueN} overdue` : ''}`)),
    onApple() && unsent.length ? h('button', { class: 'chip ghost apple-send', type: 'button', title: 'Add these to Apple Reminders, with alerts, in one go', onclick: () => sendToReminders(unsent) }, icon('bell'), `Send ${unsent.length} to Apple Reminders`) : null);
  body.replaceChildren(h('div', { class: 'reminders' }, head, board));
  board.scrollTop = prevScroll;
  if (justPinned) {
    const el = board.querySelector(`.sticky[data-id="${justPinned}"]`);
    justPinned = null;
    if (el) {
      el.classList.add('pin-drop');
      el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      setTimeout(() => tick(), 260);
      setTimeout(() => el.classList.remove('pin-drop'), 900);
    }
  }
}

function stickyEl(c, overdue) {
  const m = c.meta;
  const when = isRoutine(c) ? `${recurLabel(m)}${m.start != null ? ` · ${fmtMinutes(m.start)}` : ''}`
    : m.date ? `${m.date === todayKey() ? 'Today' : fmtShortDate(parseKey(m.date))}${m.start != null ? ` · ${fmtMinutes(m.start)}` : ''}` : 'No date';
  const hsh = hashStr(c.id);
  const doneToday = isRoutine(c) && m.doneDates?.includes(todayKey());
  const el = h('div', {
    class: `sticky ${overdue ? 'overdue' : ''} ${doneToday ? 'is-done' : ''}`, dataset: { drag: 'card', id: c.id },
    style: { '--sticky': STICKY[hsh % STICKY.length], '--tilt': `${((hsh >> 3) % 5) - 2}deg` },
  },
  h('span', { class: 'sticky-pin', 'aria-hidden': 'true' }),
  h('span', { class: 'sticky-title' }, c.title),
  notesSnippet(c),
  h('span', { class: 'sticky-when' }, icon(isRoutine(c) ? 'repeat' : 'clock'), overdue ? `Overdue · ${when}` : when),
  h('div', { class: 'sticky-actions' },
    h('button', { class: 'sticky-btn', 'aria-label': 'Done', title: isRoutine(c) ? 'Done for today (the routine stays)' : 'Done', onclick: e => {
      e.stopPropagation();
      if (isRoutine(c)) return toggleRoutineDay(c.id, todayKey());
      tick(); el.classList.add('sticky-done-out');
      setTimeout(() => { store.updateCard(c.id, { meta: { done: true } }, { log: true, logLabel: 'Completed' }); runMaintenance(); }, 300);
    } }, icon('check'), 'Done'),
    h('button', { class: 'sticky-btn', 'aria-label': 'Send to Apple Reminders', title: 'Send to Apple Reminders', onclick: e => { e.stopPropagation(); sendToReminders(store.getCard(c.id)); } }, icon('bell'))));
  cardChrome(el, c, () => openEventEditor(c.id), { actions: quickActions(c) });
  return el;
}

/** The first note on the board is a blank pad: write, pick when (or say it), pin. */
function composerSticky() {
  const input = h('textarea', { class: 'pad-input', rows: 2, placeholder: 'Remind me to…', 'aria-label': 'New reminder', 'data-keep': 'rem-input' });
  const whenLabel = h('span', { class: 'pad-when' }, remDraft.when ? remDraft.when.label : 'No time');
  const dateIn = h('input', { class: 'pad-date', type: 'date', min: todayKey(), 'aria-label': 'Date' });
  const timeIn = h('input', { class: 'pad-date', type: 'time', 'aria-label': 'Time' });
  const custom = h('div', { class: 'pad-custom', hidden: true },
    h('label', { class: 'pad-field' }, h('span', {}, 'Day'), dateIn), h('label', { class: 'pad-field' }, h('span', {}, 'Time'), timeIn));
  const setWhen = w => { remDraft.when = w; whenLabel.textContent = w ? w.label : 'No time'; chips.querySelectorAll('.pad-chip').forEach(c => c.classList.toggle('on', c.dataset.k === w?.k)); };
  const syncCustom = () => {
    if (!dateIn.value) return;
    const [hh, mm] = (timeIn.value || '').split(':').map(Number);
    const start = timeIn.value ? hh * 60 + mm : null;
    setWhen({ date: dateIn.value, start, k: 'custom', label: `${dateIn.value === todayKey() ? 'Today' : fmtShortDate(parseKey(dateIn.value))}${start != null ? ` · ${fmtMinutes(start)}` : ''}` });
  };
  dateIn.addEventListener('change', syncCustom); timeIn.addEventListener('change', syncCustom);
  const toggleOff = k => remDraft.when?.k === k;
  const chips = h('div', { class: 'pad-chips' },
    [['1h', 'In 1 hour'], ['tonight', 'Tonight'], ['morning', 'Tomorrow 9am'], ['weekend', 'Saturday']].map(([k, l]) =>
      h('button', { class: `pad-chip ${remDraft.when?.k === k ? 'on' : ''}`, type: 'button', dataset: { k }, onclick: () => { custom.hidden = true; setWhen(toggleOff(k) ? null : { ...quickWhen(k), k }); } }, l)),
    h('button', { class: `pad-chip pad-chip-date ${remDraft.when?.k === 'custom' ? 'on' : ''}`, type: 'button', dataset: { k: 'custom' }, 'aria-expanded': 'false', onclick: e => {
      custom.hidden = !custom.hidden; e.currentTarget.setAttribute('aria-expanded', String(!custom.hidden));
      if (!custom.hidden) { dateIn.value ||= todayKey(); try { dateIn.showPicker(); } catch { dateIn.focus(); } }
    } }, icon('calendar'), 'Date & time'));
  const add = () => {
    const title = input.value.trim();
    if (!title) { pad.classList.remove('nudge'); void pad.offsetWidth; pad.classList.add('nudge'); input.focus(); return; }
    const w = remDraft.when;
    const card = store.createCard({ type: 'event', tool: 'timely', title, meta: { kind: 'reminder', date: w?.date || null, start: w?.start ?? null } }, { silent: true });
    input.value = ''; remDraft = { when: null };
    justPinned = card.id; refocusPad = true;
    pad.classList.add('pinning');
    setTimeout(() => store.notify({ reason: 'pin' }), 140);
  };
  input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); add(); } });
  // Voice: "call mom tomorrow at 9am" → the title and the time are pulled out for you.
  const heard = h('span', { class: 'pad-heard' });
  let session = null;
  const mic = h('button', { class: 'pad-mic', type: 'button', 'aria-label': 'Say the reminder', disabled: !canListen, title: canListen ? 'Say it, e.g. “call mom tomorrow at 9am”' : 'Voice input isn’t supported in this browser',
    onclick: () => {
      if (session) { session.stop(); return; }
      mic.classList.add('on'); heard.textContent = 'Listening…';
      session = listen({
        continuous: false,
        onInterim: t => { if (t) heard.textContent = t; },
        onFinal: t => {
          if (!t) return;
          const { when, rest } = extractWhen(t.replace(/^remind me (?:to |about )?/i, ''));
          input.value = rest ? rest.charAt(0).toUpperCase() + rest.slice(1) : t;
          if (when?.date) setWhen({ date: when.date, start: when.start ?? (when.slot ? { morning: 540, noon: 720, afternoon: 900, evening: 1140, night: 1260 }[when.slot] : null), label: `${when.date === todayKey() ? 'Today' : fmtShortDate(parseKey(when.date))}${when.start != null ? ` · ${fmtMinutes(when.start)}` : ''}`, k: 'voice' });
          heard.textContent = 'Got it. Press Pin or Enter.';
        },
        onError: msg => { heard.textContent = msg; },
        onEnd: () => { session = null; mic.classList.remove('on'); },
      });
    } }, icon('mic'));
  const pad = h('div', { class: 'sticky composer' },
    h('span', { class: 'sticky-pin', 'aria-hidden': 'true' }),
    h('span', { class: 'pad-label' }, 'New reminder'),
    input,
    h('span', { class: 'pad-sub' }, 'When?'),
    chips, custom,
    h('div', { class: 'pad-foot' }, icon('clock'), whenLabel, heard, h('span', { class: 'head-spacer' }), mic, h('button', { class: 'pad-pin', type: 'button', 'aria-label': 'Pin', onclick: add }, icon('pin'), 'Pin it')));
  if (refocusPad) { refocusPad = false; setTimeout(() => input.focus(), 30); }
  return pad;
}

function quickAdd(meta) {
  const card = store.createCard({ type: 'event', tool: 'timely', title: 'New item', meta: { itemType: 'task', ...meta } });
  setTimeout(() => {
    const t = body.querySelector(`[data-id="${card.id}"] .t-chip-title`);
    if (t) editInline(t, { onCommit: v => store.updateCard(card.id, { title: v }) });
  }, 60);
}

// ---------- Event editor: time, type, routine, export ----------
export function openEventEditor(id, { on = null } = {}) {
  const c = store.getCard(id);
  if (!c) return;
  let f = {};
  // Opened from one day of a routine: changes can go to that day only, or to every day.
  const dayChoice = isRoutine(c) && on && on >= todayKey();
  let scope = 'day';
  let prio = c.meta?.priority ?? null; // the Star button in the details; saved with everything else
  const isRem = c.meta?.kind === 'reminder';
  openEditor(id, {
    title: isRem ? 'Reminder' : isRoutine(c) ? 'Routine' : 'Scheduled item',
    extra: card => {
      const m = card.meta || {};
      // A routine's date is when the series starts; it isn't today's date, so it's labelled that way and can be in the past.
      f.date = h('input', { class: 'field-input', type: 'date', ...(m.recurrence ? {} : { min: todayKey() }), value: m.date || '' });
      f.end = h('input', { class: 'field-input', type: 'date', min: m.date || todayKey(), value: m.endDate || '', 'aria-label': 'Until' });
      f.time = h('input', { class: 'field-input', type: 'time', value: m.start != null ? `${pad(Math.floor(m.start / 60))}:${pad(m.start % 60)}` : '' });
      const durs = [...new Set([5, 10, 15, 20, 30, 45, 60, 90, 120, 180, m.dur || 60])].sort((a, b) => a - b);
      const durLabel = v => (v < 60 ? `${v} min` : v % 60 ? `${Math.floor(v / 60)} hr ${v % 60} min` : `${v / 60} hr`);
      f.dur = h('select', { class: 'field-input' }, durs.map(v => h('option', { value: v, selected: (m.dur || 60) === v }, durLabel(v))));
      f.slot = h('select', { class: 'field-input' }, h('option', { value: '' }, 'Any time'), SLOTS.map(s => h('option', { value: s, selected: m.slot === s }, SLOT_LABELS[s])));
      f.rec = h('select', { class: 'field-input' }, Object.entries(RECUR).map(([v, l]) => h('option', { value: v, selected: (m.recurrence || '') === v }, l)));
      f.custom = customRepeatFields(m.recurrence === 'custom' ? m.repeat : {}, m.date || todayKey());
      f.custom.el.hidden = f.rec.value !== 'custom';
      f.rec.addEventListener('change', () => { f.custom.el.hidden = f.rec.value !== 'custom'; });
      // Type: one tap to switch what it is. Spans (trips, conferences) need an end date, so they're offered only when it has one.
      let typeVal = m.itemType || 'task';
      // Every type is open to every item, whichever view it was made in. Trips and conferences add an end date.
      const typeOpts = Object.entries(ITEM_TYPES);
      f.type = isRem ? null : { get value() { return typeVal; } };
      const typeRow = isRem ? null : h('div', { class: 'type-pick', role: 'radiogroup', 'aria-label': 'Type' }, typeOpts.map(([v, t]) => {
        const b = h('button', { class: `type-opt it-${v} ${v === typeVal ? 'on' : ''}`, type: 'button', role: 'radio', 'aria-checked': String(v === typeVal),
          onclick: () => { typeVal = v; typeRow.querySelectorAll('.type-opt').forEach(x => { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-checked', String(on)); }); syncSpan(); } }, icon(t.icon), t.label);
        return b;
      }));
      // Category: a color for a part of life, so all your health things read as one at a glance.
      let catVal = cats().some(x => x.id === m.cat) ? m.cat : '';
      f.cat = { get value() { return catVal; } };
      const catRow = h('div', { class: 'cat-pick', role: 'radiogroup', 'aria-label': 'Category' });
      // Your most-used categories show first; the rest sit behind "More". "+ New" adds one right here,
      // with its color, and the dot on the chosen chip changes that category's color.
      let showAll = false, adding = false;
      const useCount = () => { const n = {}; store.cardsWhere(x => x.tool === 'timely' && x.meta?.cat).forEach(x => { n[x.meta.cat] = (n[x.meta.cat] || 0) + 1; }); return n; };
      const SHOW = 5;
      const paintCatRow = () => {
        const all = cats(), used = useCount();
        const ranked = all.map((k, i) => ({ k, i, n: used[k.id] || 0 })).sort((a2, b2) => b2.n - a2.n || a2.i - b2.i).map(x => x.k);
        const top = ranked.slice(0, SHOW);
        if (catVal && !top.some(k => k.id === catVal)) { const cur = all.find(k => k.id === catVal); if (cur) top.push(cur); }
        const list = showAll ? ranked : top;
        const chip = k => {
          const b = h('button', { class: `cat-opt ${k.id ? '' : 'cat-none'} ${k.id === catVal ? 'on' : ''}`, type: 'button', role: 'radio', 'aria-checked': String(k.id === catVal), title: k.id ? `${k.name} (click the dot to change its color)` : 'No category', style: k.id ? catVars(k.color) : {},
            onclick: e => {
              if (k.id && k.id === catVal && e.target.closest('i')) { recolor(k, b); return; }
              catVal = k.id; paintCatRow();
            } }, h('i'), h('span', {}, k.name));
          return b;
        };
        const kids = [chip({ id: '', name: 'None' }), ...list.map(chip)];
        if (ranked.length > list.length) kids.push(h('button', { class: 'cat-more-btn', type: 'button', onclick: () => { showAll = true; paintCatRow(); } }, `More (${ranked.length - list.length})`));
        else if (showAll && ranked.length > SHOW) kids.push(h('button', { class: 'cat-more-btn', type: 'button', onclick: () => { showAll = false; paintCatRow(); } }, 'Fewer'));
        if (adding) {
          let color = CAT_PALETTE.find(col => !all.some(x => x.color === col)) || CAT_PALETTE[all.length % CAT_PALETTE.length];
          const name = h('input', { class: 'field-input sm cat-new-name', placeholder: 'Name', maxlength: 18, 'aria-label': 'New category name' });
          const dots = h('div', { class: 'cat-new-colors' }, CAT_PALETTE.map(col => h('button', { class: `cat-sw ${col === color ? 'on' : ''}`, type: 'button', style: { background: col }, 'aria-label': `Color ${col}`,
            onclick: ev => { color = col; dots.querySelectorAll('.cat-sw').forEach(x => x.classList.toggle('on', x === ev.currentTarget)); } })));
          const save = () => { const nm = name.value.trim(); if (!nm) { name.focus(); return; } const id = `c${Date.now().toString(36)}`; saveCats([...cats(), { id, name: nm, color }]); catVal = id; adding = false; paintCatRow(); };
          name.addEventListener('keydown', ev => { ev.stopPropagation(); if (ev.key === 'Enter') { ev.preventDefault(); save(); } if (ev.key === 'Escape') { adding = false; paintCatRow(); } });
          kids.push(h('div', { class: 'cat-new-inline' }, name, dots, h('div', { class: 'cat-new-actions' },
            h('button', { class: 'btn ghost xs', type: 'button', onclick: () => { adding = false; paintCatRow(); } }, 'Cancel'),
            h('button', { class: 'btn primary xs', type: 'button', onclick: save }, 'Add'))));
          setTimeout(() => name.focus(), 0);
        } else kids.push(h('button', { class: 'cat-add-btn', type: 'button', onclick: () => { adding = true; paintCatRow(); } }, icon('plus'), 'New'));
        catRow.replaceChildren(...kids);
      };
      // Change a category's color straight from its chip.
      const recolor = (k, anchor) => {
        catRow.querySelectorAll('.cat-swatches').forEach(x => x.remove());
        anchor.after(h('div', { class: 'cat-swatches inline' }, CAT_PALETTE.map(col => h('button', { class: `cat-sw ${col === k.color ? 'on' : ''}`, type: 'button', style: { background: col }, 'aria-label': `Color ${col}`,
          onclick: () => { saveCats(cats().map(x => (x.id === k.id ? { ...x, color: col } : x))); paintCatRow(); } }))));
      };
      paintCatRow();
      const sync = () => { f.dur.disabled = !f.time.value; f.slot.disabled = !!f.time.value; };
      f.time.addEventListener('input', sync); sync();
      const repaintNames = () => {
            paintCatRow();
            typeRow?.querySelectorAll('.type-opt').forEach(b => { const k = [...b.classList].find(x => x.startsWith('it-'))?.slice(3); if (k && ITEM_TYPES[k]) b.lastChild.textContent = ITEM_TYPES[k].label; });
          };
      const dateLabel = m.recurrence ? 'Repeats from' : 'Date';
      const dateField = field(dateLabel, f.date), untilField = field('Until', f.end);
      // Trips and conferences run over days: they show an end date, and the first date reads "From".
      const syncSpan = () => {
        const span = !!(ITEM_TYPES[f.type ? f.type.value : m.itemType]?.span || f.end.value);
        untilField.hidden = !span;
        dateField.querySelector('.field-label').textContent = span ? 'From' : dateLabel;
      };
      setTimeout(syncSpan, 0);
      let scopeRow = null;
      if (dayChoice) {
        const dayLabel = on === todayKey() ? 'Just today' : `Just ${DAY_NAMES[parseKey(on).getDay()]}, ${fmtShortDate(parseKey(on))}`;
        const note = h('p', { class: 'muted small scope-note' });
        const paintScope = () => {
          scopeRow.querySelectorAll('button').forEach(b => { const onB = b.dataset.v === scope; b.classList.toggle('on', onB); b.setAttribute('aria-checked', String(onB)); });
          note.textContent = scope === 'day' ? 'Only this day changes. The routine carries on as before.' : 'Changes apply from today on. Days you already ticked stay ticked.';
          dateField.hidden = scope === 'day'; f.rec.closest('.mini-field').hidden = scope === 'day'; f.custom.el.hidden = scope === 'day' || f.rec.value !== 'custom';
        };
        scopeRow = h('div', { class: 'mini-field scope-pick' }, h('span', { class: 'field-label' }, 'Change'),
          h('div', { class: 'segmented sm', role: 'radiogroup', 'aria-label': 'Which days to change' },
            [['day', dayLabel], ['all', 'Every day it repeats']].map(([v, l]) => h('button', { type: 'button', role: 'radio', dataset: { v }, onclick: () => { scope = v; paintScope(); } }, l))), note);
        setTimeout(paintScope, 0);
      }
      return h('div', { class: 'ical' },
        scopeRow,
        h('div', { class: 'ical-row' }, dateField, untilField, field('Time', f.time), field('Length', f.dur)),
        typeRow ? h('div', { class: 'mini-field' }, h('span', { class: 'field-label' }, 'Type'), typeRow) : null,
        h('div', { class: 'mini-field' }, h('span', { class: 'field-label cat-label' }, 'Category',
          h('button', { class: 'linkish small', type: 'button', title: 'Rename types, and add, rename or recolor categories', onclick: e => openCatNames(e.currentTarget, repaintNames) }, 'Edit types and categories')), catRow),
        h('div', { class: 'ical-row' }, field('Part of day', f.slot), field('Repeat', f.rec)),
        f.custom.el,
        isRoutine(card) && !dayChoice ? h('p', { class: 'muted small' }, 'Changes apply from today on. Days you already ticked stay ticked.') : null,
        h('div', { class: 'ical-actions' },
          (() => {
            const b = h('button', { class: `chip star-chip ${prio === true ? 'on' : ''}`, type: 'button', 'aria-pressed': String(prio === true), onclick: () => {
              prio = prio === true ? (FIXED_TYPES.has(itemTypeOf(card)) ? false : null) : true;
              b.classList.toggle('on', prio === true); b.setAttribute('aria-pressed', String(prio === true));
              b.lastChild.textContent = prio === true ? 'Starred' : 'Star';
            } }, icon('star'), prio === true ? 'Starred' : 'Star');
            return b;
          })(),
          h('button', { class: 'chip', type: 'button', onclick: e => addToCalendar(e.currentTarget, id, { choose: true }) }, icon('calendar'), 'Add to calendar…'),
          // SD-T12: Send to Reminders only for reminders.
          isRem ? h('button', { class: 'chip', type: 'button', onclick: () => sendToReminders(store.getCard(id)) }, icon('bell'), 'Send to Reminders') : null));
    },
    onDelete: () => (dayChoice && scope === 'day' ? changeRoutineDay(id, on, null) : false),
    collect: (refs, card, patch) => {
      const [hh, mm] = (f.time.value || '').split(':').map(Number);
      const start = f.time.value ? hh * 60 + mm : null;
      if (dayChoice && scope === 'day') {
        const dayPatch = { start, dur: start != null ? +f.dur.value : card.meta.dur, slot: start != null ? null : f.slot.value || null,
          endDate: null, ...(f.type ? { itemType: f.type.value } : {}), cat: f.cat.value || null, priority: prio };
        const m0 = card.meta;
        const same = patch.title === card.title && patch.description === (card.description || '') && dayPatch.start === (m0.start ?? null)
          && dayPatch.dur === m0.dur && dayPatch.slot === (m0.slot || null) && (dayPatch.itemType ?? m0.itemType) === m0.itemType && dayPatch.cat === (m0.cat || null) && prio === (m0.priority ?? null);
        if (!same) changeRoutineDay(id, on, dayPatch, { title: patch.title, description: patch.description });
        return { handled: true };
      }
      return {
        meta: {
          ...card.meta, date: f.date.value || (card.meta.kind === 'reminder' ? null : card.meta.date),
          endDate: f.end.value && f.end.value > (f.date.value || card.meta.date) ? f.end.value : null,
          start, dur: start != null ? +f.dur.value : card.meta.dur, slot: start != null ? null : f.slot.value || null,
          recurrence: f.rec.value || null, repeat: f.rec.value === 'custom' ? f.custom.read() : null, ...(f.type ? { itemType: f.type.value } : {}), cat: f.cat.value || null, priority: prio,
        },
      };
    },
  });
}
const field = (label, input) => h('label', { class: 'mini-field' }, h('span', { class: 'field-label' }, label), input);

// ---------- .ics export ----------
const plainText = s => String(s || '').replace(/<\/(div|p|li)>/gi, '\n').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
const icsEsc = s => String(s || '').replace(/\\/g, '\\\\').replace(/\r\n?|\n/g, '\\n').replace(/[,;]/g, m => '\\' + m);
const RRULE = { daily: 'FREQ=DAILY', weekdays: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', weekly: 'FREQ=WEEKLY', monthly: 'FREQ=MONTHLY', monthStart: 'FREQ=MONTHLY;BYMONTHDAY=1', monthEnd: 'FREQ=MONTHLY;BYMONTHDAY=-1' };
// A reminder needs a moment to go off. Without a time it would land in a calendar as an all-day event, and
// its alert would ring at midnight. So it goes in at the part of day you picked, or 9am, for 15 minutes.
const SLOT_TIME = { morning: 9 * 60, noon: 12 * 60, afternoon: 14 * 60, evening: 18 * 60, night: 20 * 60 };
function calMeta(c) {
  const m = { ...(c.meta || {}) };
  if (m.kind === 'reminder' && m.start == null) { m.start = SLOT_TIME[m.slot] ?? 9 * 60; m.dur = 15; }
  if (m.kind === 'reminder' && !m.date) m.date = todayKey();
  return m;
}
function vevent(c, onDate) {
  const m = calMeta(c);
  const date = (onDate || m.date || todayKey()).replace(/-/g, '');
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const lines = ['BEGIN:VEVENT', `UID:${c.id}${onDate ? `-${onDate}` : ''}@sedi`, `DTSTAMP:${stamp}`, `SUMMARY:${icsEsc(c.title)}`];
  if (m.start != null) {
    const end = m.start + (m.dur || 60);
    const t = mins => `${pad(Math.floor(mins / 60) % 24)}${pad(mins % 60)}00`;
    lines.push(`DTSTART:${date}T${t(m.start)}`, `DTEND:${date}T${t(Math.min(end, 24 * 60 - 1))}`);
  } else {
    const next = dateKey(addDays(parseKey(onDate || m.endDate || m.date || todayKey()), 1)).replace(/-/g, '');
    lines.push(`DTSTART;VALUE=DATE:${date}`, `DTEND;VALUE=DATE:${next}`);
  }
  if (m.recurrence && !onDate) lines.push(`RRULE:${rruleFor(m)}`);
  const desc = plainText(c.description);
  if (desc) lines.push(`DESCRIPTION:${icsEsc(desc)}`);
  if (m.kind === 'reminder') lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEsc(c.title)}`, 'TRIGGER:PT0M', 'END:VALARM');
  lines.push('END:VEVENT');
  return lines;
}
/** RFC 5545: lines longer than 75 bytes are folded (CRLF + space), and the file ends with CRLF. */
function foldLine(line) {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;
  const out = []; let cur = '', size = 0, limit = 75;
  for (const ch of line) {
    const n = new TextEncoder().encode(ch).length;
    if (size + n > limit) { out.push(cur); cur = ''; size = 0; limit = 74; }
    cur += ch; size += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}
const wrapCal = events => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Sedi//Timely//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', ...events, 'END:VCALENDAR'].map(foldLine).join('\r\n') + '\r\n';
const slug = s => (s || 'item').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
export function exportCard(c) {
  if (!c) return;
  download(`${slug(c.title)}.ics`, wrapCal(vevent(c)), 'text/calendar');
  toast('Saved. Open the file and your calendar adds it.');
}
/** A prefilled Google Calendar event (opens in a new tab; you press Save there). */
export function googleCalendarUrl(c) {
  const m = calMeta(c);
  const date = (m.date || todayKey()).replace(/-/g, '');
  let dates;
  if (m.start != null) {
    const t = mins => `${pad(Math.floor(mins / 60) % 24)}${pad(mins % 60)}00`;
    dates = `${date}T${t(m.start)}/${date}T${t(Math.min(m.start + (m.dur || 60), 24 * 60 - 1))}`;
  } else dates = `${date}/${dateKey(addDays(parseKey(m.endDate || m.date || todayKey()), 1)).replace(/-/g, '')}`;
  const q = new URLSearchParams({ action: 'TEMPLATE', text: c.title, dates, details: plainText(c.description), ctz: Intl.DateTimeFormat().resolvedOptions().timeZone || '' });
  if (m.recurrence) q.set('recur', `RRULE:${rruleFor(m)}`);
  return `https://calendar.google.com/calendar/render?${q}`;
}
const CAL_TARGETS = {
  google: { label: 'Google Calendar', hint: 'Opens prefilled; press Save', run: c => { window.open(googleCalendarUrl(c), '_blank', 'noopener'); toast('Opened in Google Calendar. Press Save there.'); } },
  ics: { label: 'Apple Calendar or Outlook', hint: 'Downloads a file that opens in your calendar', run: c => exportCard(c) },
};
/** Add a card to a calendar: one click once you've picked a calendar (choice is remembered; change it any time). */
export function addToCalendar(anchor, id, { choose = false } = {}) {
  const c = store.getCard(id);
  if (!c) return;
  const saved = store.pref('calTarget');
  if (saved && CAL_TARGETS[saved] && !choose) {
    CAL_TARGETS[saved].run(c);
    return;
  }
  let remember = true;
  const pick = k => { if (remember) store.setPref('calTarget', k); closePopovers(); CAL_TARGETS[k].run(c); };
  popover(anchor, h('div', { class: 'cal-pop' },
    h('strong', {}, 'Add to calendar'),
    h('p', { class: 'muted small' }, (() => { const m = calMeta(c); return `${c.title}${m.date ? ` · ${fmtShortDate(parseKey(m.date))}` : ''}${m.start != null ? ` · ${fmtMinutes(m.start)}` : ''}${m.kind === 'reminder' ? ' · alert at that time' : ''}`; })()),
    ...Object.entries(CAL_TARGETS).map(([k, t]) => h('button', { class: `cal-opt ${saved === k ? 'on' : ''}`, type: 'button', onclick: () => pick(k) },
      h('span', { class: `cal-logo cal-${k}` }, icon(k === 'google' ? 'calendar' : 'download')), h('span', { class: 'cal-opt-text' }, h('b', {}, t.label), h('small', {}, t.hint)))),
    h('label', { class: 'cal-remember small muted' }, h('input', { type: 'checkbox', checked: true, onchange: e => { remember = e.target.checked; } }), ' Remember, and do it in one click next time')));
}
// ---------- Send to calendar: the whole day (or week) in one go ----------
// One button puts your Sedi schedule in your calendar. It's a send, not a sync: press it again whenever plans
// change. Google gets it straight into a "Sedi" calendar (sending again updates the same events, never copies).
// Apple Calendar gets one file with every event: iPhones and iPads show "Add All" right away; on a Mac it opens
// in Calendar. Each event keeps a fixed id, so re-adding updates it instead of doubling it.
const isAppleTouch = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const gcalId = (c, onDate) => `sedi${c.id.replace(/[^0-9a-f]/gi, '').toLowerCase()}${isRoutine(c) ? onDate.replace(/-/g, '') : ''}`; // Google wants a–v, 0–9
/** What would go out for these days: [{ card, on, done }], timed (and, if asked, any-time) items. */
function sendItems(days, withAnyTime) {
  const out = [];
  for (const key of days) {
    out.push(...timedOnDay(key).map(o => ({ ...o, day: key })));
    if (withAnyTime) out.push(...occurrencesOn(key).filter(o => o.card.meta.start == null && !o.card.meta.endDate).map(o => ({ ...o, on: key, day: key })));
  }
  return out;
}
function googleEvent(o) {
  const c = o.card, m = calMeta({ ...c, meta: { ...c.meta, date: o.on } }), tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const desc = plainText(c.description);
  let start, end;
  if (m.start != null) {
    const s = m.start, e = s + (m.dur || 60);
    const at = (key, mins) => { const shift = Math.floor(mins / 1440), k = shift ? dateKey(addDays(parseKey(key), shift)) : key, mm = mins - shift * 1440; return `${k}T${pad(Math.floor(mm / 60))}:${pad(mm % 60)}:00`; };
    start = { dateTime: at(o.on, s), timeZone: tz }; end = { dateTime: at(o.on, e), timeZone: tz };
  } else { start = { date: o.on }; end = { date: dateKey(addDays(parseKey(o.on), 1)) }; }
  return { id: gcalId(c, o.on), summary: `${o.done ? '✓ ' : ''}${c.title}`, description: [desc, 'From Sedi'].filter(Boolean).join('\n\n'), start, end, reminder: m.kind === 'reminder' };
}
function icsFor(list) {
  return wrapCal(list.flatMap(o => {
    const c = o.card, lines = vevent({ ...c, title: `${o.done ? '✓ ' : ''}${c.title}`, meta: { ...c.meta, recurrence: null, date: o.on } }, isRoutine(c) ? o.on : null);
    // One stable id per item (per day for routines): adding the file again updates instead of doubling.
    return lines.map(l => (l.startsWith('UID:') ? `UID:${c.id}${isRoutine(c) ? `-${o.on}` : ''}@sedi` : l));
  }));
}
function openInAppleCalendar(list, label) {
  const ics = icsFor(list);
  if (isAppleTouch()) {
    // iPhone and iPad: opening calendar data shows the system "Add All" sheet, no file to find.
    const a = h('a', { href: `data:text/calendar;charset=utf-8,${encodeURIComponent(ics)}` });
    document.body.append(a); a.click(); a.remove();
    toast('Tap “Add All” to put them in Calendar.');
  } else {
    download(`Sedi ${label}.ics`, ics, 'text/calendar');
    toast(`Downloaded. Open “Sedi ${label}.ics” and Calendar adds all ${list.length}.`, { duration: 6000 });
  }
}
export function openSendToCalendar(anchorEl, key = anchor()) {
  let range = store.pref('sendRange', 'day'), withAnyTime = !!store.pref('sendAnyTime', false), busy = false;
  const box = h('div', { class: 'send-pop', role: 'dialog', 'aria-label': 'Send to calendar' });
  const days = () => (range === 'week' ? Array.from({ length: 7 }, (_, i) => dateKey(addDays(parseKey(key), i))) : [key]);
  const label = () => (range === 'week' ? `week of ${fmtShortDate(parseKey(key))}` : fmtShortDate(parseKey(key)));
  const paint = () => {
    const list = sendItems(days(), withAnyTime);
    const timed = list.filter(o => o.card.meta.start != null);
    const span = timed.length ? `${fmtMinutes(timed[0].card.meta.start)} – ${fmtMinutes((timed[timed.length - 1].card.meta.start + (timed[timed.length - 1].card.meta.dur || 60)) % 1440)}` : '';
    const opt = (k, title, sub, logo, run) => h('button', { class: 'cal-opt', type: 'button', disabled: !list.length || busy, onclick: run },
      h('span', { class: `cal-logo cal-${logo}` }, icon(logo === 'apple' && !isAppleTouch() ? 'download' : 'calendar')), h('span', { class: 'cal-opt-text' }, h('b', {}, title), h('small', {}, sub)));
    box.replaceChildren(...[
      h('strong', { class: 'sp-h' }, 'Send to calendar'),
      h('div', { class: 'segmented sp-range', role: 'tablist' },
        [['day', key === dayToday() ? 'Today' : 'This day'], ['week', 'Next 7 days']].map(([v, l]) => h('button', { class: range === v ? 'on' : '', type: 'button', onclick: () => { range = v; store.setPref('sendRange', v); paint(); } }, l))),
      h('p', { class: 'sp-sum' }, list.length ? `${list.length} item${list.length === 1 ? '' : 's'}${range === 'day' && span ? ` · ${span}` : ''}` : 'Nothing scheduled to send.'),
      h('label', { class: 'sp-check small' }, h('input', { type: 'checkbox', checked: withAnyTime, onchange: e => { withAnyTime = e.target.checked; store.setPref('sendAnyTime', withAnyTime); paint(); } }), ' Include “Any time” items (as all-day)'),
      opt('google', 'Google Calendar', google.calConnected() ? 'Straight into your “Sedi” calendar. Sending again updates it.' : 'Connect once, then one tap. Only touches a “Sedi” calendar.', 'google', () => sendGoogle(list)),
      opt('apple', 'Apple Calendar', isAppleTouch() ? 'Opens Calendar with “Add All”' : 'One file with everything. Open it and Calendar adds them all.', 'apple', () => { closePopovers(); openInAppleCalendar(list, label()); }),
      h('p', { class: 'muted small sp-tip' }, 'Tip: if your Google account is in Apple Calendar (Settings → Calendar → Accounts), sending to Google shows up on your iPhone and Mac too.')].filter(Boolean));
  };
  const sendGoogle = async list => {
    if (!google.isSetUp()) { closePopovers(); google.openGooglePanel({ purpose: 'calendar' }); return; }
    busy = true; paint();
    const btn = box.querySelector('.cal-opt small');
    try {
      const evs = list.map(googleEvent);
      const byDate = Object.fromEntries(days().map(d => [d, []]));
      list.forEach((o, i) => { (byDate[o.day] ||= []).push(evs[i].id); }); // by the Sedi day (5am–5am) it was sent from
      const r = await google.sendToGoogleCalendar(evs, byDate, (n, total) => { if (btn) btn.textContent = `Sending ${n} of ${total}…`; });
      closePopovers();
      const d = parseKey(key);
      toast(`${r.failed ? `Sent ${r.done}, ${r.failed} didn’t go through.` : `Sent ${r.done} to Google Calendar.`}${r.removed ? ` Took off ${r.removed} that changed.` : ''}`,
        { action: 'Open', onAction: () => window.open(`https://calendar.google.com/calendar/r/day/${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`, '_blank', 'noopener'), duration: 6000 });
    } catch (err) {
      busy = false; paint();
      toast(`Couldn’t send to Google: ${err.message}`, { code: 'GCAL_SEND' });
    }
  };
  paint();
  popover(anchorEl, box, { className: 'send-popover' });
}

// ---------- Apple Reminders via Shortcuts (SD-B2) ----------
// Sedi hands each card to an Apple Shortcut, which adds it to Reminders. Web pages can't reach Reminders
// directly, so the shortcut is the bridge.
// When a shared iCloud link for the ready-made "Sedi Reminder" shortcut exists, put it here: everyone then
// installs it in one tap instead of building it.
export const REMINDER_SHORTCUT_URL = '';
const shortcutName = () => store.pref('reminderShortcut', 'Sedi Reminder');
const onApple = () => /Mac|iPhone|iPad|iPod/.test(navigator.platform || '') || /Macintosh|iPhone|iPad/.test(navigator.userAgent);
/** One reminder as the shortcut reads it. `due` is ISO local time; `when` is written the way Shortcuts reads dates best. */
function reminderItem(c) {
  const m = c.meta || {};
  const at = m.start ?? SLOT_TIME[m.slot] ?? 9 * 60;
  const hhmm = `${pad(Math.floor(at / 60))}:${pad(at % 60)}`;
  const due = m.date ? `${m.date}T${hhmm}:00` : '';
  const when = m.date ? new Date(`${m.date}T${hhmm}:00`).toLocaleString('en-US', { month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
  return { title: c.title, when, due, notes: plainText(c.description || ''), list: store.pref('reminderList', '') };
}
/** What Sedi hands the shortcut: one line of JSON with a list of reminders (one or many, same shape). */
export function reminderPayload(cards) {
  const list = (Array.isArray(cards) ? cards : [cards]).filter(Boolean);
  return JSON.stringify({ v: 2, items: list.map(reminderItem) });
}
// On iPhone and iPad, Shortcuts hands you straight back to Sedi when it's done (x-callback-url).
const onTouchApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const shortcutUrl = text => {
  const base = `name=${encodeURIComponent(shortcutName())}&input=text&text=${encodeURIComponent(text)}`;
  if (!onTouchApple()) return `shortcuts://run-shortcut?${base}`;
  const back = encodeURIComponent(location.href.split('#')[0] + '#/timely');
  return `shortcuts://x-callback-url/run-shortcut?${base}&x-success=${back}&x-cancel=${back}&x-error=${back}`;
};
/** Send one reminder, or several at once, to Apple Reminders. Marks them as sent so they aren't sent twice. */
export function sendToReminders(cards) {
  const list = (Array.isArray(cards) ? cards : [cards]).filter(Boolean);
  if (!list.length) return;
  if (!onApple()) { toast('Apple Reminders works on a Mac, iPhone or iPad. Here, add it to your calendar instead.'); return; }
  const url = shortcutUrl(reminderPayload(list));
  if (!store.pref('reminderShortcutReady')) return openRemindersSetup(url, list.map(c => c.id));
  markSent(list.map(c => c.id));
  location.href = url;
  toast(list.length === 1 ? `Sent “${list[0].title.slice(0, 30)}” to Reminders.` : `Sent ${list.length} reminders to Reminders.`, { action: 'Not working?', onAction: () => openRemindersSetup(url), duration: 7000 });
}
const markSent = ids => ids.forEach(id => store.updateCard(id, { meta: { sentToApple: new Date().toISOString() } }, { silent: true, touch: false }));
export function openRemindersSetup(pendingUrl, pendingIds = []) {
  if (!onApple()) {
    modal({ title: 'Apple Reminders', body: h('div', { class: 'editor' },
      h('p', {}, 'Sending to Reminders works on a Mac, iPhone or iPad, through Apple’s Shortcuts app.'),
      h('p', { class: 'muted' }, 'On this device, use “Add to calendar” on any card instead: it works with Google Calendar, Outlook and Apple Calendar.')) });
    return;
  }
  const name = h('input', { class: 'field-input', value: shortcutName(), 'aria-label': 'Shortcut name' });
  const result = h('p', { class: 'muted small rem-test-result' });
  const test = () => {
    store.setPref('reminderShortcut', name.value.trim() || 'Sedi Reminder');
    const t = new Date(Date.now() + 5 * 60e3);
    const k = dateKey(t), mins = t.getHours() * 60 + t.getMinutes();
    location.href = shortcutUrl(reminderPayload({ title: 'Sedi test reminder', description: 'If this shows up in Reminders, the bridge works.', meta: { date: k, start: mins } }));
    result.textContent = 'Sent. Check Reminders: “Sedi test reminder”, due in 5 minutes. If Shortcuts says it can’t find the shortcut, check the name matches exactly.';
  };
  const steps = REMINDER_SHORTCUT_URL
    ? h('ol', { class: 'steps' },
      h('li', {}, h('a', { href: REMINDER_SHORTCUT_URL, target: '_blank', rel: 'noopener', class: 'btn sm primary' }, 'Get the Sedi Reminder shortcut'), ' and press “Add Shortcut”.'),
      h('li', {}, 'Come back and press “Send a test reminder”.'))
    : h('ol', { class: 'steps' },
      h('li', {}, 'Open the Shortcuts app and create a new shortcut named exactly as below.'),
      h('li', {}, 'Add “Get Dictionary from Input” (Shortcut Input), then “Get Dictionary Value” for the key “items”.'),
      h('li', {}, 'Add “Repeat with Each” on those items. Inside it: “Get Dictionary Value” for “title”, then for “when”, then “Get Dates from Input” on the when value.'),
      h('li', {}, 'Still inside: “Add New Reminder” with the title, and turn on “Remind Me” at the date. Add the “notes” value as notes if you like.'),
      h('li', {}, 'Come back and press “Send a test reminder”.'));
  modal({
    title: 'Send to Apple Reminders', wide: true,
    body: h('div', { class: 'editor' },
      h('p', { class: 'muted' }, 'Web pages can’t reach Reminders directly, so Sedi hands each card to an Apple Shortcut that adds it for you. Set it up once on each Mac or iPhone you use:'),
      steps,
      h('label', { class: 'field-label' }, 'Shortcut name'), name, result,
      h('p', { class: 'muted small' }, 'The first time, your browser asks whether to open Shortcuts. Choose Allow (or Always Allow).')),
    actions: [
      { label: 'Send a test reminder', kind: 'ghost', onClick: () => { test(); return true; } },
      { label: 'Cancel', kind: 'ghost' },
      {
        label: typeof pendingUrl === 'string' ? 'It works, send it' : 'It works', kind: 'primary', onClick: () => {
          store.setPref('reminderShortcut', name.value.trim() || 'Sedi Reminder');
          store.setPref('reminderShortcutReady', true);
          if (typeof pendingUrl === 'string') { markSent(pendingIds); location.href = pendingUrl.replace(/name=[^&]*/, `name=${encodeURIComponent(shortcutName())}`); }
        },
      },
    ],
  });
}

// ---------- Archive ----------
function openArchive() {
  const list = h('div', { class: 'modal-list' });
  const fill = () => {
    const items = store.cardsWhere(c => isSched(c) && c.meta?.archivedAt).sort((a, b) => b.meta.archivedAt.localeCompare(a.meta.archivedAt));
    list.replaceChildren(...items.map(c => {
      const left = Math.max(0, ARCHIVE_DAYS - Math.floor((Date.now() - new Date(c.meta.archivedAt)) / 864e5));
      return h('div', { class: 'activity-row' }, typeIcon(c.type),
        h('span', { class: 'activity-text' }, c.title, h('span', { class: 'muted small' }, `  ${c.meta.date || ''}`)),
        h('span', { class: 'muted small' }, `${left}d left`),
        h('button', { class: 'chip', onclick: () => { store.updateCard(c.id, { meta: { archivedAt: null, done: false, date: c.meta.date ? todayKey() : null } }, { log: true, logLabel: 'Restored' }); fill(); } }, 'Restore to today'),
        h('button', { class: 'icon-btn xs', 'aria-label': 'Delete now', onclick: () => { trashCard(c.id); fill(); } }, icon('trash')));
    }));
    if (!items.length) list.append(h('p', { class: 'muted' }, 'The archive is empty.'));
    paintClear(items.length);
  };
  // Clear all asks first, right here: the button turns into "Delete all N?" with Yes and Cancel. One Undo brings them back.
  const clearRow = h('div', { class: 'arch-clear' });
  const paintClear = (n, asking = false) => {
    if (!n) return clearRow.replaceChildren();
    clearRow.replaceChildren(...(asking
      ? [h('span', { class: 'arch-ask' }, `Delete all ${n} archived item${n === 1 ? '' : 's'}?`),
        h('button', { class: 'chip', type: 'button', onclick: () => paintClear(n) }, 'Cancel'),
        h('button', { class: 'chip danger', type: 'button', onclick: () => {
          const gone = store.cardsWhere(c => isSched(c) && c.meta?.archivedAt).map(c => store.deleteCard(c.id, { silent: true })).filter(Boolean);
          store.notify({ reason: 'delete' }); fill();
          toast(`Deleted ${gone.length} archived`, { action: 'Undo', onAction: () => { gone.forEach(c => store.restoreCard(c)); fill(); } });
        } }, 'Yes, delete all')]
      : [h('button', { class: 'chip ghost', type: 'button', onclick: () => paintClear(n, true) }, icon('trash'), 'Clear all')]));
  };
  fill();
  modal({ title: 'Archive', wide: true, body: h('div', {}, h('div', { class: 'arch-top' }, h('p', { class: 'muted small' }, 'Past items stay here for 30 days, then delete themselves. Need a long record? Export to your calendar.'), clearRow), list) });
}

// ---------- Planning: an animated carousel of lists you can add and reorder (SD-B8, SD-T5–T8) ----------
const containers = () => store.get('planContainers', { projects: [], goals: [] });
const boardContainers = b => containers()[b] || [];
// Open cards first, in their order; finished ones settle at the bottom, most recent first.
const planCards = (b, cid) => store.cardsWhere(c => isPlan(c) && c.meta.board === b && c.meta.containerId === cid)
  .sort((x, y) => (!!x.meta.done - !!y.meta.done) || (x.meta.done ? (y.meta.doneAt || '').localeCompare(x.meta.doneAt || '') : byOrder(x, y)));

/** Tick or untick a project task or goal step: celebrate in place first, then let it settle. */
function togglePlanCard(c, check, row) {
  const nowDone = !c.meta.done;
  store.updateCard(c.id, { meta: { done: nowDone, doneAt: nowDone ? new Date().toISOString() : null } },
    { silent: true, log: true, logLabel: nowDone ? (c.meta.stepKind ? 'Step done' : 'Completed') : 'Reopened' });
  check.classList.toggle('on', nowDone);
  row.classList.toggle('done', nowDone);
  if (nowDone) {
    const all = planCards(c.meta.board, c.meta.containerId);
    const finishedAll = all.length > 1 && all.every(x => x.meta.done);
    celebrate(check, { big: finishedAll });
    if (finishedAll) row.closest('.ct')?.classList.add('all-done');
  }
  setTimeout(() => store.notify({ reason: 'check' }), nowDone ? 650 : 120);
}
/** A quiet line naming the holiday (public holidays a touch stronger). Worked out on this device. */
function holidayTag(k) {
  const list = holidaysOn(k);
  if (!list.length) return null;
  const names = list.map(x => x.name).join(' · ');
  const tip = list.map(x => x.name + (x.off ? ' (public holiday)' : '') + (x.note ? ` (${x.note.toLowerCase()})` : '')).join(' · ');
  return h('span', { class: `holiday ${list.some(x => x.off) ? 'off' : ''}`, title: tip }, names);
}

/** Worked example goals: what a well-made goal looks like, end to end. Used by the starter demo and by the
 *  "How to set a good goal" guide, where any of them can be copied onto your Goals board. */
const exampleDue = (m, d, minDays = 45) => {
  const t = new Date(); t.setHours(0, 0, 0, 0);
  let x = new Date(t.getFullYear(), m - 1, d);
  if ((x - t) / 864e5 < minDays) x = new Date(t.getFullYear() + 1, m - 1, d);
  return dateKey(x);
};
export const EXAMPLE_GOALS = () => [
  { area: 'Health', emoji: '🏃', name: 'Run a 10K race without walking', due: exampleDue(5, 31),
    woop: { wish: 'Run a 10K race without walking', outcome: 'More energy for the whole week, and proud crossing the finish line', obstacle: 'I skip runs when I’m tired after work', plan: 'If I’m tired after work, then I’ll still run 15 easy minutes' },
    milestones: ['Run 5K without stopping', 'Sign up for a race', 'Run 8K without stopping'], next: 'Shoes by the door tonight' },
  { area: 'Craft', emoji: '💼', name: 'Launch my portfolio site with three case studies', due: exampleDue(3, 15),
    woop: { wish: 'Launch my portfolio site with three case studies', outcome: 'Land freelance work I’m excited about, and stop apologising for an old site', obstacle: 'I keep polishing the design instead of publishing', plan: 'If I want to tweak the design again, then I’ll write the next case study first' },
    milestones: ['Pick my 3 best projects', 'Write the first case study', 'Site live with all three'], next: 'List my 5 best projects' },
  { area: 'People', emoji: '🤝', name: 'A real catch-up with a close friend every week, for 8 weeks', due: exampleDue(2, 28, 30),
    woop: { wish: 'A real catch-up with a close friend every week, for 8 weeks', outcome: 'Feel close to the people I love, instead of “we should catch up soon”', obstacle: 'I wait until I feel less busy, and the week fills up', plan: 'If it’s Sunday evening and nothing’s booked, then I’ll text one friend a time' },
    milestones: ['List eight friends', 'Four weeks in a row', 'Eight weeks in a row'], next: 'Text Sam about coffee' },
  { area: 'Money', emoji: '🏦', name: 'Save a $3,000 emergency fund', due: exampleDue(8, 31),
    woop: { wish: 'Save a $3,000 emergency fund', outcome: 'Surprise bills stop being scary', obstacle: 'I spend on impulse when I’m stressed', plan: 'If I want to buy something over $50, then I’ll wait 48 hours first' },
    milestones: ['$250 saved every payday', 'First $1,000 saved', '$3,000 saved'], next: 'Set up the auto-transfer' },
  { area: 'Growth', emoji: '📚', name: 'Read 12 books in a year', due: exampleDue(12, 31, 200),
    woop: { wish: 'Read 12 books in a year', outcome: 'Calmer evenings and better sleep than scrolling', obstacle: 'My phone comes to bed with me', plan: 'If I get into bed, then my phone charges in the kitchen and I read 10 pages' },
    milestones: ['Three books done', 'Six books done', 'Twelve books done'], next: 'Book on my pillow tonight' },
];
/** Puts one example (or any goal in the same shape) on the Goals board as a list with its plan and steps. */
export function addExampleGoal(g, { silent = false } = {}) {
  const ct = { id: uuid(), name: g.name, woop: g.woop, due: g.due || null, ...(g.emoji ? { emoji: g.emoji } : {}) };
  store.set('planContainers', { ...containers(), goals: [...boardContainers('goals'), ct] }, { silent: true });
  let order = 0;
  for (const t of g.milestones || []) store.createCard({ type: 'goal', tool: 'timely', title: t, meta: { board: 'goals', containerId: ct.id, order: order++, stepKind: 'milestone', done: false } }, { silent: true, log: false });
  if (g.next) store.createCard({ type: 'goal', tool: 'timely', title: g.next, meta: { board: 'goals', containerId: ct.id, order: order++, stepKind: 'action', done: false } }, { silent: true, log: false });
  if (!silent) store.notify({ reason: 'goal' });
  return ct;
}

export const DEFAULT_CONTAINERS = () => ({
  projects: ['Ideas', 'In motion', 'Wrapping up'].map(name => ({ id: uuid(), name })),
  goals: ['Health', 'Craft', 'People'].map(name => ({ id: uuid(), name })),
});
const COL_GAP = 14;
const colW = () => 288; // every list and goal column shares one width

function renderPlan() {
  const b = planBoard();
  const all = boardContainers(b);
  const focusing = planFocusOn() && all.some(isTop);
  const list = focusing ? all.filter(isTop) : all;
  if (planLayout(b) === 'cards') return renderPlanCards(b, list, focusing, all.length);
  const viewport = h('div', { class: 'plan-viewport' });
  // data-list="x": the list runs left to right, so lists can be dragged into a new order.
  const track = h('div', { class: `plan-track board-${b}`, dataset: { drop: 'plan-track', accept: 'ctcol', board: b }, 'data-list': 'x' },
    list.map(ct => (b === 'goals' ? goalEl(ct) : containerEl(b, ct))),
    h('button', { class: 'plan-ghost', onclick: () => (b === 'goals' ? openGoalWizard(null) : addContainer(b)) }, icon('plus'), b === 'goals' ? 'New goal' : 'Add project'));
  viewport.append(track);
  // Paging lives in the toolbar (same look as the date navigator), so nothing sits next to the tool buttons on the right edge.
  const left = h('button', { class: 'icon-btn tri-btn', 'aria-label': `Previous ${b === 'goals' ? 'goals' : 'projects'}` }, icon('chevL'));
  const right = h('button', { class: 'icon-btn tri-btn', 'aria-label': `Next ${b === 'goals' ? 'goals' : 'projects'}` }, icon('chevR'));
  const label = h('span', { class: 'time-label plan-range' });
  const navEl = h('div', { class: 'time-nav plan-nav' }, h('div', { class: 'time-nav-main' }, left, label, right));
  tbRight.prepend(navEl);
  // Big arrows at the board's edges, shown on hover, so every project is one click away without a trackpad.
  const what = b === 'goals' ? 'goals' : 'projects';
  const edgeL = h('button', { class: 'plan-edge plan-edge-l', type: 'button', 'aria-label': `Previous ${what}`, tabindex: -1 }, icon('chevL'));
  const edgeR = h('button', { class: 'plan-edge plan-edge-r', type: 'button', 'aria-label': `Next ${what}`, tabindex: -1 }, icon('chevR'));
  body.replaceChildren(...[planFocusNote(b, focusing, all.length, list.length), h('div', { class: 'plan' }, viewport, edgeL, edgeR)].filter(Boolean));
  // Native sideways scrolling with snapping: swipe on touch screens and trackpads, or use the arrows.
  requestAnimationFrame(() => {
    // Measure what's really on screen (column widths differ between phones, tablets and computers).
    const firstCol = track.querySelector('.ct, .plan-ghost');
    const step = (firstCol?.getBoundingClientRect().width || colW(b)) + COL_GAP;
    const maxScroll = () => Math.max(0, viewport.scrollWidth - viewport.clientWidth);
    navEl.hidden = maxScroll() < 4;
    const paint = () => {
      const x = viewport.scrollLeft, from = Math.min(list.length, Math.floor(x / step + 0.5) + 1);
      const to = Math.min(list.length, Math.floor((x + viewport.clientWidth + COL_GAP) / step));
      left.disabled = x <= 2; right.disabled = x >= maxScroll() - 2;
      edgeL.hidden = left.disabled; edgeR.hidden = right.disabled;
      label.textContent = list.length ? (from >= to ? `${from} of ${list.length}` : `${from}–${to} of ${list.length}`) : '';
    };
    const go = d => viewport.scrollTo({ left: clamp(Math.round(viewport.scrollLeft / step + d) * step, 0, maxScroll()), behavior: 'smooth' });
    viewport.scrollLeft = clamp(((store.pref('planOffset', {})[b]) || 0) * step, 0, maxScroll());
    let t = null;
    viewport.addEventListener('scroll', () => {
      paint();
      clearTimeout(t);
      t = setTimeout(() => store.setPref('planOffset', { ...store.pref('planOffset', {}), [b]: Math.round(viewport.scrollLeft / step) }), 200);
    }, { passive: true });
    left.onclick = edgeL.onclick = () => go(-1); right.onclick = edgeR.onclick = () => go(1);
    paint();
  });
}

function listHead(b, ct, extra) {
  const name = h('h2', { class: 'ct-name', tabindex: 0, title: 'Click to rename' }, ct.name);
  name.addEventListener('click', () => editInline(name, { onCommit: v => saveContainers(b, boardContainers(b).map(x => (x.id === ct.id ? { ...x, name: v } : x))) }));
  return h('header', { class: 'ct-head' },
    h('span', { class: 'ct-grip', title: 'Drag to reorder', 'aria-hidden': 'true' }, icon('grip')),
    ct.emoji ? h('span', { class: 'ct-emoji', 'aria-hidden': 'true' }, ct.emoji) : null,
    name,
    priorityStar(b, ct),
    ...extra,
    h('button', { class: 'ct-detail icon-btn xs', type: 'button', 'aria-label': `Details for ${ct.name}`, title: 'Details: description, priority, logo and every task', 'data-navoro-id': 'timely.plan-detail', onclick: () => openPlanDetail(b, ct.id) }, icon('open')),
    h('button', { class: 'ct-x icon-btn xs', 'aria-label': `Delete ${ct.name}`, title: 'Delete this list (you can Undo)', onclick: () => deleteContainer(b, ct) }, icon('x')));
}
function addInput(b, ct, placeholder, onAdd) {
  const input = h('input', { class: 'task-input', placeholder, 'aria-label': 'Add card', 'data-keep': `ct-${ct.id}` });
  input.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Enter' && input.value.trim()) { onAdd(input.value.trim()); input.value = ''; }
    if (e.key === 'Escape') { planAdding = null; render(); }
  });
  input.addEventListener('blur', () => setTimeout(() => { if (planAdding === ct.id && !input.value.trim()) { planAdding = null; render(); } }, 150));
  setTimeout(() => input.focus(), 30);
  return withMic(input, { label: 'Dictate the card' });
}
/** The add row that sits right under a list's header (Taskly-style). */
const addRow = (ct, label) => h('button', { class: 'col-add ct-add-row', 'aria-label': `${label} to ${ct.name}`, onclick: () => { planAdding = ct.id; render(); } }, icon('plus'), label);

function containerEl(b, ct) {
  const builder = b === 'projects' && builderOn() && !ct.noBuilder;
  const cards = planCards(b, ct.id);
  const adding = planAdding === ct.id;
  const listEl = h('div', { class: 'ct-list', dataset: { drop: 'plan-container', accept: 'card', container: ct.id, board: b }, 'data-list': '', 'data-autoscroll': '' },
    adding ? addInput(b, ct, 'New task, then Enter', title => {
      const card = store.createCard({ type: 'task', tool: 'timely', title, meta: { board: b, containerId: ct.id, order: -1 } });
      reorder(planCards(b, ct.id), card.id, 0);
    }) : addRow(ct, 'Add task'),
    cards.map(c => {
      const t = h('span', { class: 'pc-title', title: c.title, dataset: { fit: c.title } }, c.title);
      const check = h('button', {
        class: `step-check round ${c.meta.done ? 'on' : ''}`, 'aria-label': c.meta.done ? `Mark “${c.title}” not done` : `Mark “${c.title}” done`, 'aria-pressed': String(!!c.meta.done),
        onclick: e => { e.stopPropagation(); togglePlanCard(c, check, el); },
      }, icon('check'));
      const el = h('div', { class: `plan-card ${c.meta.done ? 'done' : ''}`, dataset: { drag: 'card', id: c.id } }, check, h('div', { class: 'pc-main' }, t, notesSnippet(c)));
      const actions = builder ? [shipButton(() => boardContainers(b).find(x => x.id === ct.id) || ct, () => taskPrompt(store.getCard(c.id) || c, boardContainers(b).find(x => x.id === ct.id) || ct), `Ship “${c.title}” to ${shipLabel(ct)}`)] : [];
      // On touch screens there's no hover, so Ship also lives in the card's ⋯ menu.
      const menu = builder ? [{ icon: 'send', label: `Ship to ${shipLabel(ct)}`, fn: (ev, anchor) => { const cur = boardContainers(b).find(x => x.id === ct.id) || ct; ship(cur, () => taskPrompt(store.getCard(c.id) || c, cur), anchor); } }] : [];
      return cardChrome(el, c, () => openEditor(c.id, { title: 'Task' }), { actions, menu });
    }));
  if (!cards.length && !adding) listEl.append(h('p', { class: 'ct-empty' }, 'No tasks yet.'));
  const done = cards.filter(c => c.meta.done).length;
  // Builder mode: the project's repo, and one button that sends every open task.
  const repo = builder ? h('input', { class: 'ct-repo', value: ct.repo || '', placeholder: 'Repo, like yourname/app', 'aria-label': `Repo for ${ct.name}`, spellcheck: false }) : null;
  repo?.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') repo.blur(); });
  repo?.addEventListener('change', () => saveContainers(b, boardContainers(b).map(x => (x.id === ct.id ? { ...x, repo: repo.value.trim() || undefined } : x))));
  const open = cards.filter(c => !c.meta.done).length;
  const live = () => ({ ...(boardContainers(b).find(x => x.id === ct.id) || ct), repo: repo?.value.trim() || ct.repo });
  const sendAll = builder && open ? h('button', { class: 'chip xs ct-send-all', type: 'button', title: `Ship all ${open} open tasks to ${shipLabel(ct)}`, onclick: e => ship(live(), () => listPrompt(live(), planCards(b, ct.id)), e.currentTarget, { title: `Ship ${open} task${open === 1 ? '' : 's'} to`, cards: planCards(b, ct.id).filter(c => !c.meta.done), toText: sel => listPrompt(live(), sel) }) }, icon('send'), `Ship all ${open}`) : null;
  const shipSet = builder ? h('button', { class: 'chip ghost xs ct-ship-to', type: 'button', title: 'Where this project ships, its repo, and standing instructions',
    onclick: e => openShipSettings(e.currentTarget, live(), patch => { saveContainers(b, boardContainers(b).map(x => (x.id === ct.id ? { ...x, ...patch } : x))); }) }, icon('gear'), ct.shipUrl ? shipLabel(ct).replace(/^your /, '').replace(/^./, ch => ch.toUpperCase()) : 'Ship settings') : null;
  // Once anything is ticked, one quiet button sweeps the finished tasks away (one Undo brings them all back).
  const clearDone = done ? h('button', { class: 'ct-clear-done', type: 'button', title: 'Delete the ticked tasks in this project (you can Undo)',
    onclick: () => clearDoneTasks(b, ct) }, icon('check'), done === cards.length ? `Clear all ${done} done` : `Clear ${done} done`) : null;
  if (clearDone) listEl.append(clearDone);
  return h('section', { class: `ct ${cards.length > 1 && done === cards.length ? 'all-done' : ''} ${builder ? 'builder' : ''}`, dataset: { drag: 'ctcol', id: ct.id } },
    listHead(b, ct, [h('span', { class: 'col-count' }, cards.length ? `${done}/${cards.length}` : '')]),
    builder ? h('div', { class: 'ct-builder' }, repo, h('div', { class: 'ct-ship-row' }, shipSet, sendAll)) : null,
    cards.length ? h('div', { class: 'ct-progress', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': cards.length, 'aria-valuenow': done, 'aria-label': `${done} of ${cards.length} done` },
      h('span', { style: { width: `${(done / cards.length) * 100}%` } })) : null,
    listEl);
}

// ---------- Planning boards, round 3: details, priorities, focus, cards, habits and time boxes ----------
const PRIORITIES = [['high', 'High'], ['normal', 'Normal'], ['low', 'Low']];
const isTop = ct => ct.priority === 'high';
const planFocusOn = () => !!store.pref('planFocus');
const planLayout = b => (store.pref('planLayout', {})[b]) || 'columns';
const saveCt = (b, id, patch) => saveContainers(b, boardContainers(b).map(x => (x.id === id ? { ...x, ...patch } : x)));
function priorityStar(b, ct) {
  const on = isTop(ct);
  return h('button', { class: `ct-star icon-btn xs ${on ? 'on' : ''}`, type: 'button', 'aria-pressed': String(on), 'aria-label': on ? `${ct.name} is high priority` : `Make ${ct.name} high priority`,
    title: on ? 'High priority (tap to set back to normal)' : 'Make it high priority', onclick: e => { e.stopPropagation(); saveCt(b, ct.id, { priority: on ? 'normal' : 'high' }); } }, icon('star'));
}
function planFocusNote(b, focusing, total, shown) {
  if (!planFocusOn()) return null;
  const what = b === 'goals' ? 'goals' : 'projects';
  return h('div', { class: 'plan-focus-note', role: 'status' }, icon('focus'),
    h('span', {}, focusing ? `Focus · showing ${shown} high-priority ${what} of ${total}` : `Focus · no high-priority ${what} yet. Tap the star on one to keep it in focus.`),
    h('button', { class: 'chip', type: 'button', onclick: () => { store.setPref('planFocus', false); render(); } }, 'Show all'));
}
/** A soft logo for a project or goal: its emoji, or its first letter on a tint. */
function ctLogo(ct, cls = '') {
  const tint = ['#7FB8E6', '#86AE95', '#C9A46E', '#A796CB', '#C98E8E', '#5FA8B8'][hashStr(ct.id) % 6];
  return h('span', { class: `ct-logo ${cls}`, style: { '--tint': tint } }, ct.emoji || (ct.name || '?').trim().charAt(0).toUpperCase());
}
const ring = pct => h('span', { class: 'pc-ring', style: { '--p': pct }, title: `${pct}% done` }, h('b', {}, `${pct}%`));
function dueChip(due) {
  if (!due) return null;
  const d = Math.ceil((parseKey(due) - parseKey(todayKey())) / 864e5);
  return h('span', { class: `pcard-due ${d < 0 ? 'late' : d <= 14 ? 'soon' : ''}` }, icon('flag'), d < 0 ? `${-d}d late` : d === 0 ? 'Due today' : d <= 14 ? `${d} days left` : fmtShortDate(parseKey(due)));
}
function renderPlanCards(b, list, focusing, total) {
  const grid = h('div', { class: `pcards board-${b}` }, list.map(ct => {
    const items = planCards(b, ct.id);
    const done = items.filter(c => c.meta.done).length, open = items.filter(c => !c.meta.done);
    const pct = items.length ? Math.round(done / items.length * 100) : 0;
    const next = b === 'goals' ? open.find(c => c.meta.stepKind !== 'milestone') || open[0] : null;
    const card = h('article', { class: `pcard ${isTop(ct) ? 'top' : ''}`, tabindex: 0, role: 'button', 'aria-label': `${ct.name}. Open details` },
      h('header', {}, ctLogo(ct, 'lg'), priorityStar(b, ct)),
      h('h3', {}, ct.name),
      h('div', { class: 'pcard-meta' }, ring(pct), h('span', {}, items.length ? `${done} of ${items.length} ${b === 'goals' ? 'steps' : 'tasks'} done` : (b === 'goals' ? 'Not broken down yet' : 'No tasks yet')), dueChip(ct.due)),
      next ? h('p', { class: 'pcard-next' }, h('small', {}, 'Next'), next.title) : null,
      // Projects show their open tasks on hover; goals open into their steps.
      b === 'projects' && open.length ? h('ul', { class: 'pcard-tasks' }, open.slice(0, 4).map(c => h('li', {}, c.title)), open.length > 4 ? h('li', { class: 'more' }, `and ${open.length - 4} more`) : null) : null);
    card.addEventListener('click', e => { if (!e.target.closest('button')) openPlanDetail(b, ct.id); });
    card.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target === card) openPlanDetail(b, ct.id); });
    return card;
  }), h('button', { class: 'pcard pcard-new', type: 'button', onclick: () => (b === 'goals' ? openGoalWizard(null) : addContainer(b)) }, icon('plus'), b === 'goals' ? 'New goal' : 'New project'));
  body.replaceChildren(...[planFocusNote(b, focusing, total, list.length), h('div', { class: 'plan-cards-wrap' }, grid)].filter(Boolean));
}

/** The next free half hour from now on (8am–9pm), for time-boxing a step. */
function nextFreeSlot(dur = 30) {
  const nowM = new Date().getHours() * 60 + new Date().getMinutes();
  for (let i = 0; i < 14; i++) {
    const k = dateKey(addDays(parseKey(todayKey()), i));
    const timed = occurrencesOn(k).filter(o => o.card.meta.start != null);
    for (const [a, b] of freeWindows(timed)) {
      const from = i === 0 ? Math.max(a, Math.ceil((nowM + 15) / 30) * 30) : a;
      if (b - from >= dur) return { date: k, start: from };
    }
  }
  return null;
}
function timeBox(step, dur = 30) {
  const at = nextFreeSlot(dur);
  if (!at) { toast('No free half hour in the next two weeks. Try Weekly to make room.'); return; }
  const c = store.createCard({ type: 'event', tool: 'timely', title: step.title, meta: { date: at.date, start: at.start, dur, itemType: 'work', fromStep: step.id } });
  toast(`Time-boxed: ${dayName(at.date)}, ${fmtMinutes(at.start)}–${fmtMinutes(at.start + dur)}`, { action: 'Undo', onAction: () => store.deleteCard(c.id) });
}
function makeHabit(step, recurrence) {
  const c = store.createCard({ type: 'event', tool: 'timely', title: step.title, meta: { date: todayKey(), start: null, recurrence, itemType: 'task', fromStep: step.id } });
  toast(`“${truncate(step.title, 28)}” is now a ${RECUR_SHORT[recurrence].toLowerCase()} routine in Daily`, { action: 'Undo', onAction: () => store.deleteCard(c.id) });
}
const learn = id => { const g = GLOSSARY.find(x => x.id === id); return g ? h('button', { class: 'pd-learn', type: 'button', title: g.what, onclick: () => { closePopovers(); document.querySelector('.pd-modal')?.closest('.modal-backdrop')?.querySelector('.modal-x, [aria-label="Close"]')?.click(); window.Navoro?.ask(walkthroughQ(g)); } }, icon('help'), `What’s ${g.term.toLowerCase() === 'habit' ? 'a habit' : g.term.toLowerCase()}?`) : null; };

/** Details for a project or goal: logo, name, priority, due, a formatted description, and every task or step. */
export function openPlanDetail(b, id) {
  const ct = () => boardContainers(b).find(x => x.id === id);
  if (!ct()) return;
  const goals = b === 'goals';
  const save = patch => saveCt(b, id, patch);
  const logoBtn = h('button', { class: 'pd-logo', type: 'button', title: 'Choose a logo', 'aria-label': 'Choose a logo', onclick: e => pickEmoji(e.currentTarget, v => { save({ emoji: v }); paintLogo(); }) });
  const paintLogo = () => logoBtn.replaceChildren(ctLogo(ct(), 'xl'));
  paintLogo();
  const name = h('input', { class: 'pd-name', value: ct().name, 'aria-label': 'Name' });
  name.addEventListener('change', () => name.value.trim() && save({ name: name.value.trim() }));
  const pri = h('div', { class: 'seg pd-pri', role: 'group', 'aria-label': 'Priority' }, PRIORITIES.map(([v, l]) => h('button', { type: 'button', class: (ct().priority || 'normal') === v ? 'on' : '',
    onclick: e => { save({ priority: v }); [...e.currentTarget.parentElement.children].forEach(x => x.classList.toggle('on', x === e.currentTarget)); } }, l)));
  const due = h('input', { type: 'date', class: 'field-input sm pd-due', value: ct().due || '', 'aria-label': 'Due date' });
  due.addEventListener('change', () => save({ due: due.value || null }));
  // Description with headers and formatting (#11). Stored as sanitized HTML.
  const ed = h('div', { class: 'rich-editor pd-desc', contenteditable: 'true', role: 'textbox', 'aria-multiline': 'true', 'aria-label': 'Description', 'data-placeholder': goals ? 'Why this goal matters, and what done looks like…' : 'What this project is, who it’s for, what done looks like…' });
  ed.innerHTML = sanitize(ct().desc || '');
  let t = null;
  ed.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => save({ desc: sanitize(ed.innerHTML) }), 400); });
  const cmd = (c, v) => { ed.focus(); document.execCommand(c, false, v); };
  const fmt = h('div', { class: 'pd-fmt', role: 'toolbar', 'aria-label': 'Formatting' },
    h('button', { type: 'button', title: 'Heading', onmousedown: e => e.preventDefault(), onclick: () => cmd('formatBlock', document.queryCommandValue('formatBlock') === 'h3' ? 'div' : 'h3') }, icon('heading')),
    h('button', { type: 'button', title: 'Bold', onmousedown: e => e.preventDefault(), onclick: () => cmd('bold') }, icon('bold')),
    h('button', { type: 'button', title: 'Italic', onmousedown: e => e.preventDefault(), onclick: () => cmd('italic') }, icon('italic')),
    h('button', { type: 'button', title: 'Bulleted list', onmousedown: e => e.preventDefault(), onclick: () => cmd('insertUnorderedList') }, icon('list')));
  // Builder mode per project (#12): only shown when Builder mode is on at all.
  const bld = !goals && builderOn() ? h('label', { class: 'pd-builder' }, h('input', { type: 'checkbox', checked: !ct().noBuilder, onchange: e => save({ noBuilder: !e.target.checked }) }), 'Builder mode for this project (repo and Ship)') : null;
  const listEl = h('ul', { class: 'pd-items' });
  const paintItems = () => {
    const items = planCards(b, id);
    listEl.replaceChildren(...items.map(c => h('li', { class: `pd-item ${c.meta.done ? 'done' : ''}` },
      h('button', { class: `step-check round ${c.meta.done ? 'on' : ''}`, type: 'button', 'aria-label': c.meta.done ? 'Mark not done' : 'Mark done', onclick: () => { store.updateCard(c.id, { meta: { done: !c.meta.done } }, { log: !c.meta.done, logLabel: 'Completed' }); paintItems(); } }, icon('check')),
      goals ? h('span', { class: 'step-kind-icon', title: c.meta.stepKind === 'milestone' ? 'Milestone' : 'Next action' }, icon(c.meta.stepKind === 'milestone' ? 'flag' : 'arrowR')) : null,
      h('span', { class: 'pd-item-title' }, c.title),
      c.meta.done ? null : h('span', { class: 'pd-item-acts' },
        h('button', { class: 'chip xs', type: 'button', title: 'Put 30 minutes for it in your next free slot', onclick: () => timeBox(c) }, icon('clock'), 'Time box'),
        goals ? h('button', { class: 'chip xs', type: 'button', title: 'Make it a small routine you repeat', onclick: e => popover(e.currentTarget, h('div', { class: 'cm-list' },
          h('p', { class: 'pd-pop-head' }, 'Repeat it as a small habit'),
          ...['daily', 'weekdays', 'weekly'].map(r => h('button', { class: 'cm-item', type: 'button', onclick: () => { closePopovers(); makeHabit(c, r); } }, icon('repeat'), RECUR_SHORT[r]))))
        }, icon('repeat'), 'Habit') : null))));
    if (!items.length) listEl.append(h('li', { class: 'pd-empty' }, goals ? 'No steps yet. Add the first small one below.' : 'No tasks yet.'));
    counts.textContent = items.length ? `${items.filter(c => c.meta.done).length} of ${items.length} done` : '';
  };
  const counts = h('span', { class: 'pd-count' });
  const add = h('input', { class: 'field-input sm', placeholder: goals ? 'Add a small step, then Enter' : 'Add a task, then Enter', 'aria-label': 'Add' });
  add.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key !== 'Enter' || !add.value.trim()) return;
    const n = planCards(b, id).length;
    store.createCard(goals ? { type: 'goal', tool: 'timely', title: add.value.trim(), meta: { board: b, containerId: id, order: n, stepKind: 'action', done: false } }
      : { type: 'task', tool: 'timely', title: add.value.trim(), meta: { board: b, containerId: id, order: n } });
    add.value = ''; paintItems();
  });
  const body = h('div', { class: 'pd' },
    h('header', { class: 'pd-head' }, logoBtn, h('div', { class: 'pd-head-main' }, name,
      h('div', { class: 'pd-row' }, h('span', { class: 'pd-label' }, 'Priority'), pri, h('span', { class: 'pd-label' }, goals ? 'Due' : 'Finish by'), due))),
    h('section', {}, h('h4', {}, 'Description'), fmt, ed),
    bld,
    h('section', {}, h('h4', {}, goals ? 'Steps' : 'Tasks', counts),
      goals ? h('p', { class: 'pd-hint' }, 'Break it down small. Turn a step into a habit you repeat, or time-box it into your next free half hour. ', learn('habit'), learn('time-blocking')) : null,
      listEl, add));
  paintItems();
  modal({ title: goals ? 'Goal details' : 'Project details', wide: true, className: 'pd-modal', body, actions: [{ label: 'Done', kind: 'primary' }] });
}

function clearDoneTasks(b, ct) {
  const gone = planCards(b, ct.id).filter(c => c.meta.done).map(c => store.deleteCard(c.id, { silent: true })).filter(Boolean);
  if (!gone.length) return;
  store.notify({ reason: 'delete' });
  toast(`Cleared ${gone.length} done task${gone.length === 1 ? '' : 's'} from “${truncate(ct.name, 24)}”`, { action: 'Undo', onAction: () => gone.forEach(c => store.restoreCard(c)) });
}

// ---------- Goals: framed with WOOP, broken into milestones and next actions ----------
// WOOP (Wish, Outcome, Obstacle, Plan) comes from Gabriele Oettingen's research on mental contrasting;
// the "if-then" plan is Peter Gollwitzer's implementation intention. Goal-setting research (Locke & Latham)
// favours specific, challenging goals with a deadline and visible progress.
function goalEl(ct) {
  const b = 'goals';
  const steps = planCards(b, ct.id);
  const done = steps.filter(c => c.meta.done).length;
  const pct = steps.length ? Math.round((done / steps.length) * 100) : 0;
  const w = ct.woop || {};
  const adding = planAdding === ct.id;
  let addKind = 'action';
  const kindToggle = adding ? h('div', { class: 'segmented small step-kind' },
    [['milestone', 'Milestone'], ['action', 'Next action']].map(([v, l]) => h('button', { type: 'button', class: v === addKind ? 'on' : '', onmousedown: e => e.preventDefault(), onclick: e => { addKind = v; e.currentTarget.parentElement.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === e.currentTarget)); } }, l))) : null;
  const daysLeft = ct.due ? Math.ceil((parseKey(ct.due) - parseKey(todayKey())) / 864e5) : null;
  const listEl = h('div', { class: 'ct-list goal-steps', dataset: { drop: 'plan-container', accept: 'card', container: ct.id, board: b }, 'data-list': '', 'data-autoscroll': '' },
    adding ? h('div', { class: 'step-add' }, kindToggle, addInput(b, ct, 'Describe the step, then Enter', title => {
      const card = store.createCard({ type: 'goal', tool: 'timely', title, meta: { board: b, containerId: ct.id, order: steps.length, stepKind: addKind, done: false } });
      void card;
    })) : (steps.length ? addRow(ct, 'Add a step') : null),
    steps.map(c => stepEl(c)));
  if (!steps.length && !adding) listEl.append(h('div', { class: 'goal-empty' },
    h('p', {}, 'No steps yet.'),
    h('button', { class: 'btn sm primary', onclick: () => openGoalWizard(ct.id) }, icon('breakDown'), 'Break it down')));
  return h('section', { class: 'ct goal-ct', dataset: { drag: 'ctcol', id: ct.id } },
    listHead(b, ct, []), // progress is said once, in words, just below
    h('div', { class: 'goal-meta' },
      h('div', { class: 'goal-progress', role: 'progressbar', 'aria-valuenow': pct, 'aria-valuemin': 0, 'aria-valuemax': 100, title: `${done} of ${steps.length} steps done` }, h('span', { style: { width: `${pct}%` } })),
      h('div', { class: 'goal-stats' },
        h('span', {}, steps.length ? `${done} of ${steps.length} steps done` : 'Not broken down yet'),
        daysLeft != null ? h('span', { class: `goal-due ${daysLeft < 0 ? 'late' : ''}` }, icon('flag'), daysLeft < 0 ? `${-daysLeft} days past due` : daysLeft === 0 ? 'Due today' : daysLeft === 1 ? '1 day left' : `${daysLeft} days left`) : null),
      // The why, then the plan for the hard moment, each in plain words with a quiet label above.
      w.outcome || w.plan ? h('div', { class: 'goal-why' },
        w.outcome ? h('div', { class: 'gw-row' }, h('span', { class: 'gw-label' }, 'Why it matters'), h('p', {}, w.outcome)) : null,
        w.plan ? h('div', { class: 'gw-row' }, h('span', { class: 'gw-label' }, 'When it gets hard'), h('p', {}, w.plan)) : null) : null,
      h('button', { class: 'chip ghost goal-frame-btn', onclick: () => openGoalWizard(ct.id) }, icon('frameGoal'), w.wish || w.outcome ? 'Edit the plan' : 'Frame this goal')),
    listEl);
}
function stepEl(c) {
  const kind = c.meta.stepKind || 'action';
  const t = h('span', { class: 'pc-title', title: c.title, dataset: { fit: c.title } }, c.title);
  const el = h('div', { class: `plan-card step step-${kind} ${c.meta.done ? 'done' : ''}`, dataset: { drag: 'card', id: c.id } },
    h('button', { class: `step-check ${c.meta.done ? 'on' : ''}`, 'aria-label': c.meta.done ? 'Mark not done' : 'Mark done', 'aria-pressed': String(!!c.meta.done), onclick: e => {
      e.stopPropagation();
      togglePlanCard(c, e.currentTarget, el);
    } }, icon('check')),
    h('span', { class: 'step-kind-icon', title: kind === 'milestone' ? 'Milestone' : 'Next action' }, icon(kind === 'milestone' ? 'flag' : 'arrowR')),
    h('div', { class: 'pc-main' }, t, notesSnippet(c)));
  return cardChrome(el, c, () => openEditor(c.id, { title: kind === 'milestone' ? 'Milestone' : 'Next action' }));
}

/** Step-by-step goal setup: one question at a time (WOOP, a deadline, milestones, the very next action). */
export function openGoalWizard(ctId) {
  const existing = ctId ? boardContainers('goals').find(x => x.id === ctId) : null;
  const w = existing?.woop || {};
  const stop = el => { el.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter' && el.tagName === 'INPUT') { e.preventDefault(); go(1); } }); return el; };
  const input = (ph, val = '', extra = {}) => stop(h('input', { class: 'field-input wz-input', placeholder: ph, value: val, ...extra }));
  const area = (ph, val = '') => { const t = stop(h('textarea', { class: 'field-input wz-input', rows: 2, placeholder: ph })); t.value = val; return t; };
  const f = {
    name: input('e.g. Run a 10K', existing?.name || w.wish || '', { 'aria-label': 'Goal' }),
    due: stop(h('input', { class: 'field-input wz-date', type: 'date', min: todayKey(), value: existing?.due || '', 'aria-label': 'By when' })),
    outcome: area('e.g. More energy, and proud crossing the line', w.outcome || ''),
    obstacle: area('e.g. Skipping runs when I’m tired after work', w.obstacle || ''),
    plan: area('If I’m tired after work, then I’ll do 15 easy minutes anyway', w.plan || ''),
    ms: [0, 1, 2].map(i => input(['e.g. Run 5K without stopping', 'e.g. Run 8K', 'e.g. Sign up for the race'][i], '', { 'aria-label': `Milestone ${i + 1}` })),
    next: input('e.g. Put my running shoes by the door', '', { 'aria-label': 'Next action' }),
  };
  // Quick dates: one tap for the usual horizons; the date field is still there for anything else.
  const plusDays = n => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
  const yearEnd = () => `${new Date().getFullYear()}-12-31`;
  const dueChips = h('div', { class: 'wz-chips' }, ...[['In a month', () => plusDays(30)], ['In 3 months', () => plusDays(91)], ['By year end', yearEnd]].map(([l, fn]) =>
    h('button', { class: 'chip', type: 'button', onclick: e => { f.due.value = fn(); dueChips.querySelectorAll('.chip').forEach(c => c.classList.toggle('on', c === e.currentTarget)); } }, l)));
  // The if-then plan, as one easy sentence to finish: "If … then I'll …".
  const ifRow = h('div', { class: 'wz-if' }, h('span', { class: 'wz-if-word' }, 'If'), f.obstacle);
  const thenRow = h('div', { class: 'wz-if' }, h('span', { class: 'wz-if-word' }, 'then I’ll'), f.plan);
  f.obstacle.placeholder = 'e.g. I’m tired after work'; f.plan.placeholder = 'e.g. still run 15 easy minutes';
  f.obstacle.rows = 1; f.plan.rows = 1;
  // Editing a plan saved as one sentence: split it back into its two halves.
  const split = /^if\s+(.+?),\s*then\s+i(?:’|')ll\s+(.+)$/i.exec(f.plan.value.trim());
  if (split) { f.obstacle.value = split[1]; f.plan.value = split[2]; }
  const STEPS = [
    { key: 'goal', q: 'What’s your goal?', tip: 'Say what done looks like.', body: () => [f.name, h('label', { class: 'wz-sub' }, 'By when', h('span', { class: 'muted' }, ' (optional)')), dueChips, f.due], focus: () => f.name },
    { key: 'outcome', q: 'Why does it matter to you?', tip: 'One line about what changes when you get there.', body: () => [f.outcome], focus: () => f.outcome },
    { key: 'plan', q: 'What could get in the way, and what will you do then?', tip: 'Think of the moment you’d most likely give up. A plan for it makes you far more likely to keep going.', body: () => [ifRow, thenRow], focus: () => f.obstacle },
    ...(existing ? [] : [{ key: 'steps', q: 'What are the first steps?', tip: 'A few checkpoints, then one small move you could start today.', body: () => [
      h('label', { class: 'wz-sub' }, 'Checkpoints'), ...f.ms, h('label', { class: 'wz-sub' }, 'Your first move'), f.next], focus: () => f.ms[0] }]),
  ];
  let i = 0;
  const dots = h('div', { class: 'wz-dots', role: 'tablist' });
  const stage = h('div', { class: 'wz-stage' });
  const back = h('button', { class: 'btn ghost', type: 'button', onclick: () => go(-1) }, 'Back');
  const nextBtn = h('button', { class: 'btn primary', type: 'button', onclick: () => go(1) });
  // Everything after the goal itself is optional: create it now and come back to the rest any time.
  const nowBtn = h('button', { class: 'btn ghost wz-now', type: 'button', onclick: () => { if (!f.name.value.trim()) { i = 0; show(); return go(1); } finish(); m?.close(); } }, existing ? 'Save now' : 'Create goal now');
  const show = (dir = 0) => {
    const st = STEPS[i];
    dots.replaceChildren(...STEPS.map((x, k) => h('button', { class: `wz-dot ${k === i ? 'on' : ''} ${k < i ? 'done' : ''}`, type: 'button', 'aria-label': `Step ${k + 1}`, onclick: () => { i = k; show(); } })));
    stage.replaceChildren(h('div', { class: `wz-card ${dir > 0 ? 'from-right' : dir < 0 ? 'from-left' : ''}` },
      h('span', { class: 'wz-count' }, `${i + 1} of ${STEPS.length}`),
      h('h3', { class: 'wz-q' }, st.q), h('p', { class: 'wz-tip' }, st.tip), ...st.body()));
    back.style.visibility = i ? 'visible' : 'hidden';
    nowBtn.hidden = !i || i === STEPS.length - 1;
    nextBtn.textContent = i < STEPS.length - 1 ? 'Next' : existing ? 'Save' : 'Create goal';
    setTimeout(() => st.focus()?.focus(), 60);
  };
  let m;
  const go = d => {
    if (d > 0 && i === 0 && !f.name.value.trim()) { f.name.focus(); f.name.classList.add('wz-need'); setTimeout(() => f.name.classList.remove('wz-need'), 600); return; }
    if (d > 0 && i === STEPS.length - 1) { finish(); m?.close(); return; }
    i = clamp(i + d, 0, STEPS.length - 1); show(d);
  };
  const planSentence = () => {
    const ob = f.obstacle.value.trim().replace(/[.!]$/, ''), p = f.plan.value.trim().replace(/[.]$/, '');
    if (!p) return '';
    if (/^if\b/i.test(p) || !ob) return p; // an older plan already written as a full sentence
    return `If ${ob.replace(/^([A-Z])(?=[a-z])/, c => c.toLowerCase())}, then I’ll ${p.replace(/^(then\s+)?i(’|')?ll\s+/i, '')}`;
  };
  const finish = () => {
    const woop = { wish: f.name.value.trim(), outcome: f.outcome.value.trim(), obstacle: f.obstacle.value.trim(), plan: planSentence() };
    const name = f.name.value.trim() || 'New goal';
    if (existing) { saveContainers('goals', boardContainers('goals').map(x => (x.id === ctId ? { ...x, name, woop, due: f.due.value || null } : x))); return; }
    const ct = { id: uuid(), name, woop, due: f.due.value || null };
    saveContainers('goals', [...boardContainers('goals'), ct]);
    let order = 0;
    f.ms.map(x => x.value.trim()).filter(Boolean).forEach(t => store.createCard({ type: 'goal', tool: 'timely', title: t, meta: { board: 'goals', containerId: ct.id, order: order++, stepKind: 'milestone', done: false } }, { silent: true }));
    if (f.next.value.trim()) store.createCard({ type: 'goal', tool: 'timely', title: f.next.value.trim(), meta: { board: 'goals', containerId: ct.id, order: order++, stepKind: 'action', done: false } }, { silent: true });
    store.setPref('planOffset', { ...store.pref('planOffset', {}), goals: boardContainers('goals').length });
    store.notify({ reason: 'goal' });
    toast(`Created “${name}”`);
  };
  m = modal({
    title: existing ? 'Goal plan' : 'New goal', className: 'goal-wizard-modal',
    body: h('div', { class: 'goal-wizard wz' }, dots, stage, h('div', { class: 'wz-foot' },
      h('button', { class: 'chip ghost wz-why', type: 'button', onclick: () => setTimeout(openGoalGuide, 150) }, 'Why this works'),
      h('span', { class: 'head-spacer' }), back, nowBtn, nextBtn)),
    actions: [],
  });
  show();
}
function openGoalGuide(start = 'how') {
  const step = (n, title, tip, weak, strong) => h('li', { class: 'gg-step' },
    h('span', { class: 'gg-n' }, n),
    h('div', { class: 'gg-body' },
      h('strong', {}, title), h('p', { class: 'gg-tip' }, tip),
      h('div', { class: 'gg-pair' },
        h('div', { class: 'gg-weak' }, h('span', { class: 'gg-tag' }, 'Instead of'), weak),
        h('div', { class: 'gg-strong' }, h('span', { class: 'gg-tag' }, 'Try'), strong))));
  const how = h('div', { class: 'gg-pane' },
    h('p', { class: 'gg-lead' }, 'A good goal answers seven small questions. Each takes a line, and together they make something you’ll actually do.'),
    h('ol', { class: 'gg-steps' },
      step('1', 'What does done look like?', 'Describe the finish line so clearly that anyone could tell whether you made it.', 'Get fit', 'Run a 10K race without walking'),
      step('2', 'By when?', 'A real date turns a wish into a plan. Pick one that stretches you but isn’t fantasy.', 'Someday this year', 'By Sunday, May 31'),
      step('3', 'How will you measure it?', 'Choose a number you can check each week, so progress is visible long before the deadline.', 'Run more', 'Three runs a week, logged every Sunday'),
      step('4', 'Why does it matter to you?', 'Picture the best result in your own words. This is the fuel on days you don’t feel like it.', 'I should be healthier', 'More energy for the week, and proud at the finish line'),
      step('5', 'What in you could stop you?', 'Name the inner obstacle: a habit, a feeling, a pattern. Not “no time”, but what you do with the time.', 'I’m too busy', 'I skip runs when I’m tired after work'),
      step('6', 'If that happens, then what?', 'Decide now what you’ll do when the obstacle shows up. One “If …, then I’ll …” sentence.', 'Try harder', 'If I’m tired after work, then I’ll still run 15 easy minutes'),
      step('7', 'What are the milestones, and the very next move?', 'Two or three checkpoints on the way, and one action small enough to do today.', 'Train for it', '5K without stopping → sign up → 8K. Next: shoes by the door tonight')),
    h('div', { class: 'gg-rhythm' }, h('strong', {}, 'Then, once a week'), h('p', {}, 'Look at the goal for two minutes: tick what’s done, note what got in the way, and write the next move.')),
    h('details', { class: 'gg-why' }, h('summary', {}, 'Why this works'),
      h('p', {}, 'Specific, stretching goals beat “do your best” (Locke & Latham). Picturing the result and the obstacle together, then planning for the obstacle, is Gabriele Oettingen’s WOOP. If-then plans (Peter Gollwitzer) make follow-through far more likely. A visible next step keeps the goal moving.')));
  let m;
  const ex = g => h('article', { class: 'gg-example' },
    h('header', {}, h('span', { class: 'gg-emo', 'aria-hidden': 'true' }, g.emoji), h('div', {}, h('span', { class: 'gg-area' }, g.area), h('strong', {}, g.name), h('span', { class: 'gg-due' }, `By ${fmtShortDate(parseKey(g.due))}`))),
    h('dl', {},
      h('dt', {}, 'Why it matters'), h('dd', {}, g.woop.outcome),
      h('dt', {}, 'What could stop me'), h('dd', {}, g.woop.obstacle),
      h('dt', {}, 'My if-then plan'), h('dd', {}, g.woop.plan),
      h('dt', {}, 'Milestones'), h('dd', {}, g.milestones.join(' → ')),
      h('dt', {}, 'Next move'), h('dd', {}, g.next)),
    h('button', { class: 'chip gg-use', type: 'button', onclick: () => { addExampleGoal(g); m?.close(); toast(`Added “${g.name}” to Goals. Make it yours: open it and change anything.`); } }, icon('plus'), 'Use this one'));
  const examples = h('div', { class: 'gg-pane' }, h('p', { class: 'gg-lead' }, 'Five complete goals, one for each part of life. Copy one onto your Goals board and make it yours.'), h('div', { class: 'gg-examples' }, ...EXAMPLE_GOALS().map(ex)));
  const panes = { how, examples };
  const tabs = h('div', { class: 'gg-tabs', role: 'tablist' }, ...[['how', 'How'], ['examples', 'Examples']].map(([k, l]) =>
    h('button', { class: 'gg-tabbtn', type: 'button', role: 'tab', dataset: { k }, onclick: () => show(k) }, l)));
  const holder = h('div', { class: 'gg-holder' });
  const show = k => { holder.replaceChildren(panes[k]); tabs.querySelectorAll('.gg-tabbtn').forEach(b => b.setAttribute('aria-selected', String(b.dataset.k === k))); };
  m = modal({ title: 'How to set a good goal', className: 'goal-guide-modal', body: h('div', { class: 'goal-guide gg' }, tabs, holder), actions: [{ label: 'Got it', kind: 'primary' }] });
  show(start);
}

registerDrop('plan-container', ({ id, data, index }) => {
  const c = store.getCard(id);
  if (!c) return false;
  const type = data.board === 'goals' ? 'goal' : 'task';
  const keepDone = isPlan(c) && c.meta?.done ? { done: true, doneAt: c.meta.doneAt } : {};
  const meta = { board: data.board, containerId: data.container, order: index ?? 0, ...keepDone, ...(data.board === 'goals' ? { stepKind: c.meta?.stepKind || 'action', done: !!c.meta?.done } : {}) };
  if (c.tool !== 'timely') routeCard(id, { tool: 'timely', type, meta });
  else store.updateCard(id, { type, meta }, { replaceMeta: true });
  reorder(planCards(data.board, data.container), id, index);
});
// Reorder whole lists by dragging their header.
registerDrop('plan-track', ({ kind, id, index, data }) => {
  if (kind !== 'ctcol') return false;
  const b = data.board;
  const list = boardContainers(b);
  const moving = list.find(x => x.id === id);
  if (!moving) return false;
  const rest = list.filter(x => x.id !== id);
  rest.splice(clamp(index ?? rest.length, 0, rest.length), 0, moving);
  saveContainers(b, rest);
});

function saveContainers(b, list) { store.set('planContainers', { ...containers(), [b]: list }); }
export function addContainer(b) {
  const ct = { id: uuid(), name: b === 'goals' ? 'New outcome' : 'New list' };
  const list = [...boardContainers(b), ct];
  store.setPref('planOffset', { ...store.pref('planOffset', {}), [b]: list.length });
  saveContainers(b, list);
  setTimeout(() => { const n = [...body.querySelectorAll('.ct-name')].at(-1); if (n) n.click(); }, 120);
}
function deleteContainer(b, ct) {
  const cards = planCards(b, ct.id);
  const prev = boardContainers(b);
  const idx = prev.findIndex(x => x.id === ct.id);
  cards.forEach(c => store.deleteCard(c.id, { silent: true }));
  saveContainers(b, prev.filter(x => x.id !== ct.id));
  toast(`Deleted ${ct.name}`, {
    action: 'Undo', onAction: () => {
      const list = boardContainers(b).slice(); list.splice(idx, 0, ct);
      saveContainers(b, list);
      cards.forEach(c => store.restoreCard(c));
    },
  });
}

export { popover };

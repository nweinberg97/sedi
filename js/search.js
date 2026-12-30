// Sedi — Search: find anything you've saved, as you type. Runs on this device over your own cards; no AI, no
// network. Results are grouped by tool, each with where it lives and the line that matched, words highlighted.
// Cards in a locked (private) section are never searched.

import * as store from './store.js';
import { h, icon, fmtMinutes } from './util.js';
import { TOOL_NAMES, TOOL_ICONS, typeIcon, flatten } from './cards.js';

const TOOL_ORDER = ['taskly', 'boardly', 'timely', 'brainly', 'universal'];
const COLUMN_NAMES = { todo: 'To do', inprogress: 'In progress', review: 'Review', completed: 'Completed', backlog: 'Backlog' };
// Words that carry no meaning in a search box. Spoken questions ("find my notes about running") drop more.
const LIGHT_STOP = new Set('a an the and of to in on for my me i'.split(' '));
const QUESTION_STOP = new Set(('what how are any about with show find search look looking did have has had is was were where which who when does do can you please sedi '
  + 'anything something everything all write wrote written saved save related regarding info information there that this those these from into stuff thing things got get').split(' '));

// In a spoken question, a kind word narrows the search instead of being searched for: "notes about pricing".
const KINDS = { note: 'note', notes: 'note', task: 'task', tasks: 'task', todo: 'task', todos: 'task', goal: 'goal', goals: 'goal',
  link: 'link', links: 'link', reminder: 'reminder', reminders: 'reminder', event: 'event', events: 'event', meeting: 'event', meetings: 'event' };
const fitsKind = (c, k) => k === 'note' ? c.type === 'note' : k === 'link' ? c.type === 'link' : k === 'goal' ? c.type === 'goal'
  : k === 'reminder' ? c.meta?.kind === 'reminder' : k === 'event' ? c.tool === 'timely' && c.type === 'event' : c.type === 'task';
const stem = w => w.replace(/(?:ies)$/, 'y').replace(/(?:ing|ed|es|s)$/, '').replace(/([b-df-hj-np-tv-z])\1$/, '$1');
const wordsOf = s => String(s || '').toLowerCase().replace(/[’']/g, '').match(/[a-z0-9]+/g) || [];

/** Cards that are private (in a locked section) are invisible to search. */
export const isPrivate = c => !!(c.meta?.locked || c.meta?.private);

/** Where a card lives, in plain words: "Taskly · To do", "Brainly › Recipes", "Timely · Tue, Dec 23 · 9:00 AM". */
export function placeOf(c) {
  const m = c.meta || {};
  if (c.tool === 'taskly') return `Taskly · ${COLUMN_NAMES[m.columnId] || 'To do'}`;
  if (c.tool === 'boardly') return `Boardly · ${store.get('boardlyTabs', []).find(t => t.id === m.tabId)?.name || 'Board'}`;
  if (c.tool === 'universal') return 'Universal Board';
  if (c.tool === 'brainly') {
    if (c.type === 'link') {
      const f = store.get('linkFolders', []).find(x => x.id === m.linkFolderId);
      return `My links${f ? ` › ${f.name}` : ''}`;
    }
    const folders = store.get('brainFolders', []);
    const names = []; let f = folders.find(x => x.id === m.folderId), guard = 0;
    while (f && guard++ < 8) { names.unshift(f.name); f = folders.find(x => x.id === f.parentId); }
    return ['Brainly', ...names].join(' › ');
  }
  if (c.tool === 'timely') {
    if (m.board === 'weekplan') return 'Timely · Weekly plan';
    if (m.board === 'monthplan') return 'Timely · Monthly plan';
    if (m.board === 'projects' || m.board === 'goals') {
      const plan = store.get('planContainers', { projects: [], goals: [] });
      const ct = (plan[m.board] || []).find(x => x.id === m.containerId);
      return `Timely · ${m.board === 'goals' ? 'Goal' : 'Project'}${ct ? ` › ${ct.name}` : ''}`;
    }
    const parts = [m.kind === 'reminder' ? 'Reminder' : 'Timely'];
    if (m.recurrence) parts.push('Repeats');
    if (m.date) parts.push(new Date(`${m.date}T00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }));
    if (m.start != null) parts.push(fmtMinutes(m.start));
    return parts.join(' · ');
  }
  return TOOL_NAMES[c.tool] || c.tool;
}

const isDone = c => !!(c.meta?.done || c.meta?.columnId === 'completed' || c.meta?.completedAt);

/**
 * Search every card. The last word you're typing counts as a prefix ("brea" finds "breakfast"), and every word
 * has to be found somewhere: the title, where it lives, or what's written in it. { question: true } drops the
 * words of a spoken question ("find my notes about…").
 */
export function searchCards(q, { question = false, limit = 60 } = {}) {
  const raw = wordsOf(q);
  const typingLast = !question && /[a-z0-9]$/i.test(String(q || '').trim());
  let terms = raw.filter(w => !LIGHT_STOP.has(w) || raw.length === 1).filter(w => !question || !QUESTION_STOP.has(w));
  const kind = question ? terms.map(w => KINDS[w]).find(Boolean) : null;
  if (kind) terms = terms.filter(w => !KINDS[w]);
  if (!terms.length) return [];
  const prefixAt = typingLast ? terms.length - 1 : -1;
  const want = terms.map((t, i) => ({ t, s: stem(t), prefix: i === prefixAt }));
  const hit = (list, w) => list.some(x => x === w.t || stem(x) === w.s || (w.prefix ? x.startsWith(w.t) : w.t.length > 3 && x.startsWith(w.s)));
  const out = [];
  for (const c of store.allCards()) {
    if (c.meta?.archivedAt || isPrivate(c) || (kind && !fitsKind(c, kind))) continue;
    const title = wordsOf(c.title), place = wordsOf(placeOf(c)), body = wordsOf(flatten(c)), url = wordsOf(c.meta?.url || c.meta?.host);
    let score = 0, all = true;
    for (const w of want) {
      const s = title.includes(w.t) ? 4.5 : hit(title, w) ? 4 : hit(place, w) ? 2 : hit(body, w) || hit(url, w) ? 1 : 0;
      if (!s) { all = false; break; }
      score += s;
    }
    if (!all) continue;
    const t = c.title.toLowerCase();
    if (t === String(q).trim().toLowerCase()) score += 6;
    else if (t.startsWith(terms[0])) score += 2;
    if (isDone(c)) score -= 1.5;
    out.push({ c, score });
  }
  return out.sort((a, b) => b.score - a.score || (b.c.updatedAt || '').localeCompare(a.c.updatedAt || '')).slice(0, limit);
}

/** The line of a card's text that matched, trimmed around the first match. */
function snippetOf(c, terms) {
  const text = flatten(c).replace(/\s+/g, ' ').trim();
  if (!text) return '';
  const low = text.toLowerCase();
  let at = -1;
  for (const t of terms) { const i = low.search(new RegExp(`\\b${t.replace(/[^a-z0-9]/g, '')}`)); if (i >= 0 && (at < 0 || i < at)) at = i; }
  if (at < 0) return text.length > 90 ? text.slice(0, 88) + '…' : text;
  const from = Math.max(0, at - 30);
  const s = text.slice(from, from + 100);
  return (from > 0 ? '…' : '') + s + (from + 100 < text.length ? '…' : '');
}

/** Text with the searched words wrapped in <mark>. */
function marked(text, terms) {
  if (!terms.length || !text) return [text];
  const re = new RegExp(`\\b(${terms.map(t => t.replace(/[^a-z0-9]/g, '')).filter(Boolean).join('|')})[a-z0-9]*`, 'gi');
  const parts = []; let last = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    parts.push(h('mark', {}, m[0]));
    last = m.index + m[0].length;
    if (!m[0].length) re.lastIndex++;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

/**
 * Render results for q: grouped by tool (the tool with the best match first), at most `per` per group with a
 * "Show N more". onOpen(card) is called when one is chosen.
 */
export function renderResults(q, { onOpen, question = false, per = 5 } = {}) {
  const found = searchCards(q, { question });
  const terms = wordsOf(q).filter(w => !LIGHT_STOP.has(w) && (!question || (!QUESTION_STOP.has(w) && !KINDS[w])));
  const wrap = h('div', { class: 'sr', role: 'listbox', 'aria-label': 'Search results' });
  if (!found.length) {
    wrap.append(h('p', { class: 'sr-empty' }, terms.length ? `Nothing in your Sedi matches “${String(q).trim()}”.` : 'Type to search everything you’ve saved.'));
    return { el: wrap, count: 0 };
  }
  const groups = new Map();
  for (const r of found) {
    if (!groups.has(r.c.tool)) groups.set(r.c.tool, []);
    groups.get(r.c.tool).push(r.c);
  }
  const order = [...groups.keys()].sort((a, b) => found.findIndex(r => r.c.tool === a) - found.findIndex(r => r.c.tool === b) || TOOL_ORDER.indexOf(a) - TOOL_ORDER.indexOf(b));
  for (const tool of order) {
    const cards = groups.get(tool);
    const list = h('div', { class: 'sr-list' });
    const row = c => {
      const snip = snippetOf(c, terms);
      return h('button', { class: `sr-item${isDone(c) ? ' done' : ''}`, type: 'button', role: 'option', dataset: { id: c.id }, onclick: () => onOpen?.(c) },
        h('span', { class: 'sr-icon' }, typeIcon(c.meta?.kind === 'reminder' ? 'event' : c.type)),
        h('span', { class: 'sr-text' },
          h('span', { class: 'sr-title' }, ...marked(c.title, terms)),
          h('span', { class: 'sr-place' }, placeOf(c)),
          snip ? h('span', { class: 'sr-snip' }, ...marked(snip, terms)) : null));
    };
    cards.slice(0, per).forEach(c => list.append(row(c)));
    if (cards.length > per) {
      const more = h('button', { class: 'sr-more', type: 'button', onclick: () => { cards.slice(per).forEach(c => list.insertBefore(row(c), more)); more.remove(); } }, `Show ${cards.length - per} more`);
      list.append(more);
    }
    wrap.append(h('section', { class: 'sr-group' }, h('h4', {}, TOOL_ICONS[tool] ? icon(TOOL_ICONS[tool], 'sr-tool-ic') : null, TOOL_NAMES[tool] || tool, h('span', {}, String(cards.length))), list));
  }
  return { el: wrap, count: found.length };
}

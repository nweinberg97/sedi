// Sedi — Boardly's Quick view. One board at a glance: what you starred as a priority, what needs a look
// (cards that are just a title, or haven't been touched in two weeks), and a one-line summary of everything else.
// The summaries are the on-device digest, so nothing leaves this device and nothing is sent anywhere.

import * as store from './store.js';
import { h, icon, modal, toast, closePopovers } from './util.js';
import { digest, noteText } from './summaries.js';
import { openMoveDialog, trashCard } from './cards.js';
import { isPrivate } from './search.js';

const DAY = 864e5;
const STALE_DAYS = 14;
const done = c => !!c.meta?.done;
const starred = c => c.meta?.priority === true;
const hasWords = c => !!(noteText(c) || (c.meta?.smart && Object.values(c.meta.smart).some(v => v && String(v).trim())));
const age = c => Math.floor((Date.now() - new Date(c.updatedAt || c.createdAt || Date.now()).getTime()) / DAY);
const KIND = { goal: 'Goal', task: 'Task', note: 'Note' };
const KIND_ICON = { goal: 'target', task: 'checklist', note: 'pencil' };

/** The short line under a card's title: its digest headline, unless it only repeats the title. */
function shortLine(c) {
  if (isPrivate(c)) return 'Locked';
  if (!hasWords(c)) return '';
  const head = digest(c).headline || '';
  return head.replace(/\.$/, '').toLowerCase() === (c.title || '').toLowerCase() ? '' : head;
}
function staleText(days) {
  if (days < 21) return `Untouched ${days} days`;
  if (days < 60) return `Untouched ${Math.round(days / 7)} weeks`;
  return `Untouched ${Math.round(days / 30)} months`;
}
/** Why a card needs a look, or '' if it doesn't. */
function triageReason(c) {
  if (done(c) || starred(c)) return '';
  if (!c.title?.trim() && !hasWords(c)) return 'Empty';
  const d = age(c);
  if (d >= STALE_DAYS) return staleText(d);
  if (c.type !== 'note' && !hasWords(c)) return 'Just a title';
  return '';
}

export function openQuickView(tab, getCards, open) {
  let close = () => {};
  const body = h('div', { class: 'qv-body' });
  const paint = () => {
    const cards = getCards();
    const live = cards.filter(c => !done(c));
    const pri = live.filter(starred);
    const look = live.filter(c => triageReason(c));
    const rest = live.filter(c => !starred(c) && !triageReason(c));
    const finished = cards.filter(done);
    const count = t => live.filter(c => c.type === t).length;
    const stats = h('div', { class: 'qv-stats' },
      ...[['goal', 'goals'], ['task', 'tasks open'], ['note', 'notes']].map(([t, word]) =>
        h('div', {}, h('strong', {}, count(t)), h('span', {}, count(t) === 1 ? word.replace(/s\b/, '') : word))),
      h('div', {}, h('strong', {}, finished.length), h('span', {}, 'done')));

    const row = (c, { reason = '' } = {}) => {
      const line = shortLine(c);
      const star = h('button', {
        class: `qv-star icon-btn sm ${starred(c) ? 'on' : ''}`, type: 'button', 'aria-pressed': String(starred(c)),
        'aria-label': starred(c) ? `Remove ${c.title} from priorities` : `Make ${c.title} a priority`, title: starred(c) ? 'Priority (tap to remove)' : 'Make it a priority',
        onclick: () => { store.updateCard(c.id, { meta: { priority: starred(c) ? null : true } }, { log: !starred(c), logLabel: 'Starred' }); paint(); },
      }, icon('star'));
      const acts = h('div', { class: 'qv-acts' },
        c.type !== 'note' ? h('button', { class: 'chip', type: 'button', onclick: () => { store.updateCard(c.id, { meta: { done: true } }, { log: true, logLabel: 'Completed' }); toast(`Done: ${c.title}`); paint(); } }, icon('check'), 'Done') : null,
        h('button', { class: 'chip', type: 'button', onclick: () => { close(); openMoveDialog(c.id); } }, icon('move'), 'Move'),
        h('button', { class: 'chip', type: 'button', onclick: () => { trashCard(c.id); paint(); } }, icon('trash'), 'Delete'));
      return h('li', { class: `qv-row ${reason ? 'triage' : ''}`, dataset: { id: c.id } },
        star,
        h('button', { class: 'qv-main', type: 'button', onclick: () => { close(); open(c); } },
          h('span', { class: 'qv-kind', title: KIND[c.type] || 'Card' }, icon(KIND_ICON[c.type] || 'dot')),
          h('span', { class: 'qv-text' }, h('b', {}, c.title || 'Untitled'), line ? h('small', {}, line) : null),
          reason ? h('span', { class: 'qv-why' }, reason) : null),
        reason ? acts : null);
    };
    const section = (title, hint, list, opts) => h('section', { class: 'qv-sec' },
      h('h3', {}, title, h('span', { class: 'qv-n' }, list.length)),
      hint ? h('p', { class: 'qv-hint' }, hint) : null,
      list.length ? h('ul', { class: 'qv-list' }, list.map(c => row(c, opts?.(c)))) : null);

    body.replaceChildren(...[
      stats,
      section('Priorities', pri.length ? '' : 'Nothing starred yet. Tap the star on any card here to make it a priority.', pri),
      look.length ? section('Needs a look', 'Cards that are just a title, or haven’t changed in two weeks. Keep, finish, move or let go.', look, c => ({ reason: triageReason(c) })) : null,
      rest.length ? section(pri.length || look.length ? 'Everything else' : 'On this board', '', rest) : null,
      !live.length ? h('p', { class: 'qv-hint' }, finished.length ? 'Everything here is done.' : 'This board is empty.') : null,
      h('p', { class: 'qv-foot' }, icon('lock'), 'Short summaries are made on this device. Nothing left it.')].filter(Boolean));
  };
  paint();
  closePopovers();
  const m = modal({ title: `Quick view · ${tab.name}`, wide: true, className: 'qv-modal', body,
    actions: [{ label: 'Done', kind: 'primary' }] });
  close = () => m.close();
}

// Sedi — Boardly's Quick view. One board at a glance: what you starred as a priority, what needs a look
// (cards that are just a title, or haven't been touched in two weeks), and a one-line summary of everything else.
// The summaries are the on-device digest, so nothing leaves this device and nothing is sent anywhere.

import * as store from './store.js';
import { h, icon, modal, toast, closePopovers } from './util.js';
import { digest, noteText } from './summaries.js';
import { openMoveDialog, trashCard } from './cards.js';
import { isPrivate } from './search.js';
import { GLOSSARY, walkthroughQ } from './glossary.js';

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

/** Up to two suggestions for this board, from its actual state, each tied to a glossary walkthrough. */
function adviceFor(cards) {
  const live = cards.filter(c => !done(c));
  const goals = live.filter(c => c.type === 'goal');
  const term = id => GLOSSARY.find(g => g.id === id);
  const out = [];
  if (!goals.length && live.length) out.push({ text: 'This area has no goal yet. A clear goal gives the rest of the board a direction.', g: term('smart-goal') });
  const vague = goals.filter(g => !deadlineOf(g));
  if (vague.length) out.push({ text: `“${vague[0].title}” has no deadline. Add a Time-bound line so you know when you’ve reached it.`, g: term('smart-goal') });
  if (live.length >= 4 && !live.some(starred)) out.push({ text: `${live.length} open cards and none starred. Pick the one to three that matter most.`, g: term('priorities') });
  const tasks = live.filter(c => c.type === 'task');
  if (tasks.length >= 6) out.push({ text: `${tasks.length} open tasks. Give the next few a time on your day so they actually happen.`, g: term('time-blocking') });
  if (live.filter(c => triageReason(c)).length >= 3) out.push({ text: 'Several cards haven’t moved in a while. A short weekly review keeps a board honest.', g: term('weekly-review') });
  return out.slice(0, 2);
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

    const tips = adviceFor(cards);
    body.replaceChildren(...[
      stats,
      tips.length ? h('section', { class: 'qv-sec qv-tips' }, h('h3', {}, 'Suggestions'),
        h('ul', { class: 'qv-list' }, tips.map(t => h('li', { class: 'qv-tip' }, icon('bulb'),
          h('span', {}, t.text),
          t.g ? h('button', { class: 'chip', type: 'button', title: `${t.g.term}: ${t.g.what}`, onclick: () => { close(); window.Navoro?.ask(walkthroughQ(t.g)); } }, `${t.g.term} · Show me`) : null)))) : null,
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

// ---------- All areas: the whole of Boardly, one life area (category) at a time, with deadlines ----------
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** A card's deadline as a Date, from its date or from a goal's Time-bound line ("by June 30", "March 2027"). */
export function deadlineOf(c) {
  const m = c.meta || {};
  if (m.date) return new Date(`${m.date}T12:00`);
  const t = String(m.smart?.timebound || '').toLowerCase();
  if (!t) return null;
  const iso = /(\d{4})-(\d{2})-(\d{2})/.exec(t);
  if (iso) return new Date(+iso[1], +iso[2] - 1, +iso[3], 12);
  const md = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s*(\d{1,2})?(?:st|nd|rd|th)?,?\s*(\d{4})?/.exec(t);
  if (!md) { const y = /\b(20\d{2})\b/.exec(t); return y ? new Date(+y[1], 11, 31, 12) : null; }
  const mon = MONTHS.indexOf(md[1]), now = new Date();
  let year = md[3] ? +md[3] : now.getFullYear();
  const day = md[2] ? +md[2] : new Date(year, mon + 1, 0).getDate();
  let d = new Date(year, mon, day, 12);
  if (!md[3] && d < new Date(now.getFullYear(), now.getMonth(), now.getDate())) d = new Date(year + 1, mon, day, 12);
  return d;
}
const fmtDue = d => {
  const days = Math.round((d - new Date(new Date().toDateString())) / DAY - 0.5);
  const when = d.toLocaleDateString('en', { month: 'short', day: 'numeric', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
  return { when, soon: days >= 0 && days <= 14, late: days < 0, rel: days < 0 ? `${-days}d late` : days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : days <= 14 ? `In ${days} days` : '' };
};

export function openAreasView(tabs, cardsFor, open, goTab) {
  let m;
  const areas = tabs.map(t => {
    const cards = cardsFor(t.id), live = cards.filter(c => !done(c));
    return { t, cards, live, pri: live.filter(starred), look: live.filter(c => triageReason(c)),
      due: live.map(c => ({ c, d: deadlineOf(c) })).filter(x => x.d).sort((a, b) => a.d - b.d) };
  });
  const allDue = areas.flatMap(a => a.due.map(x => ({ ...x, a }))).sort((p, q) => p.d - q.d);
  const dueRow = (x, area) => {
    const f = fmtDue(x.d);
    return h('li', {}, h('button', { class: 'qv-main', type: 'button', onclick: () => { m.close(); open(x.c); } },
      h('span', { class: `qa-date ${f.late ? 'late' : f.soon ? 'soon' : ''}` }, h('b', {}, x.d.getDate()), h('small', {}, x.d.toLocaleDateString('en', { month: 'short' }))),
      h('span', { class: 'qv-text' }, h('b', {}, x.c.title || 'Untitled'), h('small', {}, [area ? area.t.name : null, f.rel || f.when].filter(Boolean).join(' · '))),
      starred(x.c) ? h('span', { class: 'qa-star' }, icon('star')) : null));
  };
  const totalLive = areas.reduce((n, a) => n + a.live.length, 0);
  const lead = !totalLive ? 'Your boards are empty.'
    : `${areas.length} area${areas.length === 1 ? '' : 's'}, ${totalLive} open card${totalLive === 1 ? '' : 's'}. ${allDue.length ? `${allDue.length} with a deadline; the next is “${allDue[0].c.title}”, ${fmtDue(allDue[0].d).rel || fmtDue(allDue[0].d).when}.` : 'None has a deadline yet.'}`;
  const body = h('div', { class: 'qv-body qa' },
    h('p', { class: 'qa-lead' }, lead),
    allDue.length ? h('section', { class: 'qv-sec' }, h('h3', {}, 'Deadlines', h('span', { class: 'qv-n' }, allDue.length)), h('ul', { class: 'qv-list' }, allDue.slice(0, 6).map(x => dueRow(x, x.a)))) : null,
    h('section', { class: 'qv-sec' }, h('h3', {}, 'By life area'),
      h('div', { class: 'qa-grid' }, areas.map(a => {
        const goals = a.live.filter(c => c.type === 'goal');
        const next = a.due[0];
        return h('article', { class: 'qa-area', style: { '--tab-color': a.t.color } },
          h('header', {}, h('span', { class: 'qv-dot' }), h('h4', {}, a.t.name),
            h('button', { class: 'chip qa-open', type: 'button', onclick: () => { m.close(); goTab(a.t); } }, 'Open')),
          h('p', { class: 'qa-counts' }, [goals.length && `${goals.length} goal${goals.length === 1 ? '' : 's'}`, a.live.length - goals.length && `${a.live.length - goals.length} other`, a.cards.length - a.live.length && `${a.cards.length - a.live.length} done`].filter(Boolean).join(' · ') || 'Empty'),
          goals.length ? h('ul', { class: 'qa-goals' }, goals.slice(0, 3).map(g => h('li', {}, h('button', { class: 'qa-goal', type: 'button', onclick: () => { m.close(); open(g); } }, starred(g) ? icon('star') : icon('target'), h('span', {}, g.title))))) : null,
          h('div', { class: 'qa-flags' },
            next ? h('span', { class: `qa-flag ${fmtDue(next.d).late ? 'late' : fmtDue(next.d).soon ? 'soon' : ''}` }, icon('calendar'), `${next.c.title}: ${fmtDue(next.d).rel || fmtDue(next.d).when}`) : h('span', { class: 'qa-flag quiet' }, icon('calendar'), 'No deadlines'),
            a.pri.length ? h('span', { class: 'qa-flag' }, icon('star'), `${a.pri.length} priorit${a.pri.length === 1 ? 'y' : 'ies'}`) : null,
            a.look.length ? h('span', { class: 'qa-flag look' }, `${a.look.length} need${a.look.length === 1 ? 's' : ''} a look`) : null));
      }))),
    h('p', { class: 'qv-foot' }, icon('lock'), 'Made on this device. Deadlines come from dates and each goal’s Time-bound line.'));
  m = modal({ title: 'All areas', wide: true, className: 'qv-modal qa-modal', body, actions: [{ label: 'Done', kind: 'primary' }] });
}

// Sedi — first run: default structures, a short tour that teaches each move by doing it, and a small,
// consistent demo life (a 10K, a portfolio site, a friend) so every board shows how it's meant to be used.

import * as store from './store.js';
import { uuid, todayKey, dateKey, addDays, toast } from './util.js';
import { DEFAULT_TABS } from './boardly.js';
import { DEFAULT_CONTAINERS, EXAMPLE_GOALS, addExampleGoal } from './timely.js';

export function seedIfEmpty() {
  if (!store.isEmpty()) {
    // Repair missing structures without touching cards.
    if (!store.get('boardlyTabs')?.length) store.set('boardlyTabs', DEFAULT_TABS, { silent: true });
    if (!store.get('planContainers')) store.set('planContainers', DEFAULT_CONTAINERS(), { silent: true });
    return false;
  }
  const tabs = DEFAULT_TABS;
  store.set('boardlyTabs', tabs, { silent: true });
  store.setPref('boardlyTab', tabs[0].id);
  // Goals start as three worked examples, so the Goals board shows what a finished goal looks like.
  store.set('planContainers', { ...DEFAULT_CONTAINERS(), goals: [] }, { silent: true });
  const ideas = { id: uuid(), name: 'Ideas', color: '#A796CB', x: 300, y: 40 };
  store.set('brainFolders', [ideas], { silent: true });
  const reading = { id: uuid(), name: 'Reading' };
  store.set('linkFolders', [reading], { silent: true });

  seedTour();
  seedDemo();
  const help = new URL('welcome/help.html', location.href).href;
  store.createCard({ type: 'link', tool: 'brainly', title: 'Sedi help and FAQ', description: help, meta: { url: help, host: location.host, linkFolderId: reading.id, order: 0 } }, { silent: true, log: false });
  store.set('onboarded', true, { silent: true });
  return true;
}

/** Bring the starter cards back (only those), to walk the whole tour again. Your own cards aren't touched. */
export function resetTour() {
  const old = store.cardsWhere(c => c.meta?.tour || /^(1[0-5]|[1-9]) · /.test(c.title || ''));
  for (const c of old) store.deleteCard(c.id, { silent: true });
  seedTour();
  store.notify({ reason: 'tour' });
  toast('The tour cards are back. Start with 1 in Taskly.');
  location.hash = '#/taskly';
}

const ensure = (key, match, make) => {
  const list = store.get(key, []) || [];
  const found = list.find(match);
  if (found) return found;
  const x = make();
  store.set(key, [...list, x], { silent: true });
  return x;
};

function seedTour() {
  const tabs = store.get('boardlyTabs', []);
  const first = tabs[0], chores = tabs.find(t => /chore/i.test(t.name)) || tabs[1] || first;
  const projects = store.get('planContainers', {})?.projects || [];
  const firstList = projects[0];
  ensure('brainFolders', f => /ideas/i.test(f.name), () => ({ id: uuid(), name: 'Ideas', color: '#A796CB', x: 300, y: 40 }));
  const c = (p) => store.createCard({ ...p, meta: { ...p.meta, tour: true } }, { silent: true, log: false });
  const now = new Date();
  const nextHour = Math.min(22, now.getHours() + 1) * 60;
  // Each card: the move first (that's what the card shows), then exactly where you are and what kind of card
  // it is, then where to go next. Hints match the device: tap and hold on a phone, click on a computer.
  const touch = matchMedia('(hover: none)').matches;
  const T = (tap, click) => touch ? tap : click;
  const card = (move, where, next) => `${move}\n\n${where}\n\nNext: ${next}`;

  // Taskly
  c({ type: 'task', tool: 'taskly', title: '1 · Start here', description: card('Drag me into the In progress column.', 'You’re in Taskly, your to-do list. I’m a task: something to do, sitting in the To do column. These numbered cards are a short tour; each teaches one move.', 'card 2, just below where I was.'), meta: { columnId: 'todo', order: 0 } });
  c({ type: 'task', tool: 'taskly', title: T('2 · Tap me', '2 · Click me'), description: card(`${T('Tap', 'Click')} me to open my details. Change my title to one real thing you want to do today, then Save.`, 'Still in Taskly, To do column. Every card opens the same way, in every tool.', 'card 3.'), meta: { columnId: 'todo', order: 1 } });
  c({ type: 'task', tool: 'taskly', title: '3 · Tick my circle', description: card(`${T('Tap', 'Click')} the round check on my left.`, 'Done tasks slide into Completed, with a little cheer. You can also drag a task straight into Completed.', 'card 4.'), meta: { columnId: 'todo', order: 2 } });
  c({ type: 'task', tool: 'taskly', title: '4 · Trash me', description: card(T('Hold and drag me: a bin appears at the bottom. Drop me in it.', 'Drag me onto the bin in the bottom-right corner.'), 'You’ll hear a crunch. Changed your mind? Press Undo in the message that appears.', 'card 5, in the Backlog column.'), meta: { columnId: 'todo', order: 3 } });
  c({ type: 'task', tool: 'taskly', title: '5 · Why so small?', description: card('Read me, then leave me here.', 'Taskly’s columns only hold what fits on screen, on purpose. When one fills up, finish, move or drop something. Small lists get done.', 'open Boardly, the second tool, for card 6.'), meta: { columnId: 'backlog', order: 0 } });

  // Boardly
  c({ type: 'note', tool: 'boardly', title: '6 · Life by area', description: card(`Drag me anywhere on this board. Then ${T('tap', 'click')} the active tab’s name, up top, to rename it.`, `You’re in Boardly, on the ${first?.name || 'first'} tab. Each tab is one area of your life. I’m a note: something to remember. Boards also hold goals and tasks.`, 'open the goal card “7 · Run a 10K”.'), meta: { tabId: first?.id, x: 276, y: 32 } });
  c({
    type: 'goal', tool: 'boardly', title: '7 · Run a 10K', description: card(`${T('Tap', 'Click')} me to see a goal written the SMART way.`, 'I’m a goal: something you’re working toward. Specific, measurable, achievable, relevant, time-bound. For the full how-to, see “How to set a good goal” in Timely → Planning → Goals.', '“8 · Buy running shoes”, just below me.'), meta: {
      tabId: first?.id, x: 32, y: 32,
      smart: { specific: 'Run a 10K race without walking', measurable: 'Finish a timed 10K', achievable: 'Three runs a week, building 10% weekly', relevant: 'More energy and better sleep', timebound: 'By the end of May' },
    },
  });
  c({ type: 'task', tool: 'boardly', title: '8 · Buy running shoes', description: card(`Drag me onto the ${chores?.name || 'Chores'} tab, up top, and let go.`, 'I’m a task on this board. A card dropped on a tab files itself there.', 'open Timely, the third tool, for card 9.'), meta: { tabId: first?.id, x: 32, y: 116 } });

  // Timely
  c({ type: 'event', tool: 'timely', title: '9 · Move me', description: card('Drag me to a new time, or pull my bottom edge to make me longer.', `You’re in Timely, on today (Daily, under Schedule). I’m a time block. ${T('Tap', 'Click')} an empty hour to add one; drag a to-do from Today’s plan onto an hour to give it a time.`, 'card 10, pinned at the top under Any time.'), meta: { date: todayKey(), start: nextHour, dur: 30 } });
  c({ type: 'event', tool: 'timely', title: '10 · Add me to a calendar', description: card(T('Tap me, then choose Add to calendar.', 'Hover me and press the calendar button, or open me and choose Add to calendar.'), 'I’m a daily reminder: something for today with no set time. Sending me to Google or Apple Calendar keeps your calendar in step.', 'press Planning, at the top of Timely, for card 11.'), meta: { kind: 'reminder', date: todayKey(), start: null } });
  if (firstList) c({ type: 'task', tool: 'timely', title: '11 · Move me along', description: card(`Drag me into the “${projects[1]?.name || 'next'}” list.`, `You’re in Timely → Planning → Projects. Lists run left to right; move cards along as the work moves. Next door, Goals holds three worked example goals.`, 'open Brainly, the fourth tool, for card 12.'), meta: { board: 'projects', containerId: firstList.id, order: 0 } });

  // Brainly (notes here are rich text)
  c({ type: 'note', tool: 'brainly', title: '12 · Open me and talk', description: `<div>${T('Tap', 'Click')} me to open me, then press the <b>microphone</b> and say a sentence: it types for you.</div><div><br></div><div>You’re in Brainly, where notes and links live. I’m a note; notes stay small until you open them.</div><div><br></div><div>Next: card 13, just below me.</div>`, meta: { x: 32, y: 40, emoji: '💡' } });
  c({ type: 'note', tool: 'brainly', title: '13 · File me in Ideas', description: '<div>Drag me onto the <b>Ideas</b> folder.</div><div><br></div><div>Folders keep notes together. To save a web page, paste its address into <b>Paste a link</b>.</div><div><br></div><div>Next: the Universal Board, card 14.</div>', meta: { x: 32, y: 180, emoji: '🗂️' } });

  // Universal Board
  c({ type: 'note', tool: 'universal', title: '14 · Drag me into Brainly', description: card(T('Hold me, drag me onto Brainly in the bar at the bottom, and let go.', 'Drag me onto Brainly in the tool buttons on the right.'), 'This is the Universal Board: a pocket that follows you into every tool. I’m a note here, and I’ll turn into a Brainly note.', 'card 15.'), meta: { order: 0 } });
  c({ type: 'note', tool: 'universal', title: '15 · Meet the atom', description: card(`${T('Tap', 'Click')} the atom at the bottom and type “add call mom to my to do”, or hold it and say it.`, 'The atom is your assistant. Ask is for one thing: find, summarize, or one change. Unload is for everything on your mind at once; you tick what to keep. It always asks before changing anything. Your cards live only on this device, so download a backup from the menu now and then.', 'that’s the tour. Delete us whenever you like, or bring us back from the menu with Restart the tour.'), meta: { order: 1 } });
}

/** A small, consistent life to look at: the same three goals show up on Goals, Boardly, the week and in notes. */
function seedDemo() {
  const tabs = store.get('boardlyTabs', []);
  const byName = n => tabs.find(t => t.name === n) || tabs[0];
  const c = p => store.createCard(p, { silent: true, log: false });
  const goals = EXAMPLE_GOALS();
  for (const g of goals.slice(0, 3)) addExampleGoal(g, { silent: true });
  const projects = store.get('planContainers', {})?.projects || [];
  if (projects[0]) c({ type: 'task', tool: 'timely', title: 'Portfolio: pick a simple template', meta: { board: 'projects', containerId: projects[0].id, order: 1 } });
  if (projects[1]) c({ type: 'task', tool: 'timely', title: 'Portfolio: write case study #1', meta: { board: 'projects', containerId: projects[1].id, order: 0 } });

  // Boardly: one card per area, tied to the goals.
  c({ type: 'goal', tool: 'boardly', title: 'Launch my portfolio site', description: 'Three case studies, live by mid-March. The plan lives in Timely → Planning → Goals.', meta: { tabId: byName('Work').id, x: 32, y: 32 } });
  c({ type: 'note', tool: 'boardly', title: 'Case study ideas', description: 'Café rebrand: before and after\nBooking app: cut sign-up from 5 steps to 2\nAnnual report: from 40 pages to one scroll', meta: { tabId: byName('Work').id, x: 276, y: 32 } });
  c({ type: 'task', tool: 'boardly', title: 'Text Sam about coffee', meta: { tabId: byName('Relationships').id, x: 32, y: 32 } });
  c({ type: 'task', tool: 'boardly', title: 'Renew passport', meta: { tabId: byName('Admin').id, x: 32, y: 32 } });

  // Taskly backlog: a couple of real next moves.
  c({ type: 'task', tool: 'taskly', title: 'Book a physio check for my knee', meta: { columnId: 'backlog', order: 1 } });

  // Timely: this week, with the goals in it.
  const t = new Date(); t.setHours(0, 0, 0, 0);
  const nextDow = (dow, min = 1) => { let d = addDays(t, min); while (d.getDay() !== dow) d = addDays(d, 1); return dateKey(d); };
  c({ type: 'event', tool: 'timely', title: 'Long run', meta: { date: nextDow(6), slot: 'morning', start: 8 * 60, dur: 60, itemType: 'task', recurrence: 'weekly', doneDates: [] } });
  c({ type: 'event', tool: 'timely', title: 'Write case study #1', meta: { date: nextDow(3), start: 14 * 60, dur: 90, itemType: 'work' } });
  c({ type: 'event', tool: 'timely', title: 'Coffee with Sam', meta: { date: nextDow(5), start: 17 * 60 + 30, dur: 60, itemType: 'meeting' } });

  // Brainly: a note that belongs to a goal.
  c({ type: 'note', tool: 'brainly', title: 'Books to read', description: '<div>For the 12-books goal:</div><ul><li>The Creative Act, Rick Rubin</li><li>Four Thousand Weeks, Oliver Burkeman</li><li>Tomorrow, and Tomorrow, and Tomorrow, Gabrielle Zevin</li></ul>', meta: { x: 300, y: 200, emoji: '📚' } });
}

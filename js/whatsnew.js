// Sedi — what's new, shown once, in place. When a feature ships, the first time you're somewhere it lives,
// the page softly dims, a ring of light draws itself around the thing that changed, and two lines say what
// it does (sometimes the feature shows itself off, too). Any click carries on. Each one appears once, at
// most one at a time, never while you're typing or dragging, and only after you've settled for a moment.
// People new to Sedi don't get these: the welcome tour already covers everything.

import * as store from './store.js';
import { h, icon, modal } from './util.js';

const GAP_MS = 3 * 60e3;      // at least this long between two of them
const SETTLE_MS = 1400;       // you've been still on the page this long

// Newest last. `where` is a route ('*' = anywhere); `target` is what gets the spotlight.
// Tour steps (the sandbox's "what's new" walk-through) also carry `go` (take you there) and `show` (do it for you).
const atom = () => import('./assistant.js');
const view = (route, prefs = {}) => async () => {
  if (location.hash !== `#/${route}`) { location.hash = `#/${route}`; await new Promise(r => setTimeout(r, 350)); } // a tool sets itself up when it opens
  Object.entries(prefs).forEach(([k, v]) => store.setPref(k, typeof v === 'function' ? v() : v));
  store.notify();
};
const tomorrow = () => { const d = new Date(); d.setDate(d.getDate() + 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

// Live demos for the writing helpers: a real budget note, opened, so the step can point at the real thing.
async function budgetNote() {
  await view('brainly')();
  let c = store.cardsWhere(x => x.tool === 'brainly' && x.title === 'January budget')[0];
  if (!c) c = store.createCard({ type: 'note', tool: 'brainly', title: 'January budget', description: '<div>Rent: $1,450</div><div>Groceries: $380.50</div><div>Phone: $45</div><div>Save for the trip in March, and ask Sam about splitting the cabin.</div><div>Each month: $1,450 + 380.50 + 45 = $1,875.50</div>', meta: { emoji: '💳' } });
  (await import('./brainly.js')).openNote(c.id);
  await new Promise(r => setTimeout(r, 650));
  return document.querySelector('.modal .rich-editor');
}
const demoHighlight = async () => {
  const ed = await budgetNote();
  const line = ed && [...ed.querySelectorAll('div')].find(d => /trip/.test(d.textContent));
  if (!line) return;
  const r = document.createRange(); r.selectNodeContents(line);
  const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
  document.dispatchEvent(new MouseEvent('mouseup'));
  await new Promise(res => setTimeout(res, 150));
};
const demoMove = async () => {
  await view('home')();
  let c = store.cardsWhere(x => x.title === 'Book flights to Lisbon')[0];
  if (!c) c = store.createCard({ type: 'task', tool: 'taskly', title: 'Book flights to Lisbon', meta: { columnId: 'backlog' } });
  (await import('./cards.js')).openMoveDialog(c.id);
  await new Promise(r => setTimeout(r, 400));
  [...document.querySelectorAll('.modal .mp-tab')].find(t => /Timely/.test(t.textContent))?.click();
  await new Promise(r => setTimeout(r, 600)); // let the dialog finish opening, so the highlight lands on the button
  document.querySelector('.modal .mp-track')?.scrollTo({ left: 0 });
};

const DEC29 = [
  { id: '2026-12-29-ask-notes', where: '*', target: '.assistant-token', go: view('home'), title: 'Ask about your notes',
    body: 'Ask Atom a question, like “when does my car insurance renew?” It answers with the line from your note, and a link to it. Locked notes are never read.',
    show: async () => (await atom()).atomDemo({ ask: 'when does my car insurance renew?' }) },
  { id: '2026-12-29-sum-groups', where: '*', target: '.assistant-token', go: view('home'), title: 'Summarize a whole group',
    body: 'Say “summarize my goals”, “my tasks”, “this week”, or a board or folder name. Atom ticks those cards for you, and you press Summarize.',
    show: async () => (await atom()).atomDemo({ ask: 'summarize my goals' }) },
  { id: '2026-12-29-sum-look', where: '*', target: '.assistant-token', go: view('home'), title: 'A new summary',
    body: 'Summaries now read like a briefing: the gist first, then key points, then dates and details. For a group: counts, what’s coming up, and a line per card.',
    show: async () => { const c = store.allCards().find(x => x.title === 'Call with Priya'); if (c) (await import('./summaries.js')).openSummary([c]); } },
  { id: '2026-12-29-unload', where: '*', target: '.assistant-token', go: view('home'), title: 'Unload understands rambling',
    body: 'Talk the way you think. “Um”, “uh” and “you know” never show. “The sink is leaking” becomes “Fix the sink”. “Clear small talk” removes the chit-chat in one tap, and you can switch to typing any time.',
    show: async () => (await atom()).atomDemo({ unload: 'um okay so testing testing. I need to call the dentist on Friday, and uh the kitchen sink is leaking, and we’re out of oat milk. that’s about it' }) },
  { id: '2026-12-29-routine-day', where: 'timely', target: '.event-block.is-routine', go: view('timely', { timelyMode: 'schedule', timelyView: 'day', timelyAnchor: tomorrow }), title: 'Change a routine for one day',
    body: 'Open one day of a routine and choose “Just this day” or “Every day it repeats”. Dragging or stretching one day now moves only that day.',
    show: () => document.querySelector('.event-block.is-routine')?.click() },
  { id: '2026-12-29-plan-scroll', where: 'timely', target: '.plan-weekplan', go: view('timely', { timelyMode: 'schedule', timelyView: 'week', timelyAnchor: () => tomorrow() }), title: 'Long plans scroll',
    body: 'The Weekly and Monthly plans used to cut off after about ten items, along with the box to add more. Now the list scrolls and the box stays put.',
    show: () => { const l = document.querySelector('.plan-weekplan .day-plan-list'); l?.scrollTo({ top: l.scrollHeight, behavior: 'smooth' }); } },
  { id: '2026-12-29-more', where: 'timely', target: '.wk-more', go: view('timely', { timelyMode: 'schedule', timelyView: 'week', weekMode: 'parts', timelyAnchor: () => tomorrow() }), title: 'Nothing hides in a full slot',
    body: 'When a part of the day is full, “+N more” always shows. Before, it could be cut off at the bottom of the cell.',
    show: () => document.querySelector('.wk-more')?.click() },
  { id: '2026-12-29-month-calm', where: 'timely', target: '.month-grid', go: view('timely', { timelyMode: 'schedule', timelyView: 'month' }), title: 'A calmer month',
    body: 'Each day now says what’s on it in words, not dots. Monthly shows only monthly routines and one-off plans. Click a day to see all of it, routines included.',
    show: () => { const c = [...document.querySelectorAll('.month-cell.has-items:not(.past)')][1] || document.querySelector('.month-cell.has-items:not(.past)'); c?.click(); } },
  { id: '2026-12-29-week-day', where: 'timely', target: '.week-day-head.can-open', go: view('timely', { timelyMode: 'schedule', timelyView: 'week', timelyAnchor: () => tomorrow() }), title: 'Open a whole day from the week',
    body: 'Click a day’s name to scan all of it, hour by hour. The week itself stays light: daily routines live in Daily.',
    show: () => document.querySelector('.week-day-head.can-open')?.click() },
  { id: '2026-12-29-short', where: 'timely', target: '.event-block', go: view('timely', { timelyMode: 'schedule', timelyView: 'day', timelyAnchor: tomorrow }), title: 'Shorter lengths',
    body: 'Open anything on your schedule and set its length to 5, 10 or 20 minutes. Dragging still moves in 15-minute steps.',
    show: () => { document.querySelector('.event-block:not(.is-routine)')?.click(); setTimeout(() => { const sel = [...document.querySelectorAll('.modal select')].find(x => [...x.options].some(o => o.value === '10')); if (sel) { sel.value = '10'; sel.focus(); } }, 400); } },
  { id: '2026-12-29-taskly-check', where: 'taskly', target: '.task-card .task-check', go: view('taskly'), title: 'Every task has its circle',
    body: 'Tick any task to finish it, whichever column it’s in. In Completed the circle stays ticked: tap it and the task goes back to To do.' },
  { id: '2026-12-29-folder-sum', where: 'brainly', target: '.b-folder', go: view('brainly'), title: 'Summarize a whole folder',
    body: 'Open a folder and press Summarize at the top. Its notes come back as one briefing, with what’s coming up. Inside a note, Summarize now stands out too.',
    show: () => { const f = [...document.querySelectorAll('.b-folder')].find(x => /Life admin/.test(x.textContent)) || document.querySelector('.b-folder'); f?.click(); setTimeout(() => document.querySelector('.fv-sum')?.click(), 700); } },
  { id: '2026-12-29-folder-color', where: 'brainly', target: '.b-folder .bf-color', go: view('brainly'), title: 'Folder colours you can see',
    body: 'Each folder’s colour is now a clear swatch in its corner. Click it to pick a new one. It’s also right by the name when the folder is open, and the dots for what’s inside are easier to read.',
    show: () => document.querySelector('.b-folder .bf-color')?.click() },
  { id: '2026-12-29-brainly-look', where: 'brainly', target: '.brain-canvas > .b-folder', go: view('brainly'), title: 'A calmer, richer Brainly',
    body: 'Notes are clean sheets of paper now, with nothing running through the words. Folders look like real folders, with a page peeking out, so you can tell them apart at a glance.' },
  { id: '2026-12-29-folder-dots', where: 'brainly', target: '.brain-canvas > .b-folder .f-dots', go: view('brainly'), title: 'Dots that match what’s inside',
    body: 'The dots on a folder now follow the same order you see when you open it, newest first. A folder inside shows as a small square in its own colour.' },
  { id: '2026-12-29-note-mic', where: 'brainly', target: '.brain-canvas > .b-note', go: view('brainly'), title: 'Speak into a note',
    body: 'Hover a note and a mic appears at the start of its last line. Press it and talk: your words land in the note without opening it. Inside a note, the mic now comes first on the toolbar.' },
  { id: '2026-12-29-atom-search', where: '*', target: '.assistant-token', go: view('home'), title: 'Search from Atom',
    body: 'Open Atom and there’s a search bar, like Brainly’s. Click it or just start typing: results drop down by tool, with your words highlighted. The mic is still right there.',
    show: () => document.querySelector('.assistant-token')?.click() },
  { id: '2026-12-29-board-cards', where: 'boardly', target: '.board-canvas > .tile', go: view('boardly'), title: 'Cleaner cards',
    body: 'Goals, tasks and notes now share one calm card. A small tinted icon tells them apart, and long titles wrap instead of breaking off.' },
  { id: '2026-12-29-board-note', where: 'boardly', target: '.board-canvas > .note-card', go: view('boardly'), title: 'A real note view',
    body: 'Click a note to write in it, with the same editor as Brainly. Select words and the formatting tools appear, or press Aa to keep them out. The expand button fills the screen.',
    show: () => document.querySelector('.board-canvas > .note-card .note-toggle')?.click() },
  { id: '2026-12-29-goal-read', where: 'timely', target: '.goal-ct', go: view('timely', { timelyMode: 'plan', timelyPlan: 'goals' }), title: 'Goals, easier to read',
    body: 'Each goal shows its whole name, how far along it is in plain words, and its plan under two simple labels: why it matters, and what you’ll do when it gets hard.' },
  { id: '2026-12-29-goal-fast', where: 'timely', target: '.goal-ct', go: view('timely', { timelyMode: 'plan', timelyPlan: 'goals' }), title: 'Set a goal in seconds',
    body: 'New goal now asks four plain questions. Tap a date like In 3 months, finish one “If … then I’ll …” sentence, and press Create goal now whenever you’ve said enough.' },
  { id: '2026-12-29-focus-clear', where: 'timely', target: '.focus-switch', go: view('timely', { timelyMode: 'schedule', timelyView: 'day' }), title: 'Focus that explains itself',
    body: 'Turn on Focus and a note says what’s showing and how much is tucked away. Faded things keep their names: hover one and press Keep to bring it back, or Show everything.' },
  { id: '2026-12-29-anytime-line', where: 'timely', target: '.allday:not(.empty), .day-scroll', go: view('timely', { timelyMode: 'schedule', timelyView: 'day' }), title: 'Any time, lined up',
    body: 'The Any time row is now the top of the day itself, lined up with the hours and the blocks below it.' },
  { id: '2026-12-29-taskly-cards', where: 'taskly', target: '.task-card', go: view('taskly'), title: 'Sharper task cards',
    body: 'Task cards now match the rest of Sedi: a crisp title, a plain preview line, a finer circle and a soft lift when you hover.' },
  { id: '2026-12-29-tool-icons', where: '*', target: '.view-title, .assistant-token', title: 'One icon per tool',
    body: 'Each tool now wears the same icon everywhere: in the side rail, at the top of its page, in Move to… and in search results.' },
  { id: '2026-12-29-one-look', where: '*', target: '.view-title', title: 'One look across Sedi',
    body: 'Cards in every tool now share one style: white, softly lifted, with the same type and spacing. Moving between tools feels like one app.' },
  { id: '2026-12-29-link-labels', where: 'brainly', target: '.links-dash', go: view('brainly'), title: 'Links that name themselves',
    body: 'Paste a link anywhere in Brainly with ⌘V, or drag one onto a folder. Sedi names it from the address, on your device: the site, a readable title and an emoji. Nothing is fetched from the site.' },
  { id: '2026-12-31-link-colors', where: 'brainly', target: '.links-dash .link-card', go: view('brainly'), title: 'Give a link a colour',
    body: 'Click a link’s icon: a row of colours sits above the emoji. Pick one and the link takes on a soft tint, so links are easy to tell apart.',
    show: () => document.querySelector('.links-dash .link-card .link-badge-btn')?.click() },
  { id: '2026-12-31-glossary', where: '*', target: '.assistant-token', go: view('home'), title: 'Ask Atom what something means',
    body: 'Ask Atom “What is time blocking?” (or a brain dump, a weekly review, a SMART goal…). It explains it in a line, then Show me how walks you through doing it in Sedi. The same list is under Help → Glossary.' },
  { id: '2026-12-31-quick-view', where: 'boardly', target: '.tab-quick', go: view('boardly'), title: 'Quick view for a board',
    body: 'Tap Quick view to see a board at a glance: what you starred as a priority, what needs a look (just a title, or untouched for two weeks), and a one-line summary of every card.' },
  { id: '2026-12-31-all-areas', where: 'boardly', target: '.areas-btn', go: view('boardly'), title: 'All areas at a glance',
    body: 'Tap All areas to see every life area side by side: its goals, what needs a look, and the next deadline. Deadlines across all areas are listed at the top, soonest first, taken from dates and each goal’s Time-bound line.' },
  { id: '2026-12-31-board-focus', where: 'boardly', target: '.tab-focus', go: view('boardly'), title: 'Focus for a board',
    body: 'Tap Focus (or press F) and only your priorities and anything due in the next two weeks stay bright. Everything else fades. Hover a faded card and tap Keep to star it.' },
  { id: '2026-12-31-board-tips', where: 'boardly', target: '.tab-quick', go: view('boardly'), title: 'Suggestions for each board',
    body: 'Quick view now suggests what would help this board most: a goal with no deadline, nothing starred, too many open tasks. Each suggestion has Show me, which walks you through doing it in Sedi.' },
  { id: '2026-12-31-week-glance-v3', where: 'timely', target: '.wk2', go: view('timely', { timelyMode: 'schedule', timelyView: 'week' }), title: 'One clean week',
    body: 'Weekly lines up the whole week: Any time on top, then Morning, Noon, Afternoon, Evening and Night for every day. Today and the part of the day you’re in are highlighted. Each part says how much time is free, and it goes down as you add things. Click a day or a part to see the times.' },
  { id: '2026-12-31-plan-detail', where: 'timely', target: '.ct-detail', go: view('timely', { timelyMode: 'plan', timelyPlan: 'projects', planLayout: { projects: 'columns', goals: 'columns' } }), title: 'Details for a project or goal',
    body: 'The open button on any project or goal opens its details: a logo, name, priority, a finish-by date, a description you can format with headings, bold, italics and lists, and every task or step.' },
  { id: '2026-12-31-plan-priority', where: 'timely', target: '.plan-focus', go: view('timely', { timelyMode: 'plan', timelyPlan: 'projects', planLayout: { projects: 'columns', goals: 'columns' } }), title: 'Priorities and Focus for projects',
    body: 'Tap the star on a project or goal to make it high priority. Focus then shows only the high-priority ones, so the board is just what matters now.' },
  { id: '2026-12-31-plan-cards', where: 'timely', target: '.pcards', go: view('timely', { timelyMode: 'plan', timelyPlan: 'projects', planLayout: { projects: 'cards', goals: 'cards' } }), title: 'Projects as cards',
    body: 'Switch to Cards for a visual board: each project has a logo, its progress and finish-by date. Hover a card to see its open tasks; click it for the details.' },
  { id: '2026-12-31-goal-cards', where: 'timely', target: '.pcards', go: view('timely', { timelyMode: 'plan', timelyPlan: 'goals', planLayout: { projects: 'cards', goals: 'cards' } }), title: 'Goals as cards',
    body: 'Goals as cards show progress, the deadline and the next step. Click one to open it into its steps.' },
  { id: '2026-12-31-habits-boxes', where: 'timely', target: '.pcards', go: view('timely', { timelyMode: 'plan', timelyPlan: 'goals', planLayout: { projects: 'cards', goals: 'cards' } }), title: 'Turn a step into a habit or a time box',
    body: 'In a goal’s details, any step can become a small habit (daily, weekdays or weekly, in Daily) or a time box: 30 minutes in your next free slot. “What’s a habit?” walks you through it.' },
  { id: '2026-12-31-builder-per-project', where: 'timely', target: '.builder-switch', go: view('timely', { timelyMode: 'plan', timelyPlan: 'projects', planLayout: { projects: 'columns', goals: 'columns' } }), title: 'Builder mode per project',
    body: 'With Builder mode on, each project’s details have a switch to turn it off for just that project, so the repo and Ship buttons only show where you build.' },
  { id: '2026-12-31-highlight-card-v2', where: 'brainly', target: '.sel-card-chip', go: demoHighlight, title: 'Highlight to make a card',
    body: 'Select any passage in a note (here, the line about the trip) and a Make it a card button appears. Tap it and that passage becomes its own card on the Universal Board, with Move to send it anywhere.' },
  { id: '2026-12-31-calculator-v2', where: 'brainly', target: '.modal .calc-res, .modal .calc-total', go: budgetNote, title: 'A calculator in your notes',
    body: 'Type a sum in a note, like “1450 + 380.50 + 45”. The answer floats beside it as you type; press = and it settles into the line. A note with a few amounts, like this budget, shows their total underneath.' },
  { id: '2026-12-31-move-new-v2', where: '*', target: '.modal .mp-new', go: demoMove, title: 'Make a new place from Move to',
    body: 'In Move to…, each tool’s row starts with New: a category, a project, a goal or a folder. Tap it, type a name, press Enter, and the card moves straight into it when you tap Move.' },
  { id: '2026-12-31-shortcuts-v3', where: '*', target: '.assistant-token', go: view('home'), title: 'Keyboard shortcuts',
    body: 'One key, one meaning, and only when you’re not typing: T task, G goal, N note, P project, F Focus. H goes Home, A talks to Atom, / types to Atom, S dictates a note. Press K to see them all.' },
  { id: '2026-12-31-folders-v3', where: 'brainly', target: '.b-folder', go: view('brainly'), title: 'Folders, redesigned inside',
    body: 'Open a folder and everything inside is a tile with its name underneath, like an app folder: folders first, then notes, then New note and New folder at the end. The folder is frosted and tinted in its own colour. Link folders match.' },
  { id: '2026-12-31-sedi-help-v2', where: '*', target: '.help-btn, [data-navoro-trigger]', go: view('home'), title: 'Sedi Help',
    body: 'Help is now Sedi Help, in Sedi’s own look. Ask how to do anything, or browse by tool, and it walks you through it on screen. It runs on this device.' },
  { id: '2026-12-31-week-rank-v2', where: 'timely', target: '.wk2', go: view('timely', { timelyMode: 'schedule', timelyView: 'week' }), title: 'A calmer, ranked week',
    body: 'Each part of the day shows what matters first: starred things, then meetings and appointments, then tasks. Routines fold into one quiet line, the rest wait behind “+N more”, and pointing at an empty part shows a dashed Free slot with the room left (today shows them all). Night only appears when something’s in it. Monthly ranks the same way.' },
  { id: '2026-12-31-folder-back-v2', where: 'brainly', target: '.b-folder', go: view('brainly'), title: 'Folders: Back, Move out and matching colours',
    body: 'Inside a folder within a folder, Back takes you up a level. Move out lives in the folder’s ⋯ menu and says where it goes. Notes in a folder share its colour: the swatch, the dots outside and the tiles inside are the same colour, unless you give a note its own.' },
  { id: '2026-12-31-quiet-nudge', where: 'timely', target: '.view-head, .timely-head', go: view('timely', { timelyMode: 'schedule', timelyView: 'day' }), title: 'A quieter “running behind”',
    body: 'If things slip by, Daily mentions it once a day, quietly. × hides it for today, and “Don’t remind me” turns it off (you can turn it back on in Push back). Push back always works by hand.' },
  { id: '2027-01-01-month-even', where: 'timely', target: '.wk2', go: view('timely', { timelyMode: 'schedule', timelyView: 'week' }), title: 'An even month',
    body: 'Every week of the month is the same height and the whole month fits the screen. Each day shows its first thing; the rest is one click away.' },
  { id: '2027-01-01-brainly-bar', where: 'brainly', target: '.btools', go: view('brainly'), title: 'New note, New folder, and More',
    body: 'Adding lives on the notes board now, top right, like Boardly’s Add bar. The header keeps just the title and the search. ⋯ More holds Brainly’s settings, starting with the palette.' },
  { id: '2027-01-01-folder-delete', where: 'brainly', target: '.b-folder', go: view('brainly'), title: 'Deleting a folder, made clear',
    body: 'Delete folder… asks one plain question when the folder holds things: Keep them (they move up a level, only the folder goes) or Delete everything. Both can be undone. Folders in My links work the same way.' },
  { id: '2027-01-01-note-back', where: 'brainly', target: '.b-folder', go: view('brainly'), title: 'Back from a note to its folder',
    body: 'Open a note from inside a folder and a Back button, with the folder’s name, takes you straight back to it.' },
  { id: '2027-01-01-note-title', where: 'boardly', target: '.board-canvas > .note-card', go: view('boardly'), title: 'Long note titles, in full',
    body: 'A note’s title now wraps onto more lines instead of cutting off, in the note and when it’s expanded. On Boardly, notes are the same width as goals and tasks, and an expanded note is a comfortable reading width.' },
  { id: '2027-01-01-plans-color-v4', where: 'timely', target: '.side-plan', go: view('timely', { timelyMode: 'schedule', timelyView: 'week' }), title: 'Each plan has its colour',
    body: 'Daily is blue, Weekly is gold and Monthly is green, each a soft card. Each plan shows how many places are used: 10 for Daily, 15 for Weekly, 20 for Monthly.' },
  { id: '2027-01-01-plans-move-v3', where: 'timely', target: '.plan-switch', go: view('timely', { timelyMode: 'schedule', timelyView: 'day' }), title: 'Move, or ask when',
    body: 'Drag an item onto another plan’s tab, or click ↔ on it: move it to another plan, or pick Give it a day and time… to put it on the calendar.' },
  { id: '2027-01-01-locked-notes-v5', where: 'brainly', target: '.bt-more', go: view('brainly'), title: 'Locked, quietly',
    body: 'Locked notes and folders look like everything else on the board: a short lock animation plays when you lock one, and it asks for your passcode only when you open it. ⋯ More → Locked notes and folders lists them all.' },
  { id: '2027-01-01-palettes-v8', where: 'brainly', target: '.bt-more', go: view('brainly'), title: 'Soft palettes, or make your own',
    body: 'Under ⋯ More → Palette: Seafoam, Lagoon, Mint, Lilac, Peach and more. Or choose Make your own palette and pick four colours with the colour wheel, a hex code, or a name like coral.' },
  { id: '2027-01-01-folder-colour', where: 'brainly', target: '.board-canvas', go: view('brainly'), title: 'Folder colour, inside the folder',
    body: 'Open a folder and click the colour dot at the top to change its colour, with Undo if you change your mind. It works in My links folders too. PDFs and pictures now get an emoji instead of a tiny preview.' },
  { id: '2027-01-01-soft-icons', where: 'boardly', target: '.board-canvas > .tile', go: view('boardly'), title: 'Softer icons',
    body: 'Card icons now use the same soft tint as Boardly, Taskly, Timely and Brainly, and sit centred on each card.' },
  { id: '2027-01-01-board-colors-v2', where: 'boardly', target: '.board-canvas > .tile', go: view('boardly'), title: 'Cards with their Add icons',
    body: 'Each card on a board wears its Add colour and icon: goals a green target, tasks a blue tick box, notes a yellow pencil.' },
  { id: '2027-01-01-report-bug', where: 'home', target: '.help-btn', go: view('home'), title: 'Report a bug',
    body: 'Something not working? Open Help and click Report a bug under the question box: it opens right there in Help, with a way back. Sedi writes a short email you send from your own mail app, with nothing from your cards or notes.' },
  { id: '2026-12-29-smart-quiet', where: 'boardly', target: '.board-canvas > .tile', go: view('boardly'), title: 'Goals without the homework',
    body: 'Open a goal and it’s just the goal and your notes. The five SMART questions wait behind “Shape it with SMART” until you want them.',
    show: async () => { const g = store.allCards().find(c => c.tool === 'boardly' && c.type === 'goal'); if (g) (await import('./boardly.js')).openSmart(g.id); } },
  { id: '2026-12-29-link-look', where: 'brainly', target: '.link-card', go: view('brainly'), title: 'Links look like links',
    body: 'Each link shows a link mark, its site and an arrow on hover. Click its icon to give it an emoji.',
    show: () => document.querySelector('.link-card .link-badge-btn')?.click() },
  { id: '2026-12-29-plan-arrows', where: 'timely', target: '.plan-viewport', go: view('timely', { timelyMode: 'plan', timelyPlan: 'projects' }), title: 'Arrows for your projects',
    body: 'Hover over the board and quiet arrows appear in the space beside it, so every project is one click away, even without a trackpad.',
    show: () => document.querySelector('.plan-edge-r:not([hidden])')?.click() },
  { id: '2026-12-29-board-drop', where: 'boardly', target: '.board-canvas > .tile', go: view('boardly'), title: 'Cards never hide each other',
    body: 'Drop a card right on top of another and it slides to the nearest open spot. A small overlap is fine, if you like tucking cards together.' },
];

const FEATURES = [
  { id: '2026-12-browse-help', where: '*', target: '.help-btn', title: 'Browse help by tool', body: 'Open Help to see every question, grouped by tool. Tap one and it shows you how.' },
  { id: '2026-12-restart-tour', where: '*', target: '.menu-btn', title: 'Take the tour again', body: 'Restart the tour, in this menu, brings back the numbered starter cards. Your own cards stay put.' },
  { id: '2026-12-atom-modes', where: '*', target: '.assistant-token', title: 'Atom has two modes', body: 'Ask is for one thing: find, summarize or a quick change. Unload is for everything at once: talk it out, then tick what to keep. Click any word Atom gets wrong to teach it.' },
  { id: '2026-10-magnet-dock', where: '*', target: '.universal-trigger', title: 'Toss it home', body: 'Drag Atom or this button anywhere. Let go near its spot and it clicks back into place.', demo: 'dock' },
  { id: '2026-10-day-side', where: 'timely', target: '.side-switch', title: 'Plan from your week', body: 'Switch to Week or Month here, then drag something onto a time.' },
  { id: '2026-10-categories', where: 'timely', target: '.event-block', title: 'Color by part of life', body: 'Open any block and pick a category, like Health or Work, to color it.' },
  { id: '2026-10-stretch', where: 'boardly', target: '.board-canvas > .tile:not(.note-card)', title: 'Stretch a card', body: 'Drag a card’s right edge to make it wider, so a long goal reads in full.' },
  { id: '2026-10-send-list', where: 'taskly', target: '.col-head .send-list', title: 'Hand off a list', body: 'Open any column in Claude or ChatGPT with everything typed in, or copy it. You press send there.' },
  ...DEC29,
];

const seen = () => new Set(store.pref('seenFeatures', []));
const markSeen = id => store.setPref('seenFeatures', [...seen(), id].slice(-200));
let lastShown = 0, showing = null, timer = null;

/** Call once at start. `fresh` = this is a brand-new Sedi (the tour covers what's new). */
export function initWhatsNew({ fresh = false } = {}) {
  if (store.pref('seenFeatures') == null) store.setPref('seenFeatures', fresh && !window.SEDI_SANDBOX ? FEATURES.map(f => f.id) : []);
  addEventListener('hashchange', schedule);
  schedule();
  // Sandbox only: the Sandbox badge walks through what's new, and it plays by itself the first time.
  if (window.SEDI_SANDBOX) {
    const pill = document.querySelector('.sandbox-pill');
    if (pill) { pill.setAttribute('role', 'button'); pill.tabIndex = 0; pill.title = 'See what’s new'; pill.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); openUpdates(); }); paintPill(); }
    // First time with this list: if you've already had the earlier tour, count those steps as seen (today's are new).
    if (store.pref('tourSeen') == null && store.pref('tourDec31')) store.setPref('tourSeen', DEC29.filter(f => dateOf(f) < '2026-12-31').map(f => f.id));
    paintPill();
    // Anything added since you last looked plays by itself, just those steps.
    const fresh = unseenSteps();
    if (fresh.length) setTimeout(() => playTour({ only: fresh.map(f => f.id) }), 1600);
  }
  // Sandbox only: Shift+N plays them again, for reviewing.
  if (window.SEDI_SANDBOX) document.addEventListener('keydown', e => {
    if (!(e.shiftKey && e.code === 'KeyN') || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable) return;
    store.setPref('seenFeatures', []); lastShown = 0; schedule(300);
  });
}

function schedule(delay = SETTLE_MS) {
  clearTimeout(timer);
  timer = setTimeout(tryShow, typeof delay === 'number' ? delay : SETTLE_MS);
}
const busy = () => document.body.classList.contains('is-dragging') || document.querySelector('.modal-backdrop, .popover, .assistant-tray:not([hidden]), .universal.open')
  || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '') || document.activeElement?.isContentEditable;

function tryShow() {
  if (tour || showing || Date.now() - lastShown < GAP_MS && lastShown) return;
  if (busy() || document.hidden) return schedule(4000);
  const route = document.body.dataset.route, done = seen();
  for (const f of FEATURES) {
    if (done.has(f.id) || (f.where !== '*' && f.where !== route)) continue;
    const el = document.querySelector(f.target);
    if (!el || !visible(el)) continue;
    return spotlight(f, el);
  }
}
function visible(el) {
  const r = el.getBoundingClientRect();
  return r.width > 4 && r.height > 4 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth && getComputedStyle(el).visibility !== 'hidden';
}

function spotlight(f, el, { inTour = false } = {}) {
  markSeen(f.id);
  lastShown = Date.now();
  const r = el.getBoundingClientRect();
  const pad = 10, size = Math.max(r.width, r.height) + pad * 2;
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const round = Math.abs(r.width - r.height) < 8; // round controls get a circle; anything else a soft rounded box
  const w = round ? size : r.width + pad * 2, hgt = round ? size : r.height + pad * 2;
  const ring = h('div', { class: `wn-ring ${round ? 'round' : ''}`, style: { left: cx - w / 2 + 'px', top: cy - hgt / 2 + 'px', width: w + 'px', height: hgt + 'px' } });
  const card = h('div', { class: 'wn-card', role: 'status' },
    h('span', { class: 'wn-new' }, 'New'),
    h('strong', {}, f.title), h('p', {}, f.body),
    h('div', { class: 'wn-actions' },
      inTour && f.show ? h('button', { class: 'wn-show', type: 'button' }, 'Show me') : null,
      h('button', { class: 'wn-ok', type: 'button' }, 'Got it')));
  const layer = h('div', { class: 'wn-layer', 'aria-live': 'polite' }, ring, card);
  document.body.append(layer);
  // The card sits beside the ring, on whichever side has room.
  const cw = Math.min(280, innerWidth - 32);
  card.style.width = cw + 'px';
  const right = cx < innerWidth / 2, below = cy < innerHeight / 2;
  const left = right ? Math.min(innerWidth - cw - 16, cx + w / 2 + 14) : Math.max(16, cx - w / 2 - 14 - cw);
  const fitsSide = right ? cx + w / 2 + 14 + cw < innerWidth - 8 : cx - w / 2 - 14 - cw > 8;
  const ch = card.offsetHeight || 150;
  if (fitsSide) Object.assign(card.style, { left: left + 'px', top: Math.max(16, Math.min(innerHeight - ch - 16, cy - 40)) + 'px' });
  else Object.assign(card.style, { left: Math.max(16, Math.min(innerWidth - cw - 16, cx - cw / 2)) + 'px', top: (below ? Math.min(innerHeight - ch - 16, cy + hgt / 2 + 14) : Math.max(16, cy - hgt / 2 - ch - 14)) + 'px' });
  requestAnimationFrame(() => layer.classList.add('in'));
  if (f.demo === 'dock') setTimeout(() => demoDock(el), 900);
  const close = () => {
    if (!layer.isConnected) return;
    layer.classList.remove('in'); layer.classList.add('out');
    setTimeout(() => layer.remove(), 320);
    showing = null;
    removeEventListener('pointerdown', close, true); removeEventListener('keydown', onKey, true); removeEventListener('resize', close);
  };
  const onKey = e => { if (e.key === 'Escape' || e.key === 'Enter') close(); };
  card.querySelector('.wn-show')?.addEventListener('pointerdown', e => { e.stopPropagation(); close(); setTimeout(() => f.show(), 260); }, true);
  setTimeout(() => { addEventListener('pointerdown', close, true); addEventListener('keydown', onKey, true); addEventListener('resize', close); }, 250);
  showing = { close };
}

// The magnet, shown rather than told: the button drifts out, pauses, and glides back home with a click.
function demoDock(el) {
  const host = el.closest('.universal') || el;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || !host.animate) return;
  const r = host.getBoundingClientRect();
  const dx = r.left > innerWidth / 2 ? -64 : 64, dy = r.top > innerHeight / 2 ? -34 : 34;
  host.animate([
    { translate: '0 0' }, { translate: `${dx}px ${dy}px`, offset: 0.3, easing: 'cubic-bezier(.3,0,.2,1)' },
    { translate: `${dx}px ${dy}px`, offset: 0.48, easing: 'cubic-bezier(.34,1.56,.64,1)' }, { translate: '0 0' },
  ], { duration: 1700 }).finished.then(() => {
    const b = el.getBoundingClientRect();
    const click = h('div', { class: 'dock-click', 'aria-hidden': 'true', style: { left: b.left + 'px', top: b.top + 'px', width: b.width + 'px', height: b.height + 'px' } });
    document.body.append(click);
    setTimeout(() => click.remove(), 600);
  }).catch(() => {});
}

// ---------- The sandbox tour: every new thing, one after another, with a bar to step through ----------
let tour = null;
async function seedDemo() {
  if (!store.pref('demoDec29d')) {
    store.setPref('demoDec29d', true);
    store.createCard({ type: 'link', tool: 'brainly', title: 'Calm design patterns', meta: { url: 'https://example.com/calm-design', host: 'example.com' } }, { silent: true, log: false });
  }
  if (!store.pref('demoDec29c')) {
    store.setPref('demoDec29c', true);
    const fid = 'demo-life-admin';
    const folders = store.get('brainFolders', []);
    if (!folders.some(f => f.id === fid)) store.set('brainFolders', [...folders, { id: fid, name: 'Life admin', emoji: '🗂️', parentId: null, x: 380, y: 60, color: '#8FB3E8' }]);
    const add = p => store.createCard(p, { silent: true, log: false });
    add({ type: 'note', tool: 'brainly', title: 'Taxes 2026', description: '<p>Accountant wants the receipts by March 15. Home office is about 12% of the apartment. Still missing the December bank statement.</p>', meta: { folderId: fid } });
    add({ type: 'note', tool: 'brainly', title: 'Lease renewal', description: '<p>Lease ends April 30. Landlord offered a 3% increase. Ask about fixing the bathroom fan before signing.</p>', meta: { folderId: fid } });
    add({ type: 'note', tool: 'brainly', title: 'Passport', description: '<p>Expires in August. Renewal takes about 4 weeks, so apply by June. Need two new photos.</p>', meta: { folderId: fid } });
  }
  if (!store.pref('demoDec29b')) {
    store.setPref('demoDec29b', true);
    const ahead = n => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    const add = p => store.createCard(p, { silent: true, log: false });
    add({ type: 'event', tool: 'timely', title: 'Pay rent', meta: { date: ahead(2), start: null, recurrence: 'monthly', itemType: 'task' } });
    add({ type: 'event', tool: 'timely', title: 'Team sync', meta: { date: ahead(1), start: 600, dur: 30, recurrence: 'weekly', itemType: 'meeting' } });
    add({ type: 'event', tool: 'timely', title: 'Dentist', meta: { date: ahead(3), start: 840, dur: 45, itemType: 'appointment' } });
    add({ type: 'event', tool: 'timely', title: 'Dinner with Sam', meta: { date: ahead(3), start: 1110, dur: 90, itemType: 'meeting' } });
    add({ type: 'event', tool: 'timely', title: 'Haircut', meta: { date: ahead(6), start: 690, dur: 30, itemType: 'appointment' } });
    add({ type: 'event', tool: 'timely', title: 'Flight to Toronto', meta: { date: ahead(9), start: 480, dur: 300, itemType: 'event' } });
  }
  if (store.pref('demoDec29')) return store.notify();
  store.setPref('demoDec29', true);
  const add = (p, o = {}) => store.createCard(p, { silent: true, log: false, ...o });
  add({ type: 'note', tool: 'brainly', title: 'Car stuff', description: '<p>Insurance renews on March 3. The mechanic said the brakes have about six months left. Oil change every 8,000 km.</p>' });
  add({ type: 'note', tool: 'brainly', title: 'Call with Priya', description: '<p>Talked about the launch. Priya wants the pricing page done before the Feb 10 demo. She also asked for a one-page summary of onboarding, because the sales team keeps asking the same questions. We agreed the beta list stays small, maybe 40 people. Next check-in is Thursday at 2pm.</p>' });
  add({ type: 'note', tool: 'brainly', title: 'Gift ideas', description: '<p>Mom: a good olive oil and the Ottolenghi cookbook. Dad: new running socks. Sam likes board games, maybe Wingspan.</p>' });
  const t = tomorrow();
  add({ type: 'event', tool: 'timely', title: 'Morning walk', meta: { date: t, start: 7 * 60 + 30, dur: 30, recurrence: 'daily', itemType: 'task' } });
  ['Reply to Priya', 'Book the movers', 'Pay the phone bill', 'Call the bank', 'Order oat milk', 'Water the plants'].forEach((title, i) => add({ type: 'event', tool: 'timely', title, meta: { date: t, start: 9 * 60 + i * 15, dur: 15, itemType: 'task' } }));
  ['Finish the pricing page', 'Onboarding one-pager', 'Pick a beta list', 'Clean the inbox', 'Plan the weekend', 'Book a gym class', 'Call Mom', 'Fix the bike', 'Read 50 pages', 'Back up the laptop', 'Sort receipts', 'Buy a birthday gift', 'Book a haircut', 'Update the portfolio']
    .forEach((title, i) => add({ type: 'task', tool: 'timely', title, meta: { board: 'weekplan', planKey: null, order: i, done: false } }));
  const plan = store.get('planContainers', { projects: [], goals: [] });
  const more = ['Launch', 'Move apartments', 'Taxes', 'Garden', 'Website', 'Reading list'].map((name, i) => ({ id: `demo-p${i}`, name }));
  store.set('planContainers', { ...plan, projects: [...(plan.projects || []), ...more.filter(m => !(plan.projects || []).some(p => p.name === m.name))] });
  store.notify();
}
function closeOpenThings() {
  for (let i = 0; i < 4 && document.querySelector('.modal-backdrop'); i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  document.querySelector('.popover') && document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  atom().then(m => m.atomDemo({ close: true }));
  showing?.close();
}
// Which tour steps you've been shown (sandbox), so new ones can be pointed out.
const tourSeen = () => new Set(store.pref('tourSeen', []));
const markTourSeen = id => { const s = tourSeen(); if (s.has(id)) return; s.add(id); store.setPref('tourSeen', [...s]); paintPill(); };
const unseenSteps = () => { const s = tourSeen(); return DEC29.filter(f => !s.has(f.id)); };
const dateOf = f => (/^(\d{4}-\d{2}-\d{2})/.exec(f.id) || [])[1] || '';
function paintPill() {
  const pill = document.querySelector('.sandbox-pill');
  if (!pill) return;
  const n = unseenSteps().length;
  pill.replaceChildren('Sandbox', n ? h('span', { class: 'sandbox-new' }, `${n} new`) : '');
}
/** The list of every update, newest first: tap one to see it, or play the new ones. */
function openUpdates() {
  if (tour) return;
  const s = tourSeen();
  const fresh = unseenSteps();
  const days = [...new Set(DEC29.map(dateOf))].sort().reverse();
  const fmt = d => new Date(`${d}T12:00`).toLocaleDateString('en', { weekday: 'long', month: 'long', day: 'numeric' });
  let m;
  const body = h('div', { class: 'wn-list' },
    h('div', { class: 'wn-list-actions' },
      fresh.length ? h('button', { class: 'btn primary sm', type: 'button', onclick: () => { m.close(); playTour({ only: fresh.map(f => f.id) }); } }, icon('play'), `Show me the ${fresh.length} new`) : null,
      h('button', { class: 'btn ghost sm', type: 'button', onclick: () => { m.close(); playTour(); } }, `Play all ${DEC29.length}`)),
    ...days.map(d => h('section', {},
      h('h3', {}, fmt(d)),
      h('ul', {}, DEC29.filter(f => dateOf(f) === d).reverse().map(f => h('li', {},
        h('button', { class: 'wn-item', type: 'button', onclick: () => { m.close(); playTour({ only: [f.id] }); } },
          h('span', { class: 'wn-item-text' }, h('b', {}, f.title, !s.has(f.id) ? h('span', { class: 'wn-new' }, 'New') : null), h('small', {}, f.body)),
          h('span', { class: 'wn-item-go' }, 'Show me', icon('chevR')))))))));
  m = modal({ title: 'What’s new in the sandbox', body, wide: true, className: 'wn-list-modal', actions: [{ label: 'Done', kind: 'primary' }] });
}

export async function playTour({ fromNew = false, only = null } = {}) {
  if (tour) return;
  const list = only ? DEC29.filter(f => only.includes(f.id)) : DEC29;
  if (!list.length) return;
  await seedDemo();
  const bar = h('div', { class: 'wn-tour', role: 'region', 'aria-label': 'What’s new' });
  document.body.append(bar);
  tour = { i: 0, bar, list, label: only && only.length < DEC29.length ? (only.length === 1 ? 'What’s new' : 'New since you looked') : 'What’s new' };
  requestAnimationFrame(() => bar.classList.add('in'));
  step(0);
}
async function step(i) {
  if (!tour) return;
  tour.i = i = Math.max(0, Math.min(tour.list.length - 1, i));
  const f = tour.list[i];
  markTourSeen(f.id);
  closeOpenThings();
  paintBar();
  await f.go?.();
  let el = null;
  for (let t = 0; t < 25 && !el; t++) { await new Promise(r => setTimeout(r, 120)); const c = document.querySelector(f.target); if (c && visible(c)) el = c; }
  if (!tour || tour.i !== i) return;
  // Never a blank step: if the exact thing isn't on screen (a narrow window can hide it), the card still shows,
  // pointing at the top of the page.
  if (!el) el = [...document.querySelectorAll('.view-title, .view-head, .view-host')].find(visible) || null;
  if (el) spotlight(f, el, { inTour: true });
}
function paintBar() {
  const { i, bar, list, label } = tour, n = list.length;
  bar.replaceChildren(
    h('span', { class: 'wn-tour-label' }, h('b', {}, label), ` ${i + 1} of ${n}`),
    h('span', { class: 'wn-dots' }, list.map((_, k) => h('i', { class: k === i ? 'on' : k < i ? 'past' : '' }))),
    h('button', { class: 'wn-tour-btn', type: 'button', disabled: i === 0, onclick: e => { e.stopPropagation(); step(i - 1); } }, 'Back'),
    h('button', { class: 'wn-tour-btn primary', type: 'button', onclick: e => { e.stopPropagation(); i < n - 1 ? step(i + 1) : endTour(); } }, i < n - 1 ? 'Next' : 'Finish'),
    h('button', { class: 'wn-tour-x', type: 'button', 'aria-label': 'Close the tour', onclick: e => { e.stopPropagation(); endTour(); } }, '×'));
}
function endTour() {
  if (!tour) return;
  const { bar } = tour; tour = null;
  showing?.close(); closeOpenThings();
  bar.classList.remove('in'); setTimeout(() => bar.remove(), 300);
}

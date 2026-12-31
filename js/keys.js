// Sedi — keyboard shortcuts. One key each, and each key means the same thing everywhere. They only work when you're
// not typing in a box and nothing is open, so they never get in the way of writing.
//   H Home · A talk to Atom · / type to Atom · S dictate a new note · K this list
//   T new task · G new goal · N new note · P new project · F Focus
import { h, modal } from './util.js';

const typing = t => t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName);
const route = () => (location.hash.match(/^#\/(\w+)/) || [])[1] || 'home';
const go = r => { if (location.hash !== `#/${r}`) location.hash = `#/${r}`; };
const waitFor = (sel, ms = 1500) => new Promise(res => {
  const t0 = Date.now();
  const tick = () => { const el = document.querySelector(sel); if (el || Date.now() - t0 > ms) res(el); else setTimeout(tick, 60); };
  tick();
});

const timely = () => import('./timely.js');
const store = () => import('./store.js');
async function timelyPlan(board) {
  const st = await store();
  if (route() !== 'timely' || st.pref('timelyMode') !== 'plan' || st.pref('timelyPlan') !== board) {
    go('timely'); st.setPref('timelyMode', 'plan'); st.setPref('timelyPlan', board); st.notify();
    await new Promise(r => setTimeout(r, 350));
  }
  const t = await timely();
  board === 'goals' ? t.openGoalWizard(null) : t.addContainer('projects');
}
/** What each "new" key makes, in the tool you're in. Boardly handles its own G, T and N. */
const NEW = {
  t: { taskly: () => document.querySelector('.col-add[aria-label="Add a task to To do"]')?.click(),
    timely: () => { document.querySelector('.add-expander')?.classList.add('pinned'); document.querySelector('.add-btn.add-task')?.click(); } },
  g: { timely: () => timelyPlan('goals') },
  p: { timely: () => timelyPlan('projects') },
  n: { brainly: async () => (await import('./brainly.js')).addNote() },
};

export const SHORTCUTS = [
  ['Anywhere', [['H', 'Go Home'], ['A', 'Talk to Atom'], ['/', 'Type to Atom'], ['S', 'Dictate a new note'], ['K', 'These shortcuts']]],
  ['New', [['T', 'New task (Taskly, Timely, Boardly)'], ['G', 'New goal (Boardly, Timely)'], ['N', 'New note (Boardly, Brainly)'], ['P', 'New project (Timely)']]],
  ['View', [['F', 'Focus (Boardly, Timely)']]],
];
function openShortcuts() {
  modal({ title: 'Keyboard shortcuts', className: 'keys-modal', body: h('div', { class: 'keys-list' },
    h('p', { class: 'muted small' }, 'They work when you’re not typing in a box, so they never get in the way of writing.'),
    ...SHORTCUTS.map(([group, rows]) => h('section', {}, h('h4', {}, group), h('dl', {}, rows.flatMap(([k, what]) => [h('dt', {}, h('kbd', {}, k)), h('dd', {}, what)]))))),
  actions: [{ label: 'Done', kind: 'primary' }] });
}
export { openShortcuts };

document.addEventListener('keydown', async e => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || typing(e.target)) return;
  if (document.querySelector('.modal-backdrop, .popover') || document.querySelector('.assistant-tray:not([hidden])')) return;
  const k = e.key, r = route();
  if (e.shiftKey) return;
  if (k === 'k' || k === 'K') { e.preventDefault(); openShortcuts(); return; }
  if (k === '/') { e.preventDefault(); (await import('./assistant.js')).typeToAtom(); return; }
  if (k === 'h' || k === 'H') { e.preventDefault(); go('home'); return; }
  if (k === 'a' || k === 'A') { e.preventDefault(); (await import('./assistant.js')).talkToAtom(); return; }
  if (k === 's' || k === 'S') {
    e.preventDefault();
    go('brainly');
    await waitFor('.brain-actions');
    (await import('./brainly.js')).addNote();
    const mic = await waitFor('.modal .tool-btn.mic');
    if (mic && !mic.disabled) mic.click();
    return;
  }
  const make = NEW[k.toLowerCase()]?.[r];
  if (make) { e.preventDefault(); make(); return; }
  if ((k === 'f' || k === 'F') && r === 'timely' && document.querySelector('.plan-focus')) { e.preventDefault(); document.querySelector('.plan-focus').click(); }
});

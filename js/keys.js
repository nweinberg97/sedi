// Sedi — keyboard shortcuts. One key each, and each key means one thing everywhere. They only work when you're
// not typing in a box and nothing is open, so they never get in the way of writing.
//   H  Home        A  Talk to Atom        /  Type to Atom (⌘K works too)        S  Dictate a new note
//   N  New: a task in Taskly, a note in Boardly and Brainly, a task in Timely (a project or goal in Planning)
//   G  New goal (Boardly)    T  New task (Boardly)    F  Focus (Boardly, Timely's day, Timely Planning)    K  This list
import { h, modal } from './util.js';

const typing = t => t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName);
const route = () => (location.hash.match(/^#\/(\w+)/) || [])[1] || 'home';
const go = r => { if (location.hash !== `#/${r}`) location.hash = `#/${r}`; };
const waitFor = (sel, ms = 1500) => new Promise(res => {
  const t0 = Date.now();
  const tick = () => { const el = document.querySelector(sel); if (el || Date.now() - t0 > ms) res(el); else setTimeout(tick, 60); };
  tick();
});

const NEW = {
  taskly: () => document.querySelector('.col-add[aria-label="Add a task to To do"]')?.click(),
  timely: () => {
    const ghost = document.querySelector('.pcard-new, .plan-ghost');
    if (ghost) { ghost.click(); return; }
    const ax = document.querySelector('.add-expander');
    ax?.classList.add('pinned');
    document.querySelector('.add-btn.add-task')?.click();
  },
  brainly: async () => (await import('./brainly.js')).addNote(),
};

export const SHORTCUTS = [
  ['Anywhere', [['H', 'Go Home'], ['A', 'Talk to Atom'], ['/', 'Type to Atom'], ['S', 'Dictate a new note'], ['K', 'These shortcuts']]],
  ['In each tool', [['N', 'New: a task in Taskly and Timely, a note in Boardly and Brainly, a project or goal in Timely Planning'], ['F', 'Focus: Boardly, Timely’s day and Timely Planning']]],
  ['Boardly', [['G', 'New goal'], ['T', 'New task']]],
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
  if ((k === 'n' || k === 'N') && NEW[r]) { e.preventDefault(); NEW[r](); return; }
  if ((k === 'f' || k === 'F') && r === 'timely' && document.querySelector('.plan-focus')) { e.preventDefault(); document.querySelector('.plan-focus').click(); }
});

// Sedi — keyboard shortcuts (round 3). One letter, only when you're not typing and nothing is open.
//   H  Home            A  Talk to Atom        S  Dictate a new note        ?  This list
//   N  New item in the tool you're in (Taskly: task · Boardly: note, G goal, T task · Timely: task · Brainly: note)
//   F  Focus (Timely's day and Boardly) · Brainly: new folder         ⌘K  Type to Atom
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
    const ax = document.querySelector('.add-expander');
    ax?.classList.add('pinned');
    (document.querySelector('.add-btn.add-task') || document.querySelector('.pcard-new, .plan-ghost'))?.click();
  },
  brainly: async () => (await import('./brainly.js')).addNote(),
};

export const SHORTCUTS = [
  ['H', 'Go Home'], ['A', 'Talk to Atom'], ['⌘K', 'Type to Atom'], ['S', 'Dictate a new note'],
  ['N', 'New item in the tool you’re in'], ['G · T', 'Boardly: new goal or task'], ['F', 'Focus (Timely’s day and Boardly) · Brainly: new folder'], ['?', 'These shortcuts'],
];
function openShortcuts() {
  modal({ title: 'Keyboard shortcuts', className: 'keys-modal', body: h('div', { class: 'keys-list' },
    h('p', { class: 'muted small' }, 'Single letters work whenever you’re not typing in a box.'),
    h('dl', {}, SHORTCUTS.flatMap(([k, what]) => [h('dt', {}, ...k.split(' · ').flatMap((x, i) => [i ? ' · ' : '', h('kbd', {}, x)])), h('dd', {}, what)]))),
  actions: [{ label: 'Done', kind: 'primary' }] });
}

document.addEventListener('keydown', async e => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || typing(e.target)) return;
  if (document.querySelector('.modal-backdrop, .popover') || document.querySelector('.assistant-tray:not([hidden])')) return;
  const k = e.key, r = route();
  if (e.shiftKey && k !== '?') return;
  if (k === '?') { e.preventDefault(); openShortcuts(); return; }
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
  if ((k === 'f' || k === 'F') && r === 'brainly') { e.preventDefault(); document.querySelector('.brain-actions .btn.ghost')?.click(); }
});

// Sedi — teaching Atom your words. Two ways in, both right where you are:
//   1. Up front: a short list of the words you use that a recogniser won't know (your name, your products, slang).
//   2. In the moment: any word Atom wrote down can be clicked to say what you actually said. Atom learns it.
// Only words are kept, on this device. No audio.

import { h, icon, popover, closePopovers, toast } from './util.js';
import { learnFix, addWord, removeWord, listWords, BUILT_IN_WORDS } from './vocab.js';

/** Text whose words can each be clicked to correct, and taught. onFix(newText) gets the corrected text. */
export function teachableText(text, { onFix, className = '' } = {}) {
  const el = h('span', { class: `teachable ${className}` });
  const paint = t => {
    el.replaceChildren(...String(t).split(/(\s+)/).map(part => {
      if (!part.trim()) return part;
      const word = part.replace(/^[^\p{L}\p{N}’']+|[^\p{L}\p{N}’']+$/gu, '');
      if (!word) return part;
      return h('span', { class: 'tw', role: 'button', tabindex: 0, title: `Wrong word? Click to teach Atom`, onclick: e => { e.stopPropagation(); fixWord(e.currentTarget, word, t, paint); },
        onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); fixWord(e.currentTarget, word, t, paint); } } }, part);
    }));
  };
  const fixWord = (anchor, heard, full, repaint) => {
    const input = h('input', { class: 'field-input sm', value: heard, 'aria-label': 'What you said', autocomplete: 'off' });
    const save = () => {
      const meant = input.value.trim();
      closePopovers();
      if (!meant || meant === heard) return;
      learnFix(heard, meant);
      if (/[A-Z]/.test(meant) || meant.split(/\s+/).length > 1) addWord(meant);
      const next = full.replace(new RegExp(`(^|[^\\p{L}\\p{N}])${heard.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[^\\p{L}\\p{N}])`, 'u'), `$1${meant}`);
      repaint(next);
      onFix?.(next);
      toast(`Got it. Atom will write “${meant}” from now on.`);
    };
    input.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); save(); } if (e.key === 'Escape') closePopovers(); });
    popover(anchor, h('div', { class: 'teach-pop' },
      h('p', {}, 'Atom heard ', h('b', {}, `“${heard}”`), '. What did you say?'),
      h('div', { class: 'teach-row' }, input, h('button', { class: 'btn primary sm', type: 'button', onclick: save }, 'Teach Atom'))), { className: 'teach-popover' });
    setTimeout(() => { input.focus(); input.select(); }, 30);
  };
  paint(text);
  return el;
}

/** The list of words Atom knows: Sedi's own (always) and yours, with a box to add more. */
export function wordsEditor({ compact = false } = {}) {
  const list = h('div', { class: 'tw-list' });
  const input = h('input', { class: 'field-input sm', placeholder: compact ? 'Add a word' : 'Your name, a product, a place, slang…', 'aria-label': 'Add a word Atom should know', autocomplete: 'off' });
  const paint = () => list.replaceChildren(
    ...BUILT_IN_WORDS.map(w => h('span', { class: 'tw-chip built', title: 'Atom always knows this one' }, w)),
    ...listWords().map(w => h('span', { class: 'tw-chip' }, w, h('button', { type: 'button', 'aria-label': `Forget ${w}`, title: 'Forget', onclick: () => { removeWord(w); paint(); } }, icon('x')))));
  const add = () => { input.value.split(',').forEach(w => addWord(w)); input.value = ''; paint(); input.focus(); };
  input.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); add(); } });
  paint();
  return h('div', { class: 'tw-editor' }, list, h('div', { class: 'teach-row' }, input, h('button', { class: 'btn ghost sm', type: 'button', onclick: add }, 'Add')));
}

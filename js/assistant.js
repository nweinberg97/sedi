// Sedi — Atom, the assistant. Tap the breathing atom to type, hold it to talk. Voice is input only:
// Atom writes down what you said and answers on screen. It answers from your own cards (and an AI engine
// when one is on), and turns plain language into changes you confirm with a tap.

import { glossaryFor, walkthroughQ } from './glossary.js';
import * as store from './store.js';
import { h, icon, clamp, toast, modal, renderText, todayKey, dateKey, fmtMinutes, relTime, popover, closePopovers, homeSpot, flyHome } from './util.js';
import { TOOL_NAMES, typeIcon, byOrder, routeCard, flatten, trashCard } from './cards.js';
import { navigate, revealCard } from './shell.js';
import { available as engineAvailable, chat as engineChat, engineLabel, engineConfig, rememberAsk, forgetAsk, openEnginesPanel } from './engines.js';
import { openSummary } from './summaries.js';
import { findCard, fixVocabulary } from './commands.js';
import { nextUpItems } from './home.js';
import { COLUMNS } from './taskly.js';
import { occurrencesOn, weekPlanKey, monthPlanKey } from './timely.js';
import { hearOnce, earsNow, isMicBlocked } from './speech.js';
import { hearingState, onHearingChange, hearingPref, prepareHearing, canCapture, hearingDownloaded, hearingModel, hearingModelKey, HEARING_MODELS, resetHearing } from './hearing.js';
import * as brain from './brain.js';
import { removeModelFiles } from './runtime.js';
import { tick } from './sound.js';
import { parseCommands, looksLikeCommand } from './commands.js';
import { openUnload } from './unload.js';
import { learnFix, forgetFix, clearFixes, listFixes } from './vocab.js';
import { renderResults, searchCards, placeOf, isPrivate } from './search.js';
import { teachableText, wordsEditor } from './teach.js';

let token, tray, output, input, statusEl, orb, caption, earsChip, live, modeDesc;
let session = null;
let unloadCtl = null, modes = null;   // the Unload session, while it's open
let vstate = 'idle';    // idle | preparing | listening | hearing | thinking

export function buildAssistant() {
  token = h('button', { class: 'assistant-token', 'aria-label': 'Atom (⌘K to type)', title: 'Atom · Tap to open · Hold to talk until you let go · Drag to move', 'aria-expanded': 'false' }, icon('atom'));
  output = h('div', { class: 'as-output', 'aria-live': 'polite' });
  input = h('textarea', { class: 'as-input', rows: 1, placeholder: 'Search, or ask for one change', 'aria-label': 'Search, or tell Sedi what to change', autocomplete: 'off', spellcheck: 'false' });
  live = h('div', { class: 'as-live', hidden: true });
  statusEl = h('span', { class: 'as-status' });
  earsChip = h('span', { class: 'as-ears' });
  orb = h('button', { class: 'as-orb', type: 'button', 'aria-label': 'Talk', onclick: onOrb }, h('span', { class: 'as-orb-ring' }), prepDots(), h('span', { class: 'as-orb-core' }, icon('mic')));
  caption = h('div', { class: 'as-caption', 'aria-live': 'polite' });
  const more = h('button', { class: 'icon-btn xs', 'aria-label': 'More', title: 'More', onclick: e => openMore(e.currentTarget) }, icon('more'));
  // Two modes, side by side at the top: Ask (a question or a change) and Unload (talk it all out).
  modes = h('div', { class: 'as-modes', role: 'tablist', 'aria-label': 'Atom mode' },
    h('button', { class: 'as-mode', type: 'button', role: 'tab', dataset: { mode: 'ask' }, title: 'One thing at a time: find, summarize, or a quick change', onclick: () => setMode('ask') }, 'Ask'),
    h('button', { class: 'as-mode', type: 'button', role: 'tab', dataset: { mode: 'unload' }, title: 'Everything at once: Atom sorts it into cards and moves you approve', onclick: () => setMode('unload') }, 'Unload'));
  modeDesc = h('p', { class: 'as-mode-desc', 'aria-live': 'polite' });
  tray = h('section', { class: 'assistant-tray', 'aria-label': 'Atom', hidden: true, dataset: { view: 'voice', state: 'idle' } },
    // Its name sits in the middle, as a title (not a button); the two modes sit centred beneath it.
    h('div', { class: 'as-head' },
      h('div', { class: 'as-head-side' }, earsChip),
      h('div', { class: 'as-name' }, h('strong', {}, 'Atom'), statusEl),
      h('div', { class: 'as-head-side end' }, more,
        h('button', { class: 'icon-btn xs', 'aria-label': 'Close assistant', title: 'Close', onclick: () => toggle(false) }, icon('x')))),
    h('div', { class: 'as-modes-row' }, modes),
    modeDesc,
    // Search, front and centre, the way Brainly's bar works: click it (or just start typing) and results drop down.
    h('button', { class: 'as-search', type: 'button', onclick: () => setView('type') }, icon('search'), h('span', {}, 'Search everything you’ve saved'), h('kbd', {}, '/')),
    live,
    output,
    h('div', { class: 'as-voice' },
      h('button', { class: 'icon-btn as-side', type: 'button', 'aria-label': 'Type instead', title: 'Type instead', onclick: () => setView('type') }, icon('keyboard')),
      h('div', { class: 'as-orb-wrap' }, orb, caption),
      h('span', { class: 'as-side', 'aria-hidden': 'true' })),
    h('form', { class: 'as-form', onsubmit: e => { e.preventDefault(); submit(input.value); } },
      h('span', { class: 'as-form-ic', 'aria-hidden': 'true' }, icon('search')),
      input,
      h('button', { class: 'icon-btn as-mic', type: 'button', 'aria-label': 'Talk instead', title: 'Talk instead', onclick: () => { setView('voice'); talk(); } }, icon('mic')),
      h('button', { class: 'icon-btn as-send', 'aria-label': 'Send', type: 'submit' }, icon('send'))));
  input.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Escape') { if (input.value) { input.value = ''; paintLive(); } else toggle(false); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (live.dataset.q !== input.value.trim()) { clearTimeout(liveTimer); paintLive(); } stepLive(e.key === 'ArrowDown' ? 1 : -1); return; }
    // A result picked with the arrow keys opens on Enter; otherwise Enter sends it (a command, or a question).
    const picked = live.querySelector('.sr-item.on');
    if (e.key === 'Enter' && picked) { e.preventDefault(); picked.click(); return; }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(input.value); }
  });
  const grow = () => { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 96) + 'px'; };
  input.addEventListener('input', grow);
  let liveTimer = 0;
  input.addEventListener('input', () => { live.querySelector('.sr-item.on')?.classList.remove('on'); clearTimeout(liveTimer); liveTimer = setTimeout(paintLive, 70); });
  makeDraggable();
  // Atom no longer speaks. Free the old natural-voice download (about 90 MB) for anyone who had it.
  if (store.pref('naturalReady')) removeModelFiles(/kokoro/i).then(() => store.setPref('naturalReady', false)).catch(() => {});
  brain.onBrainChange(paintStatus);
  onHearingChange(paintStatus);
  paintStatus();
  setState('idle');
  document.addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); toggle(true, { view: 'type' }); }
    if (e.key === 'Escape' && !tray.hidden && !document.querySelector('.modal-backdrop, .popover')) toggle(false);
    // Like Brainly's search: with Atom open on the mic, just start typing and it becomes a search.
    if (!tray.hidden && tray.dataset.view === 'voice' && e.key.length === 1 && e.key !== ' ' && !e.metaKey && !e.ctrlKey && !e.altKey
      && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && !e.target.isContentEditable && !document.querySelector('.modal-backdrop')) {
      e.preventDefault(); setView('type'); input.focus(); input.value += e.key; input.dispatchEvent(new Event('input')); return;
    }
    if (e.key === ' ' && !tray.hidden && tray.dataset.view === 'voice' && !/^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(e.target.tagName) && !e.target.isContentEditable) { e.preventDefault(); onOrb(); }
  });
  document.addEventListener('pointerdown', e => { if (!tray.hidden && tray.dataset.view !== 'unload' && !tray.contains(e.target) && !token.contains(e.target) && !e.target.closest('.modal-backdrop, .toast, .popover')) toggle(false); });
  // First visit only: a quiet hint by the atom, so people discover they can just talk.
  // It's only a label (taps pass through to whatever is underneath), worded for the device in hand.
  const touch = matchMedia('(hover: none)').matches;
  const hint = store.pref('voiceHintSeen') ? null : h('div', { class: 'atom-hint', 'aria-hidden': 'true' },
    h('b', {}, touch ? 'Tap to type, hold to talk' : 'Click to type, hold to talk'), h('span', {}, '“Add a task to call mom”'), h('i'));
  if (hint) {
    store.setPref('voiceHintSeen', true); // shown once, ever
    token.addEventListener('pointerdown', () => hint.remove(), { once: true });
    setTimeout(() => hint.classList.add('in'), 1800);
    // It fades after a while; it shows again next visit until you've used the atom.
    setTimeout(() => { hint.classList.remove('in'); setTimeout(() => hint.remove(), 400); }, touch ? 9000 : 15000);
  }
  return h('div', { class: 'assistant' }, tray, token, hint);
}

// ---------- Summarize: you pick exactly what Atom may read ----------
function openPicker(start = '', preset = [], label = '', heading = '') {
  if (output.querySelector('.as-hint')) output.replaceChildren();
  output.querySelector('.sum-pick')?.closest('.as-msg')?.remove();
  const chosen = new Map(preset.map(c => [c.id, c]));
  const find = h('input', { class: 'field-input sm', placeholder: 'Find a note, task, goal…', 'aria-label': 'Find cards to summarize', autocomplete: 'off' });
  const list = h('div', { class: 'sum-pick-list' });
  const go = h('button', { class: 'btn primary sm', type: 'button', disabled: true, onclick: () => { openSummary([...chosen.values()], { heading }); } }, 'Summarize');
  const paint = () => {
    const q = find.value.trim();
    const found = q ? searchCards(q, { limit: 8 }).map(r => r.c) : [];
    const rows = [...chosen.values(), ...found.filter(c => !chosen.has(c.id))].slice(0, Math.max(10, chosen.size + 4));
    list.replaceChildren(...(rows.length ? rows.map(c => h('label', { class: 'sum-pick-row' },
      h('input', { type: 'checkbox', checked: chosen.has(c.id), onchange: e => { if (e.target.checked) chosen.set(c.id, c); else chosen.delete(c.id); paintGo(); } }),
      h('span', {}, h('b', {}, c.title), h('small', {}, placeOf(c)))))
      : [h('p', { class: 'muted small' }, q ? 'Nothing matches.' : 'Type to find what to summarize. Atom reads only what you tick.')]));
  };
  const paintGo = () => { go.disabled = !chosen.size; go.textContent = chosen.size ? `Summarize ${chosen.size}` : 'Summarize'; };
  find.value = start;
  paintGo();
  find.addEventListener('input', paint);
  find.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Escape') toggle(false); });
  paint();
  say(h('div', { class: 'sum-pick' }, h('p', {}, h('strong', {}, label || 'What should Atom summarize?'), ' Only the cards you tick are read. Locked cards never show here.'), find, list, h('div', { class: 'sum-pick-foot' }, go)));
  if (preset.length) setTimeout(() => go.focus(), 30); else setTimeout(() => find.focus(), 30);
}

// ---------- Search as you type ----------
const openResult = c => { toggle(false); revealCard(c.id); };
function paintLive() {
  const q = input.value.trim();
  // A sentence that asks for a change, or a long one, is a request, not a search: no results under it.
  if (q && (q.split(/\s+/).length > 6 || (q.split(/\s+/).length > 2 && looksLikeCommand(q)) || /^(?:summari[sz]e|sum up|recap)\b/i.test(q))) { live.hidden = true; live.replaceChildren(); live.dataset.q = q; output.hidden = false; return; }
  if (!q) { live.hidden = true; live.replaceChildren(); live.dataset.q = ''; output.hidden = false; return; }
  // Summarize only shows up once you've started: it offers to summarize what you're looking for.
  const r = renderResults(q, { onOpen: openResult });
  live.replaceChildren(r.el, h('button', { class: 'as-try as-sum-offer', type: 'button', onclick: () => { const v = input.value.trim(); input.value = ''; input.style.height = 'auto'; paintLive(); openPicker(v); } }, icon('sparkle'), `Summarize “${q.length > 24 ? q.slice(0, 24) + '…' : q}”…`));
  live.dataset.q = q;
  live.hidden = false;
  output.hidden = true;
}
function stepLive(dir) {
  const items = [...live.querySelectorAll('.sr-item')];
  if (!items.length) return;
  const i = items.findIndex(x => x.classList.contains('on'));
  items.forEach(x => x.classList.remove('on'));
  const next = items[(i + dir + items.length + (i < 0 && dir < 0 ? 1 : 0)) % items.length];
  next.classList.add('on');
  next.scrollIntoView({ block: 'nearest' });
}

function paintStatus() {
  const s = brain.brainState();
  const active = engineConfig().active;
  if (active !== 'local') { statusEl.textContent = engineLabel(); statusEl.title = 'Answers come from the engine chosen in AI engines'; }
  else {
    statusEl.textContent = !brain.isEnabled() ? '' : s.status === 'ready' ? 'On-device AI' : s.status === 'loading' ? 'AI loading…' : s.status === 'error' ? 'AI offline' : 'On-device AI';
    statusEl.title = brain.isEnabled() ? 'Answers come from the open model running on this device' : 'Answers come from your own cards. Turn on an AI engine for open questions.';
  }
  const ears = earsNow(), hs = hearingState();
  earsChip.replaceChildren(...(ears === 'device' ? [icon('lock'), 'Private'] : hs.status === 'loading' ? [`Private voice ${Math.round(hs.progress * 100)}%`] : []));
  earsChip.title = ears === 'device' ? 'Your voice is transcribed on this device. Nothing is sent anywhere.'
    : hs.status === 'loading' ? 'Downloading the private speech model (once, about 75 MB). Until it’s ready, your browser’s speech recognition is used.' : '';
  earsChip.hidden = !earsChip.childNodes.length;
}

// ---------- Setting up the private voice: everything finds its place ----------
// The first time, the speech model downloads. A loose cloud of dots drifts around the orb, and each one
// springs into its place on the ring as the download moves along. When the ring closes, it listens.
const DOTS = 28;
function prepDots() {
  const wrap = h('span', { class: 'as-prep', 'aria-hidden': 'true' });
  for (let i = 0; i < DOTS; i++) {
    const a = (i / DOTS) * 360, r = 44 + Math.random() * 30, t = Math.random() * 6.283;
    wrap.append(h('i', { style: { '--a': `${a}deg`, '--sx': `${Math.cos(t) * r}px`, '--sy': `${Math.sin(t) * r}px`, '--d': `${(Math.random() * 3).toFixed(2)}s`, '--o': `${i * 18}ms` } }));
  }
  return wrap;
}
const PREP_LINES = ['Setting up your private voice', 'Speech becomes text on this device', 'Recordings are never saved, only words', 'Only the first time'];
let prepLine = 0, prepTimer = null;
function showPrep(p, done) {
  const placed = done ? DOTS : Math.floor(Math.min(0.99, p) * DOTS);
  orb.querySelectorAll('.as-prep i').forEach((d, i) => d.classList.toggle('placed', i < placed));
  if (done) { clearInterval(prepTimer); prepTimer = null; setState('listening', 'All in place. Listening…'); setTimeout(() => orb.querySelectorAll('.as-prep i').forEach(d => d.classList.remove('placed')), 1200); return; }
  if (vstate !== 'preparing') {
    setState('preparing');
    prepLine = 0; clearInterval(prepTimer);
    prepTimer = setInterval(() => { prepLine = (prepLine + 1) % PREP_LINES.length; paintPrep(); }, 3200);
  }
  orb.dataset.pct = Math.round(p * 100);
  paintPrep();
}
function paintPrep() {
  if (vstate !== 'preparing') { clearInterval(prepTimer); prepTimer = null; return; }
  caption.replaceChildren(h('span', { class: 'prep-line', key: prepLine }, PREP_LINES[prepLine]), h('b', { class: 'prep-pct' }, ` ${orb.dataset.pct || 0}%`));
}

const CAPTIONS = { preparing: 'Setting up your private voice', idle: 'Tap to talk', listening: 'Listening… tap when you’re done', hearing: 'Listening… tap when you’re done', thinking: 'Writing it down…' };
function setState(st, text) {
  vstate = st;
  tray.dataset.state = st;
  token.classList.toggle('is-listening', st === 'listening' || st === 'hearing');
  orb.setAttribute('aria-label', { preparing: 'Setting up the private voice', idle: 'Talk', listening: 'Done talking', hearing: 'Done talking', thinking: 'Writing it down' }[st]);
  caption.textContent = text || CAPTIONS[st];
  if (st !== 'listening' && st !== 'hearing') orb.style.setProperty('--lvl', 0);
}
function setView(v) {
  if (v !== 'unload') parkUnload();
  tray.dataset.view = v;
  paintModes();
  if (v === 'type') { session?.cancel(); session = null; setState('idle'); setTimeout(() => input.focus(), 30); }
}

function greet() {
  // Calm by default: one quiet line. The very first time, two examples show what it can do; never again.
  const first = !store.pref('atomGreeted');
  store.setPref('atomGreeted', true);
  const tries = ['What’s next today?', 'Find my launch notes', 'Move dentist to Friday'];
  output.replaceChildren(h('div', { class: 'as-hint' },
    first ? h('div', { class: 'as-tries' }, ...tries.map(t => h('button', { class: 'as-try', type: 'button', onclick: () => submit(t, { fromVoice: tray.dataset.view === 'voice' }) }, t))) : null));
}
/** Clear conversation forgets everything said in it: the messages on screen, the last question kept
 *  for "Ask Claude", and the command history (which records the words of each command). Undo puts it back. */
function clearChat() {
  if (pending) cancelPending(true);
  session?.cancel(); session = null; setState('idle');
  const kept = [...output.childNodes], log = store.get('commandLog', []);
  output.replaceChildren();
  forgetAsk();
  store.clearCommandLog();
  greet();
  toast('Conversation and command history cleared', { action: 'Undo', onAction: () => { output.replaceChildren(...kept); store.restoreCommandLog(log); } });
}
function openMore(anchor) {
  const item = (ic, label, fn) => h('button', { class: 'as-menu-item', type: 'button', onclick: () => { closePopovers(); fn(); } }, icon(ic), label);
  popover(anchor, h('div', { class: 'as-menu' },
    item('mic', 'Voice and hearing…', openVoiceSettings),
    item('brain', 'AI engines…', () => { toggle(false); openEnginesPanel(); }),
    item('archive', 'Command history', openLog),
    item('eraser', 'Clear conversation', clearChat)), { className: 'as-menu-pop' });
}

/** Open Atom on the mic, ready to talk (the A shortcut). */
export const talkToAtom = () => toggle(true, { view: 'voice', listen: true });
/** Open Atom ready to type (the / shortcut). */
export const typeToAtom = () => toggle(true, { view: 'type' });
function toggle(force, { view = 'voice', listen = true } = {}) {
  const open = typeof force === 'boolean' ? force : tray.hidden;
  const wasOpen = !tray.hidden;
  tray.hidden = !open;
  token.setAttribute('aria-expanded', String(open));
  if (open) {
    paintStatus(); positionTray();
    if (!output.childElementCount) greet();
    if (hearingDownloaded() && hearingPref() !== 'browser' && canCapture && hearingState().status === 'off') prepareHearing().catch(() => {});
    if (unloadCtl && view !== 'type') { tray.dataset.view = 'unload'; paintModes(); positionTray(); return; }
    if (view === 'type' || !earsNow()) { setView('type'); return; }
    tray.dataset.view = 'voice';
    paintModes();
    if (isMicBlocked()) { setState('idle', micNote()); return; } // voice stays in view; it just can't listen here
    if (listen && (!wasOpen || vstate === 'idle')) talk();
    else if (vstate === 'idle') setState('idle');
  } else { parkUnload(); session?.cancel(); session = null; setState('idle'); input.value = ''; paintLive(); }
}

// ---------- Modes: Ask and Unload ----------
// What each mode is for, said once each time you open it; it fades after half a minute.
const MODE_DESC = {
  ask: 'One thing at a time: find something, summarize it, or make a quick change.',
  unload: 'Everything at once: say what’s on your mind. Atom sorts it into cards and moves, and you tick what to keep.',
};
let descTimer = 0, descShown = '';
function paintModes() {
  const m = tray.dataset.view === 'unload' ? 'unload' : 'ask';
  if (modeDesc && descShown !== m) {
    descShown = m;
    modeDesc.textContent = MODE_DESC[m];
    modeDesc.classList.remove('faded');
    clearTimeout(descTimer);
    descTimer = setTimeout(() => modeDesc.classList.add('faded'), 30000);
  }
  modes.querySelectorAll('.as-mode').forEach(b => { const on = b.dataset.mode === m; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); });
  modes.querySelector('[data-mode="unload"]').hidden = false; // always there: without a mic, Unload takes typing
  // No microphone here (blocked, or the sandbox): typing only, with no buttons that would just error.
  const mic = tray.querySelector('.as-mic');
  if (mic) mic.hidden = !earsNow();
}
function setMode(m) {
  if (m === 'unload') return startUnload();
  if (tray.dataset.view !== 'unload') return;
  setView(earsNow() ? 'voice' : 'type');
  setState('idle');
  positionTray();
}
/** Leaving Unload (for Ask, or closing Atom) pauses it. It's only thrown away if nothing was said. */
function parkUnload() {
  if (!unloadCtl) return;
  if (unloadCtl.busy()) unloadCtl.pause();
  else { unloadCtl.stop(); unloadCtl = null; }
}

// ---------- Unload: the guided brain dump ----------
function startUnload() {
  brain.retireOldModels().catch(() => {}).finally(() => brain.warmUp()); // old models out first; then get Atom's brain ready, if it's on
  if (tray.hidden) toggle(true, { view: 'type' });
  if (!isMicBlocked() && needsVoiceSetup()) { setView('voice'); showVoiceIntro(); return; }
  session?.cancel(); session = null; setState('idle');
  tray.dataset.view = 'unload';
  paintModes();
  positionTray();
  if (unloadCtl) { unloadCtl.resume(); return; } // back to the one in progress
  unloadCtl = openUnload(tray, {
    ctx: commandContext,
    execute,
    describe,
    // When an AI is ready (on-device or connected), it reads the thoughts the rules couldn't place.
    understand: text => (smartEngine() ? restate(text, commandContext()).catch(() => null) : Promise.resolve(null)),
    engines: whatsRunning,
    openBrain: () => brain.openBrainPanel(),
    again: () => startUnload(),
    onClose: () => { unloadCtl = null; if (tray.dataset.view === 'unload') { tray.dataset.view = earsNow() ? 'voice' : 'type'; paintModes(); positionTray(); } },
  });
}

// Plain words for what's doing the work right now, so nobody has to wonder which model is listening.
const HEAR_NAMES = { 'onnx-community/whisper-small': 'Whisper Small', 'onnx-community/moonshine-base-ONNX': 'Moonshine', 'onnx-community/whisper-base': 'Whisper Base' };
const BRAIN_NAMES = { 'onnx-community/gemma-3-1b-it-ONNX': 'Gemma 3 (1B), by Google', 'onnx-community/gemma-3-270m-it-ONNX': 'Gemma 3 (270M), by Google' };
function whatsRunning() {
  const hs = hearingState(), m = hearingModel();
  const hear = earsNow() === 'device' ? `${HEAR_NAMES[m.id] || m.label}${hs.status === 'ready' ? '' : hs.status === 'loading' ? ` (downloading ${Math.round(hs.progress * 100)}%)` : ''}`
    : 'your browser’s speech recognition';
  const b = store.pref('brain') || {};
  const bm = brain.MODELS[b.model || 'smart'];
  const bs = brain.brainState().status;
  const sort = localBrainReady() ? BRAIN_NAMES[bm?.id] || 'the on-device brain'
    : brain.isEnabled() ? `${BRAIN_NAMES[bm?.id] || 'the on-device brain'}${bs === 'loading' ? ' (getting ready)' : ''}`
      : engineConfig().active !== 'local' && engineAvailable() ? engineLabel() : null;
  return { hear, sort, onDevice: earsNow() === 'device', brainOn: !!sort };
}

function positionTray() {
  const r = token.getBoundingClientRect();
  const w = Math.min(tray.dataset.view === 'unload' ? 460 : 400, innerWidth - 24);
  tray.style.width = w + 'px';
  const left = clamp(r.left + r.width / 2 - w / 2, 12, innerWidth - w - 12);
  tray.style.left = left + 'px';
  const above = r.top > innerHeight / 2;
  tray.style.top = ''; tray.style.bottom = '';
  if (above) tray.style.bottom = innerHeight - r.top + 12 + 'px';
  else tray.style.top = r.bottom + 12 + 'px';
}

// ---------- The atom: tap to talk, hold to talk until you let go, drag to move ----------
const HOLD_MS = 350;   // pressed this long without moving → push-to-talk
const DRAG_PX = 12;    // moved further than this → a drag (smaller wobbles still count as a tap)
/** Saved as fractions of the window, so the atom stays on screen when the window changes size. */
function placeToken() {
  const pos = store.pref('assistantPos');
  if (!pos) { token.removeAttribute('style'); return; }
  const fx = pos.fx ?? (pos.x != null ? pos.x / innerWidth : null), fy = pos.fy ?? (pos.y != null ? pos.y / innerHeight : null);
  if (fx == null || fy == null) { token.removeAttribute('style'); return; }
  const x = clamp(fx * innerWidth, 8, innerWidth - 62), y = clamp(fy * innerHeight, 64, innerHeight - 62);
  Object.assign(token.style, { left: x + 'px', top: y + 'px', transform: 'none', bottom: 'auto' });
}
function makeDraggable() {
  placeToken();
  const spot = homeSpot(() => {
    const saved = token.style.cssText;
    token.style.cssText = 'transition: none';
    const r = token.getBoundingClientRect();
    token.style.cssText = saved;
    return r;
  });
  const sendHome = () => { token.removeAttribute('style'); store.setPref('assistantPos', null); if (!tray.hidden) positionTray(); };
  addEventListener('sedi:reset-positions', sendHome);
  const pinned = () => matchMedia('(max-width: 700px), (max-width: 1180px) and (hover: none)').matches; // phones and tablets: the atom sits centred above the tab bar, fixed
  let press = null, lastPress = 0;
  const finish = (e, cancelled) => {
    if (!press || (e && e.pointerId != null && e.pointerId !== press.id)) return;
    const p = press; press = null; lastPress = Date.now();
    clearTimeout(p.timer);
    token.classList.remove('pressing', 'dragging', 'holding');
    try { token.releasePointerCapture(p.id); } catch {}
    if (p.mode === 'hold') { if (session && (vstate === 'listening' || vstate === 'hearing')) session.stop(); return; }
    if (p.mode === 'drag') {
      const r = token.getBoundingClientRect();
      if (spot.near(r)) flyHome(token, sendHome); else store.setPref('assistantPos', { fx: r.left / innerWidth, fy: r.top / innerHeight });
      spot.hide();
      if (!tray.hidden) positionTray();
      return;
    }
    if (cancelled) return;
    toggle(undefined, { listen: false }); // voice first: a tap opens Atom with the mic one tap away (typing too); holding talks right away
    token.classList.remove('spin'); void token.offsetWidth; token.classList.add('spin'); setTimeout(() => token.classList.remove('spin'), 1100);
  };
  token.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    e.preventDefault(); // no text selection or focus jump while pressing
    const r = token.getBoundingClientRect();
    press = { id: e.pointerId, x: e.clientX, y: e.clientY, ox: e.clientX - r.left, oy: e.clientY - r.top, mode: 'tap' };
    try { token.setPointerCapture(e.pointerId); } catch {}
    token.classList.add('pressing');
    // Hold to talk: opens and listens straight away; letting go ends what you said.
    if (earsNow()) press.timer = setTimeout(() => {
      if (press?.mode !== 'tap') return;
      press.mode = 'hold';
      token.classList.add('holding');
      if (tray.hidden) toggle(true); else if (vstate === 'idle') talk();
    }, HOLD_MS);
  });
  token.addEventListener('pointermove', e => {
    if (!press || e.pointerId !== press.id || press.mode === 'hold') return;
    if (press.mode === 'tap') {
      if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < DRAG_PX || pinned()) return;
      press.mode = 'drag';
      clearTimeout(press.timer);
      token.classList.add('dragging');
      spot.show();
    }
    const p0 = spot.pull(e.clientX - press.ox, e.clientY - press.oy, token.offsetWidth, token.offsetHeight); // the dock's magnet
    const x = clamp(p0.x, 8, innerWidth - 62), y = clamp(p0.y, 64, innerHeight - 62);
    Object.assign(token.style, { left: x + 'px', top: y + 'px', transform: 'none', bottom: 'auto' });
    spot.near(token.getBoundingClientRect());
    if (!tray.hidden) positionTray();
  });
  token.addEventListener('pointerup', e => finish(e, false));
  token.addEventListener('pointercancel', e => finish(e, true));
  token.addEventListener('lostpointercapture', e => { if (press && e.pointerId === press.id) finish(e, press.mode === 'tap'); });
  // Keyboard: Enter or Space. Some touch browsers also send a detail-0 click right after a tap; that one is skipped.
  token.addEventListener('click', e => { if (e.detail === 0 && Date.now() - lastPress > 600) toggle(undefined, { listen: false }); });
  token.addEventListener('contextmenu', e => e.preventDefault());           // long-press on touch screens
  addEventListener('resize', () => { placeToken(); if (!tray.hidden) positionTray(); });
}

// ---------- Output helpers ----------
function say(node, who = 'bot') {
  const el = h('div', { class: `as-msg ${who}` }, node);
  output.append(el);
  while (output.children.length > 14) output.firstChild.remove();
  output.scrollTop = output.scrollHeight;
  return el;
}
const itemList = cards => h('div', { class: 'as-items' }, cards.map(c => h('button', {
  class: 'as-item', type: 'button', onclick: () => { toggle(false); revealCard(c.id); },
}, typeIcon(c.type), h('span', {}, c.title), h('small', {}, TOOL_NAMES[c.tool]))));
/** Who wrote this answer. */
const engineTag = label => h('span', { class: 'as-engine' }, label);

// ---------- Submit ----------
async function submit(text, { fromVoice = false } = {}) {
  text = (text || '').trim();
  if (!text) { if (pending) confirmPending(); return; }
  input.value = '';
  paintLive();
  if (output.querySelector('.as-hint')) output.replaceChildren();
  say(fromVoice ? teachableText(text) : text, 'me');
  input.style.height = '';
  // A pending confirmation takes yes/no answers first.
  if (pending) {
    // Deleting is never done on a spoken "yes": it takes a tap or click on Confirm.
    // Spoken answers never confirm anything: a misheard “yes” mustn't change your cards. Tap Confirm.
    if (fromVoice && (YES.test(text) || NO.test(text))) { say(h('p', {}, 'Tap Confirm or Cancel above.')); return; }
    if (YES.test(text)) return confirmPending();
    if (NO.test(text)) return cancelPending();
    cancelPending(true);
  }
  const ctx = commandContext();
  let cmds = parseCommands(text, ctx);
  let isCommand = cmds.length && looksLikeCommand(text) && cmds.some(c => c.kind !== 'create' || c.explicit || /\b(?:add|create|new|make|remind|schedule|put)\b/i.test(text));
  // With a real AI engine connected, it reads what you meant and restates it in Sedi's plain command form.
  // Sedi's own reader still turns that into actions, so the AI can only propose things Sedi already knows how
  // to do, and you still confirm before anything changes.
  if (smartEngine() && (fromVoice || !isCommand)) {
    if (fromVoice) setState('thinking');
    const restated = await restate(text, ctx).catch(() => null);
    if (restated?.commands?.length) {
      const smart = restated.commands.flatMap(c => parseCommands(c, ctx)).filter(c => c.kind !== 'error' || !cmds.length);
      if (smart.length) { cmds = smart; isCommand = true; }
    } else if (restated?.question) isCommand = false;
  }
  if (isCommand) { proposeCommands(text, cmds, fromVoice); if (fromVoice) setState('idle', 'Tap to talk again'); return; }
  if (fromVoice) setState('thinking', 'Looking…');
  await answer(text);
  if (fromVoice && !session) setState('idle', 'Tap to talk again');
}

function onOrb() {
  // The tips are showing: the orb is the way in, same as Start talking.
  if (output.querySelector('.voice-tips')) { store.setPref('voiceTipsSeen', true); output.replaceChildren(); startListening(); return; }
  // The private-voice question is showing: point at the choices instead of doing nothing.
  const intro = output.querySelector('.voice-intro');
  if (intro) { const b = intro.querySelector('.btn.primary'); b?.classList.remove('nudge'); void b?.offsetWidth; b?.classList.add('nudge'); b?.focus(); return; }
  if (vstate === 'listening' || vstate === 'hearing') { session?.stop(); return; }           // done talking
  if (vstate === 'thinking' || vstate === 'preparing') return;
  if (isMicBlocked()) { setState('idle', micNote()); return; }
  talk();
}
// Voice-first stays the way in, even when the microphone can't be reached; Atom just says why, once, calmly.
const micNote = () => (window.SEDI_SANDBOX ? 'Voice works in the real Sedi app, not this preview. Tap the keyboard to type.' : 'The microphone is blocked. Allow it in your browser and tap here, or tap the keyboard to type.');
/** Start talking, or, the first time, explain the private voice and ask before downloading it. */
function talk() {
  if (needsVoiceSetup()) { showVoiceIntro(); return; }
  if (!store.pref('voiceTipsSeen')) { showVoiceTips(); return; }
  startListening();
}

// ---------- First time in voice mode: two small cards on how a voice chat goes ----------
function showVoiceTips() {
  setState('idle', 'Tap the orb to start talking');
  const go = () => { store.setPref('voiceTipsSeen', true); output.replaceChildren(); startListening(); };
  output.replaceChildren(h('div', { class: 'voice-tips' },
    h('div', { class: 'vt-card' }, h('span', { class: 'vt-num' }, '1'), h('div', {},
      h('strong', {}, 'Talk, then tap'),
      h('p', {}, 'Atom writes down what you say. Tap the orb when you’re done, or just pause. The answer appears here on screen.'))),
    h('div', { class: 'vt-card' }, h('span', { class: 'vt-num' }, '2'), h('div', {},
      h('strong', {}, 'Ask or tell'),
      h('p', {}, 'Ask “what’s next today?”, or say “remind me to call mom at 9”. Before changing anything, Atom shows the change and waits for you to tap Confirm.'))),
    h('div', { class: 'vi-actions' }, h('button', { class: 'btn primary sm', type: 'button', onclick: go }, 'Start talking'))));
}

/** The device's own dictation: Sedi never touches the microphone, it only gets the typed words. */
function dictationTip() {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  if (ios) return 'Tap the microphone on your keyboard and speak. Your iPhone or iPad does the listening; Sedi only gets the words.';
  if (/Android/.test(ua)) return 'Tap the microphone on your keyboard and speak. Your keyboard does the listening; Sedi only gets the words.';
  if (/Macintosh/.test(ua)) return 'Press the Globe or Fn key twice and speak (turn it on in System Settings → Keyboard → Dictation). Your Mac does the listening; Sedi only gets the words.';
  if (/Windows/.test(ua)) return 'Press Windows + H and speak. Windows does the listening; Sedi only gets the words.';
  return 'Use your keyboard’s dictation button and speak. Your device does the listening; Sedi only gets the words.';
}
const needsVoiceSetup = () => earsNow() === 'device' && hearingState().status !== 'ready' && !hearingDownloaded() && store.pref('voiceSetupOk') !== hearingModel().id; // asks again if the download changes

// ---------- First time: why there's a download, and what stays private ----------
const downloadSize = () => `about ${hearingModel().size.replace(/^about /, '')}`;
/** While the private voice downloads: a few words Atom should spell your way. Skippable, and editable later. */
function showWordsSetup() {
  const card = h('div', { class: 'voice-intro words-setup' },
    h('div', { class: 'vi-badge' }, icon('sparkle'), 'Before we start'),
    h('strong', { class: 'vi-title' }, 'Teach Atom your words'),
    h('p', {}, 'Speech recognition doesn’t know your name, your products or your slang. Add a few words you use a lot, and Atom will spell them your way. You can always click a word it gets wrong to fix it.'),
    wordsEditor(),
    h('div', { class: 'vi-actions' },
      h('span', { class: 'muted small ws-status' }, 'Your private voice is downloading…'),
      h('button', { class: 'btn primary sm', type: 'button', onclick: () => { store.setPref('wordsSetupSeen', true); card.remove(); talk(); } }, 'Start talking')));
  output.replaceChildren(card);
  setTimeout(() => card.querySelector('input')?.focus(), 50);
}
function showVoiceIntro() {
  setState('idle', 'Set up private voice to talk');
  const more = h('div', { class: 'vi-more', hidden: true },
    h('ul', {},
      h('li', {}, h('b', {}, 'What downloads: '), `Whisper, an open speech-to-text model, plus the open software that runs them in your browser. ${downloadSize().replace(/^a/, 'A')}, once.`),
      h('li', {}, h('b', {}, 'Where it comes from: '), 'Hugging Face and jsDelivr, the public libraries where open models are shared. They only see that the files were downloaded, never what you say.'),
      h('li', {}, h('b', {}, 'What’s kept: '), 'Only the words, in the cards and messages they go into. Each recording lives briefly in memory and is wiped as soon as it’s turned into text.'),
      h('li', {}, h('b', {}, 'Where it’s stored: '), 'In your browser’s download cache, apart from your cards. You can remove it any time in Voice and hearing.'),
      h('li', {}, h('b', {}, 'Clearing: '), 'Clear conversation erases what you said in it, including the command history.')));
  const card = h('div', { class: 'voice-intro' },
    h('div', { class: 'vi-badge' }, icon('lock'), 'Private voice'),
    h('strong', { class: 'vi-title' }, 'Talk to Atom'),
    h('p', {}, `Once it's set up, your voice stays on this device: Sedi turns your speech into text right here, so nothing you say is sent anywhere. It needs a one-time download of open models (${downloadSize()}), then works offline. Rather not download? Your keyboard's own dictation works too, with nothing extra to install.`),
    h('button', { class: 'vi-link', type: 'button', 'aria-expanded': 'false', onclick: e => { more.hidden = !more.hidden; e.currentTarget.setAttribute('aria-expanded', String(!more.hidden)); e.currentTarget.textContent = more.hidden ? 'What exactly happens?' : 'Hide details'; } }, 'What exactly happens?'),
    more,
    h('div', { class: 'vi-actions' },
      h('button', { class: 'btn ghost sm', type: 'button', onclick: () => { card.remove(); greet(); say(h('span', {}, h('b', {}, 'No download needed. '), 'Type here, or speak with your keyboard’s dictation. ', dictationTip())); setView('type'); } }, 'Type or dictate instead'),
      h('button', { class: 'btn primary sm', type: 'button', onclick: () => { store.setPref('voiceSetupOk', hearingModel().id); card.remove(); prepareHearing().catch(() => {}); showWordsSetup(); } }, 'Set up private voice')));
  output.replaceChildren(card);
}

function startListening() {
  if (session) { session.cancel(); session = null; }
  if (output.querySelector('.as-hint')) output.replaceChildren();
  setState('listening');
  let live = null, finalText = '', problem = '';
  const bubble = () => live || (live = say(h('span', { class: 'as-interim' }, '…'), 'me'));
  const me = session = hearOnce({
    idleMs: 10000,
    onSpeech: () => { if (session === me) setState('hearing'); },
    onInterim: t => { if (t) bubble().firstChild.textContent = t; },
    onLevel: l => orb.style.setProperty('--lvl', l.toFixed(2)),
    onPrepare: (p, done) => { if (session === me) showPrep(p, done); },
    onStatus: t => { if (session === me) caption.textContent = t; if (/Transcribing/.test(t)) bubble().firstChild.textContent = '…'; },
    onFinal: t => { finalText += (finalText ? ' ' : '') + t; },
    onError: msg => { if (!/Didn’t catch/.test(msg)) { problem = msg; toast(msg); } },
    onEnd: () => {
      if (session !== me) { live?.remove(); return; }
      session = null;
      live?.remove();
      paintStatus();
      if (finalText) return submit(fixVocabulary(finalText).trim(), { fromVoice: true });
      setState('idle', /blocked|not-allowed|permission/i.test(problem) ? 'Microphone blocked. Allow it, then tap' : problem ? 'Voice isn’t ready. Tap to try again, or type' : 'Didn’t catch that. Tap to try again');
      if (problem && !/blocked|not-allowed|permission/i.test(problem)) say(h('p', { class: 'muted' }, problem));
    },
  });
}

// ---------- Chat ----------
const SEARCH_STOP = new Set(('the and for what how are any about with my me show find search look looking did have has had is was were where which who when does do can you please sedi '
  + 'anything something everything all write wrote written saved save related regarding info information there that this those these from into stuff thing things '
  + 'notes note cards card tasks task items item links link goals goal reminders reminder events event list lists got get').split(' '));
const stem = w => w.replace(/(?:ies)$/, 'y').replace(/(?:ing|ed|es|s)$/, '').replace(/([b-df-hj-np-tv-z])\1$/, '$1'); // running → run
/** Rank your cards for a question. Words like "notes" or "tasks" narrow the search to that kind instead of matching titles. */
function search(q, n = 5) {
  const lower = q.toLowerCase();
  const kind = /\bnotes?\b/.test(lower) ? 'note' : /\blinks?\b|\bpdfs?\b/.test(lower) ? 'link' : /\bgoals?\b/.test(lower) ? 'goal' : /\breminders?\b/.test(lower) ? 'reminder' : /\b(?:tasks?|to ?dos?)\b/.test(lower) ? 'task' : /\b(?:events?|meetings?|calendar|appointments?)\b/.test(lower) ? 'event' : null;
  const terms = [...new Set((lower.match(/[a-z0-9']+/g) || []).filter(w => w.length > 2 && !SEARCH_STOP.has(w)).map(stem).filter(w => w.length > 1))];
  const fits = c => !kind || (kind === 'note' ? c.tool === 'brainly' && c.type !== 'link' : kind === 'link' ? c.type === 'link'
    : kind === 'goal' ? c.type === 'goal' : kind === 'reminder' ? c.meta?.kind === 'reminder' : kind === 'task' ? c.type === 'task' : c.tool === 'timely' && c.type === 'event');
  // "Show my goals", "list my reminders": nothing to match, so list that kind, newest first.
  if (!terms.length) return kind ? store.allCards().filter(c => !c.meta?.archivedAt && c.meta?.columnId !== 'completed' && fits(c)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, n) : [];
  const bf = store.get('brainFolders', []);
  const chain = f => { const names = []; let x = f, guard = 0; while (x && guard++ < 8) { names.push(x.name); x = bf.find(y => y.id === x.parentId); } return names.join(' '); };
  const folders = Object.fromEntries([...bf.map(f => [f.id, chain(f)]), ...store.get('linkFolders', []).map(f => [f.id, f.name])]);
  const tabs = Object.fromEntries(store.get('boardlyTabs', []).map(t => [t.id, t.name]));
  const plan = store.get('planContainers', { projects: [], goals: [] });
  const cts = Object.fromEntries([...(plan.projects || []), ...(plan.goals || [])].map(x => [x.id, x.name]));
  const wordsOf = s => (s.toLowerCase().match(/[a-z0-9']+/g) || []).map(stem);
  return store.allCards().filter(c => !c.meta?.archivedAt).map(c => {
    const title = wordsOf(c.title), body = wordsOf(flatten(c)), place = wordsOf([folders[c.meta?.folderId], folders[c.meta?.linkFolderId], tabs[c.meta?.tabId], cts[c.meta?.containerId]].filter(Boolean).join(' '));
    const has = (list, t) => list.some(w => w === t || (t.length > 3 && w.startsWith(t)));
    let s = 0, matched = 0;
    for (const t of terms) {
      const hit = has(title, t) ? 3 : has(place, t) ? 2 : has(body, t) ? 1 : 0;
      s += hit; if (hit) matched++;
    }
    if (!matched) return { c, s: 0 };
    s += matched === terms.length ? 2 : 0;           // all words found
    if (c.title.toLowerCase().includes(terms.join(' '))) s += 2;
    if (kind) s = fits(c) ? s + 3 : s * 0.3;         // "notes about…" → notes first
    return { c, s };
  }).filter(x => x.s >= 1).sort((a, b) => b.s - a.s || b.c.updatedAt.localeCompare(a.c.updatedAt)).slice(0, n).map(x => x.c);
}

function summary() {
  const all = store.allCards();
  const count = f => all.filter(f).length;
  const lines = [
    `**Taskly**: ${COLUMNS.map(col => `${count(c => c.tool === 'taskly' && c.meta?.columnId === col.id)} ${col.name.toLowerCase()}`).join(', ')}`,
    `**Boardly**: ${count(c => c.tool === 'boardly' && c.type === 'goal')} goals, ${count(c => c.tool === 'boardly' && c.type !== 'goal')} other cards`,
    `**Timely**: ${occurrencesOn(todayKey()).length} items today, ${count(c => c.tool === 'timely' && c.meta?.kind === 'reminder' && !c.meta?.done && !c.meta?.archivedAt)} open reminders`,
    `**Brainly**: ${count(c => c.tool === 'brainly' && c.type !== 'link')} notes, ${count(c => c.tool === 'brainly' && c.type === 'link')} links`,
  ];
  return lines.join('\n');
}

/** "My goals", "this week", "the Work board", "my Recipes folder": a group of cards to summarize, never locked ones. */
function groupFor(phrase) {
  const p = phrase.toLowerCase().replace(/^(?:all\s+)?(?:of\s+)?(?:my|the|this|today'?s)\s+/, '').replace(/\s+(?:board|tab|folder|column|list)$/, '').trim();
  const ok = c => !c.meta?.archivedAt && !isPrivate(c);
  const all = store.allCards().filter(ok);
  const newest = list => list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const kinds = {
    goals: ['your goals', c => c.type === 'goal'],
    tasks: ['your open tasks', c => c.type === 'task' && c.meta?.columnId !== 'completed' && !c.meta?.done],
    'to dos': ['your open tasks', c => c.type === 'task' && c.meta?.columnId !== 'completed' && !c.meta?.done],
    todos: ['your open tasks', c => c.type === 'task' && c.meta?.columnId !== 'completed' && !c.meta?.done],
    reminders: ['your open reminders', c => c.meta?.kind === 'reminder' && !c.meta?.done],
    links: ['your links', c => c.type === 'link'],
  };
  if (kinds[p]) return { name: kinds[p][0], cards: newest(all.filter(kinds[p][1])) };
  if (/^(?:today|day|schedule|plan)$/.test(p)) return { name: 'today', cards: occurrencesOn(todayKey()).map(o => o.card).filter(ok) };
  if (/^week$/.test(p) || /^this week$/.test(phrase.toLowerCase().trim())) {
    const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(); d.setDate(d.getDate() + i); return dateKey(d); });
    const seen = new Map(); days.forEach(k => occurrencesOn(k).forEach(o => ok(o.card) && seen.set(o.card.id, o.card)));
    return { name: 'the next seven days', cards: [...seen.values()] };
  }
  const tab = store.get('boardlyTabs', []).find(t => t.name.toLowerCase() === p);
  if (tab) return { name: `the ${tab.name} board`, cards: newest(all.filter(c => c.tool === 'boardly' && c.meta?.tabId === tab.id)) };
  const folder = store.get('brainFolders', []).find(f => f.name.toLowerCase() === p);
  if (folder) return { name: `the ${folder.name} folder`, cards: newest(all.filter(c => c.tool === 'brainly' && c.meta?.folderId === folder.id)) };
  return null;
}

// ---------- Asking your notes ----------
// A question ("what did I…", "when is…", "…?") about something you wrote gets an answer from that note, not a list.
const QUESTION = /^(?:what|what'?s|when|where|who|which|why|how|did|do|does|is|are|was|were|can|could|should|have|has|had|tell me|remind me what)\b|\?\s*$/i;
const ASK_STOP = new Set(['want', 'wanted', 'say', 'said', 'think', 'thought', 'tell', 'remind', 'again', 'after', 'before', 'last', 'week', 'today', 'yesterday', 'about', 'there', 'their', 'they', 'need', 'needed']);
/** The sentences of a note that best answer a question, worked out on the device with no AI. */
function quoteAnswer(q, cards) {
  const terms = [...new Set((q.toLowerCase().match(/[a-z0-9']+/g) || []).filter(w => w.length > 2 && !SEARCH_STOP.has(w) && !ASK_STOP.has(w)).map(stem))];
  const has = (s, t) => (s.toLowerCase().match(/[a-z0-9']+/g) || []).map(stem).some(w => w === t || (t.length > 3 && w.startsWith(t)));
  let best = null;
  cards.forEach((c, rank) => {
    const sents = flatten(c).split(/(?<=[.!?])\s+|\n+|\s+[-•]\s+/).map(x => x.trim()).filter(x => x.split(/\s+/).length >= 2);
    if (!sents.length) return;
    const titleTerms = terms.filter(t => has(c.title, t));
    const bodyTerms = titleTerms.length < terms.length ? terms.filter(t => !titleTerms.includes(t)) : terms;
    const scored = sents.map((x, i) => ({ x, i, s: bodyTerms.filter(t => has(x, t)).length }));
    const top = Math.max(0, ...scored.map(o => o.s));
    const score = top * 2 + titleTerms.length * 1.5 - rank * 0.5;
    if (!best || score > best.score) best = { card: c, score, lines: (top ? scored.filter(o => o.s === top).sort((a, b) => b.s - a.s).slice(0, 3) : scored.slice(0, 3)).sort((a, b) => a.i - b.i).map(o => o.x) };
  });
  return best && best.score > 0 ? { ...best, terms } : null;
}
async function answerFromNotes(q, hits) {
  const cards = hits.filter(c => !isPrivate(c) && flatten(c).trim()).slice(0, 4);
  if (!cards.length) return null;
  const open = c => h('button', { class: 'linkish', type: 'button', onclick: () => openResult(c) }, `“${c.title}”`);
  if (brain.isEnabled() && brain.brainState().status === 'ready') {
    const bubble = say(h('div', { class: 'as-stream' }, h('span', { class: 'muted' }, 'Reading your notes…')));
    try {
      const res = await brain.askNotes(q, cards.map(c => ({ title: c.title, where: TOOL_NAMES[c.tool], text: flatten(c) })), partial => { bubble.firstChild.replaceChildren(renderText(partial)); output.scrollTop = output.scrollHeight; });
      const used = cards.filter(c => res.text.includes(c.title)).slice(0, 2);
      bubble.firstChild.replaceChildren(renderText(res.text), h('p', { class: 'as-sources' }, 'From ', ...(used.length ? used : cards.slice(0, 1)).flatMap((c, i) => [i ? ', ' : '', open(c)])), engineTag('Answered from your notes, on this device'));
      return res.text;
    } catch { bubble.remove(); }
  }
  const found = quoteAnswer(q, cards);
  if (!found) return null;
  say(h('div', { class: 'as-answer' },
    h('p', {}, 'From your note ', open(found.card), ':'),
    h('blockquote', { class: 'as-quote' }, found.lines.map(l => h('p', {}, l))),
    (() => {
      const more = cards.filter(c => c !== found.card && found.terms.some(t => (c.title.toLowerCase().match(/[a-z0-9']+/g) || []).map(stem).includes(t))).slice(0, 2);
      return more.length ? h('div', {}, h('p', { class: 'muted small' }, 'Also related:'), itemList(more)) : null;
    })(),
    engineTag(brain.isEnabled() ? 'Quoted from your note while the on-device AI loads' : 'Quoted from your note, on this device')));
  return `From your note ${found.card.title}: ${found.lines.join(' ')}`;
}

const COACH = /stuck|overwhelm|procrastinat|motivat|focus|habit|anxious|stress|can'?t start|paraly|distract|routine|tired|burn ?out|lazy|unmotivated|how (do|can|should) i|help me|advice|tips?/i;

// Hellos and mic checks get a friendly hello back, never a search of your cards.
const SMALL_TALK = /^(?:(?:hello|hi|hey|heya|hiya|yo|howdy|good (?:morning|afternoon|evening)|testing|test|tests|one|two|three|1|2|3|mic check|check|can you hear me|do you hear me|are you there|is this (?:on|working)|sedi|hey sedi)[\s,.!?…-]*)+$/i;
const THANKS = /^(?:(?:thanks|thank you|thx|cheers|cool|nice|great|awesome|ok|okay|perfect)[\s,.!?…-]*)+$/i;
async function answer(q) {
  const lower = q.toLowerCase();
  let text;
  if (SMALL_TALK.test(q.trim())) {
    text = /\b(test|testing|hear|check|one|two|three|1|2|3)\b/i.test(q) ? 'I can hear you loud and clear. Ask me something like “what’s next today?”, or tell me what to add.' : 'Hi! Ask me something like “what’s next today?”, or tell me what to add.';
    say(h('p', {}, text));
    return text;
  }
  if (THANKS.test(q.trim())) { text = 'Anytime.'; say(h('p', {}, text)); return text; }
  // "What is time blocking?": the glossary answers, then Help walks you through doing it in Sedi.
  const term = glossaryFor(q);
  if (term) {
    say(h('div', { class: 'as-gloss' },
      h('p', {}, h('b', {}, `${term.term}: `), term.what),
      h('p', { class: 'muted' }, term.why),
      h('p', { class: 'as-gloss-how' }, 'In Sedi: ', term.steps.map(s => s[0]).join(' → ')),
      h('button', { class: 'chip as-gloss-go', type: 'button', onclick: () => { toggle(false); window.Navoro?.ask(walkthroughQ(term)); } }, icon('play'), 'Show me how')));
    return `${term.term}: ${term.what} ${term.why} Tap Show me how and I'll walk you through it in Sedi.`;
  }
  // SD-B5: "summarize <note>" gives that card's summary.
  // "summarize my notes" / "summarize" on its own: a digest of your latest notes.
  // Privacy first: Atom never summarizes everything at once. "Summarize my notes" asks which ones.
  if (/^(?:please\s+)?(?:summari[sz]e|sum up|tl;?dr|recap)(?:\s+(?:all\s+)?(?:of\s+)?(?:my\s+|the\s+)?(?:recent\s+|latest\s+)?(?:notes?|brainly|cards?|everything|stuff))?[.!?]*$/i.test(q.trim())) {
    openPicker();
    return 'Pick what to summarize.';
  }
  const sm = /^(?:please\s+)?(?:summari[sz]e|sum up|tl;?dr|recap)\s+(?:my\s+|the\s+)?(.+?)(?:\s+(?:note|notes|card|page))?[.!?]*$/i.exec(q.trim());
  const group = sm && groupFor(sm[1]);
  if (group) {
    if (!group.cards.length) { text = `There’s nothing in ${group.name} to summarize yet.`; say(h('p', {}, text)); return text; }
    openPicker('', group.cards.slice(0, 20), `Summarize ${group.name}?`, group.name);
    return `I ticked ${Math.min(group.cards.length, 20)} from ${group.name}. Untick anything you want left out, then press Summarize.`;
  }
  if (sm) {
    const all = store.allCards();
    const card = findCard(sm[1], all.filter(c => c.tool === 'brainly' && c.type !== 'link')) || findCard(sm[1], all) || search(sm[1], 1)[0];
    if (card && !card.meta?.locked) {
      openSummary([card]);
      say(h('p', {}, `Summarizing “${card.title}”. Only that card is read.`));
      return `Summarizing ${card.title}.`;
    }
    say(h('p', {}, `I couldn’t find a note matching “${sm[1]}”. Try part of its title.`));
    return `I couldn’t find a note matching ${sm[1]}.`;
  }
  // "When is the next check-in with Priya?" is about a note; "what's next today?" is about your day.
  const AGENDA_WORDS = new Set(['next', 'today', 'agenda', 'schedule', 'plan', 'plate', 'coming', 'tonight', 'morning', 'afternoon', 'tomorrow']);
  const aboutSomething = QUESTION.test(q.trim()) && (lower.match(/[a-z0-9']+/g) || []).some(w => w.length > 2 && !SEARCH_STOP.has(w) && !ASK_STOP.has(w) && !AGENDA_WORDS.has(w) && !/^(?:what'?s|my|up|left|have|got)$/.test(w));
  if (aboutSomething) {
    const early = search(q).filter(c => !isPrivate(c));
    if (early.length && !COACH.test(q)) {
      const said = await answerFromNotes(q, early);
      if (said) return said;
    }
  }
  if (/\b(next|today|agenda|schedule|plan for|on my plate)\b/.test(lower)) {
    const items = nextUpItems(5);
    text = items.length ? `Here’s what’s next:\n${items.map(i => `- ${i.card.title} (${i.label})`).join('\n')}` : 'Nothing is lined up. Your To do column and today’s schedule are clear.';
    say(h('div', {}, h('p', {}, items.length ? 'Here’s what’s next:' : text), items.length ? itemList(items.map(i => i.card)) : null));
    return text;
  }
  if (/\b(summary|overview|status|how many|counts?)\b/.test(lower)) {
    text = summary();
    say(renderText(text));
    return text.replace(/\*\*/g, '');
  }
  const hits = search(q).filter(c => !isPrivate(c));
  rememberAsk(q, hits.map(c => ({ title: c.title, where: TOOL_NAMES[c.tool], text: flatten(c) })));
  // A non-default engine (Claude key, OpenAI-compatible, Ollama) answers with your matching cards as context.
  if (engineConfig().active !== 'local' && engineAvailable()) {
    const bubble = say(h('div', { class: 'as-stream' }, h('span', { class: 'muted' }, `Asking ${engineLabel()}…`)));
    try {
      const ctx = hits.slice(0, 6).map(c => `- ${c.title} (${TOOL_NAMES[c.tool]})${flatten(c) ? `: ${flatten(c).slice(0, QUESTION.test(q) ? 1200 : 200)}` : ''}`).join('\n');
      const r = await engineChat({
        system: `You are the assistant inside Sedi, the user's personal planner (Taskly tasks, Boardly goals, Timely calendar, Brainly notes). Be brief and practical.${ctx ? `\n\nRelevant items from the user's Sedi:\n${ctx}` : ''}`,
        messages: [{ role: 'user', content: q }],
      });
      bubble.firstChild.replaceChildren(renderText(r.text), engineTag(r.engine), hits.length ? itemList(hits.slice(0, 3)) : null);
      return r.text;
    } catch (err) {
      bubble.firstChild.replaceChildren(h('span', { class: 'muted' }, `${engineLabel()} couldn’t answer: ${err.message || err}. Showing matches instead.`));
    }
  }
  // A question about something you wrote: answer it from that note.
  if (QUESTION.test(q.trim()) && hits.length && !COACH.test(q)) {
    const said = await answerFromNotes(q, hits);
    if (said) return said;
  }
  // The on-device AI answers only once it's loaded; until then the reply never waits on it.
  if (brain.isEnabled() && brain.brainState().status !== 'ready' && (COACH.test(q) || !hits.length)) {
    brain.warmUp();
    try {
      const [top] = COACH.test(q) ? await brain.retrieve(q, 1) : [];
      if (top) {
        say(h('div', {}, h('p', {}, h('strong', {}, top.title)), h('p', { class: 'as-framework' }, top.text),
          h('small', { class: 'as-sources' }, 'From Sedi’s library. The on-device AI is loading and will tailor answers in a moment.')));
        return `${top.title}. ${top.text}`;
      }
    } catch {}
  }
  if (brain.isEnabled() && brain.brainState().status === 'ready' && (COACH.test(q) || !hits.length)) {
    const bubble = say(h('div', { class: 'as-stream' }, h('span', { class: 'muted' }, 'Thinking…')));
    try {
      const ctx = hits.slice(0, 4).map(c => ({ title: c.title, where: TOOL_NAMES[c.tool] }));
      const res = await brain.ask(q, ctx, partial => { bubble.firstChild.replaceChildren(renderText(partial)); output.scrollTop = output.scrollHeight; });
      bubble.firstChild.replaceChildren(renderText(res.text), h('small', { class: 'as-sources' }, `From: ${res.sources.join(', ')}`), engineTag(engineLabel('local')));
      return res.text;
    } catch (err) {
      bubble.firstChild.replaceChildren(h('span', { class: 'muted' }, `The on-device AI couldn’t answer: ${err.message || err}. Showing matches instead.`));
    }
  }
  if (hits.length) {
    text = `I found ${hits.length} match${hits.length === 1 ? '' : 'es'}: ${hits.map(c => c.title).join(', ')}.`;
    const r = renderResults(q, { onOpen: openResult, question: true, per: 4 });
    say(r.count ? h('div', { class: 'as-found' }, r.el, engineTag('Searched your Sedi, on this device'))
      : h('div', {}, h('p', {}, `Found ${hits.length} in your Sedi:`), itemList(hits), engineTag('Searched your Sedi, on this device')));
    return text;
  }
  text = brain.isEnabled() ? 'I couldn’t find anything for that.' : 'Nothing in your Sedi matches that. Turn on the on-device AI in Settings for open questions.';
  say(h('div', {}, h('p', {}, text)));
  return text;
}

// ---------- Command ----------
const YES = /^(?:y|yes|yeah|yep|yup|sure|ok|okay|confirm|confirmed|do it|go ahead|go|correct|right|please do|sounds good)\b/i;
const NO = /^(?:n|no|nope|nah|cancel|stop|never ?mind|don'?t|wait)\b/i;
let pending = null;

// ---------- Understanding with a real AI engine (Ollama on your Mac, or Claude) ----------
// A connected engine, or Atom's own on-device brain once it's ready.
const localBrainReady = () => brain.isEnabled() && brain.brainState().status === 'ready';
const smartEngine = () => (engineConfig().active !== 'local' && engineAvailable()) || localBrainReady();
async function restate(text, ctx) {
  const tabs = (ctx.tabs || []).map(t => t.name).join(', ') || 'none';
  // Privacy first: a connected (off-device) engine only sees card titles when you're changing an existing card,
  // and never a locked one. The on-device AI can see them, since nothing leaves the device.
  const remote = engineConfig().active !== 'local' && engineAvailable();
  const aboutExisting = /\b(?:move|complete|finish|done|rename|delete|remove|trash|reschedule|mark)\b/i.test(text);
  const recent = remote && !aboutExisting ? '' : (ctx.cards || []).filter(c => !c.meta?.locked).sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || '')).slice(0, 40).map(c => `- ${c.title} (${TOOL_NAMES[c.tool]})`).join('\n');
  const system = `You turn what a person said to Sedi, their planner, into Sedi commands. The words may come from speech recognition, so fix obvious mishearings (e.g. "Bordly" or "Bored Lee" is Boardly; "Seti" is Sedi).
Sedi's tools: Taskly (columns: To do, In progress, Review, Completed, Backlog), Boardly (tabs: ${tabs}), Timely (calendar, reminders, this week's plan, this month's plan), Brainly (notes).
Reply with ONLY one of:
COMMANDS:
<one command per line, using exactly these forms>
or
QUESTION
Command forms:
add a task to <column> called <title>
make a note in Boardly <tab> called <title>
make a goal in Boardly <tab> called <title>
make a note in Brainly called <title>
remind me to <title> <when, e.g. tomorrow at 9am>
schedule <title> <when>
move <existing card title> to <column, tab, tool or when>
complete <existing card title>
rename <existing card title> to <new title>
delete <existing card title>
Use existing card titles exactly as listed. Leave out <tab> if they didn't name one.
Their recent cards:
${recent || '- none'}`;
  // On-device first when it's the choice; otherwise the connected engine. Either way only the reply text is used.
  const r = engineConfig().active === 'local' || !engineAvailable()
    ? { text: await brain.complete([{ role: 'system', content: system }, { role: 'user', content: text }], { maxTokens: 160 }) }
    : await engineChat({ system, messages: [{ role: 'user', content: text }], maxTokens: 160 });
  const out = String(r.text || '').trim();
  if (/^QUESTION\b/i.test(out)) return { question: true };
  const m = /COMMANDS:\s*([\s\S]*)$/i.exec(out);
  if (!m) return null;
  const commands = m[1].split('\n').map(l => l.replace(/^[-*\d.)\s]+/, '').trim()).filter(l => l && l.length < 200).slice(0, 5);
  return { commands };
}

function commandContext() {
  return {
    cards: store.allCards().filter(c => !c.meta?.archivedAt),
    tabs: store.get('boardlyTabs', []),
    plan: store.get('planContainers', { projects: [], goals: [] }),
    now: new Date(),
  };
}

const whenLabel = w => {
  if (!w) return '';
  const parts = [];
  if (w.date) {
    const d = new Date(`${w.date}T00:00`);
    const t = todayKey();
    const tm = new Date(); tm.setDate(tm.getDate() + 1);
    parts.push(w.date === t ? 'today' : w.date === `${tm.getFullYear()}-${String(tm.getMonth() + 1).padStart(2, '0')}-${String(tm.getDate()).padStart(2, '0')}` ? 'tomorrow'
      : d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }));
  }
  if (w.start != null) parts.push(`at ${fmtMinutes(w.start)}`);
  else if (w.slot) parts.push(`(${w.slot})`);
  return parts.join(' ');
};
function where(c) {
  if (c.tool === 'taskly') return `Taskly${c.column ? `, ${COLUMNS.find(x => x.id === c.column)?.name}${c.column === 'todo' ? ' (today’s plan)' : ''}` : ''}`;
  if (c.tool === 'boardly') return `Boardly${c.tabName ? `, ${c.tabName}` : ''}`;
  if (c.tool === 'timely' && c.plan) return c.plan === 'monthplan' ? 'your monthly plan' : 'your weekly plan';
  if (c.tool === 'timely' && c.board) return `Timely ${c.board === 'goals' ? 'goal' : 'project'} “${c.containerName}”`;
  if (c.tool === 'timely') return `Timely${c.when ? ` ${whenLabel(c.when)}` : c.reminder ? ' reminders' : ''}${c.dur ? `, ${c.dur >= 60 ? `${+(c.dur / 60).toFixed(1)} hr` : `${c.dur} min`}` : ''}`;
  return TOOL_NAMES[c.tool] || c.tool;
}
/** For What's new: open Atom and show a feature working. ask: a question to send. unload: words to put through Unload. close: shut Atom. */
export function atomDemo({ ask = '', unload = '', close = false } = {}) {
  if (close) { if (!tray.hidden) toggle(false); return; }
  if (unload) {
    startUnload();
    setTimeout(() => {
      const box = tray.querySelector('.ul-type-in');
      if (!box) return;
      box.value = unload;
      box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    }, 300);
    return;
  }
  if (tray.hidden) toggle(true, { view: 'type', listen: false });
  else setMode('ask');
  if (ask) setTimeout(() => submit(ask), 120);
}

export function describe(c) {
  switch (c.kind) {
    case 'open': return `Open ${c.route[0].toUpperCase() + c.route.slice(1)}`;
    case 'create': return `Create ${c.reminder ? 'reminder' : c.type} “${c.title}” in ${where(c)}`;
    case 'move': return c.tool === c.card.tool && c.tool === 'timely' && !c.plan && !c.board ? `Reschedule “${c.card.title}” to ${whenLabel(c.when)}` : `Move “${c.card.title}” to ${where(c)}`;
    case 'complete': return `Mark “${c.card.title}” as done`;
    case 'delete': return `Delete “${c.card.title}” from ${TOOL_NAMES[c.card.tool]}`;
    case 'rename': return `Rename “${c.card.title}” to “${c.title}”`;
    case 'error': return c.message;
    default: return '';
  }
}

function proposeCommands(text, cmds, voice) {
  const errors = cmds.filter(c => c.kind === 'error');
  const opens = cmds.filter(c => c.kind === 'open');
  const actions = cmds.filter(c => !['error', 'open'].includes(c.kind));
  errors.forEach(e => say(h('p', {}, e.message)));
  if (!actions.length) {
    if (opens.length) { navigate(opens.at(-1).route); say(h('p', {}, `${describe(opens.at(-1))}.`)); store.appendCommandLog({ text, action: describe(opens.at(-1)), result: 'done' }); }
    return;
  }
  const labels = actions.map(describe);
  const box = say(h('div', { class: 'as-confirm' },
    actions.length === 1 ? h('p', {}, `${labels[0]}?`) : h('div', {}, h('p', {}, `Do these ${actions.length} things?`), h('ul', { class: 'as-plan' }, labels.map(l => h('li', {}, l)))),
    h('div', { class: 'as-confirm-actions' },
      h('span', { class: 'as-confirm-hint' }, voice ? 'Check it, then tap' : 'Enter to confirm'),
      h('button', { class: 'btn ghost sm', type: 'button', onclick: () => cancelPending() }, 'Cancel'),
      h('button', { class: 'btn primary sm', type: 'button', onclick: () => confirmPending() }, actions.length > 1 ? 'Do all' : 'Confirm'))));
  pending = { text, actions, labels, opens, box, voice };
}

function confirmPending() {
  if (!pending) return;
  const { text, actions, labels, opens, box } = pending;
  pending = null;
  const done = [];
  const removed = actions.filter(a => a.kind === 'delete').map(a => store.getCard(a.card.id)).filter(Boolean);
  actions.forEach((cmd, i) => {
    try {
      const result = execute(cmd);
      store.appendCommandLog({ text, action: labels[i], result });
      done.push(labels[i]);
    } catch (err) {
      store.appendCommandLog({ text, action: labels[i], result: `failed: ${err.message}` });
    }
  });
  tick();
  const past = l => l.replace(/^(Create|Move|Mark|Delete|Rename|Reschedule|Open)\b/, w => ({ Create: 'Created', Move: 'Moved', Mark: 'Marked', Delete: 'Deleted', Rename: 'Renamed', Reschedule: 'Rescheduled', Open: 'Opened' }[w]));
  done.splice(0, done.length, ...done.map(past));
  box.replaceChildren(h('div', {}, h('p', {}, h('strong', {}, 'Done. '), done.length === 1 ? `${done[0]}.` : `${done.length} changes made.`),
    actions.length > 1 ? h('ul', { class: 'as-plan done' }, done.map(l => h('li', {}, l))) : null,
    removed.length ? h('button', { class: 'btn ghost sm', type: 'button', onclick: e => { removed.forEach(c => { if (!store.getCard(c.id)) store.restoreCard(c); }); e.currentTarget.replaceWith(h('span', { class: 'muted' }, 'Restored.')); } }, removed.length === 1 ? 'Undo delete' : 'Undo deletes') : null));
  if (opens.length) navigate(opens.at(-1).route);
  if (!session) setState('idle');
}

function cancelPending(silent = false) {
  if (!pending) return;
  const { text, labels, box } = pending;
  pending = null;
  store.appendCommandLog({ text, action: labels.join('; '), result: 'cancelled' });
  box.replaceChildren(h('p', { class: 'muted' }, silent ? 'Not done, since you moved on. Say it again if you still want it.' : 'Cancelled.'));
}

function placement(tool, type, cmd = {}) {
  switch (tool) {
    case 'taskly': {
      const col = cmd.column || 'todo';
      return { columnId: col, order: store.cardsWhere(c => c.tool === 'taskly' && c.meta?.columnId === col).length };
    }
    case 'boardly': {
      const tabs = store.get('boardlyTabs', []);
      const tab = tabs.find(x => x.id === cmd.tabId) || tabs.find(x => x.id === store.pref('boardlyTab')) || tabs[0];
      const n = store.cardsWhere(c => c.tool === 'boardly' && c.meta?.tabId === tab?.id).length;
      return { tabId: tab?.id, x: 24 + (n % 4) * 228, y: 24 + Math.floor(n / 4) * 84, ...(type === 'goal' ? { smart: {} } : {}) };
    }
    case 'timely': {
      if (cmd.plan) {
        const planKey = cmd.plan === 'weekplan' ? weekPlanKey(new Date()) : monthPlanKey(new Date());
        return { board: cmd.plan, planKey, done: false, order: store.cardsWhere(c => c.tool === 'timely' && c.meta?.board === cmd.plan && c.meta?.planKey === planKey).length };
      }
      if (cmd.board) {
        const order = store.cardsWhere(c => c.tool === 'timely' && c.meta?.containerId === cmd.containerId).length;
        return { board: cmd.board, containerId: cmd.containerId, order, ...(cmd.board === 'goals' ? { stepKind: 'action', done: false } : {}) };
      }
      const w = cmd.when || {};
      const meta = { date: w.date || (cmd.reminder ? null : todayKey()), itemType: 'task' };
      if (cmd.reminder) delete meta.itemType;
      if (w.start != null) { meta.start = w.start; meta.dur = cmd.dur || 60; }
      else if (cmd.dur) meta.dur = cmd.dur;
      if (w.slot) meta.slot = w.slot;
      if (cmd.reminder) meta.kind = 'reminder';
      return meta;
    }
    case 'brainly': {
      const n = store.cardsWhere(c => c.tool === 'brainly' && !c.meta?.folderId && c.type !== 'link').length;
      return { x: 24 + (n % 4) * 216, y: 24 + Math.floor(n / 4) * 120, emoji: '📝' };
    }
    default: return { order: store.cardsWhere(c => c.tool === 'universal').length };
  }
}

function execute(cmd) {
  if (cmd.kind === 'create') {
    const card = store.createCard({ type: cmd.type, tool: cmd.tool, title: cmd.title, meta: placement(cmd.tool, cmd.type, cmd) });
    return `created ${card.id}`;
  }
  const c = store.getCard(cmd.card.id);
  if (!c) throw new Error('card no longer exists');
  if (cmd.kind === 'move') {
    if (cmd.tool === 'timely' && (cmd.plan || cmd.board)) {
      const keep = { ...c.meta };
      ['date', 'start', 'dur', 'slot', 'kind', 'recurrence', 'archivedAt', 'containerId', 'board', 'planKey', 'columnId', 'completedAt', 'reviewUntil', 'tabId', 'x', 'y', 'folderId'].forEach(k => delete keep[k]);
      const meta = { ...keep, ...placement('timely', 'task', cmd) };
      const type = cmd.board === 'goals' ? 'goal' : 'task';
      if (c.tool === 'timely') store.updateCard(c.id, { type, meta }, { replaceMeta: true, log: true, logLabel: 'Moved' });
      else routeCard(c.id, { tool: 'timely', type, meta });
      return `moved ${c.id}`;
    }
    if (cmd.tool === 'timely' && c.tool === 'timely' && !c.meta?.board) {
      const w = cmd.when || {};
      const meta = { ...c.meta, archivedAt: null };
      if (w.date) meta.date = w.date;
      if (w.start != null) { meta.start = w.start; meta.dur = meta.dur || 60; meta.slot = null; }
      else if (w.slot) { meta.slot = w.slot; meta.start = null; }
      store.updateCard(c.id, { meta }, { replaceMeta: true, log: true, logLabel: 'Rescheduled' });
    } else {
      const type = { taskly: 'task', timely: 'event', brainly: 'note', boardly: ['goal', 'task', 'note'].includes(c.type) ? c.type : 'note', universal: c.type }[cmd.tool];
      if (cmd.tool === c.tool && cmd.tool !== 'timely') store.updateCard(c.id, { meta: placement(cmd.tool, type, cmd) }, { log: true, logLabel: 'Moved' });
      else routeCard(c.id, { tool: cmd.tool, type, meta: placement(cmd.tool, type, cmd) });
    }
    return `moved ${c.id}`;
  }
  if (cmd.kind === 'complete') {
    if (c.tool === 'taskly') store.updateCard(c.id, { meta: placement('taskly', 'task', { column: 'completed' }) }, { log: true, logLabel: 'Completed' });
    else store.updateCard(c.id, { meta: { done: true } }, { log: true, logLabel: 'Completed' });
    return `completed ${c.id}`;
  }
  if (cmd.kind === 'rename') { store.updateCard(c.id, { title: cmd.title }, { log: true, logLabel: 'Renamed' }); return `renamed ${c.id}`; }
  if (cmd.kind === 'delete') { trashCard(c.id); return `deleted ${c.id}`; }
  return 'noop';
}

function openLog() {
  const log = store.get('commandLog', []).slice().reverse();
  modal({
    title: 'Command history', wide: true,
    body: h('div', { class: 'modal-list' },
      h('p', { class: 'muted small' }, 'Every command you confirm or cancel is recorded here, on this device only. Clear conversation erases it.'),
      log.length ? log.map(e => h('div', { class: 'activity-row' },
        h('span', { class: `log-dot ${e.result === 'cancelled' ? 'off' : ''}` }),
        h('span', { class: 'activity-text' }, e.action, h('small', { class: 'muted' }, `  “${e.text}”`)),
        h('span', { class: 'muted small' }, `${e.result === 'cancelled' ? 'Cancelled' : 'Done'} · ${relTime(e.at)}`))) : h('p', { class: 'muted' }, 'No commands yet.')),
  });
}

export { byOrder, fmtMinutes };

// ---------- Voice and hearing settings ----------
function openVoiceSettings() {
  const choice = (name, value, current, title, note, extra = null) => h('label', { class: `vs-choice ${value === current ? 'on' : ''}` },
    h('input', { type: 'radio', name, value, checked: value === current }),
    h('span', { class: 'vs-text' }, h('b', {}, title), h('small', {}, note), extra));
  const hearStatus = h('small', { class: 'vs-status' });
  const paintHear = () => {
    const s = hearingState();
    hearStatus.textContent = !canCapture ? 'Not available in this browser.' : s.status === 'ready' ? `Ready on this device${s.device === 'webgpu' ? ' (using your GPU)' : ''}.`
      : s.status === 'loading' ? `Downloading… ${Math.round(s.progress * 100)}%` : s.status === 'error' ? 'Couldn’t download it just now (are you offline?). It tries again later.' : `Downloads once, the first time you talk (${hearingModel().size}).`;
    hearStatus.dataset.tone = s.status === 'error' ? 'warn' : s.status === 'ready' ? 'ok' : '';
  };
  const offH = onHearingChange(paintHear);
  paintHear();
  const hear = h('div', { class: 'vs-group', role: 'radiogroup', 'aria-label': 'Hearing' },
    choice('hearing', 'device', hearingPref(), 'Private, on this device', 'Your voice never leaves your computer. Only the words are kept.', hearStatus),
    choice('hearing', 'auto', hearingPref(), 'Private, with a quick start', 'Your browser listens until the private voice has downloaded. In Chrome, that audio goes to Google.'),
    choice('hearing', 'browser', hearingPref(), 'Browser speech recognition', 'Nothing to download. In Chrome, your audio is processed by Google.'));
  const NOTES = { accurate: 'Fewest mistakes. Best on a computer.', fast: 'Quickest. English only.', light: 'Smaller. Best on a phone.' };
  const sizeTag = m => h('span', { class: 'vs-tag' }, m.size.replace(/^about (\d+)–(\d+)/, '~$2'));
  const size = h('div', { class: 'vs-group vs-stack', role: 'radiogroup', 'aria-label': 'Hearing accuracy' },
    ...Object.entries(HEARING_MODELS).map(([k, m]) => choice('hearingModel', k, hearingModelKey(), m.label, NOTES[k] || '', sizeTag(m))));
  size.addEventListener('change', e => {
    store.setPref('hearingModel', e.target.value);
    size.querySelectorAll('.vs-choice').forEach(l => l.classList.toggle('on', l.contains(e.target)));
    resetHearing(); paintHear();
    if (hearingPref() !== 'browser' && canCapture) prepareHearing().catch(() => {});
  });
  hear.addEventListener('change', e => {
    store.setPref('hearing', e.target.value);
    hear.querySelectorAll('.vs-choice').forEach(l => l.classList.toggle('on', l.contains(e.target)));
    if (e.target.value !== 'browser' && canCapture) prepareHearing().catch(() => {});
    paintStatus();
  });
  // Voice files live in the browser's cache, apart from your cards (which are in IndexedDB).
  const storageNote = h('small', { class: 'muted' }, 'Voice files are stored in your browser’s cache, apart from your cards.');
  const removeBtn = h('button', { class: 'btn ghost sm', type: 'button', onclick: async () => {
    const n = await removeModelFiles(/whisper|moonshine|kokoro/i);
    store.setPref('hearingReady', false); store.setPref('hearingHave', []); store.setPref('naturalReady', false);
    resetHearing();
    toast(n ? 'Removed the downloaded voice files. They’ll download again if you use voice.' : 'No voice files were stored on this device.');
  } }, icon('trash'), 'Remove voice downloads');
  // Words Atom knows: the ones you taught it, and the fixes it learned when you clicked a word it got wrong.
  const fixList = h('div', { class: 'vw-list' });
  const paintFixes = () => {
    const list = listFixes();
    fixList.replaceChildren(...(list.length ? list.slice().reverse().map(([heard, meant]) => h('span', { class: 'vw-chip' },
      h('s', {}, heard), ' → ', h('b', {}, meant),
      h('button', { class: 'icon-btn xs', type: 'button', 'aria-label': `Forget ${meant}`, onclick: () => { forgetFix(heard); paintFixes(); } }, icon('x'))))
      : [h('small', { class: 'muted' }, 'None yet. Click any word Atom got wrong to fix it, and it shows up here.')]));
  };
  paintFixes();
  const words = h('div', { class: 'vw' }, wordsEditor(), h('h4', { class: 'vs-sub' }, 'Fixes Atom learned'), fixList);
  const removeLink = h('button', { class: 'linkish vs-remove', type: 'button', onclick: () => removeBtn.click() }, 'Remove voice downloads');
  modal({
    title: 'Voice and hearing', className: 'voice-settings',
    body: h('div', { class: 'vs' },
      h('h3', { class: 'vs-h' }, 'Your words'), h('p', { class: 'muted small vs-lede' }, 'Names, products and slang Atom should spell your way. They stay on this device.'), words,
      h('h3', { class: 'vs-h' }, 'Hearing you'), hear,
      h('h3', { class: 'vs-h' }, 'Accuracy'), size,
      h('div', { class: 'vs-foot' }, storageNote, removeLink)),
    actions: [{ label: 'Done', kind: 'primary' }],
    onClose: () => offH(),
  });
}

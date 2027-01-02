// Locked notes. One passcode for all locked notes, plus one recovery question.
// A note's text is encrypted on this device (AES-GCM, 256-bit) with a random key. That key is stored only wrapped:
// once with a key made from the passcode, and once with a key made from the answer (PBKDF2, SHA-256).
// Nobody can read a locked note without one of the two, including Forth. Forget both and the note can only be deleted.
// After unlocking, the key stays in memory only while that note is open, and is forgotten when it closes (or after 10 quiet minutes).
import * as store from './store.js';
import { h, modal, toast } from './util.js';

const ITER = 250000;
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = s => Uint8Array.from(atob(s), ch => ch.charCodeAt(0));
const rand = n => crypto.getRandomValues(new Uint8Array(n));
const norm = s => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');

let master = null, idle = 0;
const IDLE_MS = 10 * 60 * 1000;
const touch = () => { clearTimeout(idle); idle = setTimeout(lockNow, IDLE_MS); };

export const vault = () => store.pref('lockVault', null);
export const hasPasscode = () => !!vault()?.pWrapped;
export const isUnlocked = () => !!master;
export const question = () => vault()?.q || '';
/** Forget the key now. Locked notes need the passcode again. */
export function lockNow() { master = null; rawKeep = null; clearTimeout(idle); }

async function derive(secret, salt) {
  const base = await crypto.subtle.importKey('raw', enc.encode(secret), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: ITER, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function wrap(raw, secret) {
  const salt = rand(16), iv = rand(12);
  const k = await derive(secret, salt);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, raw);
  return { salt: b64(salt), iv: b64(iv), data: b64(data) };
}
/** First time: make the key and keep it wrapped by the passcode and by the answer. */
export async function setUp(passcode, q, answer) {
  const raw = rand(32);
  const v = { v: 1, q: q.trim(), pWrapped: await wrap(raw, passcode), aWrapped: await wrap(raw, norm(answer)) };
  store.setPref('lockVault', v);
  master = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  rawKeep = raw;
  touch();
}
let rawKeep = null; // the key's bytes, in memory only while unlocked, so the passcode can be changed
async function unwrapRaw(w, secret) {
  const k = await derive(secret, unb64(w.salt));
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(w.iv) }, k, unb64(w.data)));
}
/** Unlock with the passcode ('p') or the answer ('a'). */
export async function unlockWith(secret, which = 'p') {
  try {
    const raw = await unwrapRaw(which === 'p' ? vault().pWrapped : vault().aWrapped, which === 'p' ? secret : norm(secret));
    rawKeep = raw; master = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']); touch();
    return true;
  } catch { return false; }
}
/** A new passcode (while unlocked). Notes don't change: only the passcode's wrapping of the key does. */
export async function changePasscode(passcode) {
  if (!master || !rawKeep) return false;
  store.setPref('lockVault', { ...vault(), pWrapped: await wrap(rawKeep, passcode) });
  return true;
}

export async function seal(text) {
  if (!master) throw new Error('locked');
  touch();
  const iv = rand(12);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, master, enc.encode(text));
  return { iv: b64(iv), data: b64(data) };
}
export async function open(cipher) {
  if (!master) throw new Error('locked');
  touch();
  if (!cipher) return '';
  return dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(cipher.iv) }, master, unb64(cipher.data)));
}

// ---------- The two small windows: set a passcode, and unlock ----------
const field = (label, attrs = {}) => {
  const input = h('input', { class: 'field-input', autocomplete: 'off', ...attrs });
  if (attrs.type !== 'password') return { input, el: h('label', { class: 'lock-field' }, h('span', {}, label), input) };
  // Optional: show what you typed.
  const eye = h('button', { class: 'lock-eye', type: 'button', 'aria-label': 'Show passcode', title: 'Show passcode', onclick: e => {
    e.preventDefault();
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    eye.textContent = show ? 'Hide' : 'Show';
    eye.setAttribute('aria-label', show ? 'Hide passcode' : 'Show passcode');
  } }, 'Show');
  return { input, el: h('label', { class: 'lock-field' }, h('span', {}, label), h('span', { class: 'lock-input' }, input, eye)) };
};

/** Set a passcode and a recovery question. Resolves true when done. */
export function askSetUp() {
  return new Promise(res => {
    let ok = false;
    const p1 = field('Passcode', { type: 'password', placeholder: 'At least 4 characters', inputmode: 'text' });
    const p2 = field('Type it again', { type: 'password' });
    const q = field('A question only you can answer', { placeholder: 'Like “My first street?”', maxlength: 120 });
    const a = field('Its answer', { placeholder: 'Capitals and spaces don’t matter' });
    const err = h('p', { class: 'lock-err', role: 'alert' });
    const m = modal({
      title: 'Set a passcode for locked notes', className: 'lock-modal',
      body: h('div', { class: 'lock-body' },
        h('p', { class: 'muted' }, 'One passcode opens all your locked notes. The text is scrambled on this device, so Atom, search and summaries can’t read it.'),
        p1.el, p2.el, q.el, a.el,
        h('p', { class: 'lock-warn' }, 'Sedi can’t recover a forgotten passcode. If you forget it, your answer gets you in. If you forget both, the only way out is to delete the note.'),
        err),
      actions: [{ label: 'Cancel', kind: 'ghost' }, { label: 'Set passcode', kind: 'primary', keepOpen: true, onClick: async () => {
        const pass = p1.input.value;
        if (pass.length < 4) { err.textContent = 'Use at least 4 characters.'; p1.input.focus(); return true; }
        if (pass !== p2.input.value) { err.textContent = 'The two passcodes don’t match.'; p2.input.focus(); return true; }
        if (!q.input.value.trim() || !norm(a.input.value)) { err.textContent = 'Add a question and its answer, in case you forget the passcode.'; return true; }
        await setUp(pass, q.input.value, a.input.value);
        ok = true; m.close();
        return true;
      } }],
      onClose: () => res(ok),
    });
    setTimeout(() => p1.input.focus(), 60);
  });
}

/** Ask for the passcode (or, after a few wrong tries, the answer). Resolves true when unlocked. */
export function askUnlock(what = 'this note') {
  return new Promise(res => {
    let ok = false, tries = 0, mode = 'pass';
    const pass = field('Passcode', { type: 'password' });
    const ans = field(question() || 'Your answer');
    ans.el.hidden = true;
    const err = h('p', { class: 'lock-err', role: 'alert' });
    const forgot = h('button', { class: 'chip ghost xs', type: 'button', onclick: () => showAnswer() }, 'Forgot the passcode?');
    const showAnswer = () => { mode = 'answer'; pass.el.hidden = true; forgot.hidden = true; ans.el.hidden = false; err.textContent = 'Answer your question to get in.'; ans.input.focus(); };
    const go = async () => {
      const okNow = mode === 'pass' ? await unlockWith(pass.input.value, 'p') : await unlockWith(ans.input.value, 'a');
      if (okNow) { ok = true; m.close(); return; }
      tries += 1;
      if (mode === 'pass') {
        pass.input.value = ''; pass.input.focus();
        err.textContent = tries >= 5 ? 'That’s not it. Try your question instead.' : 'That’s not the passcode.';
        if (tries >= 5) showAnswer();
      } else {
        err.textContent = tries >= 8 ? 'That’s not it. If you can’t get in, you can delete the note from its ⋯ menu. What’s inside can’t be recovered.' : 'That’s not the answer.';
        ans.input.select();
      }
    };
    [pass.input, ans.input].forEach(i => i.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); go(); } }));
    const m = modal({
      title: `Unlock ${what}`, className: 'lock-modal',
      body: h('div', { class: 'lock-body' }, h('p', { class: 'muted' }, 'Enter your passcode. The note locks again as soon as you close it.'), pass.el, ans.el, err, forgot),
      actions: [{ label: 'Cancel', kind: 'ghost' }, { label: 'Unlock', kind: 'primary', keepOpen: true, onClick: () => { go(); return true; } }],
      onClose: () => res(ok),
    });
    setTimeout(() => pass.input.focus(), 60);
  });
}

/** Lock or unlock a note's text. Used by the note window and the note's menu. */
export async function lockNote(id, html) {
  if (!hasPasscode()) { if (!(await askSetUp())) return false; }
  else if (!isUnlocked() && !(await askUnlock('to lock this note'))) return false;
  const c = store.getCard(id);
  if (!c) return false;
  const cipher = await seal(html ?? c.description ?? '');
  dispatchEvent(new CustomEvent('sedi:locked', { detail: id })); // the tile plays its lock animation once
  store.updateCard(id, { description: '', meta: { locked: true, cipher } }, { log: true, logLabel: 'Locked' });
  lockNow();
  toast(`Locked “${c.title}”. It opens only with your passcode.`);
  return true;
}
export async function unlockNote(id) {
  const c = store.getCard(id);
  if (!c?.meta?.locked) return true;
  if (!(await askUnlock(`“${c.title}”`))) return false;
  const html = await open(c.meta.cipher);
  store.updateCard(id, { description: html, meta: { locked: false, cipher: null } }, { log: true, logLabel: 'Unlocked' });
  toast(`“${c.title}” isn’t locked any more.`);
  return true;
}

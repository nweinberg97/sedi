// Sedi — two small helpers for writing (round 3):
//  1. Highlight a passage in a note or a card's details and turn it into its own card (it lands on the
//     Universal Board, ready to be sorted, with a Move button).
//  2. A calculator in notes: type a sum and "=" ("1200 + 450 * 2 =") and the answer is filled in. A note with
//     two or more amounts ($45, €12.50, £3) shows their total underneath. All of it runs here; nothing is sent.

import * as store from './store.js';
import { h, icon, toast } from './util.js';
import { openMoveDialog } from './cards.js';

// ---------- 1. Highlight → card ----------
let chip = null;
const hide = () => { chip?.remove(); chip = null; };
function selected() {
  const a = document.activeElement;
  if (a?.tagName === 'TEXTAREA' && a.closest('.modal')) {
    const text = a.value.slice(a.selectionStart, a.selectionEnd).trim();
    return text.length >= 3 ? { text, rect: a.getBoundingClientRect(), top: true } : null;
  }
  const sel = getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const node = sel.anchorNode, el = node?.nodeType === 1 ? node : node?.parentElement;
  if (!el?.closest('.rich-editor')) return null;
  const text = sel.toString().trim();
  return text.length >= 3 ? { text, rect: sel.getRangeAt(0).getBoundingClientRect() } : null;
}
function makeCard(text) {
  const words = text.replace(/\s+/g, ' ').split(' ');
  const title = words.slice(0, 8).join(' ').replace(/[,;:.]$/, '') + (words.length > 8 ? '…' : '');
  const n = store.cardsWhere(x => x.tool === 'universal').length;
  const c = store.createCard({ type: 'note', tool: 'universal', title, description: words.length > 8 ? text : '', meta: { order: n } }, { log: true });
  toast('Made a card on the Universal Board', { action: 'Move', onAction: () => openMoveDialog(c.id) });
}
function show() {
  hide();
  const s = selected();
  if (!s) return;
  chip = h('button', { class: 'sel-card-chip', type: 'button', onmousedown: e => e.preventDefault(), onclick: () => { const t = s.text; hide(); makeCard(t); } }, icon('plus'), 'Make it a card');
  document.body.append(chip);
  const w = chip.offsetWidth || 140;
  const x = Math.min(innerWidth - w - 8, Math.max(8, s.rect.left + s.rect.width / 2 - w / 2));
  const y = s.top ? s.rect.top - 40 : s.rect.top - 42;
  chip.style.left = `${x}px`; chip.style.top = `${Math.max(8, y)}px`;
}
document.addEventListener('mouseup', () => setTimeout(show, 10));
document.addEventListener('keyup', e => { if (e.shiftKey || e.key === 'Shift') setTimeout(show, 10); });
document.addEventListener('mousedown', e => { if (chip && !chip.contains(e.target)) hide(); });
addEventListener('scroll', () => { hide(); hideGhost(); }, true);

// ---------- 2. Calculator ----------
/** Works out "1,200 + 450 × 2" safely: numbers, + − × ÷ ( ) and %, nothing else. Returns null if it can't. */
export function calc(src) {
  const s = String(src).replace(/[$€£\s]/g, '').replace(/(\d),(?=\d{3}\b)/g, '$1').replace(/[x×]/gi, '*').replace(/÷/g, '/').replace(/−/g, '-');
  if (!/^[\d.+\-*/()%]+$/.test(s) || !/\d[+\-*/%]|\)\s*[+\-*/]/.test(s)) return null;
  const toks = s.match(/\d*\.?\d+|[+\-*/()%]/g);
  if (!toks || toks.join('') !== s) return null;
  let i = 0;
  const peek = () => toks[i], next = () => toks[i++];
  const atom = () => {
    const t = next();
    if (t === '-') return -atom();
    if (t === '(') { const v = expr(); if (next() !== ')') throw 0; return v; }
    const v = parseFloat(t);
    if (Number.isNaN(v)) throw 0;
    if (peek() === '%') { next(); return v / 100; }
    return v;
  };
  const term = () => { let v = atom(); while (peek() === '*' || peek() === '/') { const op = next(), r = atom(); v = op === '*' ? v * r : v / r; } return v; };
  const expr = () => { let v = term(); while (peek() === '+' || peek() === '-') { const op = next(), r = term(); v = op === '+' ? v + r : v - r; } return v; };
  try { const v = expr(); return i === toks.length && Number.isFinite(v) ? v : null; } catch { return null; }
}
const fmtNum = (v, cur = '') => `${v < 0 ? '−' : ''}${cur}${Math.abs(v).toLocaleString('en', { maximumFractionDigits: 2, minimumFractionDigits: Number.isInteger(v) ? 0 : 2 })}`;
const AMOUNT = /([$€£])\s?(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)/g;

// The answer settles into the line as a soft, tinted result; while you type a sum, a quiet preview floats
// after it ("= 2,100 · press =").
let ghost = null;
const hideGhost = () => { ghost?.remove(); ghost = null; };
function caretLine() {
  const sel = getSelection(), node = sel?.anchorNode;
  if (!sel?.isCollapsed || node?.nodeType !== 3) return null;
  return { sel, node, before: node.textContent.slice(0, sel.anchorOffset) };
}
const exprOf = text => text.split(/[:\n]/).pop();
function wrapResult(node, start, len, fresh) {
  const r = document.createRange();
  r.setStart(node, start); r.setEnd(node, start + len);
  const span = h('span', { class: `calc-res ${fresh ? 'new' : ''}` });
  r.surroundContents(span);
  if (fresh) {
    setTimeout(() => span.classList.remove('new'), 900);
    const after = document.createTextNode('\u00a0');
    span.after(after);
    const sel = getSelection(); sel.removeAllRanges(); const c = document.createRange(); c.setStart(after, 1); c.collapse(true); sel.addRange(c);
  }
}
document.addEventListener('input', e => {
  const ed = e.target.closest?.('.rich-editor');
  if (!ed) return;
  const at = caretLine();
  hideGhost();
  if (at && e.data === '=') {
    const line = exprOf(at.before.slice(0, -1));
    const cur = (line.match(/[$€£]/) || [''])[0];
    const v = calc(line);
    if (v != null) {
      const text = fmtNum(Math.round(v * 100) / 100, cur);
      document.execCommand('insertText', false, ` ${text}`);
      const now = caretLine();
      if (now) wrapResult(now.node, now.sel.anchorOffset - text.length, text.length, true);
    }
  } else if (at && !/=\s*$/.test(at.before)) {
    const line = exprOf(at.before);
    const v = calc(line);
    if (v != null && /[+\-*/x×÷%]\s*[\d(.]/.test(line)) {
      const r = at.sel.getRangeAt(0).getBoundingClientRect();
      ghost = h('span', { class: 'calc-ghost', 'aria-hidden': 'true' }, `= ${fmtNum(Math.round(v * 100) / 100, (line.match(/[$€£]/) || [''])[0])}`, h('small', {}, 'press ='));
      document.body.append(ghost);
      ghost.style.left = `${r.right + 8}px`; ghost.style.top = `${r.top + r.height / 2}px`;
    }
  }
  paintTotal(ed);
});
document.addEventListener('focusout', e => { if (e.target.closest?.('.rich-editor')) hideGhost(); });
/** Notes saved with answers in them show those answers styled again when they open. */
function decorate(ed) {
  const walker = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
  const hits = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.parentElement?.closest('.calc-res')) continue;
    const m = /=\s?(−?[$€£]?\d[\d,]*(?:\.\d+)?)\s*$/.exec(n.textContent);
    if (m && calc(exprOf(n.textContent.slice(0, m.index))) != null) hits.push([n, m.index + m[0].indexOf(m[1]), m[1].length]);
  }
  hits.forEach(([n, i, len]) => wrapResult(n, i, len, false));
}
function paintTotal(ed) {
  const host = ed.parentElement;
  if (!host) return;
  let el = host.querySelector(':scope > .calc-total');
  // Lines that are already a sum (they have an =) aren't counted again.
  const found = (ed.innerText || '').split('\n').filter(l => !l.includes('=')).flatMap(l => [...l.matchAll(AMOUNT)]);
  const curs = new Set(found.map(m => m[1]));
  if (found.length < 2 || curs.size !== 1) { el?.remove(); return; }
  const total = found.reduce((n, m) => n + parseFloat(m[2].replace(/,/g, '')), 0);
  if (!el) { el = h('div', { class: 'calc-total', 'aria-live': 'polite' }); ed.after(el); }
  el.replaceChildren(icon('sparkle'), `Total of ${found.length} amounts: `, h('b', {}, fmtNum(Math.round(total * 100) / 100, [...curs][0])), h('small', {}, 'Tip: type a sum and = to work it out'));
}
// Notes that already have amounts show their total as soon as they open.
new MutationObserver(() => document.querySelectorAll('.rich-editor').forEach(ed => { if (!ed.dataset.calcSeen) { ed.dataset.calcSeen = '1'; decorate(ed); paintTotal(ed); } }))
  .observe(document.body, { childList: true, subtree: true });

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
addEventListener('scroll', hide, true);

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

document.addEventListener('input', e => {
  const ed = e.target.closest?.('.rich-editor');
  if (!ed) return;
  if (e.data === '=') {
    const sel = getSelection(), node = sel.anchorNode;
    if (node?.nodeType === 3) {
      const before = node.textContent.slice(0, sel.anchorOffset);
      const line = before.slice(0, -1).split(/[:\n]/).pop();
      const cur = (line.match(/[$€£]/) || [''])[0];
      const v = calc(line);
      if (v != null) document.execCommand('insertText', false, ` ${fmtNum(Math.round(v * 100) / 100, cur)}`);
    }
  }
  paintTotal(ed);
});
function paintTotal(ed) {
  const host = ed.parentElement;
  if (!host) return;
  let el = host.querySelector(':scope > .calc-total');
  const found = [...(ed.innerText || '').matchAll(AMOUNT)];
  const curs = new Set(found.map(m => m[1]));
  if (found.length < 2 || curs.size !== 1) { el?.remove(); return; }
  const total = found.reduce((n, m) => n + parseFloat(m[2].replace(/,/g, '')), 0);
  if (!el) { el = h('div', { class: 'calc-total', 'aria-live': 'polite' }); ed.after(el); }
  el.replaceChildren(icon('sparkle'), `Total of ${found.length} amounts: `, h('b', {}, fmtNum(Math.round(total * 100) / 100, [...curs][0])), h('small', {}, 'Tip: type a sum and = to work it out'));
}
// Notes that already have amounts show their total as soon as they open.
new MutationObserver(() => document.querySelectorAll('.rich-editor').forEach(ed => { if (!ed.dataset.calcSeen) { ed.dataset.calcSeen = '1'; paintTotal(ed); } }))
  .observe(document.body, { childList: true, subtree: true });

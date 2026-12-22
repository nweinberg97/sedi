// Sedi — summaries, privacy first. Nothing is summarized unless you ask, one card (or the cards you pick) at a
// time: tapping Summarize is what lets Sedi read that card. Without an AI engine it's a quick summary made on this
// device from the card's own sentences. With one, only the cards you picked are read. Locked cards never are.
// AI summaries are cached on the card (meta.summary) and only redone when its text changes.

import * as store from './store.js';
import { stripHtml, hashStr, h, icon, modal, toast } from './util.js';
import { canSummarize, chat, available, engineConfig, engineLabel } from './engines.js';
import * as brain from './brain.js';
import { flatten } from './cards.js';
import { isPrivate } from './search.js';

const inflight = new Set();
export const noteText = c => (c.tool === 'brainly' && c.type !== 'link' ? (/<\/?[a-z][\s\S]*>/i.test(c.description || '') ? stripHtml(c.description) : (c.description || '')) : flatten(c)).trim();
const signature = c => hashStr(`${c.title}\n${noteText(c)}`).toString(36);

const STOP = new Set('the a an and or but if then of to in on for with at by from is are was were be been am i me my you your it its this that these those as so do does did not no can will just about into over than too very what how why when who which there their they we our us he she his her them also more most some any all each'.split(' '));
/** No AI needed: pick the one or two sentences that carry the note's most repeated ideas, in their original order. */
function quickSummary(c) {
  const text = noteText(c).replace(/\s+/g, ' ').trim();
  if (!text) return 'Empty note.';
  if (text.length <= 200) return text;
  const sentences = (text.match(/[^.!?]+[.!?]?/g) || [text]).map(x => x.trim()).filter(Boolean);
  if (sentences.length <= 2) return text.length > 220 ? `${text.slice(0, 210).trim()}…` : text;
  const words = s => s.toLowerCase().match(/[a-z0-9']+/g)?.filter(w => w.length > 2 && !STOP.has(w)) || [];
  const freq = {};
  words(`${c.title} ${text}`).forEach(w => { freq[w] = (freq[w] || 0) + 1; });
  const titleWords = new Set(words(c.title));
  const scored = sentences.map((s, i) => {
    const ws = words(s);
    const score = ws.reduce((a, w) => a + (freq[w] || 0) + (titleWords.has(w) ? 2 : 0), 0) / Math.sqrt(ws.length || 1) + (i === 0 ? 1.5 : 0);
    return { s, i, score };
  });
  const pick = scored.slice().sort((a, b) => b.score - a.score).slice(0, 2).sort((a, b) => a.i - b.i);
  let out = pick.map(p => p.s).join(' ');
  if (out.length > 240) out = `${pick[0].s.slice(0, 230).trim()}…`;
  return out;
}

/** What to show without asking anyone: a summary you asked for before (if the card hasn't changed since), or the
 *  quick one made on this device. Never starts an AI summary. { text, ai, engine } */
export function summaryFor(c) {
  const m = c.meta || {};
  if (m.summary && m.summaryOf === signature(c)) return { text: m.summary, ai: true, engine: m.summaryBy || 'AI' };
  return { text: quickSummary(c), ai: false };
}

/** The AI summary of one card, made only because you asked for it. Resolves to summaryFor(). */
export async function ensureSummary(c) {
  const sig = signature(c);
  if (isPrivate(c) || c.meta?.summaryOf === sig || inflight.has(c.id) || !canSummarize()) return summaryFor(c);
  const text = noteText(c);
  if (text.length < 140) return summaryFor(c); // short notes are their own summary
  inflight.add(c.id);
  try {
    const r = await chat({
      system: 'You summarize personal notes. Reply with one plain sentence under 25 words. No preamble, no quotes.',
      messages: [{ role: 'user', content: `Title: ${c.title}\n\n${text.slice(0, 4000)}` }], maxTokens: 80,
    });
    const summary = r.text.replace(/^["“]|["”]$/g, '').trim();
    if (summary) store.updateCard(c.id, { meta: { summary, summaryOf: sig, summaryBy: r.engine } }, { silent: true, touch: false });
  } catch { /* fall back to the quick summary */ }
  finally { inflight.delete(c.id); }
  return summaryFor(store.getCard(c.id) || c);
}

// ---------- Summarize, on request ----------
/** Who would do the summarizing right now, in plain words. */
export function summarizer() {
  const cfg = engineConfig();
  if (cfg.active !== 'local' && available()) return { ai: true, local: false, label: engineLabel() };
  if (brain.isEnabled()) return { ai: brain.brainState().status === 'ready', local: true, loading: brain.brainState().status !== 'ready', label: 'the on-device AI' };
  return { ai: false, local: true, label: 'this device' };
}

/**
 * Summarize exactly these cards, because you asked. One card: its summary. Several: each card's quick summary plus,
 * when an AI engine is ready, one short overview of what matters and any dates. Locked cards are skipped.
 * Resolves to { items: [{ c, text, ai }], overview, by, skipped }.
 */
export async function summarizeCards(cards) {
  const skipped = cards.filter(isPrivate).length;
  const list = cards.filter(c => c && !isPrivate(c)).slice(0, 25);
  const who = summarizer();
  if (who.local && who.loading) brain.warmUp();
  if (list.length === 1) {
    const s = who.ai ? await ensureSummary(list[0]) : summaryFor(list[0]);
    return { items: [{ c: list[0], ...s }], overview: null, by: s.ai ? (s.engine || who.label) : 'this device', skipped };
  }
  const items = list.map(c => ({ c, ...summaryFor(c) }));
  let overview = null, by = 'this device';
  if (who.ai && list.length) {
    try {
      const body = list.map(c => `## ${c.title}\n${noteText(c).slice(0, 1200)}`).join('\n\n').slice(0, 9000);
      const r = await chat({
        system: 'You summarize a few of the user\'s own notes and tasks. In under 80 words: what matters most, then any dates or deadlines. Plain sentences, no preamble.',
        messages: [{ role: 'user', content: body }], maxTokens: 220,
      });
      overview = r.text.trim(); by = r.engine || who.label;
    } catch { /* the quick summaries still stand */ }
  }
  return { items, overview, by, skipped };
}

/** Show a summary of exactly these cards. Says plainly what read them: this device, or the AI engine you chose. */
export function openSummary(cards, { title } = {}) {
  const list = cards.filter(Boolean);
  if (!list.length) return;
  if (list.every(isPrivate)) { toast('That’s in a locked section, so it can’t be summarized.'); return; }
  const who = summarizer();
  const status = h('p', { class: 'sum-who' }, icon(who.ai && !who.local ? 'sparkle' : 'lock'),
    who.ai && !who.local ? `Sending only ${list.length === 1 ? 'this card' : `these ${list.length} cards`} to ${who.label}…` : who.ai ? 'Summarizing on this device…' : 'Summarized on this device');
  const body = h('div', { class: 'sum-body' }, status, h('div', { class: 'sum-out' }, h('span', { class: 'dots-wait' }, '…')));
  let plain = '';
  modal({ title: title || (list.length === 1 ? `Summary: ${list[0].title}` : `Summary of ${list.length} cards`), body, className: 'sum-modal',
    actions: [{ label: 'Copy', kind: 'ghost', onClick: () => { navigator.clipboard?.writeText(plain).then(() => toast('Copied')); return true; } }, { label: 'Done', kind: 'primary' }] });
  summarizeCards(list).then(r => {
    const out = body.querySelector('.sum-out');
    const parts = [];
    if (r.overview) parts.push(h('p', { class: 'sum-overview' }, r.overview));
    if (r.items.length === 1) parts.push(h('p', { class: 'sum-one' }, r.items[0].text));
    else parts.push(h('ul', { class: 'sum-list' }, r.items.map(x => h('li', {}, h('b', {}, x.c.title), h('span', {}, x.text)))));
    out.replaceChildren(...parts);
    plain = [r.overview, ...r.items.map(x => (r.items.length === 1 ? x.text : `${x.c.title}: ${x.text}`))].filter(Boolean).join('\n');
    const local = r.by === 'this device';
    status.replaceChildren(icon(local ? 'lock' : 'sparkle'),
      local ? `Made on this device from ${r.items.length === 1 ? 'the card’s' : 'the cards’'} own sentences.${who.local && who.loading ? ' The on-device AI is still loading; try again in a moment for a fuller one.' : !who.ai ? ' Turn on an AI engine in Atom’s menu for fuller summaries.' : ''}`
        : `Summarized by ${r.by}. Only ${r.items.length === 1 ? 'this card was' : 'these cards were'} read.`);
    if (r.skipped) out.append(h('p', { class: 'sum-skip' }, `${r.skipped} locked card${r.skipped === 1 ? ' was' : 's were'} left out.`));
  });
}

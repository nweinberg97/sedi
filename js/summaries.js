// Sedi — summaries, privacy first. Nothing is summarized unless you ask, one card (or the cards you pick) at a
// time: tapping Summarize is what lets Sedi read that card. Locked cards never are.
//
// Who summarizes, best first:
//   1. an AI engine you chose in Atom's menu (only the cards you picked are sent);
//   2. the browser's own on-device summarizer (Chrome's built-in AI): free, private, nothing leaves the device;
//   3. Sedi's on-device AI, if you turned it on and it's loaded;
//   4. otherwise a digest made right here: a headline, the main points cut down, and the facts (dates, times,
//      amounts, links). It condenses; it never just hands your words back.
// AI summaries are cached on the card (meta.summary) and only redone when its text changes.

import * as store from './store.js';
import { stripHtml, hashStr, h, icon, modal, toast, fmtShortDate } from './util.js';
import { chat, available, engineConfig, engineLabel } from './engines.js';
import * as brain from './brain.js';
import { isPrivate } from './search.js';

const inflight = new Set();
const isHtml = s => /<\/?[a-z][\s\S]*>/i.test(s || '');
/** HTML to plain lines, keeping list items and paragraphs apart (so a list still reads as a list). */
function htmlLines(html) {
  const marked = String(html)
    .replace(/<li[^>]*>/gi, '\n- ').replace(/<\/(li|p|div|h[1-6]|blockquote)>/gi, '\n').replace(/<br\s*\/?>/gi, '\n');
  return marked.split('\n').map(l => stripHtml(l).replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
}
/** The card's own words: its description (and a goal's SMART lines). Dates and status are facts, not text. */
export const noteText = c => {
  const d = c.description || '';
  const body = isHtml(d) ? htmlLines(d) : d.trim();
  if (c.type === 'link') return [body.startsWith('http') ? '' : body].filter(Boolean).join('\n');
  return body;
};
const signature = c => hashStr(`${c.title}\n${noteText(c)}\n${JSON.stringify(c.meta?.smart || '')}`).toString(36);
const wordCount = s => (s.match(/\S+/g) || []).length;

// ---------- The digest: made on this device, no AI ----------
const STOP = new Set('the a an and or but if then of to in on for with at by from is are was were be been am i me my you your it its this that these those as so do does did not no can will just about into over than too very what how why when who which there their they we our us he she his her them also more most some any all each'.split(' '));
const FILLER = /^(so|and|but|also|basically|honestly|actually|anyway|well|ok|okay|i think|i guess|i feel like|just|like)[,\s]+/i;
/** Cut a sentence down to its main clause, at most `max` words. */
function compress(s, max = 14) {
  let t = s.replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 3; i++) t = t.replace(FILLER, '');
  t = t.replace(/^[-*•\d.)\s]+/, '').replace(/\s*\([^)]*\)/g, '');
  if (wordCount(t) > max) {
    const cut = t.search(/;|\s[–—-]\s|,\s(which|because|so that|and then|but)\s|\s(because|so that|which means)\s/i);
    if (cut > 12) t = t.slice(0, cut);
  }
  const w = t.split(' ');
  if (w.length > max) t = `${w.slice(0, max).join(' ').replace(/[,;:]$/, '')}…`;
  t = t.replace(/[.,;:]$/, '');
  return t.charAt(0).toUpperCase() + t.slice(1);
}
/** A list item's head: what comes before its colon or dash, a few words. */
const head = l => compress(l.replace(/^[-*•]\s*|^\[[ x]\]\s*|^\d+[.)]\s*/i, '').split(/:\s|\s[–—-]\s/)[0], 6);

const DOW = '(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?';
const MON = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*';
const FACTS = [
  ['date', new RegExp(`\\b(?:${DOW}|${MON}\\.? \\d{1,2}(?:st|nd|rd|th)?|\\d{1,2} ${MON}|\\d{4}-\\d{2}-\\d{2}|\\d{1,2}/\\d{1,2}(?:/\\d{2,4})?|today|tonight|tomorrow|next week|this week(?:end)?)\\b`, 'gi')],
  ['time', /\b\d{1,2}(?::\d{2})?\s?(?:am|pm)\b|\b\d{1,2}:\d{2}\b/gi],
  ['money', /[$€£]\s?\d[\d,]*(?:\.\d+)?\s?[kKmM]?\b|\b\d[\d,]*(?:\.\d+)?\s?(?:dollars|usd|cad|eur)\b/gi],
];
function factsOf(c, text) {
  const out = [];
  const m = c.meta || {};
  if (m.date) {
    const d = new Date(`${m.date}T00:00`);
    const t = m.start != null ? ` at ${((Math.floor(m.start / 60) + 11) % 12) + 1}:${String(m.start % 60).padStart(2, '0')}${m.start >= 720 ? 'pm' : 'am'}` : '';
    out.push(`${c.type === 'event' ? 'On' : 'Due'} ${fmtShortDate(d)}${t}`);
  }
  if (m.done) out.push('Done');
  const seen = new Set(out.map(x => x.toLowerCase()));
  for (const [, re] of FACTS) for (const x of text.match(re) || []) { const k = x.toLowerCase(); if (!seen.has(k)) { seen.add(k); out.push(x); } }
  const links = (text.match(/https?:\/\/\S+/g) || []).length;
  if (links) out.push(`${links} link${links === 1 ? '' : 's'}`);
  return out.slice(0, 6);
}

/** { headline, points, facts, short } from the card alone. */
export function digest(c) {
  const m = c.meta || {};
  const text = noteText(c);
  const facts = factsOf(c, `${c.title} ${text}`);
  if (m.smart && (m.smart.specific || m.smart.measurable)) {
    const s = m.smart;
    const points = [s.measurable && `Measured by: ${compress(s.measurable, 10)}`, s.timebound && `By: ${compress(s.timebound.replace(/^by\s+/i, ''), 8)}`, s.relevant && `Why: ${compress(s.relevant, 10)}`].filter(Boolean);
    return { headline: compress(s.specific || c.title, 14), points, facts, short: false };
  }
  if (!text) return { headline: c.type === 'link' ? 'A saved link, with no notes yet.' : 'Nothing written here yet, just the title.', points: [], facts, short: true };
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  const listy = lines.length >= 3 && lines.filter(l => /^[-*•]|^\d+[.)]|^\[[ x]\]/i.test(l) || wordCount(l) <= 12).length >= lines.length * 0.7;
  if (listy) {
    const items = lines.filter(l => !/:$/.test(l));
    const intro = lines.find(l => /:$/.test(l));
    const done = lines.filter(l => /^\[x\]/i.test(l)).length, boxes = lines.filter(l => /^\[[ x]\]/i.test(l)).length;
    const heads = items.slice(0, 4).map(head);
    const more = items.length - heads.length;
    return {
      headline: `${intro ? `${compress(intro.replace(/:$/, ''), 8)}: ` : ''}${items.length} items${boxes ? `, ${done} of ${boxes} done` : ''}.`,
      points: more > 0 ? [...heads, `and ${more} more`] : heads, facts, short: false,
    };
  }
  const flat = text.replace(/\s+/g, ' ');
  const total = wordCount(flat);
  const sentences = (flat.match(/[^.!?]+[.!?]?/g) || [flat]).map(x => x.trim()).filter(x => wordCount(x) >= 3);
  if (total <= 25 || sentences.length <= 1) {
    return { headline: compress(sentences[0] || flat, 12), points: [], facts, short: total <= 25 };
  }
  const words = s => s.toLowerCase().match(/[a-z0-9']+/g)?.filter(w => w.length > 2 && !STOP.has(w)) || [];
  const freq = {};
  words(`${c.title} ${flat}`).forEach(w => { freq[w] = (freq[w] || 0) + 1; });
  const titleWords = new Set(words(c.title));
  const scored = sentences.map((s, i) => {
    const ws = words(s);
    return { s, i, score: ws.reduce((a, w) => a + (freq[w] > 1 ? freq[w] : 0) + (titleWords.has(w) ? 2 : 0), 0) / Math.sqrt(ws.length || 1) + (i === 0 ? 1 : 0) };
  });
  const best = scored.slice().sort((a, b) => b.score - a.score);
  const keep = best.slice(0, total > 120 ? 4 : total > 60 ? 3 : 2).sort((a, b) => a.i - b.i);
  const [first, ...rest] = keep.map(k => compress(k.s, 14));
  return { headline: first, points: rest, facts, short: false };
}
const digestText = d => [d.headline, ...d.points.map(p => `• ${p}`), d.facts.length ? `Mentions: ${d.facts.join(', ')}` : ''].filter(Boolean).join('\n');

/** What to show without asking anyone: an AI summary you asked for before (if the card hasn't changed since), or
 *  the digest. Never starts an AI summary. { text, ai, engine } */
export function summaryFor(c) {
  const m = c.meta || {};
  if (m.summary && m.summaryOf === signature(c)) return { text: m.summary, ai: true, engine: m.summaryBy || 'AI' };
  return { text: digestText(digest(c)), ai: false, digest: digest(c) };
}

// ---------- The browser's own summarizer (Chrome's built-in AI) ----------
const SUM_OPTS = { type: 'key-points', format: 'plain-text', length: 'short', expectedInputLanguages: ['en'], outputLanguage: 'en' };
let browserSum = null; // a ready Summarizer, kept for the session
/** 'available' | 'downloadable' | 'downloading' | null (not in this browser). */
async function browserSummarizerState() {
  const S = globalThis.Summarizer;
  if (!S?.availability) return null;
  try { const a = await S.availability(SUM_OPTS); return a === 'unavailable' ? null : a; } catch { return null; }
}
async function browserSummarize(text, context, { length = 'short', onProgress } = {}) {
  const S = globalThis.Summarizer;
  if (!browserSum) {
    browserSum = await S.create({ ...SUM_OPTS, sharedContext: 'Personal notes, tasks, goals and plans in a productivity app. Summarize for the note\'s owner.',
      monitor: m => m.addEventListener('downloadprogress', e => onProgress?.(e.loaded)) });
  }
  const out = await browserSum.summarize(text, { context: `${context}${length === 'medium' ? ' Several cards: say what matters most, and any dates.' : ''}` });
  return String(out || '').trim();
}

/** The AI summary of one card, made only because you asked for it. Resolves to summaryFor(), or null if no AI ran. */
async function aiSummary(c, who, onProgress) {
  const sig = signature(c);
  if (c.meta?.summaryOf === sig && c.meta?.summary) return summaryFor(c);
  const text = noteText(c);
  if (wordCount(text) <= 25 || inflight.has(c.id)) return null; // short cards are their own summary: the digest says so
  inflight.add(c.id);
  try {
    let summary = '', by = who.label;
    if (who.kind === 'browser') summary = await browserSummarize(`${c.title}\n\n${text.slice(0, 6000)}`, `A ${c.type} titled "${c.title}".`, { onProgress });
    else {
      const r = await chat({
        system: 'You summarize the user\'s own note. Reply with a one-line gist, then up to three short key points starting with "• ". Plain text, no preamble, no quotes. Never repeat the note word for word.',
        messages: [{ role: 'user', content: `Title: ${c.title}\n\n${text.slice(0, 4000)}` }], maxTokens: 160,
      });
      summary = r.text.replace(/^["“]|["”]$/g, '').trim(); by = r.engine || by;
    }
    if (!summary) return null;
    store.updateCard(c.id, { meta: { summary, summaryOf: sig, summaryBy: by } }, { silent: true, touch: false });
    return summaryFor(store.getCard(c.id) || c);
  } catch { return null; } finally { inflight.delete(c.id); }
}

// ---------- Summarize, on request ----------
/** Who would do the summarizing right now. { kind: 'engine'|'browser'|'brain'|'device', ai, local, label, loading } */
export async function whoSummarizes() {
  const cfg = engineConfig();
  if (cfg.active !== 'local' && available()) return { kind: 'engine', ai: true, local: false, label: engineLabel() };
  const b = await browserSummarizerState();
  if (b) return { kind: 'browser', ai: true, local: true, label: 'your browser’s on-device AI', downloading: b !== 'available' };
  if (brain.isEnabled()) {
    const ready = brain.brainState().status === 'ready';
    return ready ? { kind: 'brain', ai: true, local: true, label: 'the on-device AI' } : { kind: 'device', ai: false, local: true, loading: true, label: 'this device' };
  }
  return { kind: 'device', ai: false, local: true, label: 'this device' };
}
/** Kept for callers that only need a quick, synchronous guess (no browser check). */
export function summarizer() {
  const cfg = engineConfig();
  if (cfg.active !== 'local' && available()) return { ai: true, local: false, label: engineLabel() };
  if (globalThis.Summarizer) return { ai: true, local: true, label: 'your browser’s on-device AI' };
  if (brain.isEnabled()) return { ai: brain.brainState().status === 'ready', local: true, loading: brain.brainState().status !== 'ready', label: 'the on-device AI' };
  return { ai: false, local: true, label: 'this device' };
}

/**
 * Summarize exactly these cards, because you asked. One card: its summary. Several: each card's digest plus, when
 * an AI is ready, one short overview of what matters and any dates. Locked cards are skipped.
 * Resolves to { items: [{ c, text, ai, digest? }], overview, by, skipped }.
 */
export async function summarizeCards(cards, { onProgress } = {}) {
  const skipped = cards.filter(isPrivate).length;
  const list = cards.filter(c => c && !isPrivate(c)).slice(0, 25);
  const who = await whoSummarizes();
  if (who.loading) brain.warmUp();
  if (list.length === 1) {
    const s = who.ai ? await aiSummary(list[0], who, onProgress) : null;
    if (s) return { items: [{ c: list[0], ...s }], overview: null, by: s.engine || who.label, skipped, who };
    return { items: [{ c: list[0], ...summaryFor(list[0]), ai: false }], overview: null, by: 'this device', skipped, who };
  }
  const items = list.map(c => ({ c, ...summaryFor(c) }));
  let overview = null, by = 'this device';
  if (who.ai && list.length) {
    const body = list.map(c => `## ${c.title}\n${noteText(c).slice(0, 1200)}`).join('\n\n').slice(0, 9000);
    try {
      if (who.kind === 'browser') { overview = await browserSummarize(body, `${list.length} of the user's cards.`, { length: 'medium', onProgress }); by = who.label; }
      else {
        const r = await chat({
          system: 'You summarize a few of the user\'s own notes and tasks. In under 80 words: what matters most, then any dates or deadlines. Plain sentences, no preamble.',
          messages: [{ role: 'user', content: body }], maxTokens: 220,
        });
        overview = r.text.trim(); by = r.engine || who.label;
      }
    } catch { /* the digests still stand */ }
  }
  return { items, overview, by, skipped, who };
}

/** Lines that start with a bullet become a list; the rest stay as paragraphs. */
function renderText(text) {
  const lines = String(text).split('\n').map(l => l.trim()).filter(Boolean);
  const nodes = [];
  let ul = null;
  for (const l of lines) {
    const b = l.match(/^(?:[•*-]|\d+[.)])\s+(.*)$/);
    if (b) { if (!ul) { ul = h('ul', { class: 'sum-points' }); nodes.push(ul); } ul.append(h('li', {}, b[1])); }
    else if (/^Mentions:/.test(l)) { ul = null; nodes.push(h('p', { class: 'sum-facts' }, l)); }
    else { ul = null; nodes.push(h('p', { class: 'sum-one' }, l)); }
  }
  return nodes;
}
function renderDigest(d) {
  return [
    h('p', { class: 'sum-one' }, d.headline),
    d.points.length ? h('ul', { class: 'sum-points' }, d.points.map(p => h('li', {}, p))) : null,
    d.facts.length ? h('p', { class: 'sum-facts' }, h('span', { class: 'sum-facts-label' }, 'Mentions'), ...d.facts.map(f => h('span', { class: 'sum-fact' }, f))) : null,
    d.short ? h('p', { class: 'sum-note' }, 'This is already short, so there’s little to condense.') : null,
  ].filter(Boolean);
}

/** Show a summary of exactly these cards. Says plainly what read them: this device, or the AI engine you chose. */
export function openSummary(cards, { title } = {}) {
  const list = cards.filter(Boolean);
  if (!list.length) return;
  if (list.every(isPrivate)) { toast('That’s in a locked section, so it can’t be summarized.'); return; }
  const status = h('p', { class: 'sum-who' }, icon('lock'), 'Summarizing on this device…');
  const body = h('div', { class: 'sum-body' }, status, h('div', { class: 'sum-out' }, h('span', { class: 'dots-wait' }, '…')));
  let plain = '';
  modal({ title: title || (list.length === 1 ? `Summary: ${list[0].title}` : `Summary of ${list.length} cards`), body, className: 'sum-modal',
    actions: [{ label: 'Copy', kind: 'ghost', onClick: () => { navigator.clipboard?.writeText(plain).then(() => toast('Copied')); return true; } }, { label: 'Done', kind: 'primary' }] });
  whoSummarizes().then(who => {
    if (who.kind === 'engine') status.replaceChildren(icon('sparkle'), `Sending only ${list.length === 1 ? 'this card' : `these ${list.length} cards`} to ${who.label}…`);
    else if (who.kind === 'browser' && who.downloading) status.replaceChildren(icon('lock'), 'Getting your browser’s on-device summarizer ready (only the first time)…');
    else if (who.ai) status.replaceChildren(icon('lock'), 'Summarizing on this device…');
  });
  const onProgress = p => status.replaceChildren(icon('lock'), `Getting your browser’s on-device summarizer ready… ${Math.round((p || 0) * 100)}%`);
  summarizeCards(list, { onProgress }).then(r => {
    const out = body.querySelector('.sum-out');
    const parts = [];
    if (r.overview) parts.push(h('div', { class: 'sum-overview' }, ...renderText(r.overview)));
    if (r.items.length === 1) { const x = r.items[0]; parts.push(...(x.ai ? renderText(x.text) : renderDigest(x.digest || digest(x.c)))); }
    else parts.push(h('ul', { class: 'sum-list' }, r.items.map(x => h('li', {}, h('b', {}, x.c.title), h('span', {}, (x.digest || digest(x.c)).headline)))));
    out.replaceChildren(...parts);
    plain = [r.overview, ...r.items.map(x => (r.items.length === 1 ? x.text : `${x.c.title}: ${(x.digest || digest(x.c)).headline}`))].filter(Boolean).join('\n');
    const local = r.by === 'this device';
    const who = r.who || {};
    status.replaceChildren(icon(local || who.kind !== 'engine' ? 'lock' : 'sparkle'),
      local ? `Condensed on this device, without AI.${who.loading ? ' The on-device AI is still loading; try again in a moment for a fuller summary.' : ''}`
        : who.kind === 'engine' ? `Summarized by ${r.by}. Only ${r.items.length === 1 ? 'this card was' : 'these cards were'} read.`
          : `Summarized by ${r.by}. Nothing left this device.`);
    if (r.skipped) out.append(h('p', { class: 'sum-skip' }, `${r.skipped} locked card${r.skipped === 1 ? ' was' : 's were'} left out.`));
  }).catch(() => {
    body.querySelector('.sum-out').replaceChildren(...renderDigest(digest(list[0])));
    status.replaceChildren(icon('lock'), 'Condensed on this device, without AI.');
  });
}

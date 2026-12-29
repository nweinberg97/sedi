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
import { stripHtml, hashStr, h, icon, modal, toast, fmtShortDate, uniMark } from './util.js';
import { chat, available, engineConfig, engineLabel } from './engines.js';
import * as brain from './brain.js';
import { isPrivate } from './search.js';
import { TOOL_NAMES, TOOL_ICONS } from './cards.js';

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
/** Tidy a sentence and, if it runs long, keep its main clause. Always whole words and whole clauses: it never
 *  cuts off mid-sentence with "…". */
function compress(s, max = 14) {
  let t = s.replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 3; i++) t = t.replace(FILLER, '');
  t = t.replace(/^[-*•\d.)\s]+/, '').replace(/\s*\([^)]*\)/g, '');
  if (wordCount(t) > max) {
    // Drop a trailing explanation ("…, because …", "…, which …") only when what's left still says the point.
    const cut = t.search(/;|\s[–—]\s|,\s(which|because|so that|and then|but)\s|\s(because|so that|which means)\s/i);
    if (cut > 0 && wordCount(t.slice(0, cut)) >= 5) t = t.slice(0, cut);
  }
  t = t.replace(/[,;:]$/, '').replace(/\.$/, '');
  return t.charAt(0).toUpperCase() + t.slice(1);
}
/** A list item's head: what comes before its colon or dash, a few words. */
const head = l => compress(l.replace(/^[-*•]\s*|^\[[ x]\]\s*|^\d+[.)]\s*/i, '').split(/:\s|\s[–—-]\s/)[0], 6);

const DOW = '(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?';
const MON = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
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
    const heads = items.slice(0, 10).map(head);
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
    const len = wordCount(s);
    // Sentences that carry a date, time, amount or name are the ones people look for later.
    const hasFact = FACTS.some(([, re]) => new RegExp(re.source, 'i').test(s)) || /\b\d/.test(s);
    const names = (s.slice(1).match(/\b[A-Z][a-z]{2,}/g) || []).length;
    const thin = ws.length < 3; // "Talked about the launch."
    return { s, i, score: ws.reduce((a, w) => a + (freq[w] > 1 ? freq[w] : 0) + (titleWords.has(w) ? 2 : 0), 0) / Math.sqrt(ws.length || 1)
      + (i === 0 && !thin ? 1 : 0) + (hasFact ? 1.5 : 0) + Math.min(names, 2) * 0.5 - (thin ? 1.5 : 0) - (len > 30 ? 1.5 : 0) };
  });
  const best = scored.slice().sort((a, b) => b.score - a.score);
  const keep = best.slice(0, total > 120 ? 4 : total > 45 ? 3 : 2).sort((a, b) => a.i - b.i);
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
async function aiSummary(c, who, { onProgress, onToken } = {}) {
  const sig = signature(c);
  if (c.meta?.summaryOf === sig && c.meta?.summary) return summaryFor(c);
  const text = noteText(c) || flatSmart(c);
  if (wordCount(text) < 12 || inflight.has(c.id)) return null; // a line or two is its own summary
  inflight.add(c.id);
  try {
    let summary = '', by = who.label;
    const prompt = `Title: ${c.title}\n\n${text.slice(0, 4000)}`;
    if (who.kind === 'browser') summary = await browserSummarize(`${c.title}\n\n${text.slice(0, 6000)}`, `A ${c.type} titled "${c.title}".`, { onProgress });
    else if (who.kind === 'brain') {
      if (who.setup) await startBrain(onProgress);
      // Small models follow an example far better than instructions alone: show one note and the summary we want.
      const msgs = [{ role: 'system', content: SUMMARY_SYSTEM }, ...EXAMPLE, { role: 'user', content: `Title: ${c.title}\n\n${text.slice(0, 2500)}` }];
      summary = await brain.complete(msgs, { maxTokens: 120, onToken });
      // If it mostly handed the note back, ask once more for its own words.
      if (copied(summary, text)) summary = await brain.complete([...msgs, { role: 'assistant', content: summary }, { role: 'user', content: 'That copies the note. Say it much shorter, in your own words, in the same format.' }], { maxTokens: 120, onToken });
    } else {
      const r = await chat({ system: SUMMARY_SYSTEM, messages: [{ role: 'user', content: prompt }], maxTokens: 160 });
      summary = r.text; by = r.engine || by;
    }
    summary = cleanAi(summary);
    if (!summary) return null;
    store.updateCard(c.id, { meta: { summary, summaryOf: sig, summaryBy: by } }, { silent: true, touch: false });
    return summaryFor(store.getCard(c.id) || c);
  } finally { inflight.delete(c.id); }
}
const EXAMPLE = [
  { role: 'user', content: 'Title: Kitchen reno\n\nGot three quotes back. Dave\'s is the cheapest at $14,200 but he can\'t start until March. Bright Build is $16,800 and could start in two weeks, and they did my neighbour\'s place which looked great. Still need to pick tiles before anyone starts. Sarah thinks we should wait for Dave to save money, I\'m leaning towards Bright Build because I want it done before the baby comes in May.' },
  { role: 'assistant', content: 'Choosing between two kitchen contractors: cheaper and later, or pricier and sooner.\n• Dave: $14,200, starts March\n• Bright Build: $16,800, starts in two weeks\n• Tiles must be picked first; aim to finish before May' },
];
/** True when most of what came back is the note's own sentences. */
function copied(summary, source) {
  const norm = x => x.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const src = norm(source), lines = String(summary).split('\n').map(norm).filter(l => l.split(' ').length >= 8);
  if (!lines.length) return false;
  return lines.filter(l => src.includes(l)).length / lines.length > 0.5;
}
const SUMMARY_SYSTEM = 'You summarize the user\'s own note so they can grasp it in five seconds. Write one short sentence (under 20 words) with the gist, in your own words. Then, only if there are important details, up to three bullet points starting with "• ", each under 12 words: decisions, next steps, dates, numbers. Never copy whole sentences from the note. No title, no preamble, no quotes.';
/** Tidy what a model wrote: no quotes, no "Summary:" label, bullets made uniform. */
const cleanAi = t => String(t || '').trim().replace(/^["“]|["”]$/g, '').replace(/^(summary|gist|tl;?dr)\s*:\s*/i, '')
  .split('\n').map(l => l.trim().replace(/^[-*]\s+/, '• ')).filter(Boolean).join('\n');
const flatSmart = c => { const s = c.meta?.smart || {}; return [s.specific, s.measurable && `Measured by ${s.measurable}`, s.achievable, s.relevant && `Why: ${s.relevant}`, s.timebound && `By ${s.timebound}`].filter(Boolean).join('. '); };

// ---------- Summarize, on request ----------
/** Who would do the summarizing right now. { kind: 'engine'|'browser'|'brain'|'device', ai, local, label, loading } */
export async function whoSummarizes() {
  const cfg = engineConfig();
  if (cfg.active !== 'local' && available()) return { kind: 'engine', ai: true, local: false, label: engineLabel() };
  const b = await browserSummarizerState();
  if (b === 'available') return { kind: 'browser', ai: true, local: true, label: 'your browser’s on-device AI' };
  // Sedi's own on-device AI. Pressing Summarize is the ask: if it isn't on yet, it's switched on and loaded now.
  const ready = brain.isEnabled() && brain.brainState().status === 'ready';
  return { kind: 'brain', ai: true, local: true, label: 'Sedi’s on-device AI', setup: !ready };
}
/** Turn on and load Sedi's on-device AI (one-time download), reporting progress 0–1. */
async function startBrain(onProgress) {
  const off = brain.onBrainChange(st => { if (st.status === 'loading') onProgress?.(st.progress || 0); });
  try {
    if (!brain.isEnabled()) await brain.enable(store.pref('brain')?.model || (brain.hasWebGPU() ? 'smart' : 'light'));
    else await brain.ensureLoaded();
    if (brain.brainState().status !== 'ready') throw new Error(brain.brainState().error || 'The on-device AI didn’t start.');
  } finally { off(); }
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
export async function summarizeCards(cards, { onProgress, onToken, onWho } = {}) {
  const skipped = cards.filter(isPrivate).length;
  const list = cards.filter(c => c && !isPrivate(c)).slice(0, 25);
  const who = await whoSummarizes();
  onWho?.(who);
  let failed = null;
  if (list.length === 1) {
    try {
      const s = await aiSummary(list[0], who, { onProgress, onToken });
      if (s) return { items: [{ c: list[0], ...s }], overview: null, by: s.engine || who.label, skipped, who };
    } catch (err) { failed = err?.message || String(err); }
    return { items: [{ c: list[0], ...summaryFor(list[0]), ai: false }], overview: null, by: 'this device', skipped, who, failed };
  }
  const items = list.map(c => ({ c, ...summaryFor(c) }));
  let overview = null, by = 'this device';
  const body = list.map(c => `## ${c.title}\n${(noteText(c) || flatSmart(c)).slice(0, 1200)}`).join('\n\n').slice(0, 9000);
  const sys = 'You summarize a few of the user\'s own notes and tasks. In under 80 words: what matters most, then any dates or deadlines. Plain sentences, no preamble.';
  try {
    if (who.kind === 'browser') { overview = await browserSummarize(body, `${list.length} of the user's cards.`, { length: 'medium', onProgress }); by = who.label; }
    else if (who.kind === 'brain') {
      if (who.setup) await startBrain(onProgress);
      overview = cleanAi(await brain.complete([{ role: 'system', content: sys }, { role: 'user', content: body.slice(0, 5000) }], { maxTokens: 200, onToken })); by = who.label;
    } else { const r = await chat({ system: sys, messages: [{ role: 'user', content: body }], maxTokens: 220 }); overview = r.text.trim(); by = r.engine || who.label; }
  } catch (err) { failed = err?.message || String(err); }
  return { items, overview, by, skipped, who, failed };
}

/** A failure in plain words. */
function whyFailed(msg = '') {
  if (/fetch|network|load failed|dynamically imported|connect|offline/i.test(msg)) return navigator.onLine ? 'Sedi’s on-device AI couldn’t download here (its download site isn’t reachable from this page).' : 'Sedi’s on-device AI needs a connection once, to download.';
  if (/webgpu|memory|out of memory|allocation/i.test(msg)) return 'This computer didn’t have enough free memory to run the on-device AI just now.';
  return `The on-device AI didn’t start (${msg.replace(/\.$/, '')}).`;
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

/** Show a summary of exactly these cards. Says plainly what read them: this device, or the AI engine you chose.
 *  Laid out like a briefing: the one-line gist first, then the key points, then dates and details as chips. */
const TOOL_ICON = TOOL_ICONS;
const factIcon = f => (/^(?:On|Due) |\b(?:mon|tue|wed|thu|fri|sat|sun|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)|\d{4}-|today|tomorrow|week/i.test(f) ? 'calendar'
  : /\d(?::\d\d)?\s?(?:am|pm)|\d:\d\d/i.test(f) ? 'clock' : /^Done$/.test(f) ? 'check' : /link/.test(f) ? 'link' : 'dot');
const chips = facts => h('div', { class: 'sx-chips' }, facts.map(f => h('span', { class: 'sx-chip' }, icon(factIcon(f)), f)));
const block = (i, ...kids) => h('section', { class: 'sx-block', style: { '--i': i } }, ...kids);
const label = t => h('p', { class: 'sx-label' }, t);
export function openSummary(cards, { title, heading } = {}) {
  const list = cards.filter(Boolean);
  if (!list.length) return;
  if (list.every(isPrivate)) { toast('That’s in a locked section, so it can’t be summarized.'); return; }
  const one = list.length === 1;
  const tools = [...new Set(list.map(c => c.tool))];
  const eyebrow = h('p', { class: 'sx-eyebrow' }, icon('sparkle'), 'Summary', h('span', {}, '·'), one ? (TOOL_NAMES[list[0].tool] || 'Card') : `${list.length} cards`);
  const head = h('header', { class: 'sx-head' }, eyebrow, h('h2', { class: 'sx-title' }, one ? list[0].title : (heading ? heading.charAt(0).toUpperCase() + heading.slice(1) : tools.length === 1 ? `Your ${TOOL_NAMES[tools[0]]} cards` : 'What you picked')));
  const bar = h('div', { class: 'sum-progress', hidden: true }, h('span'));
  const skeleton = h('div', { class: 'sx-skeleton', 'aria-hidden': 'true' }, h('i'), h('i'), h('i', { class: 'short' }));
  const out = h('div', { class: 'sx-out', 'aria-live': 'polite' }, skeleton);
  const foot = h('p', { class: 'sx-foot' }, icon('lock'), 'Reading only what you picked…');
  const body = h('div', { class: 'sx-body' }, head, bar, out, foot);
  let plain = '';
  modal({ title: title || (one ? `Summary: ${list[0].title}` : `Summary of ${list.length} cards`), body, className: 'sum-modal sx',
    actions: [{ label: 'Copy', kind: 'ghost', onClick: () => { navigator.clipboard?.writeText(plain).then(() => toast('Copied')); return true; } }, { label: 'Done', kind: 'primary' }] });
  const onWho = who => {
    if (who.kind === 'engine') foot.replaceChildren(icon('sparkle'), `Sending only ${one ? 'this card' : `these ${list.length} cards`} to ${who.label}…`);
    else if (who.setup) foot.replaceChildren(icon('lock'), 'Starting Sedi’s private on-device AI. The first time it downloads once (about 1 GB), then it works offline and nothing leaves this device.');
    else foot.replaceChildren(icon('lock'), 'Summarizing on this device…');
  };
  const onProgress = p => { bar.hidden = false; bar.firstChild.style.width = `${Math.round((p || 0) * 100)}%`; };
  const onToken = t => { bar.hidden = true; out.replaceChildren(block(0, h('div', { class: 'sx-tldr' }, ...renderText(cleanAi(t))))); };
  const render = r => {
    bar.hidden = true;
    const parts = [];
    if (one) {
      const x = r.items[0], d = x.digest || digest(x.c);
      if (x.ai) {
        const lines = String(x.text).split('\n').map(l => l.replace(/^[-•*]\s*/, '').trim()).filter(Boolean);
        parts.push(block(0, h('p', { class: 'sx-tldr' }, lines[0] || '')));
        if (lines.length > 1) parts.push(block(1, label('Key points'), h('ol', { class: 'sx-points' }, lines.slice(1).map(l => h('li', {}, l)))));
        if (d.facts.length) parts.push(block(2, label('Dates and details'), chips(d.facts)));
        plain = lines.join('\n');
      } else {
        parts.push(block(0, h('p', { class: 'sx-tldr' }, d.headline)));
        if (d.points.length) parts.push(block(1, label('Key points'), h('ol', { class: 'sx-points' }, d.points.map(p => h('li', {}, p)))));
        if (d.facts.length) parts.push(block(2, label('Dates and details'), chips(d.facts)));
        if (d.short && !d.points.length) parts.push(block(3, h('p', { class: 'sx-note' }, 'It’s already short, so this is most of it.')));
        plain = [d.headline, ...d.points.map(p => `• ${p}`), d.facts.length ? `Dates and details: ${d.facts.join(', ')}` : ''].filter(Boolean).join('\n');
      }
    } else {
      const rows = r.items.map(x => { const d = x.digest || digest(x.c); return { x, d, head: x.ai ? x.text.split('\n')[0] : d.headline, words: !!(x.ai || noteText(x.c) || x.c.meta?.smart?.specific) }; });
      const dated = rows.filter(o => o.x.c.meta?.date).sort((a, b) => (a.x.c.meta.date + String(a.x.c.meta.start ?? 9999).padStart(4, '0')).localeCompare(b.x.c.meta.date + String(b.x.c.meta.start ?? 9999).padStart(4, '0')));
      const done = rows.filter(o => o.x.c.meta?.done || o.x.c.meta?.columnId === 'completed').length;
      const worded = rows.filter(o => o.words), bare = rows.filter(o => !o.words);
      const cap = t => t.charAt(0).toUpperCase() + t.slice(1);
      // Dates written in the text ("receipts by March 15") count too, so notes aren't 'without a date'.
      const said = rows.filter(o => !o.x.c.meta?.date).flatMap(o => o.d.facts.filter(f => factIcon(f) === 'calendar' && !/^(?:On|Due) /.test(f)).slice(0, 2).map(f => ({ f, t: o.x.c.title })));
      const withDate = dated.length + new Set(said.map(x => x.t)).size;
      const gist = r.overview || [`${rows.length} cards`, withDate ? `${withDate} with a date${dated[0] ? `, the first is “${dated[0].x.c.title}”` : ''}` : 'none with a date yet', bare.length ? `${bare.length} still just a title` : ''].filter(Boolean).map(cap).join('. ') + '.';
      parts.push(block(0, r.overview ? h('div', { class: 'sx-tldr' }, ...renderText(r.overview)) : h('p', { class: 'sx-tldr' }, gist)));
      parts.push(block(1, h('div', { class: 'sx-stats' },
        h('div', {}, h('strong', {}, rows.length), h('span', {}, 'cards')),
        h('div', {}, h('strong', {}, withDate), h('span', {}, 'with a date')),
        done ? h('div', {}, h('strong', {}, done), h('span', {}, 'done')) : bare.length ? h('div', {}, h('strong', {}, bare.length), h('span', {}, 'just a title')) : h('div', {}, h('strong', {}, worded.length), h('span', {}, 'with notes')))));
      if (said.length) parts.push(block(2, label('Dates mentioned'), h('div', { class: 'sx-chips' }, said.slice(0, 8).map(x => h('span', { class: 'sx-chip' }, icon('calendar'), x.f, h('small', {}, x.t))))));
      if (dated.length) parts.push(block(2, label('Coming up'), h('ul', { class: 'sx-coming' }, dated.slice(0, 4).map(o => {
        const dt = new Date(`${o.x.c.meta.date}T00:00`), m = o.x.c.meta;
        const t = m.start != null ? `${((Math.floor(m.start / 60) + 11) % 12) + 1}${m.start % 60 ? ':' + String(m.start % 60).padStart(2, '0') : ''}${m.start >= 720 ? 'pm' : 'am'}` : '';
        return h('li', {}, h('span', { class: 'sx-date' }, h('b', {}, dt.getDate()), h('small', {}, dt.toLocaleString('en', { month: 'short' }))), h('span', { class: 'sx-what' }, o.x.c.title, t ? h('small', {}, t) : null));
      }))));
      if (worded.length) parts.push(block(3, label('What each one says'), h('ul', { class: 'sx-cards' }, worded.map(o => h('li', {},
        h('span', { class: 'sx-ic' }, o.x.c.tool === 'universal' ? uniMark() : icon(TOOL_ICON[o.x.c.tool] || 'dot')), h('span', {}, h('b', {}, o.x.c.title), h('small', {}, o.head)))))));
      if (bare.length) parts.push(block(4, label(worded.length ? 'Just a title so far' : 'Titles'), h('div', { class: 'sx-chips' }, bare.map(o => h('span', { class: 'sx-chip plain' }, o.x.c.title)))));
      plain = [gist, ...dated.slice(0, 4).map(o => `${o.x.c.meta.date}: ${o.x.c.title}`), ...said.map(x => `${x.f}: ${x.t}`), ...worded.map(o => `${o.x.c.title}: ${o.head}`), bare.length ? `Just titles: ${bare.map(o => o.x.c.title).join(', ')}` : ''].filter(Boolean).join('\n');
    }
    if (r.skipped) parts.push(block(5, h('p', { class: 'sx-note' }, `${r.skipped} locked card${r.skipped === 1 ? ' was' : 's were'} left out.`)));
    out.replaceChildren(...parts);
    const who = r.who || {};
    const aiDone = one ? r.items[0].ai : !!r.overview;
    foot.replaceChildren(icon(who.kind === 'engine' && aiDone ? 'sparkle' : 'lock'),
      aiDone ? (who.kind === 'engine' ? `Summarized by ${r.by}. Only ${one ? 'this card was' : 'these cards were'} read.` : `Summarized by ${r.by}. Nothing left this device.`)
        : 'Made on this device, without AI. Nothing left it.');
    if (r.failed && !aiDone) foot.title = whyFailed(r.failed);
  };
  summarizeCards(list, { onProgress, onToken, onWho }).then(render).catch(err => render({ items: list.filter(c => !isPrivate(c)).map(c => ({ c, ...summaryFor(c), ai: false })), overview: null, failed: err?.message || String(err), skipped: 0 }));
}

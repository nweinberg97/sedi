// Sedi — shared helpers: DOM builder, ids, dates, icons, toasts, modals, emoji + color heuristics.

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/** Tiny hyperscript: h('div', {class:'x', onclick}, child, 'text', [more]) */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') {
      for (const [sk, sv] of Object.entries(v)) {
        if (sk.startsWith('--')) el.style.setProperty(sk, sv);
        else el.style[sk] = sv;
      }
    }
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  append(el, children);
  return el;
}
function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}
export function svg(markup) {
  const t = document.createElement('template');
  t.innerHTML = markup.trim();
  return t.content.firstChild;
}
export const icon = (name, cls = '') => {
  const el = svg(ICONS[name] || ICONS.dot);
  if (cls) el.classList.add(...cls.split(' '));
  return el;
};

export function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}
export const now = () => new Date().toISOString();
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

// ---------- Dates (local, YYYY-MM-DD keys) ----------
export const pad = n => String(n).padStart(2, '0');
export const dateKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parseKey = k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
export const todayKey = () => dateKey(new Date());
export const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
export const addMonths = (d, n) => { const x = new Date(d.getFullYear(), d.getMonth() + n, 1); return x; };
export const startOfWeek = d => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); const wd = (x.getDay() + 6) % 7; return addDays(x, -wd); }; // Monday
export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const fmtLongDate = d => `${DAY_NAMES[d.getDay()]}, ${MONTH_NAMES[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
export const fmtShortDate = d => `${MONTH_NAMES[d.getMonth()].slice(0, 3)} ${d.getDate()}`;
export function fmtMinutes(m) {
  const hh = Math.floor(m / 60) % 24, mm = m % 60;
  const ampm = hh < 12 ? 'am' : 'pm';
  const h12 = hh % 12 === 0 ? 12 : hh % 12;
  return mm ? `${h12}:${pad(mm)}${ampm}` : `${h12}${ampm}`;
}
export function relTime(iso) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

// ---------- Links ----------
const SAFE_SCHEMES = new Set(['https:', 'http:', 'mailto:', 'applenotes:', 'mobilenotes:']);
/** Returns the URL only if it's a scheme we're happy to open (never javascript:, data:, blob:, file:…). */
export function safeUrl(u) {
  try { const x = new URL(String(u || '').trim()); return SAFE_SCHEMES.has(x.protocol) ? x.href : null; } catch { return null; }
}

// ---------- Text ----------
export const firstLine = s => (s || '').split('\n')[0];
// Parsed in an inert document: nothing loads and no handlers run, whatever the HTML contains.
const inert = typeof DOMParser !== 'undefined' ? new DOMParser() : null;
export function stripHtml(html) {
  const d = inert.parseFromString(`<body>${html || ''}</body>`, 'text/html').body;
  d.querySelectorAll('script,style,template').forEach(n => n.remove());
  d.querySelectorAll('br,p,div,li,h1,h2,h3').forEach(n => n.append('\n'));
  return d.textContent.replace(/\n{3,}/g, '\n\n').trim();
}
/** Very small, safe markdown-ish renderer for descriptions (bold, bullets, line breaks). */
export function renderText(text) {
  const wrap = h('div', { class: 'rich-text' });
  const lines = (text || '').split('\n');
  let list = null;
  for (const raw of lines) {
    const line = raw.trimEnd();
    const bullet = /^\s*[-*•]\s+(.*)/.exec(line);
    if (bullet) {
      if (!list) { list = h('ul'); wrap.append(list); }
      list.append(inline(h('li'), bullet[1]));
      continue;
    }
    list = null;
    if (!line.trim()) { wrap.append(h('div', { class: 'gap' })); continue; }
    const head = /^#{1,3}\s+(.*)/.exec(line);
    wrap.append(inline(h(head ? 'h4' : 'p'), head ? head[1] : line));
  }
  return wrap;
}
function inline(el, s) {
  const parts = s.split(/(\*\*[^*]+\*\*)/g);
  for (const p of parts) {
    if (/^\*\*[^*]+\*\*$/.test(p)) el.append(h('strong', {}, p.slice(2, -2)));
    else if (p) el.append(p);
  }
  return el;
}

// ---------- Color + emoji heuristics ----------
export function hashStr(s) { let x = 2166136261; for (const c of s || '') { x ^= c.charCodeAt(0); x = Math.imul(x, 16777619); } return x >>> 0; }
export const SOFT_COLORS = ['#8E9BC9', '#86AE95', '#C9A46E', '#A796CB', '#C98E8E', '#7FAEBE', '#B9A27E', '#9AA3AD'];
export const colorFor = s => SOFT_COLORS[hashStr(s) % SOFT_COLORS.length];

const EMOJI_RULES = [
  ['claude|anthropic|chatgpt|openai|llm|gemini|copilot', '✨'],
  ['figma|dribbble|behance|canva|design|font|colou?rs?|palette', '🎨'],
  ['gmail|e-?mail|inbox|newsletter|outlook', '✉️'],
  ['calendar|event|schedule|agenda', '📅'],
  ['photos?|images?|unsplash|pinterest|gallery|camera', '🖼️'],
  ['lease|contract|insurance|policy|agreement|legal|warranty|invoice|receipt', '📑'],
  ['notes?|zettel\\w*|evernote|obsidian|journal|notebook', '📝'],
  ['youtube|youtu\\.be|vimeo|video|film|movie|watch|twitch|netflix', '🎬'],
  ['spotify|music|song|podcast|soundcloud|audio|playlist', '🎵'],
  ['github|gitlab|code|coding|developer|api|stackoverflow|npm|javascript|python|program', '💻'],
  ['docs?|notion|wiki|guide|manual|readme|article|blog|medium|substack|read|reading', '📄'],
  ['recipe|food|cook|meal|eat|kitchen|grocer|grocery|groceries', '🍳'],
  ['amazon|shop|shopping|store|buy|cart|etsy|ebay|price|gift', '🛍️'],
  ['twitter|x\\.com|reddit|instagram|facebook|linkedin|tiktok|threads|social', '💬'],
  ['news|nytimes|bbc|cbc|guardian|reuters|times', '📰'],
  ['run|running|gym|workout|health|fitness|sleep|yoga|walk|doctor|meds?', '🌿'],
  ['travel|trip|flight|hotel|maps?|airbnb|booking', '✈️'],
  ['money|bank|budget|invest|tax|taxes|finance|bills?|pay', '💳'],
  ['learn|course|study|class|school|lecture|books?', '📚'],
  ['ideas?|brainstorm|think|thoughts?|dream|vision', '💡'],
  ['work|meeting|project|client|launch|team', '💼'],
  ['home|house|clean|chores?|laundry|fix', '🏠'],
  ['friends?|family|mom|dad|partner|love|relationships?', '🤝'],
].map(([words, e]) => [new RegExp(`(^|[^a-z])(${words})(?![a-z])`, 'i'), e]);
export function smartEmoji(text, fallback = '📝') {
  for (const [re, e] of EMOJI_RULES) if (re.test(text || '')) return e;
  return fallback;
}
export function mostCommonEmoji(texts, fallback) {
  const counts = {};
  for (const t of texts) { const e = smartEmoji(t, null); if (e) counts[e] = (counts[e] || 0) + 1; }
  const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return best ? best[0] : fallback;
}
export const EMOJI_CHOICES = ['📝', '💡', '📚', '💼', '🌿', '🏠', '🤝', '✈️', '💳', '🎬', '🎵', '💻', '🍳', '🎯', '⭐', '🧭'];

// Links get a clear label from their address alone, on this device: nothing is fetched from the site.
// The site's own name, a readable title from the path (or the search, video or article it points to),
// and an emoji for the kind of site. All of it can be edited afterwards.
const SITES = {
  'youtube.com': ['YouTube', '🎬'], 'youtu.be': ['YouTube', '🎬'], 'vimeo.com': ['Vimeo', '🎬'], 'netflix.com': ['Netflix', '🎬'], 'tiktok.com': ['TikTok', '🎬'],
  'nytimes.com': ['The New York Times', '📰'], 'theguardian.com': ['The Guardian', '📰'], 'bbc.com': ['BBC', '📰'], 'bbc.co.uk': ['BBC', '📰'], 'cbc.ca': ['CBC', '📰'],
  'washingtonpost.com': ['The Washington Post', '📰'], 'theatlantic.com': ['The Atlantic', '📰'], 'newyorker.com': ['The New Yorker', '📰'], 'economist.com': ['The Economist', '📰'],
  'reuters.com': ['Reuters', '📰'], 'apnews.com': ['AP News', '📰'], 'bloomberg.com': ['Bloomberg', '📰'], 'wsj.com': ['The Wall Street Journal', '📰'], 'cnn.com': ['CNN', '📰'],
  'medium.com': ['Medium', '✍️'], 'substack.com': ['Substack', '✍️'], 'wikipedia.org': ['Wikipedia', '📚'], 'arxiv.org': ['arXiv', '🔬'], 'nature.com': ['Nature', '🔬'], 'pubmed.ncbi.nlm.nih.gov': ['PubMed', '🔬'],
  'github.com': ['GitHub', '💻'], 'gitlab.com': ['GitLab', '💻'], 'stackoverflow.com': ['Stack Overflow', '💻'], 'developer.mozilla.org': ['MDN', '💻'], 'npmjs.com': ['npm', '💻'],
  'docs.google.com': ['Google Docs', '📄'], 'drive.google.com': ['Google Drive', '📁'], 'notion.so': ['Notion', '📄'], 'notion.site': ['Notion', '📄'], 'dropbox.com': ['Dropbox', '📁'], 'figma.com': ['Figma', '🎨'], 'canva.com': ['Canva', '🎨'],
  'amazon.com': ['Amazon', '🛒'], 'amazon.ca': ['Amazon', '🛒'], 'etsy.com': ['Etsy', '🛒'], 'ebay.com': ['eBay', '🛒'], 'ikea.com': ['IKEA', '🛒'],
  'spotify.com': ['Spotify', '🎵'], 'music.apple.com': ['Apple Music', '🎵'], 'soundcloud.com': ['SoundCloud', '🎵'], 'podcasts.apple.com': ['Apple Podcasts', '🎙️'],
  'reddit.com': ['Reddit', '💬'], 'x.com': ['X', '💬'], 'twitter.com': ['X', '💬'], 'linkedin.com': ['LinkedIn', '💼'], 'instagram.com': ['Instagram', '📷'], 'facebook.com': ['Facebook', '💬'], 'threads.net': ['Threads', '💬'],
  'maps.google.com': ['Google Maps', '🗺️'], 'airbnb.com': ['Airbnb', '✈️'], 'booking.com': ['Booking.com', '✈️'], 'tripadvisor.com': ['Tripadvisor', '✈️'],
  'goodreads.com': ['Goodreads', '📚'], 'imdb.com': ['IMDb', '🎬'], 'allrecipes.com': ['Allrecipes', '🍳'], 'bonappetit.com': ['Bon Appétit', '🍳'], 'seriouseats.com': ['Serious Eats', '🍳'],
  'coursera.org': ['Coursera', '🎓'], 'udemy.com': ['Udemy', '🎓'], 'khanacademy.org': ['Khan Academy', '🎓'], 'calendar.google.com': ['Google Calendar', '📅'], 'mail.google.com': ['Gmail', '✉️'],
};
const KIND_WORDS = [[/recipe|cook|bake|kitchen|food/i, '🍳'], [/workout|fitness|exercise|yoga|run(ning)?\b/i, '💪'], [/podcast|episode/i, '🎙️'], [/video|watch/i, '🎬'],
  [/course|lesson|learn|tutorial|guide/i, '🎓'], [/shop|product|store|cart|buy/i, '🛒'], [/news|article|story|opinion/i, '📰'], [/travel|hotel|flight|trip/i, '✈️'], [/docs?|documentation|manual/i, '📄'], [/blog|post/i, '✍️']];
const JUNK = /^(watch|index|home|video|videos|post|posts|article|articles|p|status|view|item|items|en|en-us|en_us|wiki|amp|s|r|story|stories|news|blog|edit|share|d|u|c|channel|user|search|results|dp|gp|product|products)$/i;
const words = seg => decodeURIComponent(seg).replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[-_+]+/g, ' ').replace(/\s+(?=[a-z0-9]*\d)[a-z0-9]{8,}$/i, '').replace(/\s+/g, ' ').trim();
const meaningful = w => w.length >= 3 && !JUNK.test(w) && !/^[0-9a-f]{8,}$/i.test(w.replace(/\s/g, '')) && !/^\d+$/.test(w.replace(/\s/g, '')) && /[a-z]{3}/i.test(w);
export function prettyUrl(url) {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\.|^m\./, '');
    const known = SITES[host] || SITES[Object.keys(SITES).find(k => host.endsWith('.' + k)) || ''];
    const base = host.split('.').slice(-2, -1)[0] || host;
    let site = known ? known[0] : base.charAt(0).toUpperCase() + base.slice(1);
    if (/\.substack\.com$/.test(host)) site = `${host.split('.')[0].replace(/^\w/, c => c.toUpperCase())} on Substack`;
    const q = u.searchParams.get('q') || u.searchParams.get('query') || u.searchParams.get('search_query') || u.searchParams.get('k');
    const segs = u.pathname.split('/').filter(Boolean).map(words);
    let title = '';
    if (/github\.com|gitlab\.com/.test(host) && segs.length >= 2) title = `${segs[0]}/${segs[1]}`;
    else if (/wikipedia\.org$/.test(host) && segs[1]) title = segs[1];
    else if (host === 'docs.google.com') title = { document: 'A Google Doc', spreadsheets: 'A Google Sheet', presentation: 'A Google Slides deck', forms: 'A Google Form' }[u.pathname.split('/')[1]] || 'A Google Doc';
    else if (q) title = `Search: ${q}`;
    else title = [...segs].reverse().find(meaningful) || '';
    if (/youtube\.com|youtu\.be/.test(host) && !q && !segs.some(s => /^@|playlist/i.test(s))) title = title && meaningful(title) && !/^[\w-]{11}$/.test(title.replace(/ /g, '-')) ? title : 'YouTube video';
    title = !title ? site : title.includes('/') ? title : title.charAt(0).toUpperCase() + title.slice(1);
    if (title.length > 80) title = title.slice(0, 78).replace(/\s+\S*$/, '') + '…';
    const emoji = known?.[1] || KIND_WORDS.find(([re]) => re.test(u.pathname + ' ' + host))?.[1] || '';
    return { host, title, site, emoji };
  } catch { return { host: '', title: url, site: '', emoji: '' }; }
}

// ---------- Download ----------
export function download(filename, content, type = 'application/json') {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const a = h('a', { href: URL.createObjectURL(blob), download: filename });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ---------- Toasts ----------
export function toast(message, { action, onAction, duration = 3200, code = null } = {}) {
  const host = $('#toasts');
  // Don't stack the same message twice; give the one already showing a little nudge instead.
  const same = [...host.children].find(t => t.firstChild?.textContent === message);
  if (same) { same.classList.remove('bump'); void same.offsetWidth; same.classList.add('bump'); return () => {}; }
  // `code` marks the toast as a recognisable error state (data-navoro-error) for in-app guidance.
  const el = h('div', { class: 'toast', role: 'status', 'data-navoro-error': code }, h('span', {}, message));
  if (action) {
    el.append(h('button', { class: 'toast-action', onclick: () => { onAction?.(); dismiss(); } }, action));
  }
  host.append(el);
  requestAnimationFrame(() => el.classList.add('in'));
  const t = setTimeout(dismiss, action ? Math.max(duration, 5500) : duration);
  function dismiss() { clearTimeout(t); el.classList.remove('in'); setTimeout(() => el.remove(), 250); }
  return dismiss;
}

// ---------- Modals ----------
let modalStack = [];
// Dialogs open out of whatever you tapped, like a folder on an iPhone (and Brainly's link folders).
let lastTap = null;
document.addEventListener('pointerdown', e => {
  const el = e.target.closest?.('[data-drag], .tile, .task-card, .b-note, .link-card, .lf-tile, button, [role="button"], a');
  if (el) { const r = el.getBoundingClientRect(); lastTap = { x: r.left + r.width / 2, y: r.top + r.height / 2, t: Date.now() }; }
}, true);
let pendingBacks = 0, leaving = false;
addEventListener('beforeunload', () => { leaving = true; });
addEventListener('popstate', () => {
  if (pendingBacks) { pendingBacks--; return; }
  modalStack.at(-1)?.(true);
});
export function modal({ title, body, actions = [], wide = false, onClose, className = '' }) {
  const backdrop = h('div', { class: 'modal-backdrop' });
  const opener = document.activeElement;
  const box = h('div', { class: `modal ${wide ? 'wide' : ''} ${className}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title || 'Dialog', 'data-navoro-sensitive': '' });
  if (lastTap && Date.now() - lastTap.t < 1500) {
    box.style.setProperty('--from-x', `${Math.round(lastTap.x - innerWidth / 2)}px`);
    box.style.setProperty('--from-y', `${Math.round(lastTap.y - innerHeight / 2)}px`);
  }
  // The phone's back gesture (and the browser's Back) closes the sheet instead of leaving it over another page.
  const openedAt = location.href;
  try { history.pushState({ sediModal: true }, ''); } catch {}
  const close = (fromBack = false) => {
    if (!modalStack.includes(close)) return;
    // Step back past the sheet's history entry, unless the page is reloading or has moved on (then leave it be).
    if (fromBack !== true && location.href === openedAt && history.state?.sediModal) setTimeout(() => { if (!leaving && location.href === openedAt && history.state?.sediModal) { pendingBacks++; history.back(); } }, 0);
    backdrop.classList.remove('in');
    backdrop.classList.add('out');
    modalStack = modalStack.filter(m => m !== close);
    if (!modalStack.length) { const app = document.getElementById('app'); if (app) app.inert = false; opener?.focus?.(); }
    setTimeout(() => backdrop.remove(), 220);
    document.removeEventListener('keydown', onKey, true);
    onClose?.();
  };
  const onKey = e => {
    if (modalStack.at(-1) !== close) return;
    if (e.key === 'Escape') { e.stopPropagation(); close(); return; }
    // Keep Tab inside the dialog.
    if (e.key === 'Tab') {
      const f = [...box.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"]), [contenteditable="true"]')].filter(x => x.offsetParent !== null);
      if (!f.length) return;
      const i = f.indexOf(document.activeElement);
      if (e.shiftKey && (i <= 0)) { e.preventDefault(); f.at(-1).focus(); }
      else if (!e.shiftKey && (i === -1 || i === f.length - 1)) { e.preventDefault(); f[0].focus(); }
    }
  };
  const head = h('div', { class: 'modal-head' },
    h('h3', {}, title || ''),
    h('button', { class: 'icon-btn', 'aria-label': 'Close', onclick: close }, icon('x')));
  box.append(head);
  const content = h('div', { class: 'modal-body' });
  if (body) content.append(body instanceof Node ? body : document.createTextNode(body));
  box.append(content);
  if (actions.length) {
    const foot = h('div', { class: 'modal-foot' });
    for (const a of actions) {
      foot.append(h('button', {
        class: `btn ${a.kind || ''}`,
        onclick: async () => { const keep = await a.onClick?.(close); if (keep !== true) close(); },
      }, a.label));
    }
    box.append(foot);
  }
  backdrop.append(box);
  // A double-click that opened this shouldn't close it with its second click, so the backdrop waits a moment.
  const openedTime = performance.now();
  backdrop.addEventListener('pointerdown', e => { if (e.target === backdrop && performance.now() - openedTime > 450) close(); });
  document.body.append(backdrop);
  document.addEventListener('keydown', onKey, true);
  modalStack.push(close);
  // Everything behind the dialog is out of reach for keyboards and screen readers while it's open.
  const app = document.getElementById('app'); if (app) app.inert = true;
  requestAnimationFrame(() => backdrop.classList.add('in'));
  // On a phone or tablet, focusing a field pops the keyboard over what you came to read; only focus with a keyboard.
  if (!matchMedia('(hover: none) and (pointer: coarse)').matches) setTimeout(() => box.querySelector('input, textarea, [contenteditable="true"]')?.focus(), 60);
  else setTimeout(() => box.querySelector('.modal-body')?.focus?.({ preventScroll: true }), 60);
  return { close, box, content };
}
export const hasOpenModal = () => modalStack.length > 0;

export function confirmModal(title, text, confirmLabel = 'Confirm', danger = false) {
  return new Promise(res => {
    let done = false;
    modal({
      title, body: h('p', { class: 'muted' }, text),
      actions: [
        { label: 'Cancel', kind: 'ghost', onClick: () => { done = true; res(false); } },
        { label: confirmLabel, kind: danger ? 'danger' : 'primary', onClick: () => { done = true; res(true); } },
      ],
      onClose: () => { if (!done) res(false); },
    });
  });
}

/** Inline popover anchored to an element. Closes on outside click / Escape. */
export function popover(anchor, content, { className = '', placement = 'below' } = {}) {
  closePopovers();
  const pop = h('div', { class: `popover ${className}` }, content);
  document.body.append(pop);
  const r = anchor.getBoundingClientRect();
  const pr = pop.getBoundingClientRect();
  let left = clamp(r.left, 12, innerWidth - pr.width - 12);
  let top = placement === 'below' ? r.bottom + 8 : r.top - pr.height - 8;
  if (top + pr.height > innerHeight - 12) top = r.top - pr.height - 8;
  if (top < 12) top = 12;
  pop.style.left = left + 'px'; pop.style.top = top + 'px';
  requestAnimationFrame(() => pop.classList.add('in'));
  const off = e => { if (!pop.contains(e.target) && !anchor.contains(e.target)) closePopovers(); };
  const key = e => { if (e.key === 'Escape') closePopovers(); };
  // Capture phase, so inputs that stop key events can't keep a popover open on Escape.
  setTimeout(() => { document.addEventListener('pointerdown', off, true); document.addEventListener('keydown', key, true); });
  pop._cleanup = () => { document.removeEventListener('pointerdown', off, true); document.removeEventListener('keydown', key, true); };
  return pop;
}
export function closePopovers() { $$('.popover').forEach(p => { p._cleanup?.(); p.remove(); }); }

/** Make an element's text editable in place; resolves with new text on Enter/blur. */
export function editInline(el, { multiline = false, onCommit, selectAll = true } = {}) {
  if (el.isContentEditable) return;
  if (el.dataset.fit) { el.textContent = el.dataset.fit; unfit(el); } // edit the whole title, not the part that fit
  const before = el.textContent;
  el.contentEditable = 'plaintext-only';
  if (el.contentEditable !== 'plaintext-only') el.contentEditable = 'true';
  el.classList.add('editing');
  el.focus();
  if (selectAll) { const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
  const finish = commit => {
    el.removeEventListener('keydown', onKey); el.removeEventListener('blur', onBlur);
    el.contentEditable = 'false'; el.classList.remove('editing');
    const val = el.textContent.trim();
    if (commit && val && val !== before) onCommit?.(val);
    else el.textContent = before;
  };
  const onKey = e => {
    e.stopPropagation();
    if (e.key === 'Enter' && !multiline) { e.preventDefault(); finish(true); }
    if (e.key === 'Escape') { e.preventDefault(); finish(false); }
  };
  const onBlur = () => finish(true);
  el.addEventListener('keydown', onKey); el.addEventListener('blur', onBlur);
}

// ---------- Icons (1.6px strokes, currentColor) ----------
const S = (inner, vb = 24) => `<svg viewBox="0 0 ${vb} ${vb}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
export const ICONS = {
  // Atom: three fine orbits, tilted, with an electron at the tip of each and a clear gap around the nucleus.
  // The viewBox is nudged up and left: the electrons sit low and right, so the true centre looks off-centre in a round button.
  atom: '<svg viewBox="0.35 0.85 24 24" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" aria-hidden="true" class="atom-mark"><path d="M1.81 14.92A10.6 3.4 -16 0 1 22.19 9.08" opacity="0.38"/><path d="M8.15 13.10A4.0 9.8 -16 0 1 15.85 10.90" opacity="0.38"/><circle cx="12" cy="12" r="2.3" fill="currentColor" stroke="none"/><path d="M22.19 9.08A10.6 3.4 -16 0 1 1.81 14.92" /><circle cx="19.01" cy="12.78" r="1.4" fill="currentColor" stroke="none"/><path d="M15.85 10.90A4.0 9.8 -16 0 1 8.15 13.10" /><circle cx="12.58" cy="20.84" r="1.15" fill="currentColor" stroke="none"/></svg>',
  // Universal Board: one clean launch swoosh with a star at its tip.
  galaxy: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path class="uni-swoosh" d="M2.2 17.4C7.6 9.6 14.4 5.6 22.2 4.6c-6.9 2.2-12.6 6.6-16.7 13.3-1.3.4-2.4.3-3.3-.5z"/><path class="uni-star" d="M19.6 2.2l.5 1.6 1.6.5-1.6.5-.5 1.6-.5-1.6-1.6-.5 1.6-.5z"/></svg>',
  flag: S('<path d="M6 20.5V4.5"/><path d="M6 5h11l-2.5 4L17 13H6"/>'),
  star: S('<path d="M12 4.2l2.35 4.76 5.25.77-3.8 3.7.9 5.23L12 16.2l-4.7 2.46.9-5.23-3.8-3.7 5.25-.77z"/>'),
  focus: S('<circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="3"/>'),
  arrowR: S('<path d="M5 12h12M13 7.5 17.5 12 13 16.5"/>'),
  // An event: a ticket stub (the sparkle is Summarize's).
  ticket: S('<path d="M3.5 8a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2v1.6a2.4 2.4 0 0 0 0 4.8V16a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-1.6a2.4 2.4 0 0 0 0-4.8Z"/><path d="M15 9v.01M15 12v.01M15 15v.01" stroke-width="2"/>'),
  frameGoal: S('<path d="M4 8.5V6a2 2 0 0 1 2-2h2.5M15.5 4H18a2 2 0 0 1 2 2v2.5M20 15.5V18a2 2 0 0 1-2 2h-2.5M8.5 20H6a2 2 0 0 1-2-2v-2.5"/><circle cx="12" cy="12" r="3.2"/><circle cx="12" cy="12" r=".9" fill="currentColor"/>'),
  breakDown: S('<rect x="3.5" y="4" width="7" height="5" rx="1.5"/><path d="M7 9v9.5a1.5 1.5 0 0 0 1.5 1.5H11M7 14h4"/><path d="M14 9.5h6.5M14 14h6.5M14 20h6.5"/>'),
  bulb: S('<path d="M9 17.5h6M10 20.5h4"/><path d="M8.6 14.6A5.5 5.5 0 1 1 15.4 14.6c-.6.5-.9 1.2-.9 1.9v1h-5v-1c0-.7-.3-1.4-.9-1.9Z"/>'),
  // A daily reminder: the same four-point star that marks each reminder on the day.
  twinkle: S('<path d="M12 4.5c.55 3.9 3.6 6.95 7.5 7.5-3.9.55-6.95 3.6-7.5 7.5-.55-3.9-3.6-6.95-7.5-7.5 3.9-.55 6.95-3.6 7.5-7.5Z"/>'),
  sparkle: S('<path d="M12 4v4M12 16v4M4 12h4M16 12h4M7 7l2 2M15 15l2 2M7 17l2-2M15 9l2-2"/>'),
  grip: S('<circle cx="9" cy="7" r="1" fill="currentColor"/><circle cx="15" cy="7" r="1" fill="currentColor"/><circle cx="9" cy="12" r="1" fill="currentColor"/><circle cx="15" cy="12" r="1" fill="currentColor"/><circle cx="9" cy="17" r="1" fill="currentColor"/><circle cx="15" cy="17" r="1" fill="currentColor"/>'),
  menu: S('<path d="M4 8h16M4 16h16"/>'),
  help: S('<circle cx="12" cy="12" r="9.25"/><path d="M10.15 9.85a1.95 1.95 0 0 1 3.75.7c0 1.25-1.9 1.65-1.9 2.75"/><circle cx="12" cy="15.75" r="0.75" fill="currentColor" stroke="none"/>'),
  universe: S('<circle cx="12" cy="12" r="4.2"/><ellipse cx="12" cy="12" rx="10" ry="3.4" transform="rotate(-20 12 12)"/><path d="M5 4.5v1.6M4.2 5.3h1.6M19 17.6v1.6M18.2 18.4h1.6" stroke-width="1.3"/>'),
  home: S('<path d="M4 10.5 12 4l8 6.5"/><path d="M6 9.5V20h12V9.5"/><path d="M10 20v-5h4v5"/>'),
  trash: S('<path d="M4.5 7h15"/><path d="M9.5 7V4.8h5V7"/><path d="M6.5 7l.9 12.2h9.2l.9-12.2"/><path d="M10.2 10.5v5.5M13.8 10.5v5.5"/>'),
  target: S('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/>'),
  checklist: S('<path d="M4 6.5l1.5 1.5L8.5 5"/><path d="M4 13.5l1.5 1.5 3-3"/><path d="M11.5 7h8.5M11.5 14h8.5M11.5 19.5h6"/>'),
  pencil: S('<path d="M15.5 4.5l4 4L8.5 19.5H4.5v-4z"/><path d="M13.5 6.5l4 4"/>'),
  info: S('<path d="M5 6h14M5 10.5h14M5 15h9"/>'),
  plus: S('<path d="M12 5v14M5 12h14"/>'),
  x: S('<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>'),
  mic: S('<rect x="9" y="3.5" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.5"/>'),
  link: S('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>'),
  file: S('<path d="M6 3.5h8l4 4v13H6z"/><path d="M14 3.5v4h4M9 12.5h6M9 16h6"/>'),
  folder: S('<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.2h7a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>'),
  search: S('<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/>'),
  calendar: S('<rect x="4" y="5.5" width="16" height="14.5" rx="2.5"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/>'),
  bell: S('<path d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 1.5H5z"/><path d="M10 20.5h4"/>'),
  repeat: S('<path d="M17 4l3 3-3 3"/><path d="M20 7H8a4 4 0 0 0-4 4v1"/><path d="M7 20l-3-3 3-3"/><path d="M4 17h12a4 4 0 0 0 4-4v-1"/>'),
  download: S('<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14"/>'),
  book: S('<path d="M5 5.5A2 2 0 0 1 7 3.5h12v15H7a2 2 0 0 0-2 2z"/><path d="M5 20.5V5.5M9 7.5h6"/>'),
  upload: S('<path d="M12 15V4M7.5 8.5 12 4l4.5 4.5M5 19.5h14"/>'),
  sync: S('<path d="M19.5 12a7.5 7.5 0 0 1-13 5.1M4.5 12a7.5 7.5 0 0 1 13-5.1"/><path d="M17.5 3.5v3.6h-3.6M6.5 20.5v-3.6h3.6"/>'),
  brain: S('<path d="M9 4.5a3 3 0 0 0-3 3 3 3 0 0 0-2 5.2A3 3 0 0 0 6.5 17 3 3 0 0 0 12 18.5V6a1.6 1.6 0 0 0-3-1.5z"/><path d="M15 4.5a3 3 0 0 1 3 3 3 3 0 0 1 2 5.2 3 3 0 0 1-2.5 4.3A3 3 0 0 1 12 18.5"/>'),
  send: S('<path d="M5 12h13M13 6.5 18.5 12 13 17.5"/>'),
  check: S('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  expand: S('<path d="M14 4.5h5.5V10M10 19.5H4.5V14M19.5 4.5l-6 6M4.5 19.5l6-6"/>'),
  minimize: S('<path d="M19.5 4.5l-5.5 5.5M14 5.5V10h4.5M4.5 19.5 10 14M10 18.5V14H5.5"/>'),
  board: S('<rect x="3" y="4" width="18" height="16" rx="2.5"/><rect x="6.2" y="7.2" width="5.3" height="4.3" rx="1"/><rect x="13.3" y="7.2" width="4.5" height="6.3" rx="1"/><rect x="6.2" y="13.6" width="5.3" height="3.2" rx="1"/>'),
  plus2: S('<path d="M12 6v12M6 12h12"/>'),
  eraser: S('<path d="M8.5 19.5h11"/><path d="M4.6 14.1 13.8 4.9a2 2 0 0 1 2.8 0l2.5 2.5a2 2 0 0 1 0 2.8l-8.3 8.3H8.6l-4-4a1 1 0 0 1 0-1.4z"/><path d="m9.2 9.5 5.3 5.3"/>'),
  plane: S('<path d="M10.5 13.5 4 11l1.2-1.6 7 .6 4.3-4.6a1.9 1.9 0 0 1 2.7 2.7l-4.6 4.3.6 7L13.6 20.6 11 14l-3.4 3.2.3 2.3-1.3 1-1.5-3.3L1.8 16l1-1.3 2.3.3z"/>'),
  people: S('<circle cx="9" cy="8.5" r="3"/><path d="M3.5 19c.6-3 2.8-4.8 5.5-4.8s4.9 1.8 5.5 4.8"/><circle cx="17" cy="9.5" r="2.4"/><path d="M15.6 14.6c2.6-.3 4.5 1.3 5 4"/>'),
  sun: S('<circle cx="12" cy="12" r="3.6"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4"/>'),
  columns: S('<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M9.2 4.5v15M14.8 4.5v15"/>'),
  grid: S('<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M3.5 9.5h17M3.5 14.5h17M9.2 4.5v15M14.8 4.5v15"/>'),
  chevL: S('<path d="M14.5 6 8.5 12l6 6"/>'),
  chevR: S('<path d="M9.5 6l6 6-6 6"/>'),
  stop: S('<rect x="7" y="7" width="10" height="10" rx="2"/>'),
  speaker: S('<path d="M5 9.5h3.5L13 5.5v13l-4.5-4H5z"/><path d="M16.5 9a4.5 4.5 0 0 1 0 6M18.8 6.5a8 8 0 0 1 0 11"/>'),
  archive: S('<rect x="3.5" y="4.5" width="17" height="4" rx="1.2"/><path d="M5 8.5V19h14V8.5M10 12h4"/>'),
  share: S('<path d="M12 4v11M8 8l4-4 4 4"/><path d="M6 12v7.5h12V12"/>'),
  dot: S('<circle cx="12" cy="12" r="3" fill="currentColor"/>'),
  more: S('<circle cx="6" cy="12" r="1.3" fill="currentColor"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/><circle cx="18" cy="12" r="1.3" fill="currentColor"/>'),
  clock: S('<circle cx="12" cy="12" r="8"/><path d="M12 7.5V12l3 2"/>'),
  copy: S('<rect x="8" y="8" width="11.5" height="11.5" rx="2"/><path d="M15.5 8V5.5a1 1 0 0 0-1-1h-9a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1H8"/>'),
  play: S('<path d="M8 5.5l10 6.5-10 6.5z"/>'),
  eye: S('<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>'),
  inbox: S('<path d="M4 13.5l2.5-8h11l2.5 8v5h-16z"/><path d="M4 13.5h5l1 2h4l1-2h5"/>'),
  move: S('<path d="M5 12h14M14 7l5 5-5 5"/>'),
  gear: S('<circle cx="12" cy="12" r="3"/><path d="M12 3.5v2.5M12 18v2.5M3.5 12H6M18 12h2.5M6 6l1.8 1.8M16.2 16.2 18 18M6 18l1.8-1.8M16.2 7.8 18 6"/>'),
  chevD: S('<path d="M6 9.5l6 6 6-6"/>'),
  external: S('<path d="M14 4.5h5.5V10M19.5 4.5 11 13"/><path d="M18 14v4.5a1 1 0 0 1-1 1H5.5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1H10"/>'),
  pin: S('<path d="M9 4.5h6l-1 5 3 3H7l3-3z"/><path d="M12 12.5v7"/>'),
  palette: S('<circle cx="12" cy="12" r="8"/>'),
  text: S('<path d="M5 6.5h14M12 6.5V19"/>'),
  bold: S('<path d="M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z"/>'),
  italic: S('<path d="M14 5h-4M14 19h-4M13 5l-2 14"/>'),
  list: S('<path d="M9 7h11M9 12h11M9 17h11"/><circle cx="4.8" cy="7" r=".9" fill="currentColor"/><circle cx="4.8" cy="12" r=".9" fill="currentColor"/><circle cx="4.8" cy="17" r=".9" fill="currentColor"/>'),
  heading: S('<path d="M6 5v14M18 5v14M6 12h12"/>'),
  open: S('<path d="M13.5 4.5h6v6M19.5 4.5 11 13"/><path d="M18 14v5.5H4.5V6H10"/>'),
  keyboard: S('<rect x="3" y="6" width="18" height="12" rx="2.5"/><path d="M7 10h.01M10.5 10h.01M14 10h.01M17.5 10h.01M8 14h8"/>'),
  lock: S('<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'),
};

/** Phones show free-form canvases (Boardly, Brainly notes) as a tidy list, so positions are left alone there. */
export const listMode = () => matchMedia('(max-width: 700px)').matches;

// ---------- Movable controls: a way home, with a magnet ----------
// While a movable control (the assistant's atom, the Universal Board) is dragged, a dashed circle marks where
// it normally lives. Near it, the control is pulled in, gently at first and firmly at the end, like a magnet.
// Let go anywhere in that pull and it glides the rest of the way and clicks into its dock, so nobody has to
// aim. 'sedi:reset-positions' (Menu → Reset button positions) sends every movable control home at once.
export const SNAP_HOME_PX = 110;  // let go within this distance and it docks
const PULL_PX = 130;              // the magnet starts pulling from here
const LOCK_PX = 18;               // this close, it sits exactly in place
export function homeSpot(measureHome) {
  let ghost = null, home = null;
  const centre = r => [r.left + r.width / 2, r.top + r.height / 2];
  const distTo = rect => { const [ax, ay] = centre(rect), [bx, by] = centre(home); return Math.hypot(ax - bx, ay - by); };
  return {
    show() {
      home = measureHome();
      if (!home || !home.width) return;
      ghost ??= h('div', { class: 'home-spot', 'aria-hidden': 'true' });
      Object.assign(ghost.style, { left: home.left + 'px', top: home.top + 'px', width: home.width + 'px', height: home.height + 'px' });
      document.body.append(ghost);
      requestAnimationFrame(() => ghost?.classList.add('show'));
    },
    /** Where a control at (x, y) should be drawn, with the dock's pull applied. */
    pull(x, y, w, hgt) {
      if (!home || !home.width) return { x, y };
      const cx = x + w / 2, cy = y + hgt / 2, [hx, hy] = centre(home);
      const d = Math.hypot(cx - hx, cy - hy);
      ghost?.style.setProperty('--near', Math.max(0, 1 - d / PULL_PX).toFixed(2));
      if (d >= PULL_PX) return { x, y };
      const k = d < LOCK_PX ? 1 : Math.pow(1 - d / PULL_PX, 2) * 0.6;
      return { x: x + (hx - cx) * k, y: y + (hy - cy) * k };
    },
    near(rect) {
      if (!home || !home.width) return false;
      const hot = distTo(rect) < SNAP_HOME_PX;
      ghost?.classList.toggle('hot', hot);
      return hot;
    },
    hide() { ghost?.classList.remove('show', 'hot'); ghost?.remove(); home = null; },
  };
}
/** Glide a control from where it was let go into its dock, with a little overshoot, then a soft click. */
export function flyHome(el, goHome) {
  const a = el.getBoundingClientRect();
  goHome();
  const b = el.getBoundingClientRect();
  const dx = a.left - b.left, dy = a.top - b.top;
  const click = () => {
    const ring = h('div', { class: 'dock-click', 'aria-hidden': 'true', style: { left: b.left + 'px', top: b.top + 'px', width: b.width + 'px', height: b.height + 'px' } });
    document.body.append(ring);
    setTimeout(() => ring.remove(), 600);
    try { navigator.vibrate?.(8); } catch {}
    import('./sound.js').then(m => m.tick?.()).catch(() => {});
  };
  if (Math.hypot(dx, dy) < 1 || matchMedia('(prefers-reduced-motion: reduce)').matches) { click(); return; }
  el.style.transition = 'none';
  el.style.translate = `${dx}px ${dy}px`;
  void el.offsetWidth;
  el.style.transition = 'translate 0.42s cubic-bezier(.34, 1.56, .64, 1)';
  el.style.translate = '0px 0px';
  setTimeout(() => { el.style.translate = ''; el.style.transition = ''; click(); }, 380);
}


// ---------- One-line card titles ----------
// A card's title sits on one comfortable line. When it's longer than the card is wide, the words that don't
// fit continue on the small italic line underneath (ahead of any notes), and that line ends in "…".
// The full title is always in the card's tooltip and its details. Display only: nothing saved changes.
function unfit(t) {
  const snip = t.parentElement?.querySelector(':scope > .card-snippet');
  if (snip?.dataset.fitAdded) snip.remove();
  else if (snip && snip.dataset.orig != null) { snip.textContent = snip.dataset.orig; delete snip.dataset.orig; }
}
export function fitTitles(root = document) {
  root.querySelectorAll('[data-fit]').forEach(t => {
    if (t.isContentEditable || !t.isConnected) return;
    const full = t.dataset.fit;
    unfit(t);
    t.textContent = full;
    if (!t.clientWidth || t.scrollWidth <= t.clientWidth + 1) return;
    const parts = full.split(/\s+/);
    let lo = 1, hi = parts.length - 1, best = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      t.textContent = parts.slice(0, mid).join(' ');
      if (t.scrollWidth <= t.clientWidth + 1) { best = mid; lo = mid + 1; } else hi = mid - 1;
    }
    if (!best) { t.textContent = full; return; } // one long word: the line's own "…" will do
    t.textContent = parts.slice(0, best).join(' ');
    const rest = parts.slice(best).join(' ');
    let snip = t.parentElement.querySelector(':scope > .card-snippet');
    if (!snip) { snip = h('span', { class: 'card-snippet' }); snip.dataset.fitAdded = '1'; t.after(snip); }
    else snip.dataset.orig = snip.textContent;
    snip.textContent = snip.dataset.orig ? `${rest} · ${snip.dataset.orig}` : rest;
  });
}

const ORBIT = 'M11 0A11 3.4 0 1 1-11 0A11 3.4 0 1 1 11 0';
const orbitCard = (layer, begin) => `<g class="uni-card ${layer}">
      <rect x="-2.3" y="-1.65" width="4.6" height="3.3" rx=".75" fill="${layer === 'front' ? '#ffffff' : '#dfe5ff'}"/>
      <path d="M-1.35-.45h2.4M-1.35.55h1.5" stroke="#6f7fd6" stroke-width=".45" stroke-linecap="round"/>
      <animateMotion dur="14s" begin="${begin}" repeatCount="indefinite" path="${ORBIT}"/>
      <animate attributeName="opacity" dur="14s" begin="${begin}" repeatCount="indefinite" calcMode="discrete" keyTimes="0;.5" values="${layer === 'front' ? '1;0' : '0;1'}"/>
    </g>`;
/** The Universal Board's mark (the little planet), shared by its button and anywhere the board is named. */
export const UNIVERSE_SVG = `<svg class="uni-mark" viewBox="0 0 24 24" aria-hidden="true">
  <defs>
    <radialGradient id="uniPlanet" cx="38%" cy="32%" r="75%"><stop offset="0" stop-color="#ffffff"/><stop offset=".45" stop-color="#d9e0ff"/><stop offset="1" stop-color="#7f8fe6"/></radialGradient>
    <clipPath id="uniBall"><circle cx="12" cy="12" r="5.4"/></clipPath>
  </defs>
  <g class="uni-stars" fill="#fff">
    <circle class="uni-tw t1" cx="4.6" cy="4.4" r=".42"/>
    <circle class="uni-tw t2" cx="19.6" cy="18.8" r=".36"/>
    <circle class="uni-tw t3" cx="19.2" cy="3.9" r=".3"/>
    <circle class="uni-tw t4" cx="3.4" cy="18.4" r=".28"/>
    <circle cx="12.6" cy="2.2" r=".2" opacity=".5"/>
    <circle cx="21.4" cy="11.4" r=".18" opacity=".45"/>
  </g>
  <g transform="translate(12 12) rotate(-14)">
    <path class="uni-ring back" d="M-11 0A11 3.4 0 0 1 11 0" fill="none" stroke="#c9d3ff" stroke-width=".8" stroke-dasharray="1.4 1.3" stroke-linecap="round" opacity=".6"/>
    ${orbitCard('back', '0s')}${orbitCard('back', '-7s')}
  </g>
  <circle cx="12" cy="12" r="5.4" fill="url(#uniPlanet)"/>
  <g clip-path="url(#uniBall)" fill="none" stroke="#7d8de0" stroke-width=".7" opacity=".45">
    <path d="M6.2 10.6c3.4 1.1 7.7.9 11.7-.6"/><path d="M6.6 13.9c3.1.8 6.9.5 10.5-.9"/>
  </g>
  <g transform="translate(12 12) rotate(-14)">
    <path class="uni-ring front" d="M11 0A11 3.4 0 0 1-11 0" fill="none" stroke="#fff" stroke-width=".8" stroke-dasharray="1.4 1.3" stroke-linecap="round" opacity=".85"/>
    ${orbitCard('front', '0s')}${orbitCard('front', '-7s')}
  </g>
</svg>`;
export function uniMark(cls = '') { const s = document.createElement('span'); s.className = `uni-mark-wrap ${cls}`; s.innerHTML = UNIVERSE_SVG; return s; }

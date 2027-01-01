// Report a bug: pick the part, say what happened, add a screenshot, check the email, open it as a draft.
// Sedi writes the email; the person sends it from their own mail app. Nothing is sent or kept by Sedi.
//
// The support address is NOT in this repo. It is loaded at run time from support-contact.json, which the
// deploy writes from a secret (see docs/support-email.md). Without that file, the form still works and
// shows a placeholder instead of an address.
import { h, icon, modal, toast } from './util.js';

const AREAS = [
  ['taskly', 'Taskly', 'checklist'], ['boardly', 'Boardly', 'board'], ['timely', 'Timely', 'calendar'], ['brainly', 'Brainly', 'brain'],
  ['home', 'Home', 'home'], ['atom', 'Atom and voice', 'mic'], ['help', 'Help', 'help'], ['data', 'Saving and data', 'download'],
  ['look', 'How it looks', 'palette'], ['other', 'Something else', 'more'],
];
const OFTEN = [['every', 'Every time'], ['some', 'Sometimes'], ['once', 'Once']];
export const PLACEHOLDER = '[email will be added shortly]';
const EMAIL_RE = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z]{2,}$/i;

let contact; // cached promise of the address, or ''
/** The support address from support-contact.json, or '' when there isn't one. Only a plain address is accepted. */
export function supportEmail() {
  contact ??= fetch(new URL('../support-contact.json', import.meta.url), { cache: 'no-store' })
    .then(r => (r.ok ? r.json() : {}))
    .then(j => (typeof j?.email === 'string' && EMAIL_RE.test(j.email.trim()) ? j.email.trim() : ''))
    .catch(() => '');
  return contact;
}

async function sediVersion() {
  try {
    const keys = await caches.keys();
    const v = keys.map(k => k.match(/-v(\d+\.\d+\.\d+)$/)?.[1]).filter(Boolean).sort().pop();
    return v ? `Sedi ${v}` : 'Sedi (web)';
  } catch { return 'Sedi (web)'; }
}
function browserName() {
  const ua = navigator.userAgent;
  const b = /Edg\/(\d+)/.exec(ua) ? `Edge ${RegExp.$1}` : /Firefox\/(\d+)/.exec(ua) ? `Firefox ${RegExp.$1}`
    : /Chrome\/(\d+)/.exec(ua) ? `Chrome ${RegExp.$1}` : /Version\/(\d+).*Safari/.exec(ua) ? `Safari ${RegExp.$1}` : 'a browser';
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'unknown system';
  return `${b} on ${os}`;
}

/** The email, exactly as it will open. Kept to what the person wrote, plus version and browser. */
export function writeUp(r, version, browser) {
  const area = AREAS.find(a => a[0] === r.area)?.[1] || 'Something else';
  const gist = r.happened.trim().split(/\s+/).slice(0, 8).join(' ');
  const subject = `Sedi bug: ${area}${gist ? `, ${gist}${r.happened.trim().split(/\s+/).length > 8 ? '…' : ''}` : ''}`;
  const lines = [
    `Part of Sedi: ${area}`,
    `How often: ${OFTEN.find(o => o[0] === r.often)?.[1] || 'Every time'}`,
    '',
    'What happened:',
    r.happened.trim(),
  ];
  if (r.expected.trim()) lines.push('', 'What I expected:', r.expected.trim());
  lines.push('', r.shot ? 'Screenshot: pasted below.' : 'Screenshot: none.', '', `${version} · ${browser}`, '',
    'Nothing else from Sedi is included: not my cards, notes, or anything else I’ve typed.');
  return { subject, body: lines.join('\n') };
}

export async function openBugReport(preset = {}, mount = null) {
  const r = { area: preset.area || null, often: 'every', happened: preset.happened || '', expected: '', shot: null };
  const [email, version] = await Promise.all([supportEmail(), sediVersion()]);
  const browser = browserName();
  const box = h('div', { class: 'br' });
  let m;

  const step = (n, title, ...kids) => h('section', { class: 'br-step' }, h('h4', {}, h('span', { class: 'br-n' }, String(n)), title), ...kids);
  const areaGrid = h('div', { class: 'br-areas', role: 'radiogroup', 'aria-label': 'What isn’t working?' });
  const paintAreas = () => areaGrid.replaceChildren(...AREAS.map(([id, label, ic]) => h('button', {
    class: `br-area${r.area === id ? ' on' : ''}`, type: 'button', role: 'radio', 'aria-checked': String(r.area === id),
    onclick: () => { r.area = id; paintAreas(); paint(); },
  }, icon(ic), h('span', {}, label))));
  const happened = h('textarea', { class: 'br-text', rows: 3, maxlength: 2000, placeholder: 'Like: I dragged a task onto Friday and it went back', 'aria-label': 'What happened', oninput: e => { r.happened = e.target.value; paint(); } });
  happened.value = r.happened;
  const expected = h('input', { class: 'br-input', type: 'text', maxlength: 500, placeholder: 'What did you expect? (optional)', 'aria-label': 'What did you expect', oninput: e => { r.expected = e.target.value; paint(); } });
  const often = h('div', { class: 'br-often', role: 'radiogroup', 'aria-label': 'How often?' });
  const paintOften = () => often.replaceChildren(...OFTEN.map(([id, label]) => h('button', {
    type: 'button', class: r.often === id ? 'on' : '', role: 'radio', 'aria-checked': String(r.often === id),
    onclick: () => { r.often = id; paintOften(); paint(); },
  }, label)));

  // Screenshot: chosen or pasted. A mail link can't carry a picture, so Sedi copies it for pasting into the email.
  const file = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: e => setShot(e.target.files?.[0]) });
  const shotRow = h('div', { class: 'br-shot' });
  const setShot = f => {
    if (r.shot?.url) URL.revokeObjectURL(r.shot.url);
    r.shot = f && /^image\//.test(f.type) ? { blob: f, url: URL.createObjectURL(f), name: f.name || 'Pasted picture' } : null;
    file.value = '';
    paintShot(); paint();
  };
  const paintShot = () => shotRow.replaceChildren(...(r.shot
    ? [h('img', { src: r.shot.url, alt: '' }), h('span', { class: 'br-shot-name' }, r.shot.name),
      h('button', { class: 'chip ghost sm', type: 'button', onclick: () => setShot(null) }, 'Remove')]
    : [h('button', { class: 'chip sm', type: 'button', onclick: () => file.click() }, icon('upload'), 'Choose a screenshot…'),
      h('small', {}, navigator.platform?.startsWith('Mac') ? 'Take one with ⇧⌘4, or paste one here with ⌘V.' : 'Take one, then choose it, or paste it here.')]));
  const onPaste = e => {
    const item = [...(e.clipboardData?.items || [])].find(i => i.type.startsWith('image/'));
    if (item) { e.preventDefault(); setShot(item.getAsFile()); }
  };

  const preview = h('div', { class: 'br-preview', 'aria-label': 'Email preview' });
  const send = h('button', { class: 'btn primary br-send', type: 'button', onclick: () => openDraft() }, icon('send'), 'Open email draft');
  const copy = h('button', { class: 'chip ghost sm', type: 'button', onclick: () => copyAll() }, icon('copy'), 'Copy the email instead');
  const note = h('p', { class: 'br-note' });
  const ready = () => !!r.area && r.happened.trim().length >= 3;

  function paint() {
    const { subject, body } = writeUp(r, version, browser);
    preview.replaceChildren(
      h('div', { class: 'br-row' }, h('b', {}, 'To'), h('span', { class: email ? '' : 'br-ph' }, email || PLACEHOLDER)),
      h('div', { class: 'br-row' }, h('b', {}, 'Subject'), h('span', {}, subject)),
      h('pre', { class: 'br-body' }, body));
    send.disabled = !ready() || !email;
    copy.disabled = !ready();
    note.textContent = !ready() ? 'Pick what isn’t working and say what happened to continue.'
      : !email ? 'The support address isn’t set up in this copy of Sedi yet. Copy the email for now.'
      : r.shot ? 'Opens in your mail app with the picture copied: paste it into the email. Nothing is sent until you press Send, and Sedi keeps no copy.'
      : 'Opens in your mail app. Nothing is sent until you press Send, and Sedi keeps no copy.';
  }

  async function copyPicture() {
    if (!r.shot || !navigator.clipboard?.write || typeof ClipboardItem === 'undefined') return false;
    try {
      let blob = r.shot.blob;
      if (blob.type !== 'image/png') { // the clipboard takes PNG everywhere
        const bmp = await createImageBitmap(blob);
        const c = Object.assign(document.createElement('canvas'), { width: bmp.width, height: bmp.height });
        c.getContext('2d').drawImage(bmp, 0, 0);
        blob = await new Promise(res => c.toBlob(res, 'image/png'));
      }
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      return true;
    } catch { return false; }
  }
  async function openDraft() {
    if (!ready() || !email) return;
    const { subject, body } = writeUp(r, version, browser);
    const copied = await copyPicture();
    location.href = `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    done(copied);
  }
  async function copyAll() {
    if (!ready()) return;
    const { subject, body } = writeUp(r, version, browser);
    try { await navigator.clipboard.writeText(`${email ? `To: ${email}\n` : ''}Subject: ${subject}\n\n${body}`); toast('Copied the email. Paste it into a new message.'); }
    catch { toast('Couldn’t copy. Select the email preview and copy it by hand.'); }
  }
  function done(copied) {
    if (r.shot?.url) URL.revokeObjectURL(r.shot.url);
    box.replaceChildren(h('div', { class: 'br-done' },
      h('div', { class: 'br-done-ic' }, icon('check')),
      h('h3', {}, 'Your email draft is open'),
      h('p', {}, copied ? 'Your screenshot is copied: paste it into the email. Then look it over and press Send when you’re ready.' : 'Look it over in your mail app and press Send when you’re ready.'),
      h('p', { class: 'muted' }, 'Sedi has cleared the form and kept nothing. No mail app opened? Use Copy the email next time.'),
      h('button', { class: 'btn', type: 'button', onclick: () => m.close() }, mount ? 'Back to Sedi Help' : 'Close')));
  }

  paintAreas(); paintOften(); paintShot();
  box.append(
    h('p', { class: 'br-lede' }, 'Tell us what went wrong. Sedi writes it up as a short email, and you send it from your own mail app.'),
    step(1, 'What isn’t working?', areaGrid),
    step(2, 'What happened?', happened, expected, h('div', { class: 'br-often-row' }, h('span', {}, 'How often?'), often)),
    step(3, 'Add a screenshot (optional)', shotRow, file),
    step(4, 'Check your email', preview),
    h('div', { class: 'br-actions' }, send, copy), note);
  paint();
  box.addEventListener('paste', onPaste);
  const cleanup = () => { if (r.shot?.url) URL.revokeObjectURL(r.shot.url); };
  m = mount ? mount(box, cleanup) : modal({ title: 'Report a bug', body: box, className: 'br-modal', onClose: cleanup });
  setTimeout(() => (r.area ? happened : areaGrid.querySelector('button'))?.focus(), 60);
}

/** Where the support page lives, next to the app. */
export const SUPPORT_URL = new URL('../support/', import.meta.url).href;

// Report a bug opens as a page inside Sedi Help, over the Help panel, with a way back. It lives outside Help's own
// shadow root so it uses Sedi's styles, and it sits exactly over the panel.
function helpPage(root) {
  return (box, cleanup) => {
    const panel = root.querySelector('[data-navoro-panel]');
    const page = h('div', { class: 'help-page', role: 'dialog', 'aria-label': 'Report a bug' });
    const place = () => {
      const r = panel?.getBoundingClientRect();
      if (!r || !r.width) return close();
      Object.assign(page.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    };
    const close = () => { cleanup(); page.remove(); removeEventListener('resize', place); clearInterval(watch); root.querySelector('[data-navoro-panel] .form input')?.focus(); };
    page.append(
      h('div', { class: 'hp-top' },
        h('button', { class: 'hp-back', type: 'button', onclick: close }, icon('chevL'), h('span', {}, 'Sedi Help')),
        h('strong', { class: 'hp-title' }, 'Report a bug')),
      h('div', { class: 'hp-body' }, box));
    document.body.append(page);
    place();
    addEventListener('resize', place);
    // Help can be moved or closed while the page is up: follow it, or go away with it.
    const watch = setInterval(() => { if (!document.body.contains(page)) return clearInterval(watch); if (panel.hidden) close(); else place(); }, 300);
    page.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } });
    setTimeout(() => page.querySelector('.br-area')?.focus(), 60);
    return { close };
  };
}

// When Help hands a question to support, offer the bug report right there, like Temro's Help.
const REPORT_Q = /\b(report|found|send|tell|log|file)\b.*\b(bug|issue|problem|crash)|\bbug report\b|^\s*bugs?\s*$/i;
const BROKEN_Q = /\b(bugs?|buggy|crash\w*|broke\w*|glitch\w*|freez\w*|froze\w*|stuck|not working|(doesn|didn|won)'?t (work|load|open|save)|stopped working|gone|lost|missing|error\w*|wrong)\b/i;
function watchHandoff(root) {
  const patch = () => {
    const hand = root.querySelector('[data-navoro-panel] .body .handoff');
    if (!hand || hand.dataset.sedi) return;
    hand.dataset.sedi = '1';
    const q = root.querySelector('[data-navoro-panel] .body .q')?.textContent.replace(/^You asked:\s*/, '').trim() || '';
    const broken = REPORT_Q.test(q) || BROKEN_Q.test(q);
    const answer = root.querySelector('[data-navoro-panel] .body .answer');
    if (answer) answer.textContent = broken
      ? 'Sounds like something isn’t working. Report it here: Sedi writes it up as a short email, and you send it from your own mail app.'
      : 'Help can only show you how to do things in Sedi. For anything else, the support page has common fixes and how to reach us.';
    const btn = Object.assign(document.createElement('button'), { type: 'button', className: `sedi-bugbtn${broken ? '' : ' quiet'}`, textContent: broken ? 'Start a bug report' : 'Report a bug instead' });
    btn.addEventListener('click', () => openBugReport({ happened: REPORT_Q.test(q) ? '' : q }, helpPage(root)));
    hand.querySelector('p')?.after(btn);
    const p = hand.querySelector('p');
    if (p) p.textContent = broken ? 'Or see common fixes:' : 'Support can take it from here:';
    if (broken) hand.insertBefore(btn, p);
    const link = hand.querySelector('a');
    if (link) link.lastChild?.nodeType === 3 ? (link.lastChild.textContent = link.lastChild.textContent.replace('Contact support', 'Open the support page')) : null;
  };
  const body = root.querySelector('[data-navoro-panel] .body');
  if (body) new MutationObserver(patch).observe(body, { childList: true, subtree: true });
}

/** Adds "Report a bug · Support page" under the question box in Sedi Help, like Temro's Help. */
export function addHelpFooter() {
  const tryAdd = () => {
    const root = document.querySelector('navoro-root')?.shadowRoot;
    const form = root?.querySelector('[data-navoro-panel] .form');
    if (!form || root.querySelector('.sedi-helpfoot')) return !!form;
    const css = document.createElement('style');
    css.textContent = `.sedi-bugbtn{all:unset;box-sizing:border-box;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;height:34px;padding:0 14px;border-radius:999px;font-size:13px;font-weight:600;background:#1F2328;color:#fff;margin:2px 0 4px}
.sedi-bugbtn.quiet{background:#fff;color:#1F2328;border:1px solid var(--line2,#e5e7eb)}
.sedi-bugbtn:focus-visible{outline:2px solid #7FB8E6;outline-offset:2px}
.sedi-helpfoot{display:flex;justify-content:center;align-items:center;gap:6px;padding:0 12px 11px;background:#fff;font-size:12.5px;color:var(--subtle,#8a9099)}
.sedi-helpfoot button,.sedi-helpfoot a{all:unset;cursor:pointer;color:#3f7fb8;font-weight:550;padding:2px 4px;border-radius:6px}
.sedi-helpfoot button:hover,.sedi-helpfoot a:hover{text-decoration:underline}
.sedi-helpfoot button:focus-visible,.sedi-helpfoot a:focus-visible{outline:2px solid #7FB8E6;outline-offset:1px}`;
    const foot = document.createElement('div');
    foot.className = 'sedi-helpfoot';
    const report = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Report a bug' });
    report.setAttribute('data-navoro-id', 'help.report');
    report.addEventListener('click', () => openBugReport({}, helpPage(root)));
    const support = Object.assign(document.createElement('a'), { href: SUPPORT_URL, target: '_blank', rel: 'noopener noreferrer', textContent: 'Support page' });
    support.setAttribute('data-navoro-id', 'help.support');
    foot.append(report, Object.assign(document.createElement('span'), { textContent: '·' }), support);
    root.append(css);
    form.after(foot);
    watchHandoff(root);
    return true;
  };
  if (tryAdd()) return;
  const mo = new MutationObserver(() => { if (tryAdd()) mo.disconnect(); });
  mo.observe(document.body, { childList: true });
  // The panel is built inside Navoro's shadow root, which the observer above can't see into: check again when Help opens.
  document.addEventListener('click', e => { if (e.target.closest?.('[data-navoro-trigger]')) setTimeout(tryAdd, 60); }, true);
}

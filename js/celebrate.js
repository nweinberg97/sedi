// Sedi — the small moment when you finish something: the check pops, a few sparks fly, and the
// usual "done" chime plays. Used by Taskly ticks, project tasks, goal steps and reminders.

import { checkSound } from './sound.js';

const COLORS = ['#4fae7c', '#5b8def', '#c29a5b', '#9a88c4', '#e58aa5', '#56b6c2'];

/** A short burst of sparks from the centre of `el`. `big` for finishing a whole list. */
export function burst(el, { big = false } = {}) {
  if (!el?.getBoundingClientRect || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const r = el.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const n = big ? 32 : 22, spread = big ? 110 : 72;
  // A soft ring goes out first, so the moment reads even out of the corner of your eye.
  const ring = document.createElement('span');
  ring.className = 'spark spark-ring';
  Object.assign(ring.style, { left: `${cx - 14}px`, top: `${cy - 14}px` });
  document.body.append(ring);
  ring.animate([{ transform: 'scale(.6)', opacity: .9 }, { transform: `scale(${big ? 4 : 3})`, opacity: 0 }], { duration: 700, easing: 'cubic-bezier(.2,.7,.3,1)' }).onfinish = () => ring.remove();
  for (let i = 0; i < n; i++) {
    const p = document.createElement('span');
    p.className = 'spark';
    const angle = (Math.PI * 2 * i) / n + Math.random() * 0.5;
    const dist = spread * (0.55 + Math.random() * 0.6);
    const size = 6 + Math.random() * 5;
    Object.assign(p.style, {
      left: `${cx - size / 2}px`, top: `${cy - size / 2}px`, width: `${size}px`, height: `${size * (Math.random() > 0.5 ? 1 : 0.45)}px`,
      background: COLORS[i % COLORS.length], borderRadius: Math.random() > 0.5 ? '50%' : '2px',
    });
    document.body.append(p);
    const dx = Math.cos(angle) * dist, dy = Math.sin(angle) * dist;
    p.animate([
      { transform: 'translate(0,0) scale(1) rotate(0deg)', opacity: 1 },
      { transform: `translate(${dx}px, ${dy + 18}px) scale(0.6) rotate(${Math.random() * 360}deg)`, opacity: 0 },
    ], { duration: 850 + Math.random() * 350, easing: 'cubic-bezier(.15,.7,.3,1)' }).onfinish = () => p.remove();
  }
}

/** Pop the checkbox, burst, and chime (twice, a beat apart, when a whole list is done). */
export function celebrate(checkEl, { big = false } = {}) {
  if (checkEl) {
    checkEl.classList.remove('pop');
    void checkEl.offsetWidth;
    checkEl.classList.add('pop');
  }
  burst(checkEl, { big });
  cheerLine(checkEl, big ? 'All done!' : 'Nice!');
  checkEl?.closest?.('.task-card, .card, .tile, li')?.animate?.([
    { boxShadow: '0 0 0 0 rgba(79,174,124,0)', backgroundColor: '' },
    { boxShadow: '0 0 0 4px rgba(79,174,124,.28)', backgroundColor: 'rgba(79,174,124,.10)', offset: .3 },
    { boxShadow: '0 0 0 0 rgba(79,174,124,0)', backgroundColor: '' },
  ], { duration: 1800, easing: 'ease-out' });
  checkSound();
  if (big) setTimeout(checkSound, 180);
}

/** A small word that floats up from the check and fades: the cheer you can read. Shown even with reduced motion (it only fades). */
function cheerLine(el, text) {
  if (!el?.getBoundingClientRect) return;
  const r = el.getBoundingClientRect();
  const t = document.createElement('span');
  t.className = 'spark cheer-line';
  t.textContent = text;
  Object.assign(t.style, { left: `${r.left + r.width / 2}px`, top: `${r.top - 6}px` });
  document.body.append(t);
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  t.animate(still
    ? [{ opacity: 0 }, { opacity: 1, offset: .08 }, { opacity: 1, offset: .85 }, { opacity: 0 }]
    : [{ transform: 'translate(-50%, 4px) scale(.8)', opacity: 0 }, { transform: 'translate(-50%, -14px) scale(1)', opacity: 1, offset: .12 }, { transform: 'translate(-50%, -20px)', opacity: 1, offset: .85 }, { transform: 'translate(-50%, -30px)', opacity: 0 }],
    { duration: 2600, easing: 'ease-out', fill: 'forwards' }).onfinish = () => t.remove();
}

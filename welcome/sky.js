// The name section's sky: faint stars that breathe in and out, and two vast, slow orbits drawn across the sky,
// so the deepening blue reads as sky and space, the home of the atom. Only runs while in view.
(() => {
  const sec = document.getElementById('name'); if (!sec) return;
  const c = document.createElement('canvas'); c.id = 'sky-night'; sec.prepend(c);
  const g = c.getContext('2d'), still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let W = 0, H = 0, stars = [], on = false, t = 0, last = 0;
  const size = () => { const r = devicePixelRatio || 1, b = c.getBoundingClientRect(); W = b.width; H = b.height; c.width = W * r; c.height = H * r; g.setTransform(r, 0, 0, r, 0, 0);
    stars = Array.from({ length: Math.round(W * H / 9000) }, () => ({ x: Math.random() * W, y: H * (.3 + Math.random() * .5), r: .4 + Math.random() * 1.1, p: Math.random() * 6.28, s: .3 + Math.random() * .7 })); };
  const fade = y => { const f = (y / H - .3) / .2, h = (.8 - y / H) / .12; return Math.max(0, Math.min(1, f, h)); };
  function frame(now) {
    const dt = Math.min(.05, (now - last) / 1000 || 0); last = now;
    if (on) { if (!still) t += dt;
      g.clearRect(0, 0, W, H);
      for (const s of stars) { const a = fade(s.y) * (.35 + .45 * (.5 + .5 * Math.sin(t * s.s + s.p))); g.fillStyle = `rgba(235,246,255,${a})`; g.beginPath(); g.arc(s.x, s.y, s.r, 0, 6.2832); g.fill(); }
      // two great orbits, like the atom's, turning very slowly across the sky
      const cx = W / 2, cy = H * .52;
      [[W * .46, H * .085, -16, .9], [W * .2, H * .2, -16 + 74, .9]].forEach(([a, b, rot, sp], i) => {
        g.save(); g.translate(cx, cy); g.rotate((rot + Math.sin(t * .05 + i) * 3) * Math.PI / 180);
        g.strokeStyle = 'rgba(210,236,255,.16)'; g.lineWidth = 1.2; g.beginPath(); g.ellipse(0, 0, a, b, 0, 0, 6.2832); g.stroke();
        const e = t * .12 * sp + i * 2.4; const ex = a * Math.cos(e), ey = b * Math.sin(e);
        const gl = g.createRadialGradient(ex, ey, 0, ex, ey, 14); gl.addColorStop(0, 'rgba(240,250,255,.9)'); gl.addColorStop(1, 'rgba(240,250,255,0)');
        g.fillStyle = gl; g.beginPath(); g.arc(ex, ey, 14, 0, 6.2832); g.fill(); g.restore(); });
    }
    requestAnimationFrame(frame);
  }
  size(); addEventListener('resize', size);
  new IntersectionObserver(es => { on = es[0].isIntersecting; }).observe(sec);
  requestAnimationFrame(frame);
})();

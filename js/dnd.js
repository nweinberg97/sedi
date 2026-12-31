// Sedi — one pointer-based drag engine for every surface.
// Draggables: [data-drag="<kind>"][data-id]. Drop zones: [data-drop="<zone>"][data-accept="kind kind"].
// List zones add [data-list] (index computed from children), canvas zones add [data-canvas].

const handlers = new Map();   // zone -> { drop(info), accepts?(info) }
const startHooks = new Set();
const endHooks = new Set();
const moveHooks = new Set();
let drag = null;
let suppressClick = false;

export function registerDrop(zone, spec) { handlers.set(zone, typeof spec === 'function' ? { drop: spec } : spec); }
export function onDragStart(fn) { startHooks.add(fn); }
export function onDragEnd(fn) { endHooks.add(fn); }
/** Runs once per frame while a drag moves, after the drop target is known (no work of your own per pointer event). */
export function onDragMove(fn) { moveHooks.add(fn); }
export const isDragging = () => !!drag?.active;
export const currentDrag = () => drag;

const TOUCH_HOLD_MS = 280; // press this long to pick a card up on a touch screen
const TOUCH_SLOP = 10;     // moving further first means you're scrolling
const IGNORE = 'button, input, textarea, select, a[href], [contenteditable="true"], [contenteditable="plaintext-only"], .no-drag, .resize-handle';

export function initDnd(navigate) {
  document.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    const el = e.target.closest('[data-drag]');
    // A card's own small buttons (hover tools, delete, details) don't block a drag: press one and move, and
    // you're moving the card, not clicking the button. Only a press-and-release in place clicks it.
    if (!el || (e.target.closest(IGNORE) && !e.target.closest('.card-tool, .card-del, .card-info, .card-more, .review-timer'))) return;
    const r = el.getBoundingClientRect();
    clearTimeout(drag?.holdTimer);
    drag = {
      el, kind: el.dataset.drag, id: el.dataset.id,
      sx: e.clientX, sy: e.clientY, x: e.clientX, y: e.clientY,
      gx: e.clientX - r.left, gy: e.clientY - r.top,
      w: r.width, h: r.height, active: false, zone: null, pointerId: e.pointerId,
      touch: e.pointerType === 'touch' || e.pointerType === 'pen',
    };
    // Touch: a swipe scrolls as usual; press and hold for a moment to pick the card up.
    if (drag.touch) {
      const mine = drag;
      mine.holdTimer = setTimeout(() => {
        if (drag !== mine || mine.active) return;
        try { navigator.vibrate?.(12); } catch {}
        // Touch pointers stick to the card you pressed. Switching tools mid-drag removes that card,
        // so hand the pointer to the page itself, which is always there.
        try { document.documentElement.setPointerCapture(mine.pointerId); } catch {}
        begin();
        moveGhost();
        mine.ghost?.classList.add('lifted');
      }, TOUCH_HOLD_MS);
    }
  });

  document.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    drag.x = e.clientX; drag.y = e.clientY;
    if (!drag.active) {
      const moved = Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy);
      if (drag.touch) {
        // Moved before the hold finished: it's a scroll, so let the browser have it.
        if (moved > TOUCH_SLOP) { clearTimeout(drag.holdTimer); drag = null; }
        return;
      }
      if (moved < 5) return;
      begin();
      moveGhost(); // under the pointer from the very first frame
    }
    e.preventDefault();
    // A trackpad sends far more moves than the screen can show. Do the work once per frame, with the newest
    // position: one layout per frame instead of several per move is what keeps a drag smooth.
    if (!drag.raf) drag.raf = requestAnimationFrame(frame);
  }, { passive: false });
  function frame() {
    if (!drag) return;
    drag.raf = 0;
    if (!drag.active) return;
    moveGhost();
    hitTest();
    autoScroll();
    moveHooks.forEach(fn => fn(drag));
  }

  // A finger's touch events stay with the element it first touched. When a drag switches tools,
  // that element would be cleared away with the old view and the drag would stop, so park it
  // off-screen until the finger lifts.
  let keeper = null;
  function keepTouchSource() {
    if (!drag?.touch || !drag.el?.isConnected) return;
    keeper ??= Object.assign(document.createElement('div'), { className: 'drag-keeper', ariaHidden: 'true' });
    if (!keeper.isConnected) document.body.append(keeper);
    keeper.append(drag.el);
  }
  onDragEnd(() => { if (keeper) keeper.replaceChildren(); });

  // While a touch drag is live, stop the page from scrolling underneath it.
  document.addEventListener('touchmove', e => { if (drag?.touch && drag.active && e.cancelable) e.preventDefault(); }, { passive: false });
  document.addEventListener('contextmenu', e => { if (drag?.touch) e.preventDefault(); });

  const finish = e => {
    if (!drag || (e.pointerId != null && e.pointerId !== drag.pointerId)) return;
    clearTimeout(drag.holdTimer);
    if (drag.active) { end(e.type === 'pointercancel'); suppressClick = true; setTimeout(() => (suppressClick = false), 0); }
    drag = null;
  };
  document.addEventListener('pointerup', finish);
  document.addEventListener('pointercancel', finish);
  document.addEventListener('click', e => { if (suppressClick) { e.stopPropagation(); e.preventDefault(); suppressClick = false; } }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && drag?.active) { end(true); drag = null; } });

  function begin() {
    // The view may have redrawn between the press and the first move (a queued update lands when a note
    // loses focus, for one). Then the card pressed is gone from the page: pick up its fresh copy instead,
    // so the drag starts from what's on screen rather than from an empty, detached element.
    if (!drag.el.isConnected) {
      const fresh = document.querySelector(`[data-drag="${CSS.escape(drag.kind)}"][data-id="${CSS.escape(drag.id || '')}"]`);
      if (fresh) drag.el = fresh;
    }
    drag.active = true;
    // Keep edge-scrolling while the pointer rests near an edge, not only while it moves.
    drag.scrollTimer = setInterval(() => { if (drag?.active) { autoScroll(); hitTest(); } }, 40);
    getSelection()?.removeAllRanges();
    startHooks.forEach(fn => fn(drag));
    // Measure again: start hooks may reshape the source (e.g. a note collapsing).
    const r = drag.el.getBoundingClientRect();
    drag.w = r.width; drag.h = r.height;
    drag.gx = Math.min(drag.gx, r.width - 8); drag.gy = Math.min(drag.gy, r.height - 8);
    const ghost = drag.el.cloneNode(true);
    ghost.classList.add('drag-ghost');
    ghost.removeAttribute('data-drag');
    ghost.querySelectorAll('[data-drag],[data-drop]').forEach(n => { n.removeAttribute('data-drag'); n.removeAttribute('data-drop'); });
    Object.assign(ghost.style, { width: r.width + 'px', height: r.height + 'px', left: '0', top: '0', position: 'fixed', margin: '0', transformOrigin: `${drag.gx}px ${drag.gy}px` });
    document.body.append(ghost);
    drag.ghost = ghost;
    drag.el.classList.add('drag-source');
    document.body.classList.add('is-dragging');
    drag.placeholder = Object.assign(document.createElement('div'), { className: 'drop-line' });
    // Whole columns move as a column: the original steps out, a column-sized empty slot takes its place, and
    // the other columns glide aside as the slot moves. Much calmer than a thin line and a jumping layout.
    if (/^(ctcol|goalcol|col)$/.test(drag.kind) || drag.el.matches('.ct, .goal-ct, .taskly-col')) {
      drag.slot = true;
      drag.placeholder.className = 'col-slot';
      drag.placeholder.style.width = r.width + 'px';
      drag.placeholder.style.height = r.height + 'px';
      drag.el.parentElement.insertBefore(drag.placeholder, drag.el);
      drag.el.classList.add('col-hidden');
    }
  }
  // Slide the neighbours from where they were to where they are now (FLIP), using `translate` so it works even
  // where a column's `transform` is pinned.
  function glide(host, mutate) {
    const kids = [...host.children].filter(n => n !== drag.placeholder && !n.classList.contains('col-hidden'));
    const before = new Map(kids.map(n => [n, n.getBoundingClientRect().left]));
    mutate();
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    for (const n of kids) {
      const dx = before.get(n) - n.getBoundingClientRect().left;
      if (Math.abs(dx) > 1 && n.animate) n.animate([{ translate: `${dx}px 0` }, { translate: '0 0' }], { duration: 200, easing: 'cubic-bezier(.2,.8,.2,1)' });
    }
  }

  function moveGhost() {
    // 'important' so no layout rule on the original (columns are pinned with transform: none) can pin the copy.
    // Position with the translate property, not inside transform: a drop target can then shrink the copy (CSS scale,
    // around the point you grabbed) and it stays under your pointer instead of sliding away from it.
    drag.ghost.style.setProperty('translate', `${drag.x - drag.gx}px ${drag.y - drag.gy}px`, 'important');
    drag.ghost.style.setProperty('transform', `rotate(${drag.ghost.classList.contains('ct') ? 1 : 1.5}deg)`, 'important');
  }

  function findZone(stack = document.elementsFromPoint(drag.x, drag.y)) {
    for (const node of stack) {
      if (node.classList?.contains('drag-ghost') || drag.ghost.contains(node)) continue;
      // Walk outwards: a zone can pass the drop to the zone around it (spec.hit returns false),
      // e.g. a folder only takes a folder in its middle, and its edges reorder the list instead.
      let z = node.closest?.('[data-drop]');
      while (z) {
        const accept = (z.dataset.accept || 'card').split(' ');
        const own = z === drag.el || drag.el.contains(z);
        const spec = handlers.get(z.dataset.drop);
        if (!own && accept.includes(drag.kind) && (!spec?.hit || spec.hit({ kind: drag.kind, id: drag.id, x: drag.x, y: drag.y, rect: z.getBoundingClientRect(), data: z.dataset }) !== false)) return z;
        z = z.parentElement?.closest('[data-drop]');
      }
    }
    // A zone with data-drop-slack also catches a drop just outside its edge, when nothing else is there
    // (overshooting the edge of a board shouldn't throw the card back to where it started).
    for (const z of document.querySelectorAll('[data-drop-slack]')) {
      const s = +z.dataset.dropSlack || 0, r = z.getBoundingClientRect();
      if (z === drag.el || drag.el.contains(z) || !(z.dataset.accept || 'card').split(' ').includes(drag.kind)) continue;
      if (drag.x >= r.left - s && drag.x <= r.right + s && drag.y >= r.top - s && drag.y <= r.bottom + s) return z;
    }
    return null;
  }

  function hitTest() {
    const stack = document.elementsFromPoint(drag.x, drag.y); // asked once per frame, used three times below
    const z = findZone(stack);
    if (z !== drag.zone) {
      drag.zone?.classList.remove('drop-over', 'drop-deny');
      drag.zone = z;
      document.body.dataset.dropKind = z?.dataset.drop || ''; // lets the floating copy shrink over small targets like tabs
      clearTimeout(drag.springTimer);
      if (z) {
        const spec = handlers.get(z.dataset.drop);
        const ok = spec?.accepts ? spec.accepts(info(z)) !== false : true;
        z.classList.add(ok ? 'drop-over' : 'drop-deny');
        drag.denied = !ok;
      }
      if ((!z || !z.hasAttribute('data-list')) && !drag.slot) drag.placeholder.remove(); // a column's slot stays put until you're back over the row
      if (z?.dataset.list !== 'grid') clearGridMark();
    }
    // Spring-loaded navigation: hover a navigator pill while dragging to switch tools.
    const spring = stack.find(n => n.closest?.('[data-spring-route]'))?.closest('[data-spring-route]');
    if (spring !== drag.spring) {
      clearTimeout(drag.springTimer);
      drag.spring = spring;
      if (spring) drag.springTimer = setTimeout(() => { keepTouchSource(); navigate(spring.dataset.springRoute); }, 550);
    }
    // Spring-loaded buttons (Timely's ‹ › and Today): hold over one and it's pressed, so the view flips while you
    // keep dragging; keep holding and it flips again.
    const sc = stack.find(n => n.closest?.('[data-spring-click]'))?.closest('[data-spring-click]');
    if (sc !== drag.springBtn) {
      clearInterval(drag.springBtnTimer); clearTimeout(drag.springBtnTimer);
      drag.springBtn = sc;
      sc?.classList.add('spring-arming');
      if (sc) drag.springBtnTimer = setTimeout(function press() {
        if (!drag || drag.springBtn !== sc) return;
        keepTouchSource();
        const rect = sc.getBoundingClientRect(), label = sc.getAttribute('aria-label') || sc.textContent;
        sc.click();
        // The view redrew: find the same button again, so holding keeps flipping.
        const again = [...document.querySelectorAll('[data-spring-click]')].find(b => (b.getAttribute('aria-label') || b.textContent) === label && Math.abs(b.getBoundingClientRect().left - rect.left) < 40);
        drag.springBtn = again || null; drag.zone = null;
        if (again && !again.disabled) drag.springBtnTimer = setTimeout(press, 900);
      }, 650);
    }
    document.querySelectorAll('.spring-arming').forEach(b => { if (b !== drag.springBtn) b.classList.remove('spring-arming'); });
    if (z?.hasAttribute('data-list') && !drag.denied) placeLine(z);
  }

  function listIndex(z) {
    // data-list="x" marks a left-to-right list (e.g. Timely's planning lists); data-list="grid" a wrapping grid.
    const mode = z.dataset.list;
    const items = [...z.querySelectorAll('[data-drag]')].filter(n => n !== drag.el && n.parentElement && n.parentElement.closest('[data-drop]') === z && n.dataset.drag === drag.kind);
    let idx = items.length, before = null;
    for (let i = 0; i < items.length; i++) {
      const r = items[i].getBoundingClientRect();
      const hit = mode === 'x' ? drag.x < r.left + r.width / 2
        : mode === 'grid' ? drag.y < r.top || (drag.y <= r.bottom && drag.x < r.left + r.width / 2)
        : drag.y < r.top + r.height / 2;
      if (hit) { idx = i; before = items[i]; break; }
    }
    return { idx, before, items };
  }
  function placeLine(z) {
    if (z.dataset.list === 'grid') {
      // In a grid a line would take a cell and shuffle everything; mark the neighbour instead.
      const { before, items } = listIndex(z);
      const mark = before || items.at(-1);
      if (drag.gridMark !== mark || drag.gridAfter !== !before) { clearGridMark(); drag.gridMark = mark; drag.gridAfter = !before; mark?.classList.add(before ? 'drop-before' : 'drop-after'); }
      return;
    }
    drag.placeholder.classList.toggle('vertical', z.dataset.list === 'x');
    const { before, items } = listIndex(z);
    const host = before ? before.parentElement : (items.at(-1)?.parentElement || z.querySelector('[data-list-body]') || z);
    if (drag.slot) {
      // Only move (and animate) when the slot's spot actually changes.
      const ref = before || null;
      if (drag.placeholder.parentElement === host && drag.placeholder.nextElementSibling === ref) return;
      const last = items.at(-1);
      glide(host, () => { if (ref) host.insertBefore(drag.placeholder, ref); else if (last) last.after(drag.placeholder); else host.append(drag.placeholder); });
      return;
    }
    if (before) host.insertBefore(drag.placeholder, before);
    else host.append(drag.placeholder);
  }
  function clearGridMark() { drag?.gridMark?.classList.remove('drop-before', 'drop-after'); if (drag) drag.gridMark = null; }

  function info(z) {
    const canvasRect = z.getBoundingClientRect();
    return {
      kind: drag.kind, id: drag.id, el: drag.el, zone: z, data: z.dataset,
      x: drag.x, y: drag.y,
      left: drag.x - drag.gx - canvasRect.left + z.scrollLeft,
      top: drag.y - drag.gy - canvasRect.top + z.scrollTop,
      w: drag.w, h: drag.h, gx: drag.gx, gy: drag.gy,
      index: z.hasAttribute('data-list') ? listIndex(z).idx : null,
      zoneRect: canvasRect,
    };
  }

  function end(cancelled) {
    if (drag.raf) { cancelAnimationFrame(drag.raf); frame(); } // land on the newest position, not the last frame's
    clearTimeout(drag.springTimer); clearTimeout(drag.springBtnTimer);
    document.querySelectorAll('.spring-arming').forEach(b => b.classList.remove('spring-arming'));
    clearInterval(drag.scrollTimer);
    const z = drag.zone;
    let accepted = false;
    if (!cancelled && z && !drag.denied) {
      const spec = handlers.get(z.dataset.drop);
      try { accepted = spec ? spec.drop(info(z)) !== false : false; } catch (err) { console.error(err); }
    }
    z?.classList.remove('drop-over', 'drop-deny');
    drag.placeholder.remove();
    drag.el.classList.remove('col-hidden');
    clearGridMark();
    const ghost = drag.ghost, el = drag.el;
    document.body.classList.remove('is-dragging'); delete document.body.dataset.dropKind;
    if (accepted) markLanded(el.dataset.id);
    if (accepted || !el.isConnected) {
      ghost.remove();
      el.classList.remove('drag-source');
    } else {
      // Snap back to where it came from.
      const r = el.getBoundingClientRect();
      ghost.style.transition = 'translate .22s cubic-bezier(.2,.8,.2,1), opacity .22s';
      ghost.style.setProperty('translate', `${r.left}px ${r.top}px`, 'important');
      ghost.style.setProperty('transform', 'none', 'important');
      ghost.style.opacity = '0.4';
      setTimeout(() => { ghost.remove(); el.classList.remove('drag-source'); }, 230);
    }
    const snapshot = { ...drag, accepted };
    endHooks.forEach(fn => fn(snapshot));
  }

  function autoScroll() {
    const z = drag.zone;
    let sc = z?.closest('[data-autoscroll]') || z?.querySelector?.('[data-autoscroll]');
    // On phones many lists grow with the page instead of scrolling themselves; scroll the page then.
    if (!sc || sc.scrollHeight <= sc.clientHeight + 2) sc = document.querySelector('.view-host');
    if (!sc) return;
    const r = sc.getBoundingClientRect();
    const edge = 36;
    if (drag.y < r.top + edge) sc.scrollTop -= 10;
    else if (drag.y > r.bottom - edge) sc.scrollTop += 10;
    if (sc.scrollWidth > sc.clientWidth) {
      if (drag.x < r.left + edge) sc.scrollLeft -= 10;
      else if (drag.x > r.right - edge) sc.scrollLeft += 10;
    }
    // Sideways carousels under the finger (Taskly's columns on a phone, plan tracks, the week grid) scroll too,
    // so a card can travel past the next column in one drag.
    const under = document.elementsFromPoint(drag.x, drag.y).find(e => !e.closest('.drag-ghost'));
    for (let el = under; el && el !== document.body; el = el.parentElement) {
      if (el.scrollWidth > el.clientWidth + 2 && /auto|scroll/.test(getComputedStyle(el).overflowX)) {
        // One column at a time: resting at the edge moves about one screen's width, then waits until you
        // leave the edge and come back, so a held card doesn't run all the way to the last column.
        const b = el.getBoundingClientRect(), e2 = 48;
        const dir = drag.x < b.left + e2 ? -1 : drag.x > b.right - e2 ? 1 : 0;
        if (!dir) { drag.edgeRun = 0; break; }
        drag.edgeRun = (drag.edgeRun || 0) + 14;
        if (drag.edgeRun <= el.clientWidth * 0.85) el.scrollLeft += dir * 14;
        break;
      }
    }
  }
}

/** After a drop: once the board has redrawn, the thing you moved gives a small settle-and-glow, and the place it
 *  landed lights up for a moment, so you can see it went where you meant. */
function markLanded(id) {
  if (!id) return;
  const run = () => {
    const sel = `[data-id="${CSS.escape(id)}"]:not(.drag-source)`;
    const els = [...document.querySelectorAll(sel)].filter(x => x.offsetParent && !x.closest('.drag-ghost'));
    for (const x of els) {
      x.classList.remove('landed'); void x.offsetWidth; x.classList.add('landed');
      setTimeout(() => x.classList.remove('landed'), 1600);
      const home = x.parentElement?.closest('[data-drop]');
      // Only a cell-sized spot lights up (a day, a part of the day, a column). A whole board or canvas never
      // flashes: there the card's own settle is enough.
      const hr = home?.getBoundingClientRect();
      const small = hr && hr.width * hr.height < innerWidth * innerHeight * 0.12 && !home.matches('.board-canvas, .brain-canvas, [data-drop-slack]');
      if (home && home !== x && small && getComputedStyle(home).position !== 'static' && !home.querySelector(':scope > .landed-zone')) {
        const glow = document.createElement('span');
        glow.className = 'landed-zone';
        home.append(glow);
        setTimeout(() => glow.remove(), 1500);
      }
    }
  };
  requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(run, 40)));
}

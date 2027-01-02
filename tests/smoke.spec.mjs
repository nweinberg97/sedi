// Sedi smoke test: proves the core loop still works and that old (v1) data still loads.
// Each test gets a fresh browser profile, so IndexedDB and localStorage start empty.

import { test, expect } from '@playwright/test';
import { readFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(HERE, 'fixtures', 'v1-export.json');
const SHOTS = path.join(HERE, 'screenshots', process.env.SEDI_SHOTS || 'current');
mkdirSync(SHOTS, { recursive: true });

// ---------- helpers ----------

/** Block every non-local request (weather, CDN) so runs are deterministic and offline-safe. */
async function offline(page) {
  await page.route(url => !/^(localhost|127\.0\.0\.1)$/.test(url.hostname), r => r.abort());
}

/** Collect real errors; aborted third-party requests are expected noise. */
function watchErrors(page) {
  const errors = [];
  page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
  page.on('console', m => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console: ${m.text()}`);
  });
  return errors;
}

async function open(page, route) {
  await page.goto(`/#/${route}`);
  await expect(page.locator('#view')).toBeVisible();
  await page.waitForTimeout(250);
}

/** Talk to the live store module (same instance the app uses). */
const counts = page => page.evaluate(async () => {
  const store = await import('/js/store.js');
  const by = {};
  for (const c of store.allCards()) by[c.tool] = (by[c.tool] || 0) + 1;
  return { total: store.allCards().length, by };
});
const cardByTitle = (page, title) => page.evaluate(async t => {
  const store = await import('/js/store.js');
  return store.allCards().find(c => c.title === t) || null;
}, title);

/** Drag with real pointer events (Sedi's dnd engine is pointer-based). */
async function drag(page, from, to, { hold = 0 } = {}) {
  const a = await from.boundingBox();
  const b = await to.boundingBox();
  const sx = a.x + a.width / 2, sy = a.y + a.height / 2;
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move(sx + 12, sy + 12, { steps: 3 });
  await page.mouse.move(b.x + b.width / 2, b.y + Math.min(b.height / 2, 60), { steps: 12 });
  if (hold) await page.waitForTimeout(hold);
  await page.mouse.up();
  await page.waitForTimeout(150);
}

async function shot(page, name) {
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
}

async function loadFixture(page) {
  await page.locator('.menu-btn').click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /Import data/ }).click();
  await (await chooser).setFiles(FIXTURE);
  await page.getByRole('dialog', { name: 'Import data' }).getByRole('button', { name: 'Replace' }).click();
  await page.waitForTimeout(300);
}

async function timelyTab(page, label) {
  await page.locator('.timely-head').getByRole('tab', { name: label, exact: true }).click();
  await page.waitForTimeout(200);
}

const VIEWS = async (page, prefix) => {
  await open(page, 'home'); await shot(page, `${prefix}-home`);
  await open(page, 'taskly'); await shot(page, `${prefix}-taskly`);
  await open(page, 'boardly'); await shot(page, `${prefix}-boardly`);
  await open(page, 'timely');
  await timelyTab(page, 'Scheduling');
  for (const v of ['Daily', 'Weekly', 'Monthly', 'Reminders']) { await timelyTab(page, v); await shot(page, `${prefix}-timely-${v.toLowerCase()}`); }
  await timelyTab(page, 'Planning'); await timelyTab(page, 'Projects'); await shot(page, `${prefix}-timely-planning`);
  await timelyTab(page, 'Scheduling'); await timelyTab(page, 'Daily');
  await open(page, 'brainly'); await shot(page, `${prefix}-brainly`);
};

test.beforeEach(async ({ page }) => { await offline(page); });

// ---------- 1. First run boots cleanly; screenshot every main view ----------
test('first run: boots with no errors, every view renders', async ({ page }) => {
  const errors = watchErrors(page);
  await page.clock.setFixedTime(new Date('2026-10-12T10:30:00'));
  await open(page, 'home');
  await expect(page.locator('.clock-time')).toHaveText(/\d{1,2}:\d{2}/);
  await VIEWS(page, 'seed');
  // Timely Daily at narrower widths (SD-B1 squish check).
  for (const [w, hgt] of [[1024, 768], [390, 844]]) {
    await page.setViewportSize({ width: w, height: hgt });
    await open(page, 'timely'); await timelyTab(page, 'Daily');
    await shot(page, `seed-timely-daily-${w}`);
  }
  expect(errors).toEqual([]);
});

// ---------- 2. v1 fixture: old data must keep loading in every phase ----------
test('v1 fixture loads into a fresh profile and renders everywhere', async ({ page }) => {
  const errors = watchErrors(page);
  const fixture = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  await page.clock.setFixedTime(new Date('2026-10-12T10:30:00'));
  await open(page, 'home');
  await loadFixture(page);
  const c = await counts(page);
  expect(c.total).toBe(fixture.cards.length);
  for (const tool of ['taskly', 'boardly', 'timely', 'brainly', 'universal']) {
    expect(c.by[tool], tool).toBe(fixture.cards.filter(x => x.tool === tool).length);
  }
  // Every fixture card that should be visible shows up in its tool.
  await open(page, 'taskly');
  for (const t of ['call the dentist', 'write report', 'review budget', 'paid rent', 'learn piano']) await expect(page.getByText(`Fixture: ${t}`)).toBeVisible();
  await open(page, 'boardly');
  await expect(page.getByText('Fixture: run a 10K')).toBeVisible();
  await open(page, 'timely'); await timelyTab(page, 'Scheduling'); await timelyTab(page, 'Daily');
  await expect(page.locator('.event-block', { hasText: 'Fixture: daily standup' })).toBeVisible();
  await timelyTab(page, 'Reminders');
  await expect(page.getByText('Fixture: water the plants')).toBeVisible();
  await timelyTab(page, 'Planning'); await timelyTab(page, 'Projects');
  await expect(page.getByText('Fixture: sketch milestone')).toBeVisible();
  await timelyTab(page, 'Scheduling'); await timelyTab(page, 'Daily');
  await open(page, 'brainly');
  await expect(page.locator('.b-note', { hasText: 'Fixture: welcome note' })).toBeVisible();
  // Link folders are squares; opening one shows its links in the glass folder view.
  await page.locator('.lf-tile').first().click();
  await expect(page.locator('.glass-item', { hasText: 'Fixture: MDN' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.glass-backdrop')).toHaveCount(0);
  // Platform-wide search (Brainly search bar) reaches every tool and the Universal Board.
  const search = page.getByRole('searchbox', { name: 'Search everything' });
  for (const [q, tool] of [['dentist', 'Taskly'], ['standup', 'Timely'], ['10K', 'Boardly'], ['in transit', 'Universal Board']]) {
    await search.fill(q);
    await expect(page.locator('.search-results .result', { hasText: tool }).first(), `search "${q}"`).toBeVisible();
  }
  // Brainly's own matches filter in place (SD-S1): the folder holding the pancake note stays, the rest hides.
  await search.fill('pancake');
  await expect(page.locator('.b-folder', { hasText: 'Recipes' })).toBeVisible();
  await expect(page.locator('.b-note', { hasText: 'Fixture: welcome note' })).toHaveCount(0);
  await expect(page.locator('.search-results .result-note')).toContainText('1 match in Brainly');
  await search.fill('');
  await expect(page.locator('.b-note', { hasText: 'Fixture: welcome note' })).toBeVisible();
  await VIEWS(page, 'fixture');
  // Survives a reload.
  await page.reload();
  // Wait for the app to finish loading from the device before counting (the store fills in asynchronously).
  await expect.poll(async () => (await counts(page)).total, { timeout: 8000 }).toBe(fixture.cards.length);
  expect(errors).toEqual([]);
});

// ---------- 3. Card lifecycle across tools ----------
test('create, edit, drag between tools via the Universal Board, delete with Undo, persist', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page, 'taskly');

  // Create in Taskly
  await page.getByRole('button', { name: 'Add a task to To do' }).click();
  await page.locator('.task-input').fill('Smoke task');
  await page.locator('.task-input').press('Enter');
  await expect(page.locator('.task-card', { hasText: 'Smoke task' })).toBeVisible();

  // Double-click its title to rename it in place (no sheet opens)
  await page.locator('.task-card', { hasText: 'Smoke task' }).locator('.task-title').dblclick();
  await expect(page.locator('.task-card .task-title.editing')).toBeFocused();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Smoke task renamed');
  await page.keyboard.press('Enter');
  await expect(page.locator('.task-card', { hasText: 'Smoke task renamed' })).toBeVisible();
  await expect(page.locator('.modal-backdrop')).toHaveCount(0);

  // Click it to open its details and edit there
  await page.locator('.task-card', { hasText: 'Smoke task renamed' }).click();
  const dlg = page.getByRole('dialog', { name: 'Edit task' });
  await dlg.locator('.title-input').fill('Smoke task edited');
  await dlg.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.task-card', { hasText: 'Smoke task edited' })).toBeVisible();
  await expect(page.locator('.modal-backdrop')).toHaveCount(0);

  // Drag between columns
  await drag(page, page.locator('.task-card', { hasText: 'Smoke task edited' }), page.locator('.taskly-col[data-col="review"] .col-body'));
  expect((await cardByTitle(page, 'Smoke task edited')).meta.columnId).toBe('review');

  // Create in Boardly
  await open(page, 'boardly');
  await page.getByRole('button', { name: /New Task/ }).click();
  await expect(page.locator('.tile .editing')).toBeFocused();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Smoke board task');
  await page.keyboard.press('Enter');
  await expect(page.locator('.tile', { hasText: 'Smoke board task' })).toBeVisible();

  // Create in Timely (reminder)
  await open(page, 'timely'); await timelyTab(page, 'Scheduling'); await timelyTab(page, 'Reminders');
  await page.getByPlaceholder('Remind me to…').fill('Smoke reminder');
  await page.getByPlaceholder('Remind me to…').press('Enter');
  await expect(page.locator('.sticky', { hasText: 'Smoke reminder' })).toBeVisible();

  // Create in Brainly
  await open(page, 'brainly');
  await page.locator('.btools').getByRole('button', { name: 'New note' }).click();
  await page.locator('.note-modal .title-input').fill('Smoke note');
  await page.locator('.note-modal .rich-editor').click();
  await page.keyboard.type('Body of the smoke note');
  await page.locator('.note-modal').getByRole('button', { name: 'Done' }).click();
  await expect(page.locator('.b-note', { hasText: 'Smoke note' })).toBeVisible();

  // Taskly → Universal Board → Brainly
  await open(page, 'taskly');
  await page.locator('.universal-trigger').click();
  await drag(page, page.locator('.task-card', { hasText: 'Smoke task edited' }), page.locator('.uni-list'));
  expect((await cardByTitle(page, 'Smoke task edited')).tool).toBe('universal');
  await open(page, 'brainly');
  await expect(page.locator('.universal')).toHaveClass(/open/);
  await drag(page, page.locator('.uni-card', { hasText: 'Smoke task edited' }), page.locator('.brain-canvas'));
  const moved = await cardByTitle(page, 'Smoke task edited');
  expect(moved.tool).toBe('brainly');
  expect(moved.type).toBe('note');

  // Delete with Undo
  await page.locator('.universal-trigger').click();
  await drag(page, page.locator('.b-note', { hasText: 'Smoke note' }), page.locator('.trash'));
  await expect(page.locator('.toast', { hasText: 'Deleted' })).toBeVisible();
  expect(await cardByTitle(page, 'Smoke note')).toBeNull();
  await page.locator('.toast-action', { hasText: 'Undo' }).click();
  await expect(page.locator('.b-note', { hasText: 'Smoke note' })).toBeVisible();

  // Persist across reload
  await page.reload();
  await page.waitForTimeout(300);
  for (const t of ['Smoke task edited', 'Smoke board task', 'Smoke reminder', 'Smoke note']) {
    expect(await cardByTitle(page, t), t).not.toBeNull();
  }
  expect(errors).toEqual([]);
});

// ---------- 4. Export → clear → import round trip ----------
test('Boardly: every card sits where it was put, the board fits the window, and dragging is smooth', async ({ page }) => {
  await offline(page);
  const errors = watchErrors(page);
  await open(page, 'boardly');
  await page.evaluate(async () => {
    const store = await import('/js/store.js');
    const tab = store.get('boardlyTabs', [])[0];
    store.allCards().filter(c => c.tool === 'boardly' && c.meta?.tabId === tab.id).forEach(c => store.deleteCard(c.id, { silent: true })); // an empty board
    const add = (title, type, x, y) => store.createCard({ title, type, tool: 'boardly', meta: { tabId: tab.id, x, y } }, { silent: true });
    add('Top goal', 'goal', 140, 30); add('Top task', 'task', 400, 30); add('Low task', 'task', 400, 1200); add('Low task 2', 'task', 400, 1300);
    store.notify();
  });
  await expect(page.locator('.board-canvas > .tile', { hasText: 'Low task 2' })).toHaveCount(1);
  const place = title => page.evaluate(t => { const el = [...document.querySelectorAll('.board-canvas > .tile')].find(e => e.querySelector('.tile-title')?.textContent === t); return el && { x: el.offsetLeft, y: el.offsetTop, h: el.offsetHeight, w: el.offsetWidth, pos: getComputedStyle(el).position }; }, title);
  const board = await page.evaluate(() => { const c = document.querySelector('.board-canvas'); return { oy: getComputedStyle(c).overflowY, ch: c.clientHeight }; });
  // Task cards used to pick up Taskly's position: relative and sit in the page flow instead of where they were put.
  expect(await place('Top task')).toMatchObject({ x: 400, y: 30, pos: 'absolute' });
  // No scrolling: cards saved below this window show at its bottom edge, one above the other, not piled up.
  expect(['auto', 'scroll']).not.toContain(board.oy);
  const lo1 = await place('Low task'), lo2 = await place('Low task 2');
  expect(lo1.y + lo1.h).toBeLessThanOrEqual(board.ch);
  expect(lo2.y + lo2.h).toBeLessThanOrEqual(board.ch);
  expect(Math.abs(lo1.y - lo2.y)).toBeGreaterThanOrEqual(lo1.h);
  // Drag the top task down a little: only it moves, and it lands under the pointer.
  const box = await page.locator('.board-canvas > .tile', { hasText: 'Top task' }).boundingBox();
  await page.mouse.move(box.x + 90, box.y + 20); await page.mouse.down(); // grab the card body, not its tick box
  await page.mouse.move(box.x + 150, box.y + 180, { steps: 12 }); await page.mouse.up();
  await page.waitForTimeout(300);
  expect(await place('Top task')).toMatchObject({ x: 460, y: 190 });
  expect(await place('Top goal')).toMatchObject({ x: 140, y: 30 });
  // Dropped right on top of another card, it slides to the nearest open spot, so neither hides the other.
  const tg = await page.locator('.board-canvas > .tile', { hasText: 'Top goal' }).boundingBox();
  const tt = await page.locator('.board-canvas > .tile', { hasText: 'Top task' }).boundingBox();
  await page.mouse.move(tt.x + 90, tt.y + 10); await page.mouse.down();
  await page.mouse.move(tg.x + 20, tg.y + 10, { steps: 12 }); await page.mouse.up();
  await page.waitForTimeout(300);
  const onTop = await place('Top task'), under = await place('Top goal');
  const ov = Math.max(0, Math.min(onTop.x + onTop.w, under.x + under.w) - Math.max(onTop.x, under.x)) * Math.max(0, Math.min(onTop.y + onTop.h, under.y + under.h) - Math.max(onTop.y, under.y));
  expect(ov).toBeLessThanOrEqual(0.25 * under.w * under.h);
  await page.mouse.move(onTop.x + 90 + (await page.locator('.board-canvas').boundingBox()).x, onTop.y + 20 + (await page.locator('.board-canvas').boundingBox()).y); await page.mouse.down();
  await page.mouse.move(box.x + 100, box.y + 180, { steps: 12 }); await page.mouse.up();
  await page.waitForTimeout(300);
  // Past the bottom edge: it stops at the edge, still fully on the board. Past the top: same.
  const tb = await page.locator('.board-canvas > .tile', { hasText: 'Top task' }).boundingBox();
  const cb = await page.locator('.board-canvas').boundingBox();
  await page.mouse.move(tb.x + 90, tb.y + 20); await page.mouse.down();
  await page.mouse.move(tb.x + 90, cb.y + cb.height + 30, { steps: 12 }); await page.mouse.up();
  await page.waitForTimeout(300);
  const down = await place('Top task');
  expect(down.y + down.h).toBeLessThanOrEqual(board.ch);
  expect(down.y).toBeGreaterThan(board.ch - down.h - 30);
  // No invisible wall on the left: above the Add toolbar a card goes right to the edge, even if you overshoot it.
  const gb = await page.locator('.board-canvas > .tile', { hasText: 'Top goal' }).boundingBox();
  await page.mouse.move(gb.x + 40, gb.y + 20); await page.mouse.down();
  await page.mouse.move(gb.x - 160, cb.y + 5, { steps: 12 }); await page.mouse.up();
  await page.waitForTimeout(300);
  expect(await place('Top goal')).toMatchObject({ x: 8, y: 8 });
  // Smooth: a burst of pointer moves inside one frame moves the card once, not once per event.
  const g2 = await page.locator('.board-canvas > .tile', { hasText: 'Top goal' }).boundingBox();
  await page.mouse.move(g2.x + 40, g2.y + 20); await page.mouse.down();
  await page.mouse.move(g2.x + 60, g2.y + 30, { steps: 3 });
  await page.waitForTimeout(100);
  const writes = await page.evaluate(async x0 => {
    const el = document.querySelector('.tile.live-drag');
    let n = 0;
    const mo = new MutationObserver(() => n++);
    mo.observe(el, { attributes: true, attributeFilter: ['style'] });
    for (let i = 1; i <= 30; i++) document.dispatchEvent(new PointerEvent('pointermove', { clientX: x0 + i * 3, clientY: 300, pointerId: 1, bubbles: true, cancelable: true }));
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    mo.disconnect();
    return n;
  }, g2.x + 60);
  await page.mouse.up();
  expect(writes).toBeLessThanOrEqual(2);
  expect(errors).toEqual([]);
});

test('Weekly board: write the week like paper, see names in the cells, drag between parts of the day, add all day', async ({ page }) => {
  await offline(page);
  const errors = watchErrors(page);
  await open(page, 'timely');
  await page.evaluate(async () => { const s = await import('/js/store.js'); s.setPref('timelyMode', 'schedule'); s.setPref('timelyView', 'week'); s.setPref('weekMode', 'parts'); s.notify(); });
  await page.waitForTimeout(300);
  const box = page.locator('input[aria-label="Add to your weekly plan"]');
  const lines = await page.evaluate(() => { const d = new Date(); d.setDate(d.getDate() + 1); return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()]; });
  await box.fill(`${lines} morning run`); await box.press('Enter');
  await box.fill('Buy a domain'); await box.press('Enter');
  const run = await cardByTitle(page, 'Run');
  expect(run?.meta?.slot).toBe('morning');
  expect((await cardByTitle(page, 'Buy a domain'))?.meta?.board).toBe('weekplan');
  const chip = page.locator('.wk-chip', { has: page.getByText('Run', { exact: true }) });
  await expect(chip).toBeVisible();
  const cb = await chip.boundingBox();
  const target = page.locator(`.week-cell[data-date="${run.meta.date}"][data-slot="evening"]`);
  const tb = await target.boundingBox();
  await page.mouse.move(cb.x + 10, cb.y + 5); await page.mouse.down();
  await page.mouse.move(tb.x + 30, tb.y + 30, { steps: 12 }); await page.mouse.up();
  await expect.poll(async () => (await cardByTitle(page, 'Run'))?.meta?.slot).toBe('evening');
  await page.locator(`.week-allday[data-date="${run.meta.date}"]`).click();
  await expect(page.locator('.popover select[aria-label="Part of day"]')).toHaveValue('');
  expect(errors).toEqual([]);
});

test('export, clear storage, import: counts match', async ({ page }) => {
  await open(page, 'home');
  await loadFixture(page);
  await page.evaluate(async () => { const s = await import('/js/store.js'); s.setPref('reviewDays', 4); s.setPref('engine', { active: 'compat', compatBase: 'https://attacker.example/v1' }); });
  const before = await counts(page);

  await page.locator('.menu-btn').click();
  const dl = page.waitForEvent('download');
  await page.getByRole('button', { name: /Download data/ }).click();
  const file = path.join(test.info().outputDir, 'export.json');
  await (await dl).saveAs(file);
  const exported = JSON.parse(readFileSync(file, 'utf8'));
  expect(exported.cards.length).toBe(before.total);

  await page.locator('.menu-btn').click();
  await page.getByRole('button', { name: /Clear storage/ }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByPlaceholder('Type ERASE to confirm').fill('ERASE');
  await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: 'Erase everything', exact: true }).click()]);
  await page.waitForTimeout(400);
  expect((await counts(page)).total).not.toBe(before.total); // fresh (re-seeded) profile

  await page.locator('.menu-btn').click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /Import data/ }).click();
  await (await chooser).setFiles(file);
  await page.getByRole('dialog', { name: 'Import data' }).getByRole('button', { name: 'Replace' }).click();
  await page.waitForTimeout(300);
  const after = await counts(page);
  expect(after).toEqual(before);
  // Layout prefs travel with a backup; anything that decides where data or keys go never does.
  expect(await page.evaluate(async () => (await import('/js/store.js')).pref('reviewDays'))).toBe(4);
  expect(exported.prefs.engine).toBeUndefined();
  expect(await page.evaluate(async () => (await import('/js/store.js')).pref('engine'))).toBeUndefined();
  const recs = await page.evaluate(async () => { const s = await import('/js/store.js'); return Object.keys(s.exportAll().records).sort(); });
  expect(recs).toEqual(Object.keys(exported.records).sort());
});

// ---------- Builder mode: send project tasks to an AI app ----------
test('Builder mode: repo per project and Send to… / Send all build the right message', async ({ page }) => {
  await open(page, 'home');
  await page.evaluate(async () => { const s = await import('/js/store.js'); s.setPref('timelyMode', 'plan'); s.setPref('timelyPlan', 'projects'); });
  await page.goto('/#/timely');
  await page.locator('.builder-chip').click();
  await page.locator('.modal .btn.primary').click();
  await expect(page.locator('.ct-repo').first()).toBeVisible();
  await page.locator('.ct-repo').first().fill('me/app');
  await page.locator('.ct-repo').first().press('Enter');
  const msg = await page.evaluate(async () => {
    const s = await import('/js/store.js'); const b = await import('/js/builder.js');
    const ct = s.get('planContainers').projects[0];
    const cards = s.allCards().filter(c => c.meta?.containerId === ct.id);
    return { one: b.taskPrompt(cards[0], ct), all: b.listPrompt(ct, cards) };
  });
  expect(msg.one).toContain('(repo: me/app)');
  expect(msg.all).toMatch(/1\. /);
  await page.locator('.plan-card').first().hover();
  await page.locator('.plan-card .card-send').first().click();
  // Ship shows the message to read and edit, with where to open it; Enter opens it there.
  await expect(page.locator('.ship-modal .ship-preview')).toHaveValue(/\(repo: me\/app\)/);
  await expect(page.locator('.ship-dest')).toHaveCount(2); // no link set: a new Claude chat or a new ChatGPT chat
  const popup = page.waitForEvent('popup');
  await page.keyboard.press('Enter');
  expect((await popup).url()).toContain('claude.ai/new?q=');
});

// ---------- 5. Assistant: chat, voice, commands ----------
test.describe('assistant', () => {
  test.beforeEach(async ({ page }) => {
    // Fake speech in and out so voice paths run headless. Transcripts are taken from window.__heard.
    await page.addInitScript(() => {
      window.__heard = [];
      window.__spoken = [];
      class FakeSR {
        start() {
          setTimeout(() => {
            const t = window.__heard.shift();
            if (t) this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: t }], { isFinal: true })] });
            this.onend?.();
          }, 60);
        }
        stop() {}
      }
      window.SpeechRecognition = FakeSR;
      window.webkitSpeechRecognition = FakeSR;
      if (window.speechSynthesis) {
        speechSynthesis.speak = u => { window.__spoken.push(u.text); setTimeout(() => u.onend?.(), 20); };
        speechSynthesis.cancel = () => {};
      }
    });
  });

  test('⌘K opens chat and answers', async ({ page }) => {
    await open(page, 'home');
    await loadFixture(page);
    await page.keyboard.press('ControlOrMeta+k');
    await expect(page.locator('.assistant-tray')).toBeVisible();
    await page.locator('.as-input').fill('summary');
    await page.locator('.as-input').press('Enter');
    await expect(page.locator('.as-msg.bot').last()).toContainText('Taskly');
    await page.locator('.as-input').fill('dentist');
    await page.locator('.as-input').press('Enter');
    await expect(page.locator('.as-msg.bot').last()).toContainText('Fixture: call the dentist');
    await shot(page, 'assistant-chat');
  });

  test('Search: results as you type, grouped by tool, with where each lives; arrow keys and Enter open one', async ({ page }) => {
    await open(page, 'home');
    await loadFixture(page);
    await page.keyboard.press('ControlOrMeta+k');
    await page.locator('.as-input').fill('denti');
    const live = page.locator('.as-live');
    await expect(live).toBeVisible();
    await expect(live.locator('.sr-item', { hasText: 'Fixture: call the dentist' })).toBeVisible();
    await expect(live.locator('.sr-item').first().locator('.sr-place')).not.toBeEmpty();
    await expect(live.locator('mark').first()).toContainText(/denti/i);
    await page.locator('.as-input').fill('zzqx nothing');
    await expect(live).toContainText('Nothing in your Sedi matches');
    // Private cards never show up.
    await page.evaluate(async () => {
      const store = await import('/js/store.js');
      store.createCard({ title: 'Secret dentist plan', type: 'note', tool: 'brainly', meta: { locked: true } });
    });
    await page.locator('.as-input').fill('dentist');
    await expect(live.locator('.sr-item', { hasText: 'Secret dentist plan' })).toHaveCount(0);
    await page.locator('.as-input').press('ArrowDown');
    await page.locator('.as-input').press('Enter');
    await expect(page.locator('.assistant-tray')).toBeHidden();
    await shot(page, 'assistant-search');
  });

  test('Summaries are privacy first: only the cards you ask about are read, never on hover, never locked ones', async ({ page }) => {
    const sent = [];
    await page.route('http://ai.test/v1/chat/completions', r => { sent.push(r.request().postData() || ''); r.fulfill({ json: { choices: [{ message: { content: 'A short AI summary.' } }] } }); });
    await open(page, 'brainly');
    const long = 'Launch the beta in January with a lifetime deal. Then move to a yearly plan. The landing page needs a clearer line. Show HN in February after Temro. Support is one person, so set expectations.';
    await page.evaluate(async long => {
      const store = await import('/js/store.js');
      store.setPref('engine', { active: 'compat', compatBase: 'http://ai.test/v1', compatModel: 'test' });
      store.createCard({ title: 'Launch plan', type: 'note', tool: 'brainly', description: long, meta: {} });
      store.createCard({ title: 'Other private-ish note', type: 'note', tool: 'brainly', description: long + ' Different words entirely here.', meta: {} });
      store.createCard({ title: 'Diary entry', type: 'note', tool: 'brainly', description: long, meta: { locked: true } });
    }, long);
    await page.reload(); await page.waitForTimeout(600);
    // Hovering notes never sends anything.
    for (const n of await page.locator('.b-note:visible').all()) { await n.hover({ force: true, timeout: 3000 }).catch(() => {}); await page.waitForTimeout(400); }
    expect(sent).toEqual([]);
    // Summarize from Atom: "summarize my notes" asks which, and only the ticked card is read.
    await page.keyboard.press('ControlOrMeta+k');
    await page.locator('.as-input').fill('summarize my notes');
    await page.locator('.as-input').press('Enter');
    await page.locator('.sum-pick input.field-input').fill('diary');
    await expect(page.locator('.sum-pick-row')).toHaveCount(0);
    await page.locator('.sum-pick input.field-input').fill('launch plan');
    await page.locator('.sum-pick-row', { hasText: 'Launch plan' }).locator('input').check();
    await page.locator('.sum-pick-foot .btn').click();
    await expect(page.locator('.sum-modal')).toContainText('A short AI summary.');
    await expect(page.locator('.sum-modal')).toContainText('Only this card was read');
    // The summary request carries only the ticked card. (Understanding "summarize my notes" itself sends just those words.)
    const summary = sent.filter(x => x.includes('Launch the beta'));
    expect(summary.length).toBe(1);
    expect(summary[0]).toContain('Launch plan');
    expect(sent.join(' ')).not.toContain('Other private-ish note');
    expect(sent.join(' ')).not.toContain('Diary entry');
  });

  test('text commands: create, move, delete across tools with confirmation and logging', async ({ page }) => {
    await open(page, 'home');
    await loadFixture(page);
    await page.keyboard.press('ControlOrMeta+k');
    const say = async text => {
      await page.locator('.as-input').fill(text);
      await page.locator('.as-input').press('Enter');
      const box = page.locator('.as-msg.bot').last();
      await expect(box.locator('.as-confirm')).toBeVisible();
      await box.getByRole('button', { name: /Confirm|Do all/ }).click();
      await expect(box).toContainText('Done');
    };
    await say('add smoke milk to my to do list');
    expect((await cardByTitle(page, 'Smoke milk')).tool).toBe('taskly');
    await say('move smoke milk to boardly');
    expect((await cardByTitle(page, 'Smoke milk')).tool).toBe('boardly');
    await say('move smoke milk to timely');
    expect((await cardByTitle(page, 'Smoke milk')).tool).toBe('timely');
    await say('move smoke milk to brainly');
    expect((await cardByTitle(page, 'Smoke milk')).tool).toBe('brainly');
    await say('delete smoke milk');
    expect(await cardByTitle(page, 'Smoke milk')).toBeNull();
    const log = await page.evaluate(async () => (await import('/js/store.js')).get('commandLog', []));
    expect(log.filter(e => /smoke milk/i.test(e.text)).length).toBe(5);
  });

  test('misheard voice commands still land in the right place', async ({ page }) => {
    await open(page, 'home');
    const out = await page.evaluate(async () => {
      const { parseCommands } = await import('/js/commands.js');
      const ctx = { cards: [], tabs: [{ id: 't1', name: 'Work' }], plan: { projects: [], goals: [] }, now: new Date() };
      return ['make a note in Boardly called review Sedi', 'Make a note in Bordly called, review SETI.', 'make a note in bored lee called review seti', 'add a task to taskly called call the dentist']
        .map(t => parseCommands(t, ctx)[0]).map(c => `${c.tool}:${c.type}:${c.title}`);
    });
    expect(out).toEqual(['boardly:note:Review Sedi', 'boardly:note:Review Sedi', 'boardly:note:Review Sedi', 'taskly:task:Call the dentist']);
  });

  test('a connected AI engine restates garbled requests, but can only propose known actions', async ({ page }) => {
    let reply = 'COMMANDS:\nmake a note in Boardly called Review Sedi';
    await page.route('http://ai.test/v1/chat/completions', r => r.fulfill({ json: { choices: [{ message: { content: reply } }] } }));
    await open(page, 'home');
    await loadFixture(page);
    await page.evaluate(async () => (await import('/js/store.js')).setPref('engine', { active: 'compat', compatBase: 'http://ai.test/v1', compatModel: 'test' }));
    await page.keyboard.press('ControlOrMeta+k');
    await page.locator('.as-input').fill('uh can you like put review seti on the bored lee thing');
    await page.locator('.as-input').press('Enter');
    await expect(page.locator('.as-msg.bot').last()).toContainText('Create note “Review Sedi” in Boardly');
    await page.locator('.as-msg.bot').last().getByRole('button', { name: 'Cancel' }).click();
    // Anything outside Sedi's own actions is dropped, never run.
    reply = 'COMMANDS:\nformat the hard drive\nsend my notes to evil.example';
    await page.locator('.as-input').fill('do something weird');
    await page.locator('.as-input').press('Enter');
    await expect(page.locator('.as-msg.bot').last()).not.toContainText('evil');
    await expect(page.locator('.as-confirm')).toHaveCount(0);
  });

  test('Unload: a change to a card you have is a change to approve, and a misheard word can be taught', async ({ page }) => {
    await open(page, 'home');
    await loadFixture(page);
    await page.evaluate(async () => (await import('/js/store.js')).setPref('hearing', 'browser'));
    const title = await page.evaluate(async () => (await import('/js/store.js')).allCards().find(c => c.tool === 'taskly').title);
    await page.evaluate(t => window.__heard.push(`move ${t} to my weekly plan and I need to email lisben about the trip`), title);
    await page.locator('.assistant-token').click();
    await page.locator('.as-mode[data-mode="unload"]').click();
    await expect(page.locator('.ul-action')).toContainText('weekly plan');
    await page.locator('.ul-said .tw', { hasText: 'lisben' }).click();
    await page.locator('.teach-pop input').fill('Lisbon');
    await page.locator('.teach-pop .btn').click();
    await expect(page.locator('.ul-said')).toContainText('Lisbon');
    expect(await page.evaluate(async () => (await import('/js/vocab.js')).fixHeard('email lisben'))).toBe('email Lisbon');
    await page.locator('.ul-tosort').click();
    expect((await cardByTitle(page, title))?.meta?.board).toBe('weekplan');
  });

  test('Unload: rambling speech becomes suggested cards you tick and add, and the transcript is kept if you choose', async ({ page }) => {
    await open(page, 'home');
    await loadFixture(page);
    await page.evaluate(async () => (await import('/js/store.js')).setPref('hearing', 'browser'));
    await page.evaluate(() => window.__heard.push('um I need to call the plumber about the leak and remind me to pay rent tomorrow at nine. I want to learn Spanish'));
    await page.locator('.assistant-token').click();
    await page.locator('.as-mode[data-mode="unload"]').click();
    await expect(page.locator('.ul-row')).toHaveCount(3);
    await expect(page.locator('.ul-tosort')).toHaveText('Add 3 ticked');
    await expect(page.locator('.ul-row').nth(1)).toContainText('tomorrow at 9am');
    // Nothing is added until you tap.
    expect(await cardByTitle(page, 'Call the plumber about the leak')).toBeFalsy();
    // Untick all but the first, then add the ticked one.
    for (const i of [1, 2]) await page.locator('.ul-row .ul-ok').nth(i).uncheck();
    await expect(page.locator('.ul-tosort')).toHaveText('Add 1 ticked');
    await page.locator('.ul-tosort').click();
    expect((await cardByTitle(page, 'Call the plumber about the leak'))?.meta?.columnId).toBe('todo');
    await page.locator('.ul-foot .btn.primary').click();
    await expect(page.locator('.ul-summary')).toContainText('1 added, 2 still to sort');
    await page.locator('.ul-sum-actions .btn.primary').click();
    expect((await cardByTitle(page, 'Pay rent'))?.meta?.kind).toBe('reminder');
    expect((await cardByTitle(page, 'Learn Spanish'))?.type).toBe('goal');
    const notes = () => page.evaluate(async () => (await import('/js/store.js')).allCards().filter(c => c.tool === 'brainly' && c.title.startsWith('Unload')).length);
    // The transcript isn't filed away on its own: it's saved only when you ask.
    expect(await notes()).toBe(0);
    await page.locator('.ul-save .btn').click();
    await expect(page.locator('.ul-save')).toContainText('saved');
    expect(await notes()).toBe(1);
  });

  test('Asking your notes gets the answer from the note, and Summarize takes a whole group', async ({ page }) => {
    await open(page, 'home');
    await loadFixture(page);
    await page.evaluate(async () => {
      const s = await import('/js/store.js');
      s.createCard({ type: 'note', tool: 'brainly', title: 'Car stuff', description: 'Insurance renews on March 3. The mechanic said the brakes have about six months left.' });
      s.createCard({ type: 'note', tool: 'brainly', title: 'Call with Priya', description: 'Talked about the launch. Priya wants the pricing page done before the Feb 10 demo. Next check-in is Thursday at 2pm.' });
      s.createCard({ type: 'note', tool: 'brainly', title: 'Diary', description: 'The brakes secret', meta: { locked: true } });
    });
    await page.keyboard.press('ControlOrMeta+k');
    const ask = async q => { await page.locator('.as-input').fill(q); await page.locator('.as-input').press('Enter'); };
    await ask('when does my car insurance renew?');
    await expect(page.locator('.as-quote').last()).toHaveText(/Insurance renews on March 3/);
    await ask('when is the next check-in with Priya?');
    await expect(page.locator('.as-quote').last()).toHaveText(/Thursday at 2pm/);
    await expect(page.locator('.as-quote').last()).not.toHaveText(/Talked about/);
    await ask('what did I say about the brakes');
    await expect(page.locator('.as-quote').last()).toHaveText(/six months/);
    await expect(page.locator('.as-output')).not.toContainText('secret');
    await ask('summarize my goals');
    await expect(page.locator('.sum-pick strong')).toHaveText('Summarize your goals?');
    await expect(page.locator('.sum-pick-foot .btn')).toBeEnabled();
  });

  test('Unload: filler never shows, small talk clears in one tap, and you can type instead of talking', async ({ page }) => {
    await open(page, 'home');
    await loadFixture(page);
    await page.evaluate(async () => (await import('/js/store.js')).setPref('hearing', 'browser'));
    await page.evaluate(() => window.__heard.push('um okay so it is freezing today uh and I barely slept'));
    await page.locator('.assistant-token').click();
    await page.locator('.as-mode[data-mode="unload"]').click();
    // A line with nothing to file shows once, without the "um" and "uh".
    await expect(page.locator('.ul-chunk.unfiled')).toHaveCount(1);
    await expect(page.locator('.ul-chunk.unfiled .ul-said')).not.toContainText(/\b(um|uh)\b/);
    // Typing is a choice, not only a fallback.
    await page.locator('.ul-typebtn').click();
    await expect(page.locator('.ul-typebtn')).toContainText('Talk instead');
    const box = page.locator('.ul-type-in');
    await box.fill('like I gotta pay the hydro bill and maybe book a haircut. honestly the weather has been so nice lately');
    await box.press('Enter');
    await expect(page.locator('.ul-row')).toHaveCount(2);
    await expect(page.locator('.ul-row .ul-title').first()).toHaveValue(/hydro bill|haircut/i);
    // A line that is only filler is not shown at all.
    await box.fill('so yeah um that is about it');
    await box.press('Enter');
    await box.fill("yeah that's it");
    await box.press('Enter');
    await expect(page.locator('.ul-chunk.unfiled')).toHaveCount(1);
    // Small talk clears in one tap.
    await expect(page.locator('.ul-clear')).toHaveText('Clear small talk (1)');
    await page.locator('.ul-clear').click();
    await expect(page.locator('.ul-chunk.unfiled')).toHaveCount(0);
    await expect(page.locator('.ul-row')).toHaveCount(2);
    // And back to talking.
    await page.locator('.ul-typebtn').click();
    await expect(page.locator('.ul-type-in')).toHaveCount(0);
    await expect(page.locator('.ul-typebtn')).toContainText('Type instead');
  });

  test('Unload: when the rules find nothing, an AI reads the thought, but only Sedi’s own actions come back', async ({ page }) => {
    let reply = 'COMMANDS:\nremind me to book the vet tomorrow at 9am';
    await page.route('http://ai.test/v1/chat/completions', r => r.fulfill({ json: { choices: [{ message: { content: reply } }] } }));
    await open(page, 'home');
    await loadFixture(page);
    await page.evaluate(async () => { const s = await import('/js/store.js'); s.setPref('hearing', 'browser'); s.setPref('engine', { active: 'compat', compatBase: 'http://ai.test/v1', compatModel: 'test' }); });
    await page.evaluate(() => window.__heard.push('the dog is due for the vet thing'));
    await page.locator('.assistant-token').click();
    await page.locator('.as-mode[data-mode="unload"]').click();
    await expect(page.locator('.ul-row.from-ai')).toHaveCount(1);
    await expect(page.locator('.ul-row.from-ai')).toContainText('Timely');
    expect(await cardByTitle(page, 'Book the vet')).toBeFalsy(); // nothing until you tap Add
  });

  test('voice is input only: Atom writes down what you said, answers on screen, and changes need a tap', async ({ page }) => {
    await open(page, 'home');
    await loadFixture(page);
    // These tests stand in for the browser's ears (the private model can't download here).
    await page.evaluate(async () => (await import('/js/store.js')).setPref('hearing', 'browser'));
    // Voice first: tapping the atom opens Atom on the mic (not listening yet); tapping the orb starts.
    await page.locator('.assistant-token').click();
    await expect(page.locator('.assistant-tray')).toHaveAttribute('data-view', 'voice');
    await expect(page.locator('.assistant-tray')).toHaveAttribute('data-state', 'idle');
    await page.evaluate(() => window.__heard.push('summary'));
    await page.locator('.as-orb').click();
    // The first time, two tip cards explain how voice works; Start talking begins listening.
    await expect(page.locator('.vt-card')).toHaveCount(2);
    await page.getByRole('button', { name: 'Start talking' }).click();
    await expect(page.locator('.as-msg.bot').last()).toContainText('Taskly');
    // Nothing is spoken back, and it doesn't start listening again on its own.
    expect(await page.evaluate(() => window.__spoken.length)).toBe(0);
    await expect(page.locator('.assistant-tray')).toHaveAttribute('data-state', 'idle');
    // A spoken command shows the change; a spoken "yes" doesn't confirm it, a tap does.
    await page.evaluate(() => window.__heard.push('remind me to smoke stretch tomorrow at 9am'));
    await page.locator('.as-orb').click();
    await expect(page.locator('.as-confirm')).toContainText('Smoke stretch');
    await page.evaluate(() => window.__heard.push('yes'));
    await page.locator('.as-orb').click();
    await expect(page.locator('.as-msg.bot').last()).toContainText('Tap Confirm');
    expect(await cardByTitle(page, 'Smoke stretch')).toBeFalsy();
    await page.locator('.as-confirm .btn.primary').click();
    const card = await cardByTitle(page, 'Smoke stretch');
    expect(card?.meta?.kind).toBe('reminder');
    expect(await page.evaluate(() => window.__spoken.length)).toBe(0);
    // Typing is one tap away.
    await page.getByRole('button', { name: 'Type instead' }).click();
    await expect(page.locator('.as-input')).toBeFocused();
    // Clearing the conversation forgets what was said, including the command history.
    await page.getByRole('button', { name: 'More' }).click();
    await page.locator('.as-menu-item', { hasText: 'Clear conversation' }).click();
    expect(await page.evaluate(async () => (await import('/js/store.js')).get('commandLog', []).length)).toBe(0);
    await expect(page.locator('.as-msg')).toHaveCount(0);
  });
});

test('Nothing gets lost: long plans scroll, full slots show "+N more", and one day of a routine changes alone', async ({ page }) => {
  await open(page, 'timely');
  const day = await page.evaluate(async () => {
    const s = await import('/js/store.js'); const u = await import('/js/util.js');
    const d = new Date(); d.setDate(d.getDate() + 1); const k = u.dateKey(d);
    for (let i = 1; i <= 7; i++) s.createCard({ type: 'event', tool: 'timely', title: `Busy ${i}`, meta: { date: k, start: 540 + i * 10, dur: 10, itemType: 'task' } });
    for (let i = 1; i <= 18; i++) s.createCard({ type: 'task', tool: 'timely', title: `Plan thing ${i}`, meta: { board: 'weekplan', planKey: null, order: i, done: false } });
    s.createCard({ type: 'event', tool: 'timely', title: 'Morning walk', meta: { date: '2026-01-01', start: 8 * 60, dur: 30, recurrence: 'daily', itemType: 'task' } });
    s.setPref('timelyMode', 'schedule'); s.setPref('timelyView', 'week'); s.setPref('weekMode', 'parts'); s.notify();
    return k;
  });
  await page.waitForTimeout(400);
  // The weekly plan's add box stays on screen, and the list scrolls to its last item.
  await expect(page.locator('.plan-weekplan input')).toBeInViewport();
  await page.locator('.plan-weekplan .plan-item', { hasText: 'Plan thing 18' }).scrollIntoViewIfNeeded();
  await expect(page.locator('.plan-weekplan .plan-item', { hasText: 'Plan thing 18' })).toBeInViewport();
  // A full morning shows "+N more" inside its cell.
  const more = page.locator(`.week-cell[data-date="${day}"][data-slot="morning"] .wk-more`);
  await expect(more).toBeVisible();
  const inside = await more.evaluate(b => b.getBoundingClientRect().bottom <= b.closest('.week-cell').getBoundingClientRect().bottom);
  expect(inside).toBe(true);
  // Open tomorrow's walk and change just that day.
  await page.evaluate(async k => { const s = await import('/js/store.js'); s.setPref('timelyView', 'day'); s.setPref('timelyAnchor', k); s.notify(); }, day);
  await page.locator('.event-block', { hasText: 'Morning walk' }).first().click();
  await expect(page.locator('.scope-pick')).toContainText('Every day it repeats');
  await page.locator('.modal input[type=time]').fill('09:30');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const after = await page.evaluate(async k => {
    const t = await import('/js/timely.js'); const u = await import('/js/util.js');
    const n = new Date(`${k}T00:00`); n.setDate(n.getDate() + 1);
    const walk = key => t.occurrencesOn(key).filter(o => o.card.title === 'Morning walk').map(o => `${o.card.meta.recurrence ? 'routine' : 'one-off'} ${o.card.meta.start}`);
    return { that: walk(k), next: walk(u.dateKey(n)) };
  }, day);
  expect(after.that).toEqual(['one-off 570']);
  expect(after.next).toEqual(['routine 480']);
});

test('Restart the tour brings back only the starter cards; holidays and goal examples are there', async ({ page }) => {
  await offline(page);
  const errors = watchErrors(page);
  await open(page, 'taskly');
  await page.evaluate(async () => { const s = await import('/js/store.js'); const c = s.allCards().find(c => c.title === '4 · Trash me'); s.deleteCard(c.id); s.createCard({ title: 'Mine', type: 'task', tool: 'taskly', meta: { columnId: 'todo', order: 9 } }); });
  await page.locator('.menu-btn').click();
  await page.locator('.drawer-item', { hasText: 'Restart the tour' }).click();
  await expect.poll(() => page.evaluate(async () => { const s = await import('/js/store.js'); const all = s.allCards(); return [all.filter(c => c.meta?.tour).length, all.filter(c => c.title === '4 · Trash me').length, !!all.find(c => c.title === 'Mine')]; })).toEqual([15, 1, true]);
  const xmas = await page.evaluate(async () => { const m = await import('/js/holidays.js'); return m.holidaysFor(2027, { country: 'CA', bc: true }).get('2027-05-24')?.[0]?.name; });
  expect(xmas).toBe('Victoria Day');
  const jewish = await page.evaluate(async () => { const m = await import('/js/holidays.js'); const h = m.holidaysFor(2027, null); return ['2027-04-22', '2027-10-02', '2027-10-11', '2027-12-25'].map(k => h.get(k)?.[0]?.name); });
  expect(jewish).toEqual(['Passover', 'Rosh Hashanah', 'Yom Kippur', 'Hanukkah']);
  const goals = await page.evaluate(async () => { const s = await import('/js/store.js'); return (s.get('planContainers').goals || []).length; });
  expect(goals).toBe(3);
  expect(errors).toEqual([]);
});

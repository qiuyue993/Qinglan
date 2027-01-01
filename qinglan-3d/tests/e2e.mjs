// End-to-end verification for Qinglan 3D.
// Run with the local server started on port 8140:  node tests/e2e.mjs
// It drives a real Chromium/Edge browser with mouse input and checks the real
// Qinglan bridge results (no engine responses are mocked).

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { chromium } from 'playwright-core';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(here, 'output');
fs.mkdirSync(OUT, { recursive: true });
const BASE = process.env.BASE_URL || 'http://127.0.0.1:8140/';
const EDGE_CANDIDATES = [
  process.env.EDGE_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
].filter(Boolean);
const executablePath = EDGE_CANDIDATES.find((p) => fs.existsSync(p));
if (!executablePath) throw new Error('No Edge/Chrome browser found for e2e tests.');

const checks = [];
function expect(condition, message, detail = '') {
  if (condition) {
    checks.push({ ok: true, message });
    console.log(`  PASS  ${message}`);
  } else {
    const suffix = detail === '' ? '' : ` :: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`;
    console.error(`  FAIL  ${message}${suffix}`);
    throw new Error(`CHECK FAILED: ${message}${suffix}`);
  }
}

const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: ['--enable-webgl', '--ignore-gpu-blocklist', '--use-angle=d3d11', '--disable-gpu-sandbox'],
});

function trackPage(page) {
  const errors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('requestfailed', (req) => errors.push(`requestfailed: ${req.url()} ${req.failure()?.errorText || ''}`));
  return errors;
}

async function openApp(context, { clearStorage = true } = {}) {
  if (clearStorage) {
    // Clear before the very first navigation. Reloading after boot would
    // cancel an in-flight /engine evaluation request and create a spurious
    // net::ERR_ABORTED in the requestfailed audit.
    await context.addInitScript(() => { try { localStorage.clear(); } catch (err) { /* ignore */ } });
  }
  const page = await context.newPage();
  const errors = trackPage(page);
  const enginePosts = [];
  const externalRequests = [];
  page.on('request', (req) => {
    const url = req.url();
    if (!url.startsWith(BASE) && !url.startsWith('data:')) externalRequests.push(url);
    if (req.method() === 'POST' && url.endsWith('/engine')) {
      try { enginePosts.push(JSON.parse(req.postData() || '{}')); } catch (err) { /* ignore */ }
    }
  });
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => window.__QINGLAN3D__?.getSnapshot().view === 'home', null, { timeout: 30000 });
  await page.locator('#home-primary-btn').click();
  await page.waitForFunction(() => window.__QINGLAN3D__?.getSnapshot().view === 'setup', null, { timeout: 10000 });
  await page.locator('#start-game-btn').click();
  await page.waitForFunction(() => window.__QINGLAN3D__?.getSnapshot().view === 'game', null, { timeout: 10000 });
  await page.waitForFunction(() => document.getElementById('loading').hidden, null, { timeout: 20000 });
  await page.waitForFunction(() => window.__QINGLAN3D__?.getSnapshot().render.pieceCount === 32, null, { timeout: 30000 });
  await page.waitForFunction(() => window.__QINGLAN3D__.getEngineInfo().badge === '本地引擎', null, { timeout: 15000 });
  await waitMs(page, 150);
  return { page, errors, enginePosts, externalRequests };
}

// Opens the site without going through the "start a game" flow. Used by the
// landing / setup / about flows, and for deep-link checks.
async function openRaw(context, { hash = '', expectView = 'home' } = {}) {
  const page = await context.newPage();
  const errors = trackPage(page);
  const enginePosts = [];
  const externalRequests = [];
  page.on('request', (req) => {
    const url = req.url();
    if (!url.startsWith(BASE) && !url.startsWith('data:')) externalRequests.push(url);
    if (req.method() === 'POST' && url.endsWith('/engine')) {
      try { enginePosts.push(JSON.parse(req.postData() || '{}')); } catch (err) { /* ignore */ }
    }
  });
  await page.goto(BASE + hash, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction((view) => window.__QINGLAN3D__?.getSnapshot()?.view === view, expectView, { timeout: 30000 });
  return { page, errors, enginePosts, externalRequests };
}

const snap = (page) => page.evaluate(() => window.__QINGLAN3D__.getSnapshot());
const engInfo = (page) => page.evaluate(() => window.__QINGLAN3D__.getEngineInfo());
const textOf = (page, id) => page.evaluate((i) => document.getElementById(i)?.textContent || '', id);
const isDisabled = (page, selector) => page.locator(selector).isDisabled();
const waitMs = (page, ms) => page.waitForTimeout(ms);
const normalizePgn = (text) => String(text).replace(/\r\n/g, '\n').trim();

async function waitIdle(page, timeout = 30000) {
  await page.waitForFunction(() => {
    const s = window.__QINGLAN3D__?.getSnapshot();
    return s && !s.thinking && !s.animating && !s.hintLoading;
  }, null, { timeout });
}

async function waitEval(page, timeout = 15000) {
  await page.waitForFunction(() => {
    const s = window.__QINGLAN3D__?.getSnapshot();
    return s && s.lastEval && !s.thinking && !s.animating && !s.hintLoading;
  }, null, { timeout });
}

async function waitHistoryIdle(page, minLength, timeout = 30000) {
  await page.waitForFunction((min) => {
    const s = window.__QINGLAN3D__?.getSnapshot();
    return s && (s.gameOver || (s.history.length >= min && !s.thinking && !s.animating && !s.hintLoading));
  }, minLength, { timeout });
  await waitIdle(page, timeout);
  await waitEval(page, timeout);
}

async function waitFlipDone(page, timeout = 8000) {
  await page.waitForFunction(() => {
    const s = window.__QINGLAN3D__?.getSnapshot();
    return s && !s.flipping;
  }, null, { timeout });
  await waitMs(page, 80);
}

async function point(page, square, y) {
  const p = await page.evaluate(([sq, yy]) => window.__QINGLAN3D__.squareToScreen(sq, yy), [square, y]);
  if (!p.visible) throw new Error(`square ${square} is not visible`);
  return p;
}

async function assertCanvasAt(page, p, label) {
  const hit = await page.evaluate(([x, y]) => {
    const el = document.elementFromPoint(x, y);
    return el ? { id: el.id, tag: el.tagName, cls: el.className } : null;
  }, [p.x, p.y]);
  if (!hit || hit.tag !== 'CANVAS') {
    throw new Error(`${label}: canvas is covered by ${JSON.stringify(hit)} at ${p.x.toFixed(1)},${p.y.toFixed(1)}`);
  }
}

async function clickSquare(page, square, y = 0.72) {
  const p = await point(page, square, y);
  await assertCanvasAt(page, p, `click ${square}@${y}`);
  await page.mouse.click(p.x, p.y);
}

async function clickTile(page, square) {
  const p = await page.evaluate((sq) => window.__QINGLAN3D__.clickPointForSquare(sq), square);
  if (!p.visible) throw new Error(`target square ${square} is not visible`);
  await assertCanvasAt(page, p, `tile ${square}`);
  await page.mouse.click(p.x, p.y);
}

async function dragSquare(page, from, to, fromY = 0.72, toY = 0.1) {
  const a = await point(page, from, fromY);
  const b = await point(page, to, toY);
  await assertCanvasAt(page, a, `drag from ${from}`);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(a.x + 5, a.y - 10, { steps: 4 });
  await page.mouse.move(b.x, b.y, { steps: 14 });
  await waitMs(page, 80);
  await page.mouse.up();
}

async function waitPost(enginePosts, predicate, timeout = 12000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const hit = enginePosts.find(predicate);
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('Timed out waiting for an engine POST');
}

async function ensureCanonicalView(page, side = 'w') {
  const target = side === 'w' ? [0, 11.4, 11.6] : [0, 11.4, -11.6];
  for (let i = 0; i < 4; i++) {
    const s = await snap(page);
    const p = s.render.cameraPosition;
    const atTarget = Math.abs(p.x - target[0]) < 0.05 && Math.abs(p.y - target[1]) < 0.05 && Math.abs(p.z - target[2]) < 0.05;
    if (atTarget && s.render.cameraSide === side) return;
    await page.locator('#btn-flip').click();
    await waitFlipDone(page);
  }
  const s = await snap(page);
  expect(s.render.cameraSide === side, `camera settles on ${side === 'w' ? 'white' : 'black'} view`, s.render.cameraPosition);
}

async function openHistory(page) {
  await page.locator('#nav-history').click();
  await page.waitForFunction(() => !document.getElementById('history-modal').hidden, null, { timeout: 4000 });
}

async function openSetup(page) {
  const s = await snap(page);
  if (s.view !== 'setup') {
    if (s.view === 'home') {
      await page.locator(s.hasGame ? '#home-secondary-btn' : '#home-primary-btn').click();
    } else {
      await page.locator('#site-cta').click();
    }
  }
  await page.waitForFunction(() => window.__QINGLAN3D__?.getSnapshot().view === 'setup', null, { timeout: 10000 });
  await waitMs(page, 160);
}

async function startFromSetup(page) {
  await page.locator('#start-game-btn').click();
  await page.waitForFunction(() => {
    const s = window.__QINGLAN3D__?.getSnapshot();
    return s && s.view === 'game' && s.hasGame;
  }, null, { timeout: 10000 });
  await page.waitForFunction(() => document.getElementById('loading').hidden, null, { timeout: 20000 });
  await page.waitForFunction(() => window.__QINGLAN3D__.getSnapshot().engineReady === true, null, { timeout: 15000 });
  await waitMs(page, 180);
}

async function startFreshGame(page, opts = {}) {
  await openSetup(page);
  if (opts.color) await page.locator(`[data-color="${opts.color}"]`).click();
  if (opts.engine) await page.locator(`.engine-segmented [data-engine="${opts.engine}"]`).click();
  if (opts.difficulty) await page.locator(`[data-difficulty="${opts.difficulty}"]`).click();
  if (opts.timeMs != null) await page.locator(`[data-time="${opts.timeMs}"]`).click();
  if (opts.singleThread !== undefined) {
    const checked = await page.locator('#single-thread').isChecked();
    if (checked !== opts.singleThread) await page.locator('.switch-wrap').click();
  }
  await startFromSetup(page);
}

async function closeHistoryIfOpen(page) {
  if (await page.evaluate(() => !document.getElementById('history-modal').hidden)) {
    await page.locator('#history-close').click();
    await page.waitForFunction(() => document.getElementById('history-modal').hidden, null, { timeout: 4000 });
  }
}

async function importGame(page, text) {
  await openHistory(page);
  await page.locator('#history-import-toggle').click();
  await page.locator('#import-textarea').fill(text);
  await page.locator('#import-save').click();
  await page.waitForFunction(() => {
    const s = window.__QINGLAN3D__?.getSnapshot();
    return s && s.review.active && !s.modal.history;
  }, null, { timeout: 6000 });
  await waitMs(page, 120);
}

async function exitReviewViaButton(page) {
  await page.locator('#rev-exit').click();
  await page.waitForFunction(() => {
    const s = window.__QINGLAN3D__?.getSnapshot();
    return s && !s.review.active;
  }, null, { timeout: 4000 });
  // Exiting review re-requests an evaluation; give the pointer events a beat
  // so the next board click cannot race the review teardown / GL frame.
  await waitMs(page, 180);
}

async function makeHintedMove(page, { waitReply = true, expectedLength = null } = {}) {
  await waitIdle(page);
  await page.locator('#btn-hint').click();
  await page.waitForFunction(() => {
    const s = window.__QINGLAN3D__?.getSnapshot();
    return s && s.hint && !s.hintLoading;
  }, null, { timeout: 15000 });
  const s0 = await snap(page);
  const hint = s0.hint;
  const before = s0.history.length;
  await clickTile(page, hint.to);
  await waitMs(page, 180);
  let s1 = await snap(page);
  if (s1.modal.promotion) {
    await page.locator(`#promotion-modal [data-promo="${hint.promotion || 'q'}"]`).click();
    await waitMs(page, 120);
    s1 = await snap(page);
  }
  if (s1.history.length !== before + 1) {
    throw new Error(`hinted move ${hint.from}${hint.to} did not register (history ${before} -> ${s1.history.length}, selected=${s1.selected}, modal=${JSON.stringify(s1.modal)})`);
  }
  if (waitReply) {
    await page.waitForFunction((min) => {
      const s = window.__QINGLAN3D__?.getSnapshot();
      return s && (s.gameOver || (s.history.length >= min && !s.thinking && !s.animating && !s.hintLoading));
    }, before + 2, { timeout: 30000 });
    await waitIdle(page);
    if (!(await snap(page)).gameOver) await waitEval(page);
  }
  return hint;
}

async function expectNoErrors(page, errors, externalRequests, stage) {
  await waitMs(page, 150);
  expect(errors.length === 0, `no console errors or page errors (${stage})`, errors);
  expect(externalRequests.length === 0, `no external network requests (${stage})`, externalRequests);
}

// ---------------------------------------------------------------------------
// Landing page, setup selection, about page and hash routing
// ---------------------------------------------------------------------------

async function runLandingFlow() {
  console.log('\n== Landing, setup, about and routing flow ==');
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
  await context.addInitScript(() => { try { localStorage.clear(); } catch (err) { /* ignore */ } });
  const { page, errors, enginePosts, externalRequests } = await openRaw(context);
  await page.waitForFunction(() => document.getElementById('engine-badge-text').textContent === '本地引擎', null, { timeout: 15000 });
  await waitMs(page, 200);
  let s = await snap(page);
  expect(s.view === 'home' && s.hasGame === false, 'first visit opens on the home landing page without a game', { view: s.view, hasGame: s.hasGame });
  expect(s.render.webgl2 === false && s.render.pieceCount === 0, 'home page does not initialise WebGL before entering a game', s.render);
  expect(await page.locator('#view-home').isVisible() && await page.locator('#view-setup').isHidden()
    && await page.locator('#view-game').isHidden() && await page.locator('#view-about').isHidden(),
  'only the landing view is visible on a first visit');
  expect(await page.locator('#site-header').isVisible() && await page.locator('.site-nav > *').count() === 4,
    'header exposes home / play / history / about navigation', await page.locator('.site-nav > *').count());
  expect((await page.locator('#site-header .brand-text').innerText()).includes('青岚棋局')
    && (await page.locator('#site-header .brand-text').innerText()).includes('QINGLAN CHESS'),
  'brand lockup shows the Chinese and English wordmark');
  expect(await page.locator('.feature-card').count() === 4 && await page.locator('.step-card').count() === 3,
    'landing page renders four feature cards and three how-it-works steps',
    { features: await page.locator('.feature-card').count(), steps: await page.locator('.step-card').count() });
  const heroCopy = await page.locator('.hero').innerText();
  expect(heroCopy.includes('下一盘好棋') && heroCopy.includes('看懂每一手'), 'hero carries the product headline', heroCopy.slice(0, 80));
  expect(await page.locator('.feature-card').allInnerTexts().then((items) => items.join(' ').includes('离线双语教练') && items.join(' ').includes('3D 棋盘')),
    'feature cards describe the local engine, 3D board, coach and privacy');
  await page.waitForFunction(() => {
    const img = document.getElementById('hero-image');
    return img && img.complete && img.naturalWidth > 0;
  }, null, { timeout: 6000 });
  expect(await page.locator('#hero-image').evaluate((img) => img.naturalWidth >= 1200), 'hero shows the captured 3D workspace image');
  expect((await textOf(page, 'site-cta')) === '开始对弈' && await page.locator('#site-cta').isVisible(), 'header CTA offers to start a game on the landing page');
  expect(await page.locator('#site-footer').isVisible() && (await page.locator('#site-footer').innerText()).includes('本地国际象棋工作台'), 'footer is visible on marketing pages');
  await waitMs(page, 350);
  await page.screenshot({ path: path.join(OUT, '01-home.png') });

  // History is reachable from the header before any game exists.
  await page.locator('#nav-history').click();
  await page.waitForFunction(() => !document.getElementById('history-modal').hidden, null, { timeout: 4000 });
  expect((await page.locator('#history-list').innerText()).includes('还没有历史对局'), 'header history opens an empty local library on first visit');
  await page.locator('#history-close').click();
  await page.waitForFunction(() => document.getElementById('history-modal').hidden, null, { timeout: 4000 });

  // About page.
  await page.locator('#nav-about').click();
  await page.waitForFunction(() => window.__QINGLAN3D__?.getSnapshot().view === 'about', null, { timeout: 5000 });
  expect(page.url().endsWith('#/about'), 'about navigation updates the hash route', page.url());
  const aboutText = await page.locator('#view-about').innerText();
  expect(aboutText.includes('关于青岚棋局') && aboutText.includes('技术') && aboutText.includes('许可与归属')
    && aboutText.includes('SFNNv1') && aboutText.includes('GPL-3.0+') && aboutText.includes('Porcelain × Forest'),
  'about page documents the product, engine, licence and design language');
  expect((await page.locator('#view-about .about-item').count()) === 4 && await page.locator('#about-start-btn').isVisible(), 'about page lists four technical pillars and a start action');
  expect(await page.locator('#site-footer').isVisible(), 'footer remains available on the about page');
  await waitMs(page, 300);
  await page.screenshot({ path: path.join(OUT, '02-about.png') });

  await page.locator('#footer-history-btn').click();
  await page.waitForFunction(() => !document.getElementById('history-modal').hidden, null, { timeout: 4000 });
  await page.locator('#history-close-2').click();
  await page.waitForFunction(() => document.getElementById('history-modal').hidden, null, { timeout: 4000 });
  expect((await snap(page)).view === 'about' && (await snap(page)).modal.history === false, 'footer history button opens the library and closing returns to the about page');

  // Nav "对弈" from a marketing page goes to setup when no game exists.
  await page.locator('#nav-play').click();
  await page.waitForFunction(() => window.__QINGLAN3D__?.getSnapshot().view === 'setup', null, { timeout: 5000 });
  expect(page.url().endsWith('#/setup') && await page.locator('#view-setup').isVisible(), 'nav play opens the selection page when there is no game', page.url());
  expect((await snap(page)).render.webgl2 === false, 'opening the setup page still does not initialise WebGL');
  expect((await page.locator('#setup-notice').isHidden()) && !(await page.locator('#start-game-btn').isDisabled()), 'fresh setup page has no resume notice and a ready start button');

  // Setup defaults mirror a clean first-run configuration.
  const setupDefaults = {
    color: await page.locator('[data-color="w"]').getAttribute('aria-pressed'),
    black: await page.locator('#color-black').getAttribute('aria-pressed'),
    engine21: await page.locator('.engine-segmented [data-engine="2.1"]').getAttribute('aria-pressed'),
    engine20: await page.locator('.engine-segmented [data-engine="2.0"]').getAttribute('aria-pressed'),
    difficulty: await page.locator('[data-difficulty="full"]').getAttribute('aria-pressed'),
    time1000: await page.locator('[data-time="1000"]').getAttribute('aria-pressed'),
    time500: await page.locator('[data-time="500"]').getAttribute('aria-pressed'),
    singleThread: await page.locator('#single-thread').isChecked(),
  };
  expect(setupDefaults.color === 'true' && setupDefaults.black === 'false' && setupDefaults.engine21 === 'true'
    && setupDefaults.engine20 === 'false' && setupDefaults.difficulty === 'true' && setupDefaults.time1000 === 'true'
    && setupDefaults.time500 === 'false' && setupDefaults.singleThread === true,
  'setup defaults: White, Qinglan 2.1, full strength, 1000 ms, single thread', setupDefaults);
  expect(await page.locator('[data-time]').evaluateAll((els) => els.every((el) => !el.disabled)), 'all move-time options are enabled for full strength');
  expect(await page.locator('#summary-color').innerText() === '白方' && await page.locator('#summary-engine').innerText() === '青岚 2.1'
    && await page.locator('#summary-difficulty').innerText() === '满强度' && await page.locator('#summary-time').innerText() === '1 秒'
    && await page.locator('#summary-threads').innerText() === '单线程',
  'summary card reflects the default configuration');
  await page.screenshot({ path: path.join(OUT, '03-setup.png') });

  // Pending selections only change the setup draft, never the active game or storage.
  await page.locator('#color-black').click();
  await page.locator('[data-difficulty="depth3"]').click();
  await page.locator('.engine-segmented [data-engine="2.0"]').click();
  await waitMs(page, 120);
  s = await snap(page);
  expect(s.setup.humanColor === 'b' && s.setup.difficulty === 'depth3' && s.setup.engineVersion === '2.0', 'setup draft updates as options are chosen', s.setup);
  expect(s.humanColor === 'w' && s.difficulty === 'full' && s.engineVersion === '2.1', 'active game configuration is untouched while choosing on the setup page', { humanColor: s.humanColor, difficulty: s.difficulty, engineVersion: s.engineVersion });
  expect(await page.locator('[data-time]').evaluateAll((els) => els.every((el) => el.disabled)) && await page.locator('#time-group').evaluate((el) => el.classList.contains('is-disabled')),
    'depth-limited strength disables every move-time option');
  expect(await page.locator('#summary-color').innerText() === '黑方' && await page.locator('#summary-engine').innerText() === '青岚 2.0'
    && await page.locator('#summary-difficulty').innerText() === '进阶 · 深度 3' && await page.locator('#summary-time').innerText() === '不适用'
    && await page.locator('#summary-threads').innerText() === '单线程',
  'summary card follows the draft (Black, Qinglan 2.0, depth 3, time N/A, single thread)');
  expect(await page.locator('#difficulty-full-note').innerText() === '青岚 2.0 · 每步 1 秒' && (await page.locator('#engine-note').innerText()).includes('SFNNv1'),
    'engine and difficulty notes update together');
  expect(await page.locator('#color-black').getAttribute('aria-pressed') === 'true' && await page.locator('[data-difficulty="depth3"]').getAttribute('aria-pressed') === 'true'
    && await page.locator('.engine-segmented [data-engine="2.0"]').getAttribute('aria-pressed') === 'true',
  'selected setup cards expose aria-pressed=true');
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('qinglan')).length) === 0 && await page.evaluate(() => localStorage.getItem('qinglan3d_engine_v1')) === null,
    'browsing the setup page writes nothing to localStorage before a game starts');
  await page.screenshot({ path: path.join(OUT, '04-setup-selected.png') });

  // Configure a full-strength 4-thread game, then start it.
  await page.locator('[data-difficulty="full"]').click();
  await page.locator('[data-time="500"]').click();
  await page.locator('.switch-wrap').click();
  await page.locator('#color-white').click();
  await waitMs(page, 120);
  expect(await page.locator('[data-time]').evaluateAll((els) => els.every((el) => !el.disabled)) && await page.locator('[data-time="500"]').getAttribute('aria-pressed') === 'true',
    'returning to full strength re-enables time options and keeps the 500 ms draft');
  expect(!(await page.locator('#single-thread').isChecked()) && await page.locator('#summary-time').innerText() === '0.5 秒' && await page.locator('#summary-threads').innerText() === '4 线程',
    'summary reflects the 500 ms / 4-thread draft');
  expect((await snap(page)).threads === 1, 'changing the thread switch on setup does not change the current thread setting before starting');
  enginePosts.length = 0;
  await page.locator('#start-game-btn').click();
  await page.waitForFunction(() => window.__QINGLAN3D__?.getSnapshot().view === 'game', null, { timeout: 10000 });
  await page.waitForFunction(() => document.getElementById('loading').hidden, null, { timeout: 20000 });
  await page.waitForFunction(() => window.__QINGLAN3D__?.getSnapshot().render.pieceCount === 32, null, { timeout: 30000 });
  await page.waitForFunction(() => window.__QINGLAN3D__.getEngineInfo().badge === '本地引擎', null, { timeout: 15000 });
  await waitEval(page);
  s = await snap(page);
  expect(s.view === 'game' && s.hasGame === true && page.url().endsWith('#/game'), 'starting from setup opens the game workspace route', page.url());
  expect(s.humanColor === 'w' && s.engineVersion === '2.0' && s.difficulty === 'full' && s.timeMs === 500 && s.singleThread === false && s.threads === 4,
    'the game starts with the configuration chosen on the setup page', { color: s.humanColor, engine: s.engineVersion, difficulty: s.difficulty, time: s.timeMs, threads: s.threads });
  expect(s.render.webgl2 === true && s.render.pieceCount === 32 && s.history.length === 0, '3D board is initialised and a fresh game begins on start', { webgl2: s.render.webgl2, pieces: s.render.pieceCount, history: s.history.length });
  const stored = await page.evaluate(() => Object.fromEntries(Object.entries(localStorage).filter(([k]) => k.startsWith('qinglan'))));
  expect(stored.qinglan3d_human_color_v1 === 'w' && stored.qinglan3d_engine_v1 === '2.0' && stored.qinglan3d_difficulty_v1 === 'full'
    && stored.qinglan3d_time_ms_v1 === '500' && stored.qinglan_single_thread_v1 === '0',
  'starting a game persists the chosen setup configuration', stored);
  expect(enginePosts.length > 0 && enginePosts.every((p) => p.engine === '2.0' && p.threads === 4), 'first engine work after setup uses the selected engine and 4 threads', enginePosts.map((p) => ({ engine: p.engine, threads: p.threads, maxDepth: p.maxDepth })));
  expect(await page.locator('#site-footer').isHidden() && (await textOf(page, 'site-cta')) === '新对局', 'game workspace hides the marketing footer and offers New Game in the header');
  await waitMs(page, 350);
  await page.screenshot({ path: path.join(OUT, '05-game-started-from-setup.png') });

  // Play one move so we can verify game state survives navigation.
  await clickSquare(page, 'e2', 0.72);
  await clickTile(page, 'e4');
  await waitHistoryIdle(page, 2);
  s = await snap(page);
  expect(s.history.length === 2 && s.history[0].san === 'e4' && s.history[1].color === 'b', 'a move and the Qinglan reply are recorded in the started game', s.history.map((h) => h.san));

  // Returning to setup from an active game shows the resume notice.
  await page.locator('#site-cta').click();
  await page.waitForFunction(() => window.__QINGLAN3D__?.getSnapshot().view === 'setup', null, { timeout: 5000 });
  expect(await page.locator('#setup-notice').isVisible() && await page.locator('#summary-engine').innerText() === '青岚 2.0'
    && await page.locator('#summary-time').innerText() === '0.5 秒' && await page.locator('#summary-threads').innerText() === '4 线程',
  'setup opened from a game shows the resume notice and the active configuration', { notice: await page.locator('#setup-notice').isVisible(), engine: await page.locator('#summary-engine').innerText() });
  await page.screenshot({ path: path.join(OUT, '06-setup-with-active-game.png') });

  // Pending changes on setup are discarded when leaving without starting.
  await page.locator('#color-black').click();
  await page.locator('.engine-segmented [data-engine="1.7"]').click();
  await waitMs(page, 100);
  s = await snap(page);
  expect(s.setup.humanColor === 'b' && s.setup.engineVersion === '1.7' && s.humanColor === 'w' && s.engineVersion === '2.0',
    'editing setup while a game is active keeps the draft separate from the active game', { draft: s.setup, active: { color: s.humanColor, engine: s.engineVersion } });
  expect(await page.evaluate(() => localStorage.getItem('qinglan3d_engine_v1')) === '2.0' && await page.evaluate(() => localStorage.getItem('qinglan3d_human_color_v1')) === 'w',
    'pending setup edits do not overwrite persisted active settings');

  await page.locator('#site-brand-home').click();
  await page.waitForFunction(() => window.__QINGLAN3D__?.getSnapshot().view === 'home', null, { timeout: 5000 });
  s = await snap(page);
  expect(s.hasGame === true && (await textOf(page, 'home-primary-btn')) === '继续当前对局' && (await textOf(page, 'home-secondary-btn')) === '开始新对局'
    && (await textOf(page, 'home-bottom-start-btn')) === '继续当前对局' && (await textOf(page, 'site-cta')) === '继续当前对局',
  'landing actions switch to continue / new game once a game exists', { primary: await textOf(page, 'home-primary-btn'), secondary: await textOf(page, 'home-secondary-btn'), cta: await textOf(page, 'site-cta') });
  expect(await page.locator('#nav-play').getAttribute('href') === '#/game', 'header play link points at the active game once one exists');
  await page.locator('#home-primary-btn').click();
  await page.waitForFunction(() => window.__QINGLAN3D__?.getSnapshot().view === 'game', null, { timeout: 5000 });
  s = await snap(page);
  expect(s.view === 'game' && s.hasGame === true && s.history.length === 2 && s.humanColor === 'w' && s.engineVersion === '2.0',
    'continuing from the landing page resumes the same game with its moves and active configuration', { history: s.history.length, color: s.humanColor, engine: s.engineVersion });
  await waitIdle(page);
  await waitEval(page);
  await page.screenshot({ path: path.join(OUT, '07-game-resumed.png') });

  // Resume button on setup returns to the same game as well.
  await page.locator('#site-cta').click();
  await page.waitForFunction(() => window.__QINGLAN3D__?.getSnapshot().view === 'setup', null, { timeout: 5000 });
  await page.locator('#setup-resume-btn').click();
  await page.waitForFunction(() => window.__QINGLAN3D__?.getSnapshot().view === 'game', null, { timeout: 5000 });
  await waitMs(page, 250);
  s = await snap(page);
  expect(s.history.length === 2 && s.humanColor === 'w' && s.engineVersion === '2.0' && !s.review.active, '返回当前对局 resumes the game instead of starting a new one');

  // ---- Global language switch: header control on every page -----------------
  await waitIdle(page);
  await waitEval(page);
  expect(await page.locator('#lang-switch').isVisible() && await page.locator('#lang-zh').getAttribute('aria-pressed') === 'true'
    && await page.locator('#lang-en').getAttribute('aria-pressed') === 'false', 'language switch is visible in the header and defaults to Chinese');
  await page.locator('#lang-en').click();
  await page.waitForFunction(() => window.__QINGLAN3D__?.getSnapshot().lang === 'en', null, { timeout: 4000 });
  await waitMs(page, 300);
  s = await snap(page);
  expect(s.lang === 'en' && await page.evaluate(() => document.documentElement.lang) === 'en' && page.url().endsWith('#/game'),
    'switching to English updates the document language without leaving the workspace', { lang: s.lang, url: page.url() });
  expect(await page.evaluate(() => localStorage.getItem('qinglan3d_lang_v1')) === 'en', 'language choice is persisted');
  expect(await page.locator('#nav-home').innerText() === 'Home' && await page.locator('#nav-play').innerText() === 'Play'
    && await page.locator('#nav-history').innerText() === 'History' && await page.locator('#nav-about').innerText() === 'About',
  'header navigation is translated');
  expect(await page.locator('#view-chip').innerText() === 'White view' && (await textOf(page, 'status-title')) === 'Your move'
    && await page.locator('#btn-undo').innerText() === 'Undo' && (await page.locator('#btn-coach').innerText()).includes('Coach review'),
  'game chips, status and action bar follow the language switch', { view: await page.locator('#view-chip').innerText(), status: await textOf(page, 'status-title'), undo: await page.locator('#btn-undo').innerText() });
  expect(await page.locator('#human-badge').innerText() === 'You are White' && await page.locator('#engine-seat-meta').innerText() === 'Black · UCI bridge'
    && await page.locator('#move-count').innerText() === '2 plies' && (await textOf(page, 'engine-meta')).startsWith('Move search · 4 threads'),
  'seat cards, move count and move-search meta are translated', { badge: await page.locator('#human-badge').innerText(), meta: await textOf(page, 'engine-meta') });
  expect(await page.locator('#engine-seat-name').innerText() === 'Qinglan 2.0' && (await textOf(page, 'site-cta')) === 'New game'
    && (await page.title()) === 'Play · Qinglan Chess', 'engine name, header CTA and document title are English');
  await page.screenshot({ path: path.join(OUT, '08-game-english.png') });

  await page.locator('#site-brand-home').click();
  await page.waitForFunction(() => window.__QINGLAN3D__?.getSnapshot().view === 'home', null, { timeout: 5000 });
  await page.waitForFunction(() => {
    const img = document.getElementById('hero-image');
    return img && img.getAttribute('src').includes('hero-board-en.png') && img.complete && img.naturalWidth > 0;
  }, null, { timeout: 6000 });
  await waitMs(page, 250);
  expect((await page.locator('.hero').innerText()).includes('Play a good game') && (await page.locator('.hero').innerText()).includes('understand every move')
    && (await textOf(page, 'home-primary-btn')) === 'Resume game' && (await textOf(page, 'home-secondary-btn')) === 'New game'
    && (await page.title()) === 'Qinglan Chess · Local Chess Workspace'
    && (await page.locator('#hero-image').getAttribute('src')).includes('hero-board-en.png'),
  'home headline, hero image, CTAs and title switch to English', { title: await page.title(), hero: await page.locator('#hero-image').getAttribute('src') });
  await page.screenshot({ path: path.join(OUT, '09-home-english.png') });
  await page.locator('#nav-about').click();
  await page.waitForFunction(() => window.__QINGLAN3D__?.getSnapshot().view === 'about', null, { timeout: 5000 });
  const aboutEn = await page.locator('#view-about').innerText();
  expect(aboutEn.includes('About Qinglan Chess') && aboutEn.includes('Technology & implementation') && aboutEn.includes('Licences & attribution')
    && aboutEn.includes('Qinglan engine: MIT License') && !aboutEn.includes('关于青岚棋局'), 'about page is fully translated');
  await page.screenshot({ path: path.join(OUT, '10-about-english.png') });
  await page.locator('#about-start-btn').click();
  await page.waitForFunction(() => window.__QINGLAN3D__?.getSnapshot().view === 'setup', null, { timeout: 5000 });
  await waitMs(page, 250);
  expect(await page.locator('#summary-color').innerText() === 'White' && await page.locator('#summary-engine').innerText() === 'Qinglan 2.0'
    && await page.locator('#summary-difficulty').innerText() === 'Full strength' && await page.locator('#summary-time').innerText() === '0.5 s'
    && await page.locator('#summary-threads').innerText() === '4 threads' && await page.locator('#start-game-btn').innerText() === 'Start game',
  'game summary and start button follow the English draft', { summary: (await page.locator('#view-setup .summary-list').innerText()).replace(/\n/g, ' | ') });
  expect(await page.locator('#difficulty-full-note').innerText() === 'Qinglan 2.0 · 0.5 s per move' && await page.locator('#engine-note').innerText() === 'New search core · SFNNv1',
    'engine and difficulty notes are translated on the setup page');
  await page.screenshot({ path: path.join(OUT, '11-setup-english.png') });
  await page.locator('[data-difficulty="depth3"]').click();
  await waitMs(page, 150);
  expect(await page.locator('#summary-difficulty').innerText() === 'Intermediate · Depth 3' && await page.locator('#summary-time').innerText() === 'N/A'
    && await page.locator('[data-time]').evaluateAll((els) => els.every((el) => el.disabled))
    && await page.locator('#summary-threads').innerText() === '4 threads',
  'English depth-limited draft shows Intermediate · Depth 3, N/A and disabled time options');
  await page.locator('[data-difficulty="full"]').click();
  await waitMs(page, 120);

  await page.locator('#lang-zh').click();
  await page.waitForFunction(() => window.__QINGLAN3D__?.getSnapshot().lang === 'zh', null, { timeout: 4000 });
  await waitMs(page, 250);
  s = await snap(page);
  expect(await page.evaluate(() => document.documentElement.lang) === 'zh-CN' && await page.evaluate(() => localStorage.getItem('qinglan3d_lang_v1')) === 'zh'
    && await page.locator('#nav-home').innerText() === '首页' && await page.locator('#summary-color').innerText() === '白方'
    && await page.locator('#start-game-btn').innerText() === '开始对局'
    && await page.locator('#difficulty-full-note').innerText() === '青岚 2.0 · 每步 0.5 秒',
  'switching back to Chinese restores the static pages and the live summary');
  expect(s.view === 'setup' && s.hasGame === true && s.history.length === 2 && s.engineVersion === '2.0' && s.lang === 'zh',
    'language changes never touch the running game or its moves', { history: s.history.length, engine: s.engineVersion });
  await page.locator('#setup-resume-btn').click();
  await page.waitForFunction(() => window.__QINGLAN3D__?.getSnapshot().view === 'game', null, { timeout: 5000 });
  await waitMs(page, 250);
  s = await snap(page);
  expect(await page.locator('#view-chip').innerText() === '白方视角' && (await textOf(page, 'status-title')) === '轮到你走'
    && (await textOf(page, 'move-count')) === '共 2 手' && (await page.title()) === '对弈 · 青岚棋局' && s.history.length === 2,
  'game labels return to Chinese after switching back', { title: await page.title(), status: await textOf(page, 'status-title') });

  // Refresh this page's storage state inside the context: the deep link test
  // opens a new tab, and the clean-storage init script resets its localStorage.
  await expectNoErrors(page, errors, externalRequests, 'landing, setup and routing');

  // Direct deep link: #/game starts a game for bookmarks / testing.
  const deep = await openRaw(context, { hash: '#/game', expectView: 'game' });
  await deep.page.waitForFunction(() => document.getElementById('loading').hidden, null, { timeout: 20000 });
  await deep.page.waitForFunction(() => window.__QINGLAN3D__?.getSnapshot().render.pieceCount === 32, null, { timeout: 30000 });
  await deep.page.waitForFunction(() => window.__QINGLAN3D__.getEngineInfo().badge === '本地引擎', null, { timeout: 15000 });
  const deepSnap = await snap(deep.page);
  expect(deepSnap.view === 'game' && deepSnap.hasGame === true && deepSnap.render.webgl2 === true && deepSnap.history.length === 0,
    'loading #/game directly starts a fresh default game', { view: deepSnap.view, hasGame: deepSnap.hasGame, history: deepSnap.history.length });
  await expectNoErrors(deep.page, deep.errors, deep.externalRequests, 'deep link to game');
  await deep.page.close();

  // Saved English preference: a fresh context boots directly into English and
  // can start a normal English game without any Chinese UI leaking through.
  const enContext = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
  await enContext.addInitScript(() => { try { localStorage.setItem('qinglan3d_lang_v1', 'en'); } catch (err) { /* ignore */ } });
  const enApp = await openRaw(enContext);
  await enApp.page.waitForFunction(() => document.getElementById('engine-badge-text').textContent === 'Local engine', null, { timeout: 15000 });
  await enApp.page.waitForFunction(() => {
    const img = document.getElementById('hero-image');
    return img && img.complete && img.naturalWidth > 0;
  }, null, { timeout: 6000 });
  await waitMs(enApp.page, 350);
  const enHomeSnap = await snap(enApp.page);
  expect(enHomeSnap.lang === 'en' && enHomeSnap.view === 'home' && enHomeSnap.hasGame === false
    && await enApp.page.evaluate(() => document.documentElement.lang) === 'en'
    && await enApp.page.evaluate(() => !document.documentElement.classList.contains('i18n-pending')),
  'saved English preference boots onto the home page in English with the pre-paint guard cleared');
  expect((await enApp.page.locator('.hero').innerText()).includes('Play a good game')
    && (await enApp.page.locator('.site-header-right').innerText()).includes('Start a game')
    && (await enApp.page.title()) === 'Qinglan Chess · Local Chess Workspace',
  'saved English boot renders the English hero, header CTA and title');
  await enApp.page.screenshot({ path: path.join(OUT, '12-home-english-boot.png') });
  await enApp.page.locator('#home-primary-btn').click();
  await enApp.page.waitForFunction(() => window.__QINGLAN3D__?.getSnapshot().view === 'setup', null, { timeout: 5000 });
  expect(await enApp.page.locator('#summary-color').innerText() === 'White' && await enApp.page.locator('#start-game-btn').innerText() === 'Start game',
    'saved English boot shows an English setup page');
  await enApp.page.locator('#start-game-btn').click();
  await enApp.page.waitForFunction(() => window.__QINGLAN3D__?.getSnapshot().view === 'game', null, { timeout: 10000 });
  await enApp.page.waitForFunction(() => document.getElementById('loading').hidden, null, { timeout: 20000 });
  await enApp.page.waitForFunction(() => window.__QINGLAN3D__?.getSnapshot().render.pieceCount === 32, null, { timeout: 30000 });
  await enApp.page.waitForFunction(() => {
    const x = window.__QINGLAN3D__?.getSnapshot();
    return x && x.engineReady === true && x.lastEval && !x.thinking && !x.animating && !x.hintLoading;
  }, null, { timeout: 20000 });
  await waitMs(enApp.page, 300);
  const enGame = await snap(enApp.page);
  const enInfo = await enApp.page.evaluate(() => window.__QINGLAN3D__.getEngineInfo());
  expect(enGame.lang === 'en' && enGame.view === 'game' && enGame.render.webgl2 === true && enGame.engineVersion === '2.1' && enGame.threads === 1,
    'an English boot starts a normal default game with the 3D board and engine ready', { lang: enGame.lang, pieces: enGame.render.pieceCount });
  expect(enInfo.seatName === 'Qinglan 2.1' && enInfo.footer === 'Local Qinglan 2.1 · UCI bridge' && enInfo.fullLabel === 'Qinglan 2.1 (Full strength)'
    && await enApp.page.locator('#engine-seat-meta').innerText() === 'Black · UCI bridge' && await enApp.page.locator('#btn-hint').innerText() === 'Hint'
    && (await enApp.page.locator('#status-title').innerText()) === 'Your move',
  'English engine labels, seat cards, toolbar and status render in a fresh English session', enInfo);
  await enApp.page.screenshot({ path: path.join(OUT, '13-game-english-boot.png') });
  await expectNoErrors(enApp.page, enApp.errors, enApp.externalRequests, 'saved English preference');
  await enContext.close();

  await context.close();
}

// ---------------------------------------------------------------------------
// Main UI and rules flow
// ---------------------------------------------------------------------------

async function runMainUiFlow() {
  console.log('\n== Main UI flow ==');
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  const { page, errors, enginePosts, externalRequests } = await openApp(context);
  await page.screenshot({ path: path.join(OUT, '01-initial-1080p.png') });
  let s = await snap(page);
  expect(s.render.webgl2 === true, 'WebGL2 renderer is active', s.render);
  expect(s.render.pieceCount === 32, '32 pieces are on the board', s.render.pieceCount);
  expect(s.render.drawCalls > 0 && s.render.triangles > 0, 'scene has real rendered geometry', s.render);
  expect(s.engineReady === true, 'Qinglan engine bridge is connected');
  expect(s.humanColor === 'w' && s.threads === 1 && s.singleThread === true, 'defaults: human white, single thread on');
  expect(s.difficulty === 'full' && s.timeMs === 1000, 'defaults: full strength, 1000 ms per move');
  await waitEval(page);
  s = await snap(page);
  expect(s.lastEval && Number.isFinite(s.lastEval.whiteCp) && !('depth' in s.lastEval), 'initial evaluation comes from a real engine search and does not expose evaluation depth', s.lastEval);
  expect(s.lastMoveInfo === null, 'no move-search info exists before Qinglan has made a move', s.lastMoveInfo);
  expect(s.render.shadows === false && s.render.reflections === false && s.render.materialModel === 'matte-lambert', 'scene is matte with no cast shadows or reflections', s.render);
  const initialEngine = await engInfo(page);
  expect(initialEngine.depth === '—' && initialEngine.nodes === '—' && initialEngine.nps === '—', 'evaluation search does not populate depth / nodes / NPS', initialEngine);
  expect(initialEngine.evalScore !== '—' && initialEngine.meta === '等待青岚走子搜索', 'evaluation updates only the score and label, while move stats stay waiting', initialEngine);
  expect(s.engineVersion === '2.1' && s.engineLabel === '青岚 2.1', 'defaults: Qinglan 2.1 is the selected engine', { version: s.engineVersion, label: s.engineLabel });
  expect(initialEngine.seatName === '青岚 2.1' && initialEngine.footer === '本地青岚 2.1 · UCI 桥接'
    && initialEngine.fullLabel === '青岚 2.1（满强度）' && initialEngine.note.includes('SFNNv1'),
  'Qinglan 2.1 labels, footer, full-strength option and note are shown', initialEngine);
  expect(enginePosts.length > 0 && enginePosts.every((p) => p.engine === '2.1'), 'default evaluation requests target Qinglan 2.1', enginePosts.map((p) => p.engine));
  expect(Number(await page.locator('#panel').evaluate((el) => el.scrollHeight - el.clientHeight)) === 0, 'panel fits 1080p without scrolling');
  expect(await page.locator('#board-toolbar').isVisible() && await page.locator('#nav-history').isVisible(), 'game workspace shows the board action bar and global navigation');

  // Click-to-move + engine reply + evaluation refresh
  await clickSquare(page, 'e2', 0.72);
  s = await snap(page);
  expect(s.selected === 'e2' && s.legalTargets.length >= 2, 'clicking a piece selects it and shows legal targets', s.legalTargets);
  expect(s.legalTargets.some((t) => t.to === 'e4') && s.legalTargets.some((t) => t.to === 'e3'), 'pawn has e3/e4 legal targets');
  await page.screenshot({ path: path.join(OUT, '02-selected-pawn.png') });
  const firstEvalUpdatedAt = s.lastEval.updatedAt;
  await clickTile(page, 'e4');
  await waitHistoryIdle(page, 2);
  s = await snap(page);
  expect(s.history.length === 2 && s.history[0].san === 'e4' && s.history[1].color === 'b', 'human move and real Qinglan reply are recorded', s.history);
  expect(s.chessTurn !== undefined || / w /.test(s.fen), 'FEN is valid after reply', s.fen);
  expect(s.lastEval && s.lastEval.updatedAt >= firstEvalUpdatedAt && !('depth' in s.lastEval), 'evaluation refreshed after the moves without exposing evaluation depth', s.lastEval);
  const afterMoveEngine = await engInfo(page);
  expect(afterMoveEngine.evalScore !== '—' && afterMoveEngine.badge === '本地引擎', 'engine panel shows fresh data', afterMoveEngine);
  expect(afterMoveEngine.depth !== '—' && afterMoveEngine.nodes !== '—' && afterMoveEngine.nps !== '—', 'depth / nodes / NPS are populated by the real Qinglan move search', afterMoveEngine);
  expect(afterMoveEngine.meta.includes('走子搜索') && afterMoveEngine.meta.includes('单线程') && afterMoveEngine.meta.includes('引擎用时'), 'move-search meta clearly reports the last Qinglan move search', afterMoveEngine.meta);
  expect(s.lastMoveInfo && s.lastMoveInfo.depth > 0 && s.lastMoveInfo.nodes > 0 && s.lastMoveInfo.threads === 1 && s.lastMoveInfo.difficultyId === 'full', 'move-search snapshot holds real move data only', s.lastMoveInfo);
  expect((await textOf(page, 'move-list')).includes('e4'), 'move list contains the played moves');
  await page.screenshot({ path: path.join(OUT, '03-after-e4-e5.png') });

  // Undo returns to the position before the human move
  await page.locator('#btn-undo').click();
  await waitIdle(page);
  await waitEval(page);
  s = await snap(page);
  expect(s.history.length === 0, 'undo removes the human move and the engine reply', s.history);
  expect(s.fen.startsWith('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w'), 'undo restores the starting position', s.fen);
  expect(s.selected === null && s.render.pieceCount === 32, 'board is clean after undo');
  expect(await isDisabled(page, '#btn-undo'), 'undo is disabled with no human move left');
  expect((await textOf(page, 'move-list')).includes('棋局从第一步开始'), 'move list cleared after undo');
  const undoEngine = await engInfo(page);
  expect(s.lastMoveInfo === null && undoEngine.depth === '—' && undoEngine.meta === '等待青岚走子搜索', 'undo clears stale move-search depth / nodes / NPS', undoEngine);

  // Hint made from the real engine, then play the hinted move
  await makeHintedMove(page, { waitReply: true });
  s = await snap(page);
  expect(s.history.length === 2, 'hinted move plus engine reply completed', s.history);
  expect(s.hint === null, 'hint clears after the move is made');
  expect(s.lastEval && s.lastMoveInfo && s.lastMoveInfo.nodes > 0 && s.lastMoveInfo.depth > 0, 'real move-search data remains after the hinted move and reply', { lastEval: s.lastEval, lastMoveInfo: s.lastMoveInfo });

  // Fresh game from setup with the thread switch OFF: hint, evaluation and
  // move searches must all use 4 threads, and the choice is persisted on start.
  await startFreshGame(page, { singleThread: false });
  await waitIdle(page);
  await waitEval(page);
  const freshEngine = await engInfo(page);
  s = await snap(page);
  expect(s.lastMoveInfo === null && freshEngine.depth === '—' && freshEngine.nodes === '—' && freshEngine.meta === '等待青岚走子搜索', 'a new game from setup clears the previous move-search stats', freshEngine);
  expect(s.singleThread === false && s.threads === 4, 'starting with the thread switch off sets the game to 4 threads', { singleThread: s.singleThread, threads: s.threads });
  expect((await page.evaluate(() => localStorage.getItem('qinglan_single_thread_v1'))) === '0', 'single-thread choice is persisted when the game starts');
  await waitMs(page, 200);
  enginePosts.length = 0;
  await page.locator('#btn-hint').click();
  await page.waitForFunction(() => {
    const st = window.__QINGLAN3D__?.getSnapshot();
    return st && st.hint && !st.hintLoading;
  }, null, { timeout: 15000 });
  s = await snap(page);
  expect(s.hint && s.selected === s.hint.from, 'hint selects the suggested source square', s.hint);
  expect(s.legalTargets.some((t) => t.to === s.hint.to), 'hint target is a legal destination');
  const hintText = await textOf(page, 'hint-text');
  expect(/引擎推荐/.test(hintText) && /→/.test(hintText), 'hint note names the engine recommendation in Chinese', hintText);
  const hintOnlyEngine = await engInfo(page);
  expect(hintOnlyEngine.depth === '—' && hintOnlyEngine.nodes === '—' && hintOnlyEngine.nps === '—'
    && hintOnlyEngine.meta === '等待青岚走子搜索' && hintOnlyEngine.evalScore === freshEngine.evalScore,
  'hint search does not populate or overwrite depth / nodes / NPS', { freshEngine, hintOnlyEngine });
  await waitMs(page, 320);
  await page.screenshot({ path: path.join(OUT, '04-hint-arrow.png') });
  const hintPost4 = await waitPost(enginePosts, (p) => p.maxDepth === 10 && p.timeMs === 700 && p.threads === 4);
  expect(hintPost4.threads === 4, 'hint search uses 4 threads when the switch is off', hintPost4);
  await page.locator('#hint-clear').click();
  s = await snap(page);
  expect(s.hint === null && (await page.evaluate(() => document.getElementById('hint-note').hidden)), 'hint close button clears the arrow and note');

  await makeHintedMove(page, { waitReply: true });
  const movePost4 = await waitPost(enginePosts, (p) => p.maxDepth === 10 && p.timeMs === 1000 && p.mode === 1);
  expect(movePost4.threads === 4, 'with the switch off, the move search uses the original 4 threads', movePost4);
  expect(enginePosts.some((p) => p.maxDepth === 14 && p.threads === 4), 'evaluation search also uses 4 threads when the switch is off', enginePosts.map((p) => ({ maxDepth: p.maxDepth, threads: p.threads })));
  s = await snap(page);
  expect(s.lastMoveInfo && s.lastMoveInfo.threads === 4 && s.lastMoveInfo.depth > 0 && s.lastMoveInfo.nodes > 0, 'move-search stats now show the 4-thread search', s.lastMoveInfo);
  expect(s.lastEval && !('depth' in s.lastEval), 'evaluation refresh did not add evaluation depth', s.lastEval);
  let threadEngine = await engInfo(page);
  expect(threadEngine.depth !== '—' && threadEngine.nodes !== '—' && threadEngine.nps !== '—'
    && threadEngine.meta.includes('走子搜索') && threadEngine.meta.includes('4 线程'),
  'panel meta reports the 4-thread move search', threadEngine);

  // Restore single thread through setup; every search returns to 1 thread.
  enginePosts.length = 0;
  await startFreshGame(page, { singleThread: true });
  await waitIdle(page);
  await waitEval(page);
  s = await snap(page);
  expect(s.singleThread === true && s.threads === 1 && s.lastMoveInfo === null, 'starting a single-thread game resets the move search stats and thread count', { singleThread: s.singleThread, threads: s.threads });
  expect((await page.evaluate(() => localStorage.getItem('qinglan_single_thread_v1'))) === '1', 'restored single-thread choice is persisted on start');
  await waitMs(page, 200);
  enginePosts.length = 0;
  await page.locator('#btn-hint').click();
  await page.waitForFunction(() => {
    const st = window.__QINGLAN3D__?.getSnapshot();
    return st && st.hint && !st.hintLoading;
  }, null, { timeout: 15000 });
  await waitPost(enginePosts, (p) => p.maxDepth === 10 && p.timeMs === 700 && p.threads === 1);
  await page.locator('#hint-clear').click();
  await waitIdle(page);
  await waitEval(page);
  await makeHintedMove(page, { waitReply: true });
  const movePost1 = await waitPost(enginePosts, (p) => p.maxDepth === 10 && p.timeMs === 1000 && p.mode === 1);
  expect(movePost1.threads === 1, 'with single-thread on, the move search uses 1 thread', movePost1);
  expect(enginePosts.some((p) => p.maxDepth === 10 && p.timeMs === 700 && p.threads === 1), 'hint search uses 1 thread when single-thread is restored', enginePosts.map((p) => ({ maxDepth: p.maxDepth, timeMs: p.timeMs, threads: p.threads })));
  expect(enginePosts.some((p) => p.maxDepth === 14 && p.threads === 1), 'evaluation search returns to 1 thread', enginePosts.map((p) => ({ maxDepth: p.maxDepth, threads: p.threads })));
  s = await snap(page);
  expect(s.lastMoveInfo && s.lastMoveInfo.threads === 1 && s.threads === 1, 'move-search stats return to single thread', s.lastMoveInfo);
  threadEngine = await engInfo(page);
  expect(threadEngine.depth !== '—' && threadEngine.nodes !== '—' && threadEngine.meta.includes('走子搜索') && threadEngine.meta.includes('单线程'), 'panel meta reports the single-thread move search', threadEngine);

  // Orbit, zoom and flip
  await startFreshGame(page);
  await waitIdle(page);
  await waitEval(page);
  await ensureCanonicalView(page, 'w');
  const beforeCam = (await snap(page)).render;
  const canvasBox = await page.locator('#scene').boundingBox();
  const orbitStart = { x: canvasBox.x + canvasBox.width - 46, y: canvasBox.y + canvasBox.height * 0.52 };
  const hitAtOrbitStart = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.id, [orbitStart.x, orbitStart.y]);
  expect(hitAtOrbitStart === 'scene', 'orbit drag starts on empty canvas area', hitAtOrbitStart);
  await page.mouse.move(orbitStart.x, orbitStart.y);
  await page.mouse.down();
  await page.mouse.move(orbitStart.x - 170, orbitStart.y + 20, { steps: 14 });
  await page.mouse.up();
  await waitMs(page, 500);
  let camAfter = (await snap(page)).render;
  expect(Math.abs(camAfter.cameraPosition.x - beforeCam.cameraPosition.x) > 0.2 || Math.abs(camAfter.cameraPosition.z - beforeCam.cameraPosition.z) > 0.2, 'dragging empty space rotates the camera', { beforeCam, camAfter });
  await page.mouse.move(canvasBox.x + canvasBox.width * 0.5, canvasBox.y + canvasBox.height * 0.55);
  await page.mouse.wheel(0, -560);
  await waitMs(page, 500);
  camAfter = (await snap(page)).render;
  expect(Math.abs(camAfter.cameraDistance - beforeCam.cameraDistance) > 0.2, 'mouse wheel zooms the camera', { beforeDistance: beforeCam.cameraDistance, afterDistance: camAfter.cameraDistance });

  const beforeFlipSide = camAfter.cameraSide;
  await page.locator('#btn-flip').click();
  await waitFlipDone(page);
  camAfter = (await snap(page)).render;
  expect(camAfter.cameraSide !== beforeFlipSide, 'flip button switches to the opposite view', { beforeFlipSide, camAfter });
  expect((await textOf(page, 'view-chip')) === (camAfter.cameraSide === 'w' ? '白方视角' : '黑方视角'), 'view label follows the camera side');
  await ensureCanonicalView(page, 'w');
  camAfter = (await snap(page)).render;
  expect((await textOf(page, 'view-chip')) === '白方视角', 'camera returns to white perspective', await textOf(page, 'view-chip'));
  expect(Math.abs(camAfter.cameraPosition.x) < 0.05 && camAfter.cameraPosition.z > 9, 'flip settles at the canonical white camera', camAfter.cameraPosition);
  await page.screenshot({ path: path.join(OUT, '05-white-view-restored.png') });

  // Difficulty (depth-limited) is chosen on the setup page.
  await openSetup(page);
  await page.locator('[data-difficulty="depth4"]').click();
  expect(await page.locator('[data-time]').evaluateAll((els) => els.every((el) => el.disabled)), 'depth-limited level disables the time options on the setup page');
  expect(await page.locator('#summary-difficulty').innerText() === '高手 · 深度 4' && await page.locator('#summary-time').innerText() === '不适用',
    'depth-limited summary explains the depth mode', { difficulty: await page.locator('#summary-difficulty').innerText(), time: await page.locator('#summary-time').innerText() });
  expect(await page.evaluate(() => localStorage.getItem('qinglan3d_difficulty_v1')) === 'full', 'difficulty is not persisted until the game starts');
  await startFromSetup(page);
  await waitIdle(page);
  await waitEval(page);
  s = await snap(page);
  expect(s.difficulty === 'depth4', 'the depth-limited game starts with depth 4', { difficulty: s.difficulty });
  expect((await page.evaluate(() => localStorage.getItem('qinglan3d_difficulty_v1'))) === 'depth4', 'difficulty choice is persisted when the game starts');
  enginePosts.length = 0;
  await clickSquare(page, 'd2', 0.72);
  await clickTile(page, 'd4');
  await waitHistoryIdle(page, 2);
  const depthPost = await waitPost(enginePosts, (p) => p.maxDepth === 4 && p.timeMs === 0 && p.mode === 0);
  expect(depthPost.threads === 1, 'depth-limited search still respects single-thread', depthPost);
  s = await snap(page);
  expect(s.history.length === 2 && s.history[0].lan === 'd2d4' && s.history[1].color === 'b', 'depth-limited Qinglan replies', s.history);
  expect(s.lastMoveInfo && s.lastMoveInfo.difficultyId === 'depth4' && s.lastMoveInfo.depth >= 2 && s.lastMoveInfo.nodes > 0, 'real move-search stats update for the depth-limited game', s.lastMoveInfo);
  const depthEngine = await engInfo(page);
  expect(depthEngine.meta.includes('走子搜索') && depthEngine.meta.includes('引擎用时') && depthEngine.depth !== '—', 'depth-limited panel meta describes the move search', depthEngine);

  // Full strength with a custom 500 ms move time, playing as Black via setup.
  enginePosts.length = 0;
  await openSetup(page);
  await page.locator('[data-difficulty="full"]').click();
  await page.locator('[data-time="500"]').click();
  await page.locator('#color-black').click();
  expect(await page.locator('[data-time]').evaluateAll((els) => els.every((el) => !el.disabled)) && await page.locator('#summary-time').innerText() === '0.5 秒',
    'full strength re-enables time options and the summary shows 0.5 s');
  expect(await page.locator('#color-black').getAttribute('aria-pressed') === 'true', 'Black card is selected in setup');
  await startFromSetup(page);
  await waitHistoryIdle(page, 1);
  await waitFlipDone(page);
  const blackOpeningPost = await waitPost(enginePosts, (p) => p.maxDepth === 10 && p.timeMs === 500 && p.mode === 1);
  expect(blackOpeningPost.threads === 1, 'black-side opening uses standard settings and single thread', blackOpeningPost);
  s = await snap(page);
  expect(s.humanColor === 'b' && s.threads === 1 && s.timeMs === 500, 'human color/time settings updated', { color: s.humanColor, timeMs: s.timeMs });
  expect(s.history.length === 1 && s.history[0].color === 'w', 'engine opens as White when human picks Black', s.history);
  expect(s.render.cameraSide === 'b' && s.render.cameraPosition.z < -9, 'choosing Black flips camera to Black view', s.render.cameraPosition);
  expect((await textOf(page, 'view-chip')) === '黑方视角' && (await textOf(page, 'human-badge')) === '你执黑', 'Black perspective labels update');
  expect((await textOf(page, 'engine-seat-meta')).includes('执白'), 'seat labels swap colors', await textOf(page, 'engine-seat-meta'));
  expect(await isDisabled(page, '#btn-undo'), 'undo is disabled before the human has moved as Black');
  await page.waitForFunction(() => document.getElementById('turn-chip-text').textContent === '你的回合', null, { timeout: 4000 });
  await page.screenshot({ path: path.join(OUT, '06-black-view.png') });

  // New game as Black starts another game and engine opens again
  enginePosts.length = 0;
  await startFreshGame(page);
  await waitHistoryIdle(page, 1);
  await waitFlipDone(page);
  s = await snap(page);
  expect(s.humanColor === 'b' && s.history.length === 1 && s.history[0].color === 'w', 'New Game preserves Black side and engine opens again', s.history);
  expect(s.gameOver === false && s.render.cameraSide === 'b', 'new game stays in Black view');
  const newBlackPost = await waitPost(enginePosts, (p) => p.maxDepth === 10 && p.timeMs === 500 && p.mode === 1);
  expect(newBlackPost.threads === 1, 'new game as Black uses the saved 500ms/1-thread settings', newBlackPost);

  // Back to White with standard time via setup
  enginePosts.length = 0;
  await startFreshGame(page, { color: 'w', timeMs: 1000 });
  await waitIdle(page);
  await waitEval(page);
  s = await snap(page);
  expect(s.humanColor === 'w' && s.timeMs === 1000 && s.history.length === 0 && s.render.cameraSide === 'w', 'starting a White game from setup with standard time resets the match', { color: s.humanColor, time: s.timeMs, history: s.history.length });
  expect((await textOf(page, 'view-chip')) === '白方视角' && (await textOf(page, 'human-badge')) === '你执白', 'White perspective labels are restored');
  expect(s.lastMoveInfo === null && (await engInfo(page)).depth === '—', 'fresh White game clears move-search stats again');
  await ensureCanonicalView(page, 'w');
  expect(await page.evaluate(() => localStorage.getItem('qinglan3d_human_color_v1')) === 'w', 'color preference is persisted');
  expect(enginePosts.length > 0 && enginePosts.every((p) => p.engine === '2.1'), 'all requests in the default UI flow target Qinglan 2.1', enginePosts.map((p) => p.engine));
  await expectNoErrors(page, errors, externalRequests, 'main UI flow');

  // -----------------------------------------------------------------------
  // Imported positions: castling, en passant and promotion
  // -----------------------------------------------------------------------
  console.log('\n== Castling (imported position) ==');
  console.log('  -- coordinate-notation import --');
  await importGame(page, 'd2d4 d7d5 c2c4 e7e6 b1c3 g8f6 c1g5 f8e7');
  s = await snap(page);
  expect(s.review.active && s.history.length === 8 && s.history[0].san === 'd4' && s.history[7].lan === 'f8e7', 'coordinate-only notation (d2d4 ...) imports and loads in review', s.history.map((h) => h.san));
  const importedEntry = await page.evaluate(() => JSON.parse(localStorage.getItem('qinglan3d_history_v1') || '[]')[0]);
  expect(importedEntry && importedEntry.engineVersion === '2.1' && importedEntry.label.includes('青岚 2.1'), 'imported game records the active engine version', importedEntry && { engineVersion: importedEntry.engineVersion, label: importedEntry.label });
  await importGame(page, '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5');
  s = await snap(page);
  expect(s.review.active && s.history.length === 6 && s.history[5].san === 'Bc5', 'coordinate/PGN import loads six plies in review', s.history);
  expect((await textOf(page, 'rev-total')) === '6' && !(await page.locator('#review-bar').isHidden()), 'review bar shows total plies');
  await page.locator('#rev-first').click();
  s = await snap(page);
  expect(s.review.index === 0 && (await textOf(page, 'rev-step')) === '0', 'review first button jumps to move zero');
  await page.locator('#rev-next').click();
  expect((await snap(page)).review.index === 1, 'review next button advances one ply');
  await page.locator('#rev-last').click();
  expect((await snap(page)).review.index === 6, 'review last button returns to final ply');
  await page.locator('#rev-slider').evaluate((el) => { el.value = '3'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  expect((await snap(page)).review.index === 3, 'review slider seeks to a ply');
  await waitMs(page, 250);
  await page.screenshot({ path: path.join(OUT, '07-review-mode.png') });
  await page.locator('#rev-last').click();
  await exitReviewViaButton(page);
  await ensureCanonicalView(page, 'w');
  s = await snap(page);
  expect(!s.review.active && s.humanColor === 'w' && s.history.length === 6, 'leaving review restores the live imported position');
  expect(!(await isDisabled(page, '#btn-undo')), 'undo becomes available after loading past moves');
  await clickSquare(page, 'e1', 0.86);
  s = await snap(page);
  expect(s.selected === 'e1' && s.legalTargets.some((t) => t.to === 'g1'), 'white king on e1 can castle kingside', s.legalTargets);
  await clickTile(page, 'g1');
  await waitMs(page, 200);
  s = await snap(page);
  expect(s.history[6] && s.history[6].san === 'O-O', 'castling is recorded as O-O', s.history[6]);
  await waitHistoryIdle(page, 8);
  s = await snap(page);
  expect(s.history[6].san === 'O-O' && s.history[6].lan === 'e1g1', 'king moved to g1', s.history[6]);
  expect(s.fen.split(' ')[0].split('/')[7].startsWith('RNBQ1RK1'), 'final FEN shows king on g1 and rook on f1 after castling', s.fen);
  await page.screenshot({ path: path.join(OUT, '08-after-castling.png') });

  console.log('\n== En passant (imported position) ==');
  await importGame(page, '1. e4 a6 2. e5 d5');
  s = await snap(page);
  expect(s.review.active && s.history.length === 4, 'en-passant setup imported', s.history);
  await exitReviewViaButton(page);
  await ensureCanonicalView(page, 'w');
  await clickSquare(page, 'e5', 0.72);
  s = await snap(page);
  expect(s.selected === 'e5' && s.legalTargets.some((t) => t.to === 'd6' && t.capture), 'en-passant capture d6 is offered as a capture target', s.legalTargets);
  await clickTile(page, 'd6');
  await waitMs(page, 200);
  s = await snap(page);
  expect(s.history[4] && s.history[4].san === 'exd6', 'en-passant capture is recorded', s.history[4] || null);
  expect(s.fen.split(' ')[0].split('/')[2] === 'p2P4' && s.fen.split(' ')[0].split('/')[3] === '8', 'black pawn on d5 is removed and white pawn is on d6', s.fen);
  await waitHistoryIdle(page, 6);
  s = await snap(page);
  expect(s.history[4].captured === 'p' && s.history[4].flags.includes('e'), 'en-passant capture flag/captured pawn recorded', s.history[4]);
  expect(s.history.length === 6 && s.history[5].color === 'b', 'Qinglan replies normally after en passant', s.history.map((h) => h.san));
  expect((await textOf(page, 'captured-by-human')).includes('♟'), 'captured-piece tray shows the taken black pawn');
  await page.screenshot({ path: path.join(OUT, '09-after-en-passant.png') });

  console.log('\n== Promotion (imported position) ==');
  await importGame(page, '1. e4 d5 2. exd5 c6 3. dxc6 Nf6 4. cxb7 Nbd7');
  s = await snap(page);
  expect(s.review.active && s.history.length === 8 && s.fen.startsWith('r1bqkb1r/pP1npppp'), 'promotion setup has a white pawn on b7', { history: s.history.length, fen: s.fen });
  await exitReviewViaButton(page);
  await ensureCanonicalView(page, 'w');
  await clickSquare(page, 'b7', 0.72);
  await page.waitForFunction(() => window.__QINGLAN3D__?.getSnapshot().selected === 'b7', null, { timeout: 3000 });
  s = await snap(page);
  expect(s.selected === 'b7' && s.legalTargets.some((t) => t.to === 'a8' && t.promotion), 'promotion targets include promotion choices', s.legalTargets);
  await clickTile(page, 'a8');
  await page.waitForFunction(() => window.__QINGLAN3D__?.getSnapshot().modal.promotion === true, null, { timeout: 4000 });
  expect(await page.locator('#promotion-modal').isVisible(), 'promotion chooser opens on reaching the last rank');
  expect((await textOf(page, 'promotion-title')) === '选择升变棋子', 'promotion chooser is localized');
  await waitMs(page, 350);
  await page.screenshot({ path: path.join(OUT, '10-promotion-chooser.png') });
  await page.locator('#promotion-cancel').click();
  s = await snap(page);
  expect(!s.modal.promotion && s.history.length === 8 && s.selected === 'b7', 'cancel keeps the pawn on b7 without making a move');
  await clickTile(page, 'a8');
  await page.waitForFunction(() => window.__QINGLAN3D__?.getSnapshot().modal.promotion === true, null, { timeout: 4000 });
  await page.locator('#promotion-modal [data-promo="n"]').click();
  await waitMs(page, 200);
  s = await snap(page);
  expect(s.history[8] && s.history[8].promotion === 'n' && s.history[8].san === 'bxa8=N', 'underpromotion to knight is executed and recorded', s.history[8] || null);
  await waitHistoryIdle(page, 10);
  s = await snap(page);
  expect(s.fen.split(' ')[0].split('/')[0].startsWith('N2qkb1r') && s.fen.split(' ')[0].split('/')[1].startsWith('pb1npppp'), 'final FEN keeps the promoted knight on a8 after the reply', s.fen);
  expect(s.history[8].captured === 'r', 'promotion capture took the rook');
  await page.screenshot({ path: path.join(OUT, '11-after-promotion.png') });

  // Mid-game review and move-list navigation
  console.log('\n== Review, history modal, load/delete/clear ==');
  await page.locator('#btn-review').click();
  await page.waitForFunction(() => window.__QINGLAN3D__.getSnapshot().review.active, null, { timeout: 4000 });
  s = await snap(page);
  expect(s.review.active && s.review.index === s.history.length, 'Review opens at the current final ply', s.review);
  expect(await isDisabled(page, '#btn-hint'), 'hint is disabled while reviewing');
  await page.locator('#move-list .move-cell[data-ply="1"]').click();
  expect((await snap(page)).review.index === 1, 'clicking a move in review jumps to that ply');
  await waitMs(page, 250);
  await page.screenshot({ path: path.join(OUT, '12-review-imported-game.png') });
  await exitReviewViaButton(page);
  s = await snap(page);
  expect(!s.review.active && s.history.length === 10, 'review exit returns to the live final position');

  await openHistory(page);
  let itemCount = await page.locator('#history-list .history-item').count();
  expect(itemCount >= 3, 'history modal lists imported games', itemCount);
  await waitMs(page, 350);
  await page.screenshot({ path: path.join(OUT, '13-history-modal.png') });
  const firstMeta = await page.locator('#history-list .history-item .history-meta').first().innerText();
  expect(firstMeta.includes('执白') || firstMeta.includes('执黑'), 'history entries show color and result metadata', firstMeta);
  await page.locator('#history-list .history-item button[data-action="export"]').first().click();
  await page.waitForFunction(() => !document.getElementById('export-modal').hidden, null, { timeout: 4000 });
  const historyPgn = await page.locator('#export-textarea').inputValue();
  expect(historyPgn.includes('[Event "青岚棋局 · 导入棋谱"]') && historyPgn.includes('[White "白方"]')
    && historyPgn.includes('[Black "黑方"]') && historyPgn.includes('1. e4 d5 2. exd5 c6'),
  'history export builds a PGN for the stored imported game', historyPgn.slice(0, 300));
  expect((await snap(page)).modal.export === true && !(await page.locator('#history-modal').isHidden()), 'export modal opens above the history list');
  await page.locator('#export-close').click();
  await page.waitForFunction(() => document.getElementById('export-modal').hidden, null, { timeout: 4000 });
  expect(!(await page.locator('#history-modal').isHidden()), 'closing export returns to the history list');
  await page.locator('#history-list .history-item .is-delete').last().click();
  const afterDeleteCount = await page.locator('#history-list .history-item').count();
  expect(afterDeleteCount === itemCount - 1, 'deleting a history entry removes it', { before: itemCount, after: afterDeleteCount });
  await page.locator('#history-list .history-item button[data-action="load"]').first().click();
  await page.waitForFunction(() => {
    const s = window.__QINGLAN3D__?.getSnapshot();
    return s && s.review.active && !s.modal.history;
  }, null, { timeout: 6000 });
  s = await snap(page);
  expect(s.review.active && s.history.length === 8, 'loading a history entry enters its review', s.history.length);
  await exitReviewViaButton(page);
  s = await snap(page);
  expect(s.history.length === 8 && s.humanColor === 'w', 'loaded history entry becomes the live position after leaving review');

  // Clear-all confirmation
  await openHistory(page);
  page.once('dialog', (dialog) => dialog.accept());
  await page.locator('#history-clear').click();
  await page.waitForFunction(() => document.querySelectorAll('#history-list .history-item').length === 0, null, { timeout: 4000 });
  expect((await page.locator('#history-list .history-empty').innerText()).includes('还没有历史对局'), 'clear-all empties the local history list');
  await waitMs(page, 150);
  await page.screenshot({ path: path.join(OUT, '14-history-empty.png') });
  await closeHistoryIfOpen(page);
  await expectNoErrors(page, errors, externalRequests, 'rules, promotion, review and history');
  await context.close();
}

// ---------------------------------------------------------------------------
// Full game to completion using hints for the human side
// ---------------------------------------------------------------------------

async function runFullGame() {
  console.log('\n== Full game against Qinglan (hint-assisted human, depth-2 opponent) ==');
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1, acceptDownloads: true });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(BASE).origin });
  const { page, errors, externalRequests } = await openApp(context);
  await startFreshGame(page, { difficulty: 'depth2' });
  await waitIdle(page);
  await waitEval(page);
  let s = await snap(page);
  expect(s.difficulty === 'depth2', 'set beginner depth-2 opponent for a complete game');
  let movesPlayed = 0;
  const start = Date.now();
  let guard = 0;
  while (!s.gameOver && guard < 150) {
    guard++;
    const hint = await makeHintedMove(page, { waitReply: false });
    movesPlayed++;
    // Wait for either a reply-move pair or the end of the game.
    await page.waitForFunction((min) => {
      const st = window.__QINGLAN3D__?.getSnapshot();
      return st && (st.gameOver || (st.history.length >= min && !st.thinking && !st.animating && !st.hintLoading));
    }, s.history.length + 2, { timeout: 30000 });
    await waitIdle(page);
    s = await snap(page);
    if (!s.gameOver) await waitEval(page);
    if (movesPlayed % 10 === 0) console.log(`    ... ${movesPlayed} human moves, ${s.history.length} plies, last=${s.history[s.history.length - 1]?.san}`);
    if (movesPlayed === 1) await page.screenshot({ path: path.join(OUT, '15-full-game-in-progress.png') });
  }
  s = await snap(page);
  const elapsed = ((Date.now() - start) / 1000).toFixed(1);
  expect(s.gameOver === true && s.result, `game finishes with a real result after ${movesPlayed} human moves (${elapsed}s)`, { history: s.history.length, fen: s.fen });
  expect(['win', 'lose', 'draw'].includes(s.result.outcome), 'result has an outcome', s.result);
  expect(!(await page.locator('#result-banner').isHidden()), 'result banner appears at game end');
  const bannerText = await page.locator('#result-banner').innerText();
  expect(bannerText.includes(s.result.title), 'result banner shows the localized title', bannerText);
  expect(s.render.pieceCount >= 2 && s.render.pieceCount < 32, 'pieces were genuinely captured during the game', s.render.pieceCount);
  expect(s.history.length >= 2, 'full game contains recorded moves', s.history.length);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('qinglan3d_history_v1') || '[]'));
  expect(stored.length === 1 && stored[0].moves.length === s.history.length && stored[0].resultWhite === s.result.resultWhite, 'finished game is stored in local history', stored[0] && { moves: stored[0].moves.length, result: stored[0].resultWhite });
  expect(stored[0].engineVersion === '2.1' && stored[0].label.includes('青岚 2.1'), 'finished game records the Qinglan 2.1 engine in history', stored[0] && { engineVersion: stored[0].engineVersion, label: stored[0].label });
  await waitMs(page, 500);
  await page.screenshot({ path: path.join(OUT, '16-full-game-finished.png') });
  console.log(`    result: ${s.result.title} / ${s.result.outcomeText} / ${s.result.reason} / ${s.history.length} plies`);

  // Export the finished game: PGN text, clipboard copy, and .pgn download.
  await page.locator('#result-export-btn').click();
  await page.waitForFunction(() => !document.getElementById('export-modal').hidden, null, { timeout: 4000 });
  await waitMs(page, 350);
  await page.screenshot({ path: path.join(OUT, '19-export-pgn.png') });
  const gamePgn = await page.locator('#export-textarea').inputValue();
  expect(gamePgn.includes('[Event "青岚棋局 · 3D 国际象棋"]') && gamePgn.includes('[White "玩家"]')
    && gamePgn.includes('[Black "青岚 2.1"]') && gamePgn.includes(`[Result "${s.result.resultWhite}"]`)
    && gamePgn.includes('[EngineVersion "2.1"]') && gamePgn.includes('[SearchDepth "2"]'),
  'result-banner export builds a complete PGN with engine, depth and result headers', gamePgn.slice(0, 380));
  expect(gamePgn.replace(/\s+/g, ' ').includes(` ${s.history[s.history.length - 1].san} ${s.result.resultWhite}`), 'exported PGN ends with the real final move and result', gamePgn.slice(-140));
  await page.locator('#export-copy').click();
  await page.waitForFunction(() => document.getElementById('export-status').textContent.includes('已复制'), null, { timeout: 4000 });
  const clipPgn = await page.evaluate(() => navigator.clipboard.readText());
  expect(normalizePgn(clipPgn) === normalizePgn(gamePgn), 'copy button places the full PGN on the clipboard', { copied: clipPgn.length, source: gamePgn.length });
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 8000 }),
    page.locator('#export-download').click(),
  ]);
  const downloadPath = await download.path();
  const downloadText = fs.readFileSync(downloadPath, 'utf8');
  expect(/^qinglan-2\.1_\d{8}-\d{4}\.pgn$/.test(download.suggestedFilename()), 'download uses a dated .pgn filename', download.suggestedFilename());
  expect(normalizePgn(downloadText) === normalizePgn(gamePgn), 'downloaded .pgn matches the exported text', { chars: downloadText.length });
  await page.locator('#export-close-2').click();
  await page.waitForFunction(() => document.getElementById('export-modal').hidden, null, { timeout: 4000 });
  expect(!(await page.locator('#result-banner').isHidden()) && (await snap(page)).modal.export === false, 'closing export leaves the result banner in place', await snap(page).modal);

  // Result banner -> review -> exit -> new game
  await page.locator('#result-review-btn').click();
  await page.waitForFunction(() => window.__QINGLAN3D__?.getSnapshot().review.active, null, { timeout: 4000 });
  s = await snap(page);
  expect(s.review.active && s.review.index === s.history.length, 'result banner opens review at the end', s.review);
  await page.locator('#rev-export').click();
  await page.waitForFunction(() => !document.getElementById('export-modal').hidden, null, { timeout: 4000 });
  const reviewPgn = await page.locator('#export-textarea').inputValue();
  expect(reviewPgn.includes(`[Result "${s.result.resultWhite}"]`) && normalizePgn(reviewPgn) === normalizePgn(gamePgn), 'review bar exports the same complete game PGN', { review: reviewPgn.length, game: gamePgn.length });
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.getElementById('export-modal').hidden, null, { timeout: 4000 });
  expect(!(await page.locator('#review-bar').isHidden()) && (await snap(page)).review.active, 'Escape closes export without leaving review');
  await page.locator('#rev-exit').click();
  await page.waitForFunction(() => !window.__QINGLAN3D__.getSnapshot().review.active, null, { timeout: 4000 });
  expect(!(await page.locator('#result-banner').isHidden()), 'leaving review restores the result banner');
  await page.locator('#result-new-btn').click();
  await waitIdle(page);
  await waitEval(page);
  s = await snap(page);
  expect(!s.gameOver && s.history.length === 0 && s.fen.startsWith('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR'), 'New Game from the banner resets the match');
  await expectNoErrors(page, errors, externalRequests, 'full game');
  await context.close();
}

// ---------------------------------------------------------------------------
// Engine-switch flow: Qinglan 2.1 default, Qinglan 2.0 and 1.7 kept selectable
// ---------------------------------------------------------------------------

async function runEngineSwitchFlow() {
  console.log('\n== Engine switch flow (Qinglan 2.1 default, Qinglan 2.0 and 1.7 retained) ==');
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  const { page, errors, enginePosts, externalRequests } = await openApp(context);
  await waitEval(page);
  let s = await snap(page);
  let info = await engInfo(page);
  expect(s.engineVersion === '2.1' && info.seatName === '青岚 2.1' && info.footer === '本地青岚 2.1 · UCI 桥接', 'engine flow starts on Qinglan 2.1', { version: s.engineVersion, info });

  // Inspect engine toggles on the setup page before choosing a new engine.
  await openSetup(page);
  const toggles = await page.evaluate(() => [...document.querySelectorAll('.engine-segmented [data-engine]')].map((b) => b.dataset.engine));
  expect(toggles.length === 3 && toggles.join(',') === '2.1,2.0,1.7', 'all three engine toggles are present in the setup page', toggles);
  const initialToggles = await page.evaluate(() => [...document.querySelectorAll('.engine-segmented [data-engine]')].map((b) => ({
    id: b.dataset.engine,
    active: b.classList.contains('is-active'),
    pressed: b.getAttribute('aria-pressed'),
  })));
  expect(initialToggles.find((b) => b.id === '2.1')?.active && initialToggles.find((b) => b.id === '2.1')?.pressed === 'true'
    && !initialToggles.find((b) => b.id === '2.0')?.active && !initialToggles.find((b) => b.id === '1.7')?.active,
  'Qinglan 2.1 is the highlighted engine on the setup page', initialToggles);

  // Qinglan 2.0 stays available as the previous release. Choosing it on setup
  // only edits the draft; the active game stays on 2.1 until the game starts.
  await page.locator('.engine-segmented [data-engine="2.0"]').click();
  await page.waitForFunction(() => window.__QINGLAN3D__?.getSnapshot().setup.engineVersion === '2.0', null, { timeout: 4000 });
  s = await snap(page);
  expect(s.engineVersion === '2.1' && s.setup.engineVersion === '2.0' && s.history.length === 0,
    'choosing Qinglan 2.0 on setup keeps the active game on 2.1 until start', { active: s.engineVersion, draft: s.setup.engineVersion });
  expect(await page.evaluate(() => localStorage.getItem('qinglan3d_engine_v1')) === '2.1', 'draft engine choice is not persisted before starting (storage keeps the active 2.1)');
  const toggleDraft = await page.evaluate(() => [...document.querySelectorAll('.engine-segmented [data-engine]')].map((b) => ({
    id: b.dataset.engine,
    active: b.classList.contains('is-active'),
    pressed: b.getAttribute('aria-pressed'),
  })));
  expect(toggleDraft.find((b) => b.id === '2.0')?.active && toggleDraft.find((b) => b.id === '2.0')?.pressed === 'true'
    && !toggleDraft.find((b) => b.id === '2.1')?.active && !toggleDraft.find((b) => b.id === '1.7')?.active,
  'Qinglan 2.0 card is highlighted and its accessible state updates', toggleDraft);
  expect((await page.locator('#summary-engine').innerText()) === '青岚 2.0' && (await page.locator('#difficulty-full-note').innerText()).includes('青岚 2.0'),
    'setup summary and difficulty note follow the Qinglan 2.0 draft');

  enginePosts.length = 0;
  await startFromSetup(page);
  await page.waitForFunction(() => {
    const x = window.__QINGLAN3D__?.getSnapshot();
    return x && x.engineVersion === '2.0' && x.lastEval && !x.thinking && !x.animating && !x.hintLoading;
  }, null, { timeout: 30000 });
  await waitMs(page, 200);
  s = await snap(page);
  info = await engInfo(page);
  expect(s.engineVersion === '2.0' && s.engineLabel === '青岚 2.0' && s.history.length === 0,
    'starting with Qinglan 2.0 selected begins a fresh 2.0 game', { version: s.engineVersion, history: s.history.length });
  expect(info.seatName === '青岚 2.0' && info.footer === '本地青岚 2.0 · UCI 桥接'
    && info.fullLabel === '青岚 2.0（满强度）' && info.note.includes('SFNNv1'),
  'Qinglan 2.0 labels replace the 2.1 labels', info);
  expect(await page.evaluate(() => localStorage.getItem('qinglan3d_engine_v1')) === '2.0', 'Qinglan 2.0 choice is persisted when the game starts');
  const evalOld20 = await waitPost(enginePosts, (p) => p.maxDepth === 14 && p.engine === '2.0');
  expect(Boolean(evalOld20) && enginePosts.every((p) => p.engine === '2.0'), 'post-start evaluation uses Qinglan 2.0', enginePosts.map((p) => ({ maxDepth: p.maxDepth, engine: p.engine })));
  await page.screenshot({ path: path.join(OUT, '17-engine-2.0.png') });

  enginePosts.length = 0;
  await startFreshGame(page, { engine: '1.7' });
  await page.waitForFunction(() => {
    const x = window.__QINGLAN3D__?.getSnapshot();
    return x && x.engineVersion === '1.7' && x.lastEval && !x.thinking && !x.animating && !x.hintLoading;
  }, null, { timeout: 30000 });
  await waitMs(page, 200);
  s = await snap(page);
  info = await engInfo(page);
  expect(s.engineVersion === '1.7' && s.engineLabel === '青岚 1.7' && s.history.length === 0
    && s.fen.startsWith('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w'),
  'starting with Qinglan 1.7 selected begins a fresh 1.7 game', { version: s.engineVersion, history: s.history.length, fen: s.fen });
  expect(info.seatName === '青岚 1.7' && info.footer === '本地青岚 1.7 · UCI 桥接'
    && info.fullLabel === '青岚 1.7（满强度）' && info.note.includes('HCE'),
  'Qinglan 1.7 labels replace the 2.1 labels', info);
  expect(await page.evaluate(() => localStorage.getItem('qinglan3d_engine_v1')) === '1.7', 'Qinglan 1.7 choice is persisted');
  const toggle17 = await page.evaluate(() => [...document.querySelectorAll('.engine-segmented [data-engine]')].map((b) => ({
    id: b.dataset.engine,
    active: b.classList.contains('is-active'),
    pressed: b.getAttribute('aria-pressed'),
  })));
  expect(toggle17.find((b) => b.id === '1.7')?.active && toggle17.find((b) => b.id === '1.7')?.pressed === 'true'
    && !toggle17.find((b) => b.id === '2.1')?.active && !toggle17.find((b) => b.id === '2.0')?.active,
  'Qinglan 1.7 toggle is highlighted and its accessible state updates', toggle17);
  const eval17 = await waitPost(enginePosts, (p) => p.maxDepth === 14 && p.engine === '1.7');
  expect(Boolean(eval17) && enginePosts.every((p) => p.engine === '1.7'), 'post-start evaluation uses Qinglan 1.7', enginePosts.map((p) => ({ maxDepth: p.maxDepth, engine: p.engine })));
  await page.screenshot({ path: path.join(OUT, '17-engine-1.7.png') });

  // A real 1.7 move search, reply, evaluation and hint all go through 1.7.
  enginePosts.length = 0;
  await clickSquare(page, 'e2', 0.72);
  await clickTile(page, 'e4');
  await waitHistoryIdle(page, 2);
  s = await snap(page);
  const move17 = await waitPost(enginePosts, (p) => p.maxDepth === 10 && p.timeMs === 1000 && p.mode === 1 && p.engine === '1.7');
  expect(move17.engine === '1.7' && enginePosts.every((p) => p.engine === '1.7'), 'Qinglan 1.7 move search and evaluation payloads target 1.7', enginePosts.map((p) => ({ maxDepth: p.maxDepth, timeMs: p.timeMs, engine: p.engine })));
  expect(s.history.length === 2 && s.history[1].color === 'b' && s.lastMoveInfo
    && s.lastMoveInfo.engineVersion === '1.7' && s.lastMoveInfo.depth > 0 && s.lastMoveInfo.nodes > 0,
  'Qinglan 1.7 plays a real reply and reports real move stats', { history: s.history, lastMoveInfo: s.lastMoveInfo });
  const infoAfterMove = await engInfo(page);
  expect(infoAfterMove.meta.includes('走子搜索') && infoAfterMove.depth !== '—' && infoAfterMove.nodes !== '—', 'Qinglan 1.7 move stats render in the panel', infoAfterMove);

  await waitIdle(page);
  await waitEval(page);
  enginePosts.length = 0;
  await page.locator('#btn-hint').click();
  await page.waitForFunction(() => {
    const x = window.__QINGLAN3D__?.getSnapshot();
    return x && x.hint && !x.hintLoading;
  }, null, { timeout: 15000 });
  s = await snap(page);
  const hint17 = await waitPost(enginePosts, (p) => p.maxDepth === 10 && p.timeMs === 700 && p.engine === '1.7');
  expect(Boolean(hint17) && s.hint && s.legalTargets.some((t) => t.to === s.hint.to), 'Qinglan 1.7 provides a real hint for a legal move', { hint: s.hint, posts: enginePosts.map((p) => ({ maxDepth: p.maxDepth, timeMs: p.timeMs, engine: p.engine })) });
  await page.locator('#hint-clear').click();
  await waitMs(page, 250);
  await page.screenshot({ path: path.join(OUT, '18-engine-1.7-play.png') });
  await expectNoErrors(page, errors, externalRequests, 'Qinglan 1.7 play');

  enginePosts.length = 0;
  await startFreshGame(page, { engine: '2.1' });
  await page.waitForFunction(() => {
    const x = window.__QINGLAN3D__?.getSnapshot();
    return x && x.engineVersion === '2.1' && x.lastEval && !x.thinking && !x.animating && !x.hintLoading;
  }, null, { timeout: 30000 });
  await waitMs(page, 200);
  s = await snap(page);
  info = await engInfo(page);
  expect(s.engineVersion === '2.1' && s.history.length === 0 && info.seatName === '青岚 2.1'
    && info.footer === '本地青岚 2.1 · UCI 桥接' && info.fullLabel === '青岚 2.1（满强度）',
  'choosing Qinglan 2.1 again restores its labels and starts a fresh game', { version: s.engineVersion, info });
  expect(await page.evaluate(() => localStorage.getItem('qinglan3d_engine_v1')) === '2.1', 'switching back to Qinglan 2.1 is persisted on start');
  const eval21 = await waitPost(enginePosts, (p) => p.maxDepth === 14 && p.engine === '2.1');
  expect(Boolean(eval21) && enginePosts.every((p) => p.engine === '2.1'), 'post-switch-back evaluation uses Qinglan 2.1', enginePosts.map((p) => ({ maxDepth: p.maxDepth, engine: p.engine })));
  await expectNoErrors(page, errors, externalRequests, 'engine switch flow');
  await context.close();

  // A saved preference must select 1.7 again on the next page load.
  const savedContext = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  await savedContext.addInitScript(() => {
    try { localStorage.setItem('qinglan3d_engine_v1', '1.7'); } catch (err) { /* ignore */ }
  });
  const saved = await openApp(savedContext, { clearStorage: false });
  await waitEval(saved.page);
  const s2 = await snap(saved.page);
  const info2 = await engInfo(saved.page);
  expect(s2.engineVersion === '1.7' && info2.seatName === '青岚 1.7' && info2.fullLabel === '青岚 1.7（满强度）', 'saved engine preference boots directly into Qinglan 1.7', { version: s2.engineVersion, info: info2 });
  expect(saved.enginePosts.length > 0 && saved.enginePosts.every((p) => p.engine === '1.7'), 'restored preference sends evaluation requests to Qinglan 1.7', saved.enginePosts.map((p) => p.engine));
  await expectNoErrors(saved.page, saved.errors, saved.externalRequests, 'saved engine preference');
  await savedContext.close();
}

let failed = false;
const only = process.argv[2] || 'all';
try {
  if (only === 'all' || only === 'landing') await runLandingFlow();
  if (only === 'all' || only === 'main') await runMainUiFlow();
  if (only === 'all' || only === 'full') await runFullGame();
  if (only === 'all' || only === 'engine') await runEngineSwitchFlow();
} catch (err) {
  failed = true;
  console.error('\nE2E FAILURE:', err.stack || err.message);
  for (const p of await (await browser.contexts()).flatMap((c) => c.pages())) {
    try {
      const name = `failure-${Date.now()}.png`;
      await p.screenshot({ path: path.join(OUT, name), fullPage: false });
      console.error('Saved failure screenshot:', path.join(OUT, name));
    } catch (e) { /* ignore */ }
  }
} finally {
  await browser.close();
}

const passed = checks.filter((c) => c.ok).length;
console.log(`\nE2E checks passed: ${passed}; failed: ${failed ? 1 : 0}`);
if (failed) process.exit(1);

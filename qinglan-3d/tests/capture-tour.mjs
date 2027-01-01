// Visual tour + layout capture for the Porcelain × Forest redesign.
// Run with the local server on port 8140:  node tests/capture-tour.mjs
// It drives the real app (home -> setup -> a short real game -> review ->
// result -> history) and writes the curated screenshots into tests/output/.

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
if (!executablePath) throw new Error('No Edge/Chrome browser found for the tour capture.');
const pgn7 = fs.readFileSync(path.join(here, 'fixtures', 'player_vs_qinglan_7moves.pgn'), 'utf8');

const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: ['--enable-webgl', '--ignore-gpu-blocklist', '--use-angle=d3d11', '--disable-gpu-sandbox'],
});
const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
await context.addInitScript(() => { try { localStorage.clear(); } catch (err) { /* ignore */ } });
const page = await context.newPage();
const errors = [];
page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`); });
page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
page.on('request', (req) => {
  const url = req.url();
  if (!url.startsWith(BASE) && !url.startsWith('data:')) errors.push(`external request: ${url}`);
});

const snap = () => page.evaluate(() => window.__QINGLAN3D__.getSnapshot());
const waitMs = (ms) => page.waitForTimeout(ms);
const shot = (name, opts = {}) => page.screenshot({ path: path.join(OUT, name), ...opts });
const waitEval = () => page.waitForFunction(() => {
  const s = window.__QINGLAN3D__?.getSnapshot();
  return s && s.lastEval && !s.thinking && !s.animating && !s.hintLoading;
}, null, { timeout: 15000 });
const waitIdle = () => page.waitForFunction(() => {
  const s = window.__QINGLAN3D__?.getSnapshot();
  return s && !s.thinking && !s.animating && !s.hintLoading;
}, null, { timeout: 30000 });

async function play(from, to) {
  const before = (await snap()).history.length;
  const a = await page.evaluate(([sq]) => window.__QINGLAN3D__.squareToScreen(sq, 0.72), [from]);
  if (!a || !a.visible) throw new Error(`source square ${from} not visible`);
  await page.mouse.click(a.x, a.y);
  await page.waitForFunction((sq) => window.__QINGLAN3D__.getSnapshot().selected === sq, from, { timeout: 4000 });
  const b = await page.evaluate((sq) => window.__QINGLAN3D__.clickPointForSquare(sq), to);
  if (!b || !b.visible) throw new Error(`target square ${to} not visible`);
  await page.mouse.click(b.x, b.y);
  await page.waitForFunction((min) => {
    const s = window.__QINGLAN3D__?.getSnapshot();
    return s && (s.gameOver || (s.history.length >= min && !s.thinking && !s.animating && !s.hintLoading));
  }, before + 2, { timeout: 30000 });
  await waitIdle();
  if (!(await snap()).gameOver) await waitEval();
}

const layout = [];
async function captureLayout(width, height, name) {
  await page.setViewportSize({ width, height });
  await waitMs(650);
  const metrics = await page.evaluate(() => {
    const panel = document.getElementById('panel');
    const stage = document.getElementById('stage').getBoundingClientRect();
    const doc = document.documentElement;
    return {
      panelScroll: panel ? panel.scrollHeight - panel.clientHeight : null,
      horizontalOverflow: Math.max(0, doc.scrollWidth - window.innerWidth),
      stage: { w: Math.round(stage.width), h: Math.round(stage.height) },
      bodyView: document.body.dataset.view,
    };
  });
  await shot(name);
  layout.push({ viewport: `${width}x${height}`, ...metrics });
  console.log(`  layout ${width}x${height}:`, JSON.stringify(metrics));
}

try {
  console.log('\n== Home ==');
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => window.__QINGLAN3D__?.getSnapshot().view === 'home', null, { timeout: 30000 });
  await page.waitForFunction(() => document.getElementById('engine-badge-text').textContent === '本地引擎', null, { timeout: 15000 });
  await page.waitForFunction(() => { const img = document.getElementById('hero-image'); return img && img.complete && img.naturalWidth > 0; }, null, { timeout: 6000 });
  await waitMs(400);
  await shot('home.png');
  await shot('home-full.png', { fullPage: true });

  console.log('== About ==');
  await page.locator('#nav-about').click();
  await page.waitForFunction(() => window.__QINGLAN3D__?.getSnapshot().view === 'about', null, { timeout: 5000 });
  await waitMs(350);
  await shot('about.png');

  console.log('== Setup ==');
  await page.locator('#about-start-btn').click();
  await page.waitForFunction(() => window.__QINGLAN3D__?.getSnapshot().view === 'setup', null, { timeout: 5000 });
  await waitMs(350);
  await shot('setup.png');
  await page.locator('#color-black').click();
  await page.locator('[data-difficulty="depth3"]').click();
  await page.locator('.engine-segmented [data-engine="2.0"]').click();
  await waitMs(250);
  await shot('setup-selected.png');
  await page.locator('#color-white').click();
  await page.locator('[data-difficulty="full"]').click();
  await page.locator('.engine-segmented [data-engine="2.1"]').click();
  await page.locator('[data-time="1000"]').click();
  await waitMs(150);

  console.log('== English home / about / setup ==');
  await page.locator('#lang-en').click();
  await page.waitForFunction(() => window.__QINGLAN3D__.getSnapshot().lang === 'en', null, { timeout: 4000 });
  await waitMs(300);
  await shot('setup-en.png');
  await page.locator('#nav-about').click();
  await page.waitForFunction(() => window.__QINGLAN3D__?.getSnapshot().view === 'about', null, { timeout: 5000 });
  await waitMs(300);
  await shot('about-en.png');
  await page.locator('#nav-home').click();
  await page.waitForFunction(() => window.__QINGLAN3D__?.getSnapshot().view === 'home', null, { timeout: 5000 });
  await page.waitForFunction(() => {
    const img = document.getElementById('hero-image');
    return img && img.getAttribute('src').includes('hero-board-en.png') && img.complete && img.naturalWidth > 0;
  }, null, { timeout: 5000 });
  await waitMs(300);
  await shot('home-en.png');
  await page.locator('#home-primary-btn').click();
  await page.waitForFunction(() => window.__QINGLAN3D__?.getSnapshot().view === 'setup', null, { timeout: 5000 });
  await page.locator('#lang-zh').click();
  await page.waitForFunction(() => window.__QINGLAN3D__.getSnapshot().lang === 'zh', null, { timeout: 4000 });
  await waitMs(250);

  console.log('== Game: 1.e4 e5 2.Nf3 Nc6 3.Bc4 … ==');
  await page.locator('#start-game-btn').click();
  await page.waitForFunction(() => window.__QINGLAN3D__?.getSnapshot().view === 'game', null, { timeout: 10000 });
  await page.waitForFunction(() => document.getElementById('loading').hidden, null, { timeout: 20000 });
  await page.waitForFunction(() => window.__QINGLAN3D__?.getSnapshot().render.pieceCount === 32, null, { timeout: 30000 });
  await page.waitForFunction(() => window.__QINGLAN3D__.getEngineInfo().badge === '本地引擎', null, { timeout: 15000 });
  await waitEval();
  for (const [from, to] of [['e2', 'e4'], ['g1', 'f3'], ['f1', 'c4']]) await play(from, to);
  await waitIdle();
  await waitEval();
  await waitMs(500);
  const gameSnap = await snap();
  console.log('  position:', gameSnap.history.map((m) => m.san).join(' '), '| pieces:', gameSnap.render.pieceCount);
  await shot('game.png');

  console.log('== Layout checks ==');
  await captureLayout(1366, 768, 'game-1366x768.png');
  await captureLayout(1440, 900, 'game-1440x900.png');
  await captureLayout(1920, 1080, 'game-1920x1080.png');
  await page.setViewportSize({ width: 1600, height: 1000 });
  await waitMs(500);

  console.log('== English game workspace ==');
  await waitIdle();
  await waitEval();
  await page.locator('#lang-en').click();
  await page.waitForFunction(() => window.__QINGLAN3D__?.getSnapshot().lang === 'en', null, { timeout: 4000 });
  await waitMs(550);
  await shot('game-en.png');
  await page.locator('#lang-zh').click();
  await page.waitForFunction(() => window.__QINGLAN3D__.getSnapshot().lang === 'zh', null, { timeout: 4000 });
  await waitMs(450);

  console.log('== Review / result / history (7-move checkmate fixture) ==');
  await page.locator('#nav-history').click();
  await page.waitForFunction(() => !document.getElementById('history-modal').hidden, null, { timeout: 4000 });
  await page.locator('#history-import-toggle').click();
  await page.locator('#import-textarea').fill(pgn7);
  await page.locator('#import-save').click();
  await page.waitForFunction(() => {
    const s = window.__QINGLAN3D__?.getSnapshot();
    return s && s.review.active && s.history.length === 14 && !s.modal.history;
  }, null, { timeout: 20000 });
  await page.waitForFunction(() => document.getElementById('loading').hidden, null, { timeout: 20000 });
  // Let the "棋谱已导入" toast fade so the tour screenshots stay clean.
  await page.waitForFunction(() => !document.getElementById('toast').classList.contains('is-visible'), null, { timeout: 6000 });
  await waitMs(350);
  await page.locator('#rev-slider').evaluate((el) => { el.value = '9'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await waitMs(400);
  await shot('review.png');
  await page.locator('#rev-last').click();
  await waitMs(200);
  await page.locator('#rev-exit').click();
  await page.waitForFunction(() => !document.getElementById('result-banner').hidden, null, { timeout: 5000 });
  await waitMs(450);
  await shot('result.png');
  await page.locator('#nav-history').click();
  await page.waitForFunction(() => !document.getElementById('history-modal').hidden, null, { timeout: 4000 });
  await waitMs(450);
  await shot('history.png');
  await page.locator('#history-close-2').click();
  await waitMs(200);

  fs.writeFileSync(path.join(OUT, 'layout-metrics.json'), JSON.stringify({
    capturedAt: new Date().toISOString(),
    base: BASE,
    position: gameSnap.history.map((m) => m.san),
    layout,
    errors,
  }, null, 2));
  if (errors.length) throw new Error(`Errors during tour: ${errors.join(' | ')}`);
  console.log('\nTour screenshots written to tests/output/. Layout metrics saved.');
} catch (err) {
  console.error('TOUR FAILED:', err.message);
  try { await shot('_tour-failure.png'); } catch (e) { /* ignore */ }
  process.exitCode = 1;
} finally {
  await browser.close();
}

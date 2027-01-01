// End-to-end check for the offline bilingual coach report.
// Run against a local Qinglan 3D server:
//   node tests/coach-e2e.mjs
//   BASE_URL=http://127.0.0.1:8141/ node tests/coach-e2e.mjs
//
// The report language follows the site language (selected at the top of the
// page / homepage). Analysis runs on 4 threads by default with fixed depths.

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
if (!executablePath) throw new Error('No Edge/Chrome browser found for coach e2e tests.');

const pgn7 = fs.readFileSync(path.join(here, 'fixtures', 'player_vs_qinglan_7moves.pgn'), 'utf8');
const pgn35 = fs.readFileSync(path.join(here, 'fixtures', 'player_vs_qinglan_35moves.pgn'), 'utf8');

const checks = [];
function expect(condition, message, detail = '') {
  if (condition) {
    checks.push({ ok: true, message });
    console.log(`  PASS  ${message}`);
  } else {
    console.error(`  FAIL  ${message}${detail ? ` :: ${detail}` : ''}`);
    throw new Error(`CHECK FAILED: ${message}`);
  }
}

const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: ['--enable-webgl', '--ignore-gpu-blocklist', '--use-angle=d3d11', '--disable-gpu-sandbox'],
});
const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, acceptDownloads: true });
await context.addInitScript(() => { try { localStorage.clear(); } catch (err) { /* ignore */ } });
const page = await context.newPage();
const errors = [];
const externalRequests = [];
const coachPosts = [];
page.on('console', (msg) => {
  if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
});
page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
page.on('request', (req) => {
  const url = req.url();
  if (req.method() === 'POST' && url.endsWith('/coach')) coachPosts.push(req.postData() || '');
  if (!url.startsWith(BASE) && !url.startsWith('data:') && !url.startsWith('blob:')) externalRequests.push(url);
});

const snap = () => page.evaluate(() => window.__QINGLAN3D__.getSnapshot());
const innerText = (selector) => page.locator(selector).innerText();
const waitModalClosed = () => page.waitForFunction(() => document.getElementById('coach-modal').hidden, null, { timeout: 5000 });
const waitCoachReport = () => page.waitForFunction(() => {
  const s = window.__QINGLAN3D__?.getSnapshot();
  return s && s.coach.open && s.coach.hasReport && !s.coach.loading;
}, null, { timeout: 180000 });

async function importPgn(pgn, plies) {
  await page.locator('#nav-history').click();
  await page.waitForFunction(() => !document.getElementById('history-modal').hidden, null, { timeout: 5000 });
  await page.locator('#history-import-toggle').click();
  await page.locator('#import-textarea').fill(pgn);
  await page.locator('#import-save').click();
  await page.waitForFunction((n) => {
    const s = window.__QINGLAN3D__?.getSnapshot();
    return s && s.review.active && s.history.length === n && !s.modal.history;
  }, plies, { timeout: 20000 });
  await page.waitForFunction(() => document.getElementById('loading').hidden, null, { timeout: 20000 });
  await page.waitForFunction(() => {
    const s = window.__QINGLAN3D__?.getSnapshot();
    return s && !s.animating && !s.flipping;
  }, null, { timeout: 10000 });
}

async function setSiteLanguage(lang) {
  await page.locator(`#lang-${lang}`).click();
  await page.waitForFunction((value) => window.__QINGLAN3D__?.getSnapshot().lang === value, lang, { timeout: 5000 });
  await page.waitForTimeout(250);
}

try {
  console.log('\n== Open app and import the 7-move game ==');
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => window.__QINGLAN3D__?.getSnapshot().view === 'home', null, { timeout: 30000 });
  const startSnap = await snap();
  expect(startSnap.view === 'home' && startSnap.hasGame === false && startSnap.lang === 'zh', 'fresh visit starts on the redesigned home page in Chinese');
  await importPgn(pgn7, 14);

  console.log('\n== Coach from review bar (Chinese, 4 threads) ==');
  expect(await page.locator('#rev-coach').isVisible(), 'review bar exposes the coach button');
  expect(await page.locator('#coach-lang').count() === 0 && await page.locator('[data-coach-lang]').count() === 0, 'the coach panel has no independent language switch');
  await page.locator('#rev-coach').click();
  await page.waitForFunction(() => window.__QINGLAN3D__.getSnapshot().coach.open, null, { timeout: 5000 });
  expect((await innerText('#coach-title')) === '教练复盘', 'coach panel opens with Chinese title');
  expect((await snap()).coach.loading === true || (await snap()).coach.hasReport, 'coach starts loading or returns cached report');
  await waitCoachReport();
  let s = await snap();
  expect(s.lang === 'zh' && s.coach.lang === 'zh' && s.coach.threads === 4, 'Chinese coach follows the site language and analyses on 4 threads', { lang: s.lang, threads: s.coach.threads });
  const leadZh = await innerText('.coach-lead');
  expect(leadZh.includes('你执白') && leadZh.includes('你的王被将死'), 'Chinese lead describes the result', leadZh);
  expect((await page.locator('.coach-moment').count()) >= 2, 'report lists key moments for the 7-move game');
  const bodyZh = await innerText('#coach-body');
  expect(bodyZh.includes('3.f3??') && bodyZh.includes('7.Kg3??'), 'Chinese report identifies the two main blunders');
  expect(bodyZh.includes('对手杀棋线') && bodyZh.includes('Qf4#'), 'Chinese report shows the forced-mate line');
  expect(bodyZh.includes('完全离线') || bodyZh.includes('没有联网'), 'Chinese report states that it was generated offline');
  expect(bodyZh.includes('4 线程') && bodyZh.includes('多线程固定深度'), 'Chinese report footnote documents the 4-thread analysis and its reproducibility caveat', bodyZh.slice(-500));
  expect(!(await page.locator('#coach-download').isDisabled()), 'Markdown download is enabled after the report arrives');
  expect(coachPosts.length === 1, 'the first Chinese report causes exactly one coach analysis');

  console.log('\n== Switch the whole site to English; the coach follows ==');
  await page.keyboard.press('Escape');
  await waitModalClosed();
  expect((await snap()).coach.open === false, 'Escape closes the coach panel');
  expect(!(await page.evaluate(() => document.body.classList.contains('modal-open'))), 'closing the coach panel clears modal-open');
  expect((await snap()).review.active === true, 'review mode is still active after closing the coach');
  await setSiteLanguage('en');
  expect(await page.evaluate(() => localStorage.getItem('qinglan3d_lang_v1')) === 'en', 'English choice is persisted for the whole site');
  expect(await page.locator('#rev-coach').innerText() === 'Coach review', 'review bar follows the site language');
  await page.locator('#rev-coach').click();
  await page.waitForFunction(() => window.__QINGLAN3D__.getSnapshot().coach.open, null, { timeout: 5000 });
  await page.waitForFunction(() => {
    const s = window.__QINGLAN3D__.getSnapshot();
    return s.coach.open && s.coach.hasReport && !s.coach.loading;
  }, null, { timeout: 5000 });
  expect((await innerText('#coach-title')) === 'Qinglan Coach Review', 'reopening after switching to English shows the cached English report');
  expect((await snap()).coach.lang === 'en' && (await snap()).coach.threads === 4, 'the open coach report follows the site language and keeps the 4-thread analysis metadata');
  const leadEn = await innerText('.coach-lead');
  expect(leadEn.startsWith('You played White') && leadEn.includes('checkmated'), 'English lead describes the result', leadEn);
  const bodyEn = await innerText('#coach-body');
  expect(bodyEn.includes('3.f3??') && bodyEn.includes('Blunder'), 'English report keeps move notation and localised severity');
  expect(bodyEn.includes('offline') && bodyEn.includes('no external language model'), 'English report states the offline/no-LLM guarantee');
  expect(bodyEn.includes('Fixed-depth') || bodyEn.includes('fixed depth'), 'English report describes fixed-depth analysis');
  expect(bodyEn.includes('4 threads') && bodyEn.includes('Multi-threaded fixed-depth analysis can still show tiny variations'), 'English report footnote documents 4 threads and the reproducibility caveat');
  expect(coachPosts.length === 1, 'switching language reuses the cached report without another analysis', coachPosts.length);
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 10000 }),
    page.locator('#coach-download').click(),
  ]);
  const downloadPath = path.join(OUT, 'coach-7moves.en.md');
  await download.saveAs(downloadPath);
  const downloaded = fs.readFileSync(downloadPath, 'utf8');
  expect(/^qinglan-coach-en-\d{8}-\d{4}\.md$/.test(download.suggestedFilename()), 'download filename is dated and language-tagged', download.suggestedFilename());
  expect(downloaded.startsWith('# Qinglan Coach Review') && downloaded.includes('3.f3??') && downloaded.includes('Qf4#') && downloaded.includes('4 threads'), 'downloaded Markdown matches the English report and its 4-thread footnote');

  console.log('\n== Close, exit review, open from result banner (cached English) ==');
  await page.keyboard.press('Escape');
  await waitModalClosed();
  expect((await snap()).review.active === true, 'Escape leaves review untouched');
  await page.locator('#rev-exit').click();
  await page.waitForFunction(() => !document.getElementById('result-banner').hidden, null, { timeout: 5000 });
  expect((await innerText('#result-banner')).includes('Coach review'), 'English result banner exposes the coach action');
  await page.screenshot({ path: path.join(OUT, 'coach-result-banner.png') });
  await page.locator('#result-coach-btn').click();
  await page.waitForFunction(() => {
    const x = window.__QINGLAN3D__.getSnapshot();
    return x.coach.open && x.coach.hasReport && !x.coach.loading;
  }, null, { timeout: 10000 });
  expect((await innerText('#coach-body')).includes('3.f3??'), 'reopening the same game returns the cached report');
  expect(coachPosts.length === 1, 'the result-banner entry reuses the cached report');
  await page.locator('#coach-close-2').click();
  await waitModalClosed();
  expect(!(await page.locator('#result-banner').isHidden()), 'closing the coach returns to the result banner');

  console.log('\n== 35-move game in English ==');
  await importPgn(pgn35, 70);
  await page.locator('#rev-coach').click();
  await page.waitForFunction(() => window.__QINGLAN3D__.getSnapshot().coach.open, null, { timeout: 5000 });
  await page.waitForTimeout(700);
  expect((await innerText('#coach-title')) === 'Coach Review', 'English loading title is shown while analysing');
  const loadingText = await page.locator('#coach-body').innerText();
  expect(loadingText.includes('analysing') || loadingText.includes('6.Bb5'), 'coach panel shows an English loading state while analysing');
  expect(loadingText.includes('4 threads'), 'loading state mentions the 4-thread analysis');
  await waitCoachReport();
  await page.waitForTimeout(600);
  s = await snap();
  expect(s.lang === 'en' && s.coach.threads === 4, '35-move report was analysed on 4 threads', { lang: s.lang, threads: s.coach.threads });
  const en35 = await innerText('#coach-body');
  const enKeyCards = (await page.locator('.coach-moment-move').allInnerTexts()).join(' | ');
  const enMate = await page.evaluate(() => {
    for (const row of document.querySelectorAll('.coach-fact')) {
      const label = row.querySelector('.coach-fact-label')?.textContent || '';
      if (label.includes('Forced-mate line')) return row.querySelector('.coach-fact-value')?.textContent || '';
    }
    return '';
  });
  expect(enKeyCards.includes('6.Bb5?!') && enKeyCards.includes('30.g4??'), 'English report contains the stable key moments');
  expect(enMate && /#\s*$/.test(enMate.trim()) && enMate.trim().split(/\s+/).length >= 3 && en35.includes('Forced-mate line'), 'English report shows a complete forced-mate line ending in checkmate', enMate);
  expect(en35.includes('4 threads') && (en35.includes('fixed depth') || en35.includes('Fixed-depth')), 'English report documents the 4-thread fixed-depth analysis');
  expect(en35.includes('Forced mate allowed') && en35.includes('Endgame'), 'English tags are localised');
  expect((await page.locator('.coach-moment').count()) === 5, 'English report renders five key-moment cards');
  await page.screenshot({ path: path.join(OUT, 'coach-modal-en.png') });
  await page.locator('#coach-close-2').click();
  await waitModalClosed();

  console.log('\n== Switch back to Chinese; the cached report follows ==');
  await setSiteLanguage('zh');
  expect((await snap()).coach.lang === 'zh' && await page.locator('#rev-coach').innerText() === '教练复盘', 'site language switch updates the review UI and the coach language');
  await page.locator('#rev-coach').click();
  await page.waitForFunction(() => {
    const x = window.__QINGLAN3D__.getSnapshot();
    return x.coach.open && x.coach.hasReport && !x.coach.loading;
  }, null, { timeout: 10000 });
  expect((await innerText('#coach-title')) === '教练复盘', 'cached Chinese report appears after switching back');
  await page.waitForTimeout(500);
  const zh35 = await innerText('#coach-body');
  const zhKeyCards = (await page.locator('.coach-moment-move').allInnerTexts()).join(' | ');
  expect(zhKeyCards.includes('6.Bb5?!') && zhKeyCards.includes('30.g4??'), 'Chinese report contains the same stable key moments after switching language');
  const zhMate = await page.evaluate(() => {
    for (const row of document.querySelectorAll('.coach-fact')) {
      const label = row.querySelector('.coach-fact-label')?.textContent || '';
      if (label.includes('对手杀棋线')) return row.querySelector('.coach-fact-value')?.textContent || '';
    }
    return '';
  });
  expect(zhMate && /#\s*$/.test(zhMate.trim()) && zhMate.trim().split(/\s+/).length >= 3, 'Chinese report shows a complete forced-mate line ending in checkmate', zhMate);
  expect(zhMate === enMate, 'both language versions show the same forced-mate line from the cached analysis', { en: enMate, zh: zhMate });
  expect(zh35.includes('固定深度 14') && zh35.includes('固定深度 18') && zh35.includes('4 线程') && zh35.includes('多线程固定深度'), 'Chinese report footnote documents fixed-depth 4-thread settings');
  expect((await page.locator('.coach-moment').count()) === 5, 'Chinese report renders five key-moment cards');
  expect(coachPosts.length === 2, 'each game was analysed once; switching languages reused the cached reports', coachPosts.length);
  await page.screenshot({ path: path.join(OUT, 'coach-modal-zh.png') });
  await page.locator('.coach-moment[data-severity="blunder"]').scrollIntoViewIfNeeded();
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(OUT, 'coach-modal-mate-zh.png') });
  await page.evaluate(() => { const el = document.getElementById('coach-body'); el.scrollTop = 0; });
  await page.locator('#coach-close-2').click();
  await waitModalClosed();

  console.log('\n== Request audit ==');
  expect(coachPosts.length === 2, 'two games caused exactly two analyses', coachPosts.length);
  expect(externalRequests.length === 0, 'coach flow makes no external network requests', externalRequests.join(', '));
  expect(errors.length === 0, 'no console/page errors during the coach flow', errors.join(' | '));
  console.log(`\nAll coach e2e checks passed (${checks.length}).`);
} catch (err) {
  console.error('\nCoach e2e failed:', err.message);
  try { await page.screenshot({ path: path.join(OUT, 'coach-e2e-failure.png') }); } catch (e) { /* ignore */ }
  process.exitCode = 1;
} finally {
  await browser.close();
}

import { Chess } from '../vendor/chess/chess.js';
import { BoardView, BOARD_Y } from './board-view.js';
import {
  EngineClient,
  engineMoveFromReply,
  HINT_MS,
} from './engine-client.js';
import { translate, applyStaticLanguage } from './i18n.js';

// ---------------------------------------------------------------------------
// Constants and storage
// ---------------------------------------------------------------------------

const STORE = {
  single: 'qinglan_single_thread_v1', // same key as the original Qinglan page
  color: 'qinglan3d_human_color_v1',
  difficulty: 'qinglan3d_difficulty_v1',
  timeMs: 'qinglan3d_time_ms_v1',
  engine: 'qinglan3d_engine_v1',
  history: 'qinglan3d_history_v1',
  lang: 'qinglan3d_lang_v1',
  coachLang: 'qinglan3d_coach_lang_v1',
};

const DIFFICULTIES = {
  depth2: { id: 'depth2', depth: 2, full: false, label: '新手', labelEn: 'Beginner', detail: '深度 2' },
  depth3: { id: 'depth3', depth: 3, full: false, label: '进阶', labelEn: 'Intermediate', detail: '深度 3' },
  depth4: { id: 'depth4', depth: 4, full: false, label: '高手', labelEn: 'Advanced', detail: '深度 4' },
  depth5: { id: 'depth5', depth: 5, full: false, label: '大师', labelEn: 'Master', detail: '深度 5' },
  full: { id: 'full', depth: 10, full: true, label: '满强度', labelEn: 'Full strength', detail: '满强度' },
};
const ENGINE_VERSIONS = {
  '2.1': { id: '2.1', label: '青岚 2.1', labelEn: 'Qinglan 2.1', note: '搜索更完整 · SFNNv1', noteEn: 'More complete search · SFNNv1' },
  '2.0': { id: '2.0', label: '青岚 2.0', labelEn: 'Qinglan 2.0', note: '新搜索核心 · SFNNv1', noteEn: 'New search core · SFNNv1' },
  '1.7': { id: '1.7', label: '青岚 1.7', labelEn: 'Qinglan 1.7', note: '经典 HCE 评估', noteEn: 'Classic HCE evaluation' },
};
const DEFAULT_ENGINE = '2.1';
const TIME_OPTIONS = [300, 500, 1000, 1500, 2500, 5000];
const HISTORY_LIMIT = 50;
const FILES = 'abcdefgh';

const COACH_UI = {
  zh: {
    eyebrow: '青岚教练 · 离线分析',
    title: '教练复盘',
    loadingTitle: '青岚正在分析这盘棋…',
    loadingDetail: '固定深度、4 线程逐局面离线搜索中，通常需要 20–45 秒；回合数多的对局会更久。',
    errorTitle: '教练分析没有完成',
    errorDetail: '请确认本机青岚引擎和 Python 教练脚本可用，然后再试一次。',
    retry: '重新分析',
    download: '下载 Markdown 报告',
    close: '关闭',
    footer: '完全离线 · 中英双语模板 · 评分以你的视角显示',
    busy: '请等这一步完成后再打开教练复盘。',
    noGame: '还没有可分析的着法。',
    requestFailed: '无法连接到本地教练分析服务。',
    retryHint: '如果问题持续，可以查看本地服务器窗口里的教练日志。',
    pgnFailed: '棋谱生成失败：',
    downloadToast: '教练复盘报告已开始下载。',
  },
  en: {
    eyebrow: 'QINGLAN COACH · OFFLINE ANALYSIS',
    title: 'Coach Review',
    loadingTitle: 'Qinglan is analysing this game…',
    loadingDetail: 'Fixed-depth search over every position on 4 threads, all offline. It usually takes 20–45 seconds; longer games take a bit more.',
    errorTitle: 'Coach analysis did not finish',
    errorDetail: 'Please make sure the local Qinglan engine and Python coach are available, then try again.',
    retry: 'Analyse again',
    download: 'Download Markdown',
    close: 'Close',
    footer: 'Fully offline · Chinese/English templates · evaluations from your point of view',
    busy: 'Please wait until this move finishes before opening the coach review.',
    noGame: 'There are no moves to analyse yet.',
    requestFailed: 'Could not reach the local coach service.',
    retryHint: 'If this keeps happening, check the coach entries in the local server console.',
    pgnFailed: 'Could not build the PGN: ',
    downloadToast: 'Coach report download started.',
  },
};

const FILLED_GLYPHS = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
const PIECE_NAMES = {
  zh: { p: '兵', n: '马', b: '象', r: '车', q: '后', k: '王' },
  en: { p: 'Pawn', n: 'Knight', b: 'Bishop', r: 'Rook', q: 'Queen', k: 'King' },
};
const PIECE_ORDER = { q: 0, r: 1, b: 2, n: 3, p: 4 };

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const opposite = (color) => (color === 'w' ? 'b' : 'w');
const colorCn = (color) => {
  if (state.lang === 'en') return color === 'w' ? 'White' : 'Black';
  return color === 'w' ? '白' : '黑';
};
const colorName = (color) => {
  if (state.lang === 'en') return color === 'w' ? 'White' : 'Black';
  return color === 'w' ? '白方' : '黑方';
};
const pieceName = (type) => (PIECE_NAMES[state.lang] || PIECE_NAMES.zh)[type] || '';
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

function t(key, vars) {
  return translate(state.lang, key, vars);
}

function diffLabel(diff) {
  return state.lang === 'en' ? diff.labelEn : diff.label;
}

function engineLabel(version = state.engineVersion) {
  const meta = ENGINE_VERSIONS[version] || ENGINE_VERSIONS[DEFAULT_ENGINE];
  return state.lang === 'en' ? meta.labelEn : meta.label;
}

function engineNote(version = state.engineVersion) {
  const meta = ENGINE_VERSIONS[version] || ENGINE_VERSIONS[DEFAULT_ENGINE];
  return state.lang === 'en' ? meta.noteEn : meta.note;
}

function fullStrengthLabel(version = state.engineVersion) {
  return state.lang === 'en' ? `${engineLabel(version)} (Full strength)` : `${engineLabel(version)}（满强度）`;
}

function readStore(key, fallback) {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v;
  } catch (err) {
    return fallback;
  }
}

function writeStore(key, value) {
  try { localStorage.setItem(key, String(value)); } catch (err) { /* storage can be disabled */ }
}

function newUid() {
  try {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  } catch (err) { /* ignore */ }
  return 'g-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9);
}

function threadText(n) {
  return n === 1 ? t('单线程') : t('{n} 线程', { n });
}

function timeText(ms) {
  const seconds = ms / 1000;
  return t('{n} 秒', { n: Number.isInteger(seconds) ? seconds : seconds.toFixed(1) });
}

function formatCompact(n) {
  if (!Number.isFinite(n) || n <= 0) return '—';
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e5) return `${(n / 1e3).toFixed(0)}K`;
  if (n >= 1e4) return `${(n / 1e3).toFixed(1)}K`;
  return n.toLocaleString('en-US');
}

function formatEval(cp) {
  if (Math.abs(cp) < 5) return '0.00';
  const pawns = cp / 100;
  return `${pawns > 0 ? '+' : ''}${pawns.toFixed(2)}`;
}

function evalLabelFor(whiteCp, mate = false) {
  if (mate) return whiteCp > 0 ? t('白方有杀棋') : t('黑方有杀棋');
  const abs = Math.abs(whiteCp);
  if (abs < 25) return t('均势');
  const side = colorName(whiteCp > 0 ? 'w' : 'b');
  if (abs < 90) return t('{side}稍优', { side });
  if (abs < 220) return t('{side}占优', { side });
  if (abs < 500) return t('{side}优势明显', { side });
  return t('{side}胜势', { side });
}

function evalBarPercent(whiteCp, mate = false) {
  if (mate) return whiteCp > 0 ? 98 : 2;
  const frac = 1 / (1 + Math.exp(-whiteCp / 340));
  return Math.round(clamp(frac * 100, 3, 97) * 10) / 10;
}

function squareOfKing(chess, color) {
  const board = chess.board();
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const p = board[row][col];
      if (p && p.type === 'k' && p.color === color) return FILES[col] + (8 - row);
    }
  }
  return null;
}

function moveEntry(move) {
  return {
    san: move.san,
    lan: move.lan,
    from: move.from,
    to: move.to,
    piece: move.piece,
    color: move.color,
    captured: move.captured || null,
    promotion: move.promotion || null,
    flags: move.flags || '',
    before: move.before,
    after: move.after,
  };
}

function lanToMove(lan) {
  if (typeof lan !== 'string' || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(lan)) {
    throw new Error(t('无效着法 {lan}', { lan }));
  }
  const move = { from: lan.slice(0, 2), to: lan.slice(2, 4) };
  if (lan[4]) move.promotion = lan[4];
  return move;
}

// ---------------------------------------------------------------------------
// DOM, state and diagnostics
// ---------------------------------------------------------------------------

const dom = {};
let boardView = null;
let engineClient = null;
let toastTimer = 0;
let evalInFlight = false;
let evalWanted = false;
let exportFilename = 'qinglan.pgn';

const state = {
  chess: new Chess(),
  humanColor: 'w',
  difficulty: 'full',
  timeMs: 1000,
  singleThread: true,
  engineVersion: DEFAULT_ENGINE,
  lang: 'zh',
  view: 'home',
  hasGame: false,
  pendingFreshGame: false,
  pendingHistoryEntry: null,
  boardInitPromise: null,
  viewEntering: false,
  // Pending selections on the setup page. They are copied into the active
  // fields above only when the user presses "开始对局", so browsing the setup
  // page can never mutate a game that is already in progress.
  setup: {
    humanColor: 'w',
    engineVersion: DEFAULT_ENGINE,
    difficulty: 'full',
    timeMs: 1000,
    singleThread: true,
  },
  startedAt: Date.now(),
  selected: null,
  legalTargets: [],
  lastMove: null,
  history: [],
  review: { active: false, index: 0, chess: null, lastMove: null },
  version: 0,
  gameUid: newUid(),
  currentGameSaved: false,
  savedEntryUid: null,
  thinking: false,
  hintLoading: false,
  animating: false,
  flipping: false,
  gameOver: false,
  result: null,
  pendingPromotion: null,
  hint: null,
  engineProbed: false,
  engineReady: false,
  engineError: null,
  engineStatusPromise: null,
  engineRetries: 0,
  evalRetryCount: 0,
  lastEval: null,
  lastMoveInfo: null,
  lastFocus: null,
  exportReturnFocus: null,
  coach: {
    loading: false,
    error: null,
    report: null,
    key: null,
    pgn: null,
    humanColor: 'w',
    returnFocus: null,
  },
};

const coachCache = new Map();
const coachPending = new Map();

function $(id) { return document.getElementById(id); }

function cacheDom() {
  const ids = [
    'site-header', 'nav-home', 'nav-play', 'nav-history', 'nav-about', 'site-cta', 'lang-switch',
    'home-primary-btn', 'home-secondary-btn', 'home-bottom-start-btn', 'view-home', 'view-setup', 'view-game', 'view-about',
    'setup-notice', 'setup-resume-btn', 'start-game-btn', 'difficulty-full-note', 'summary-color', 'summary-engine',
    'summary-difficulty', 'summary-time', 'summary-threads', 'about-start-btn', 'footer-history-btn',
    'site-footer', 'board-toolbar', 'toolbar-normal', 'btn-coach', 'time-group',
    'scene', 'stage', 'loading', 'webgl-error', 'turn-chip', 'turn-chip-text', 'view-chip',
    'hint-note', 'hint-text', 'hint-clear', 'engine-offline', 'engine-offline-detail', 'engine-retry',
    'result-banner', 'result-close', 'result-eyebrow', 'result-title', 'result-reason', 'result-sub',
    'result-review-btn', 'result-coach-btn', 'result-export-btn', 'result-new-btn', 'review-bar', 'rev-first', 'rev-prev',
    'rev-step', 'rev-total', 'rev-slider', 'rev-next', 'rev-last', 'rev-export', 'rev-coach', 'rev-exit', 'toast',
    'engine-badge', 'engine-badge-text', 'engine-seat-meta', 'captured-by-engine',
    'engine-seat-name', 'engine-foot-label', 'engine-note',
    'status-card', 'status-orb', 'status-title', 'status-detail', 'human-badge',
    'eval-card', 'eval-gauge', 'eval-white', 'eval-label', 'eval-score', 'stat-depth', 'stat-nodes',
    'stat-nps', 'engine-meta', 'move-count', 'move-list', 'human-seat-tag', 'human-seat-meta',
    'captured-by-human', 'btn-undo', 'btn-hint', 'btn-flip', 'btn-review',
    'btn-review-label', 'color-white', 'color-black', 'single-thread', 'promotion-modal', 'promotion-title', 'promotion-sub',
    'promotion-cancel', 'history-modal', 'history-close', 'history-close-2', 'history-list',
    'history-import-toggle', 'history-clear', 'import-pane', 'import-textarea', 'import-error',
    'import-save', 'import-cancel', 'export-modal', 'export-title', 'export-textarea', 'export-status',
    'export-copy', 'export-download', 'export-close', 'export-close-2',
    'coach-modal', 'coach-eyebrow', 'coach-title', 'coach-close', 'coach-body', 'coach-note',
    'coach-download', 'coach-close-2',
  ];
  for (const id of ids) dom[id.replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase())] = $(id);
  dom.promoButtons = [...document.querySelectorAll('#promotion-modal [data-promo]')];
  dom.colorButtons = [...document.querySelectorAll('[data-color]')];
  dom.engineButtons = [...document.querySelectorAll('.engine-segmented [data-engine]')];
  dom.difficultyButtons = [...document.querySelectorAll('[data-difficulty]')];
  dom.timeButtons = [...document.querySelectorAll('[data-time]')];
  dom.langButtons = [...document.querySelectorAll('#lang-switch [data-lang]')];
  dom.routeLinks = [...document.querySelectorAll('[data-route]')];
}

function readHistory() {
  try {
    const raw = JSON.parse(readStore(STORE.history, '[]'));
    if (!Array.isArray(raw)) return [];
    return raw.filter((e) => e && typeof e === 'object' && Array.isArray(e.moves)
      && e.moves.length > 0 && e.moves.every((m) => typeof m === 'string' && /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(m)));
  } catch (err) {
    return [];
  }
}

function writeHistory(list) {
  try {
    localStorage.setItem(STORE.history, JSON.stringify(list.slice(0, HISTORY_LIMIT)));
    return true;
  } catch (err) {
    showToast(t('浏览器禁止写入本地存储，历史对局未能保存。'));
    return false;
  }
}

function loadSettings() {
  // The site language is the single source of truth for the whole UI and the
  // coach report. Older builds stored the report language separately, so fall
  // back to that value once to migrate an existing preference.
  const storedLang = readStore(STORE.lang, readStore(STORE.coachLang, 'zh'));
  state.lang = storedLang === 'en' ? 'en' : 'zh';
  state.singleThread = readStore(STORE.single, '1') !== '0';
  const storedColor = readStore(STORE.color, 'w');
  state.humanColor = ['w', 'b'].includes(storedColor) ? storedColor : 'w';
  const storedDiff = readStore(STORE.difficulty, 'full');
  state.difficulty = DIFFICULTIES[storedDiff] ? storedDiff : 'full';
  const storedTime = Number(readStore(STORE.timeMs, '1000'));
  state.timeMs = TIME_OPTIONS.includes(storedTime) ? storedTime : 1000;
  const storedEngine = readStore(STORE.engine, DEFAULT_ENGINE);
  state.engineVersion = ENGINE_VERSIONS[storedEngine] ? storedEngine : DEFAULT_ENGINE;
}

function initSetupFromActive() {
  state.setup = {
    humanColor: state.humanColor,
    engineVersion: state.engineVersion,
    difficulty: state.difficulty,
    timeMs: state.timeMs,
    singleThread: state.singleThread,
  };
}

function applySetupToActive() {
  const s = state.setup;
  state.humanColor = s.humanColor;
  state.engineVersion = s.engineVersion;
  state.difficulty = s.difficulty;
  state.timeMs = s.timeMs;
  state.singleThread = s.singleThread;
  writeStore(STORE.color, s.humanColor);
  writeStore(STORE.engine, s.engineVersion);
  writeStore(STORE.difficulty, s.difficulty);
  writeStore(STORE.timeMs, String(s.timeMs));
  writeStore(STORE.single, s.singleThread ? '1' : '0');
}

function currentThreads() {
  return state.singleThread ? 1 : 4;
}

const MOVE_WAIT_META = '等待青岚走子搜索';

function difficultyLabel(id, version = state.engineVersion) {
  const diff = DIFFICULTIES[id];
  if (!diff) return '';
  return diff.full ? fullStrengthLabel(version) : diffLabel(diff);
}

function historyLabelFor(id, version) {
  const diff = DIFFICULTIES[id];
  if (!diff) return t('青岚');
  return diff.full ? fullStrengthLabel(version) : `${diffLabel(diff)} · ${engineLabel(version)}`;
}

function syncEngineLabels() {
  const version = state.engineVersion;
  if (dom.engineSeatName) dom.engineSeatName.textContent = engineLabel(version);
  if (dom.engineFootLabel) dom.engineFootLabel.textContent = t('本地{engine} · UCI 桥接', { engine: engineLabel(version) });
  if (dom.engineBadge) dom.engineBadge.title = t('由本机{engine} UCI 引擎走子与评估', { engine: engineLabel(version) });
}

function modeLabelForSearch() {
  const diff = DIFFICULTIES[state.difficulty];
  return diff.full
    ? t('满强度 · 每步 {time}', { time: timeText(state.timeMs) })
    : t('{label} · 深度 {depth}', { label: diffLabel(diff), depth: diff.depth });
}

function setEngineBadge(kind, text) {
  dom.engineBadge.classList.remove('is-connecting', 'is-offline', 'is-online');
  if (kind) dom.engineBadge.classList.add(kind);
  dom.engineBadgeText.textContent = text;
}

function updateEngineBadge() {
  if (!state.engineProbed) {
    setEngineBadge('is-connecting', t('连接中'));
  } else if (!state.engineReady) {
    setEngineBadge('is-offline', t('引擎离线'));
  } else if (state.thinking || state.hintLoading) {
    setEngineBadge('is-connecting', t('搜索中'));
  } else {
    setEngineBadge('is-online', t('本地引擎'));
  }
}

function showToast(message, ms = 2600) {
  if (!dom.toast) return;
  dom.toast.textContent = message;
  dom.toast.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => dom.toast.classList.remove('is-visible'), ms);
}

function syncOfflineUi() {
  const offline = state.engineProbed && !state.engineReady;
  if (!dom.engineOffline) return;
  dom.engineOffline.hidden = !offline;
}

function setViewChip(side) {
  dom.viewChip.textContent = side === 'w' ? t('白方视角') : t('黑方视角');
}

function syncColorUi() {
  const engineColor = opposite(state.humanColor);
  dom.humanBadge.textContent = t('你执{color}', { color: colorCn(state.humanColor) });
  dom.humanSeatTag.textContent = t('执{color}', { color: colorCn(state.humanColor) });
  dom.humanSeatMeta.textContent = t('{color} · 点击或拖拽走子', { color: colorName(state.humanColor) });
  dom.engineSeatMeta.textContent = t('执{color} · UCI 桥接', { color: colorCn(engineColor) });
}

function syncSetupUi() {
  const s = state.setup;
  for (const btn of dom.colorButtons) {
    const active = btn.dataset.color === s.humanColor;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  }
  for (const btn of dom.engineButtons) {
    const active = btn.dataset.engine === s.engineVersion;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  }
  for (const btn of dom.difficultyButtons) {
    const active = btn.dataset.difficulty === s.difficulty;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  }
  const diff = DIFFICULTIES[s.difficulty] || DIFFICULTIES.full;
  for (const btn of dom.timeButtons) {
    const active = Number(btn.dataset.time) === s.timeMs;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    btn.disabled = !diff.full;
  }
  dom.singleThread.checked = s.singleThread;
  if (dom.engineNote) dom.engineNote.textContent = engineNote(s.engineVersion);
  if (dom.difficultyFullNote) dom.difficultyFullNote.textContent = t('{engine} · 每步 {time}', { engine: engineLabel(s.engineVersion), time: timeText(s.timeMs) });
  if (dom.summaryColor) dom.summaryColor.textContent = colorName(s.humanColor);
  if (dom.summaryEngine) dom.summaryEngine.textContent = engineLabel(s.engineVersion);
  if (dom.summaryDifficulty) dom.summaryDifficulty.textContent = diff.full ? t('满强度') : t('{label} · 深度 {depth}', { label: diffLabel(diff), depth: diff.depth });
  if (dom.summaryTime) dom.summaryTime.textContent = diff.full ? timeText(s.timeMs) : t('不适用');
  if (dom.summaryThreads) dom.summaryThreads.textContent = threadText(s.singleThread ? 1 : 4);
  if (dom.setupNotice) dom.setupNotice.hidden = !state.hasGame;
  if (dom.startGameBtn) dom.startGameBtn.disabled = Boolean(state.animating) || Boolean(state.viewEntering);
  if (dom.timeGroup) dom.timeGroup.classList.toggle('is-disabled', !diff.full);
}

function updateSettingsUi() {
  syncEngineLabels();
  syncSetupUi();
}

// ---------------------------------------------------------------------------
// Engine status and evaluation
// ---------------------------------------------------------------------------

// Resets only the evaluation bar and score. The move-search statistics stay
// untouched so review/terminal states never replace real move data with fake
// numbers, and evaluation searches never overwrite move statistics.
function paintEvalIdle(label, { dim = false } = {}) {
  const labelText = t(label);
  dom.evalLabel.textContent = labelText;
  dom.evalGauge.setAttribute('aria-label', t('引擎评估：{label}', { label: labelText }));
  dom.evalGauge.title = t('评估条（白方视角）：{label}', { label: labelText });
  dom.evalCard.classList.toggle('is-dimmed', Boolean(dim));
}

function resetEvalScore(label = '等待评估', { dim = false } = {}) {
  state.lastEval = null;
  dom.evalWhite.style.height = '50%';
  dom.evalScore.textContent = '—';
  paintEvalIdle(label, { dim });
}

// Resets the depth/nodes/NPS block that is dedicated to Qinglan's actual
// move searches.
function resetMoveInfo(meta = MOVE_WAIT_META) {
  state.lastMoveInfo = null;
  dom.statDepth.textContent = '—';
  dom.statNodes.textContent = '—';
  dom.statNps.textContent = '—';
  dom.statDepth.title = '';
  dom.statNodes.title = '';
  dom.statNps.title = '';
  const metaText = t(meta);
  dom.engineMeta.textContent = metaText;
  dom.engineMeta.title = metaText;
}

function resetEvalDisplay(label = '等待评估', { meta = null, dim = false } = {}) {
  resetEvalScore(label, { dim });
  resetMoveInfo(meta !== null ? meta : MOVE_WAIT_META);
}

// Real evaluation score for the bar. Evaluation depth/nodes/NPS are
// deliberately ignored by the panel.
function applyEvalScore(reply, sideToMove) {
  if (!reply || !reply.ok || !(reply.depth > 0) || !(reply.nodes > 0) || !Number.isFinite(reply.score)) return false;
  const whiteCp = sideToMove === 'w' ? reply.score : -reply.score;
  const mate = Math.abs(reply.score) >= 29000;
  const label = evalLabelFor(whiteCp, mate);
  dom.evalWhite.style.height = `${evalBarPercent(whiteCp, mate)}%`;
  dom.evalScore.textContent = mate ? (whiteCp > 0 ? '+M' : '-M') : formatEval(whiteCp);
  dom.evalLabel.textContent = label;
  dom.evalGauge.setAttribute('aria-label', t('引擎评估：{label}，{score}', { label, score: dom.evalScore.textContent }));
  dom.evalGauge.title = t('评估条（白方视角）：{label} · {score}', { label, score: dom.evalScore.textContent });
  dom.evalCard.classList.remove('is-dimmed');
  state.lastEval = {
    whiteCp,
    engineScore: reply.score,
    mate,
    label,
    updatedAt: Date.now(),
  };
  return true;
}

// Re-paints depth / nodes / NPS and the meta line from a stored move-search
// record; shared by applyMoveSearchInfo() and the language switcher.
function paintMoveSearchInfo(info) {
  if (!info) return;
  const diff = DIFFICULTIES[info.difficultyId] || DIFFICULTIES.full;
  dom.statDepth.textContent = String(info.depth);
  dom.statDepth.title = t('搜索深度 {depth}', { depth: info.depth });
  dom.statNodes.textContent = formatCompact(info.nodes);
  dom.statNodes.title = t('{nodes} 个节点', { nodes: info.nodes.toLocaleString('en-US') });
  dom.statNps.textContent = info.nps > 0 ? formatCompact(info.nps) : '—';
  dom.statNps.title = info.nps > 0 ? t('{nps} 节点/秒', { nps: info.nps.toLocaleString('en-US') }) : t('引擎没有报告 NPS');
  const seconds = info.timeMs > 0 ? t('{seconds} 秒', { seconds: (info.timeMs / 1000).toFixed(2) }) : t('未报告');
  dom.engineMeta.textContent = t('走子搜索 · {threads} · 引擎用时 {seconds}', { threads: threadText(info.threads), seconds });
  const mode = diff.full
    ? t('满强度 · 每步上限 {time}', { time: timeText(info.timeMsSetting) })
    : t('{label} · 按深度 {depth} 搜索', { label: diffLabel(diff), depth: diff.depth });
  dom.engineMeta.title = t('最近一次{engine}走子搜索：{mode} · {threads} · 引擎用时 {seconds}', {
    engine: engineLabel(info.engineVersion),
    mode,
    threads: threadText(info.threads),
    seconds,
  });
}

// Only real Qinglan move searches (not evaluation or hint searches) update
// depth / nodes / NPS and the move-search meta line.
function applyMoveSearchInfo(reply, { threadsUsed, difficultyId, timeMsSetting, engineVersion = state.engineVersion }) {
  if (!reply || !reply.ok || !(reply.depth > 0) || !(reply.nodes > 0)) return false;
  const nps = reply.nps > 0
    ? reply.nps
    : (reply.timeMs > 0 ? Math.round(reply.nodes / (reply.timeMs / 1000)) : 0);
  const diff = DIFFICULTIES[difficultyId] || DIFFICULTIES[state.difficulty];
  state.lastMoveInfo = {
    depth: reply.depth,
    nodes: reply.nodes,
    nps,
    timeMs: reply.timeMs || 0,
    threads: threadsUsed,
    difficultyId: diff.id,
    engineVersion,
    timeMsSetting,
    engineScore: reply.score,
    updatedAt: Date.now(),
  };
  paintMoveSearchInfo(state.lastMoveInfo);
  return true;
}

async function refreshEngineStatus({ initial = false } = {}) {
  state.engineProbed = false;
  updateEngineBadge();
  syncOfflineUi();
  if (!initial) updateStatusUi();
  const info = await engineClient.status();
  state.engineProbed = true;
  if (info && info.native) {
    state.engineReady = true;
    state.engineError = null;
    state.engineRetries = 0;
  } else {
    state.engineReady = false;
    state.engineError = info && info.error ? info.error : (info ? '本机桥接尚未就绪' : '无法连接本机服务');
    state.thinking = false;
    state.hintLoading = false;
  }
  updateEngineBadge();
  syncOfflineUi();
  updateButtons();
  updateStatusUi();
  return state.engineReady;
}

function requestEval() {
  if (!state.engineReady || state.review.active || state.gameOver || state.animating || state.pendingPromotion) return;
  evalWanted = true;
  pumpEval();
}

async function pumpEval() {
  if (evalInFlight || !evalWanted) return;
  if (!state.engineReady || state.review.active || state.gameOver || state.animating) {
    evalWanted = false;
    return;
  }
  evalWanted = false;
  evalInFlight = true;
  const version = state.version;
  const fen = state.chess.fen();
  const sideToMove = state.chess.turn();
  const snapshot = new Chess(fen);
  const reply = await engineClient.evaluate(snapshot);
  evalInFlight = false;

  const stillCurrent = version === state.version && !state.review.active && !state.gameOver
    && !state.animating && !state.pendingPromotion;
  if (stillCurrent) {
    if (applyEvalScore(reply, sideToMove)) {
      state.evalRetryCount = 0;
    } else if (state.engineReady && state.evalRetryCount < 1) {
      state.evalRetryCount += 1;
      dom.evalLabel.textContent = t('评估重试中…');
      setTimeout(() => {
        if (version === state.version && state.engineReady && !state.review.active && !state.gameOver && !state.animating) {
          evalWanted = true;
          pumpEval();
        }
      }, 900);
    } else if (state.engineReady) {
      dom.evalLabel.textContent = t('评估暂不可用');
    }
  }
  if (evalWanted && !evalInFlight) pumpEval();
}

// ---------------------------------------------------------------------------
// Game results and history persistence
// ---------------------------------------------------------------------------

function classifyPosition(chess) {
  if (chess.isCheckmate()) {
    const winner = opposite(chess.turn());
    return {
      type: 'checkmate',
      title: '将死',
      resultWhite: winner === 'w' ? '1-0' : '0-1',
      reason: '将死',
    };
  }
  let type = null;
  let title = '和棋';
  let reason = '';
  if (chess.isStalemate()) {
    type = 'stalemate';
    title = '逼和';
    reason = '无子可动，逼和';
  } else if (chess.isInsufficientMaterial()) {
    type = 'insufficient';
    reason = '子力不足，和棋';
  } else if (typeof chess.isThreefoldRepetition === 'function' && chess.isThreefoldRepetition()) {
    type = 'threefold';
    reason = '三次重复局面，和棋';
  } else if (typeof chess.isDrawByFiftyMoves === 'function' && chess.isDrawByFiftyMoves()) {
    type = 'fifty';
    reason = '五十回合规则，和棋';
  } else if (chess.isDraw()) {
    type = 'draw';
    reason = '和棋';
  }
  if (!type) return null;
  return { type, title, resultWhite: '1/2-1/2', reason };
}

function resultForHuman(chess, humanColor) {
  const cls = classifyPosition(chess);
  if (!cls) return null;
  let outcome = 'draw';
  let outcomeText = '和棋';
  if (cls.resultWhite === '1-0') {
    outcome = humanColor === 'w' ? 'win' : 'lose';
  } else if (cls.resultWhite === '0-1') {
    outcome = humanColor === 'b' ? 'win' : 'lose';
  }
  if (outcome === 'win') outcomeText = '你赢了';
  else if (outcome === 'lose') outcomeText = '你输了';
  let reason = cls.reason;
  if (cls.type === 'checkmate') {
    reason = outcome === 'win' ? '青岚的王被将死' : '你的王被将死';
  }
  return { ...cls, outcome, outcomeText, reason };
}

function storedResultForHuman(entry, humanColor) {
  if (!entry || !entry.resultWhite || entry.resultWhite === '*') return null;
  let outcome = 'draw';
  let outcomeText = '和棋';
  if (entry.resultWhite === '1-0') outcome = humanColor === 'w' ? 'win' : 'lose';
  else if (entry.resultWhite === '0-1') outcome = humanColor === 'b' ? 'win' : 'lose';
  if (outcome === 'win') outcomeText = '你赢了';
  else if (outcome === 'lose') outcomeText = '你输了';
  return {
    type: 'stored',
    title: outcome === 'draw' ? '和棋' : '将死',
    resultWhite: entry.resultWhite,
    outcome,
    outcomeText,
    reason: entry.reason || (outcome === 'draw' ? '和棋' : (outcome === 'win' ? '青岚的王被将死' : '你的王被将死')),
  };
}

function saveCurrentGame() {
  if (state.currentGameSaved || !state.result || !state.history.length) return;
  const entry = {
    id: state.gameUid || newUid(),
    t: Date.now(),
    diffId: state.difficulty,
    label: historyLabelFor(state.difficulty, state.engineVersion),
    engineVersion: state.engineVersion,
    timeMs: state.timeMs,
    humanColor: state.humanColor,
    moves: state.history.map((h) => h.lan),
    resultWhite: state.result.resultWhite,
    reason: state.result.reason,
    source: 'game',
  };
  const list = readHistory();
  list.unshift(entry);
  if (writeHistory(list)) {
    state.currentGameSaved = true;
    state.savedEntryUid = entry.id;
    if (!dom.historyModal.hidden) renderHistoryList();
  }
}

function removeHistoryEntryById(id) {
  if (!id) return;
  const list = readHistory();
  const idx = list.findIndex((e) => e.id === id);
  if (idx >= 0) {
    list.splice(idx, 1);
    writeHistory(list);
    if (!dom.historyModal.hidden) renderHistoryList();
  }
}

// ---------------------------------------------------------------------------
// Status, buttons and seat rendering
// ---------------------------------------------------------------------------

function updateStatusUi() {
  if (!dom.statusCard) return;
  const total = state.history.length;
  let st;
  const activeCheck = !state.review.active && state.engineReady && !state.gameOver && isInCheckNow();

  if (!state.engineProbed) {
    st = { state: 'engine', title: t('正在连接引擎'), detail: t('正在唤醒本机{engine}与 UCI 桥接…', { engine: engineLabel() }), chip: t('连接引擎中') };
  } else if (!state.engineReady) {
    st = { state: 'offline', title: t('引擎未连接'), detail: t('青岚离线，暂时无法开始对弈；请点击「重新连接」。'), chip: t('引擎离线') };
  } else if (state.review.active) {
    const idx = state.review.index;
    const last = idx > 0 ? state.history[idx - 1] : null;
    const lastText = last ? t('上一手 {san}', { san: last.san }) : t('开局');
    st = {
      state: 'review',
      title: t('复盘模式'),
      detail: t('第 {idx} / {total} 手 · {last} · 拖动滑杆或点击着法', { idx, total, last: lastText }),
      chip: t('复盘中'),
    };
  } else if (state.pendingPromotion) {
    st = {
      state: 'your',
      title: t('选择升变'),
      detail: t('兵已抵达 {to}，请选择升变棋子。', { to: state.pendingPromotion.to }),
      chip: t('等待升变选择'),
    };
  } else if (state.animating) {
    st = { state: 'engine', title: t('落子中'), detail: t('抬起、移动、落下…'), chip: t('落子中') };
  } else if (state.gameOver && state.result) {
    const r = state.result;
    const title = r.outcome === 'draw' ? t(r.title) : t('{title} · {outcome}', { title: t(r.title), outcome: t(r.outcomeText) });
    st = { state: 'over', title, detail: t('{reason} · 共 {n} 手', { reason: t(r.reason), n: total }), chip: t('对局结束') };
  } else if (state.thinking) {
    st = {
      state: 'engine',
      title: t('青岚正在思考'),
      detail: t('{threads} · {mode} · 请稍候', { threads: threadText(currentThreads()), mode: modeLabelForSearch() }),
      chip: t('青岚思考中'),
    };
  } else if (state.chess.turn() !== state.humanColor) {
    st = { state: 'engine', title: t('青岚的回合'), detail: t('等待引擎走子…'), chip: t('青岚回合') };
  } else {
    const piece = state.selected ? state.chess.get(state.selected) : null;
    let detail;
    if (activeCheck) {
      detail = t('将军！你的王正被攻击，请先应将。');
    } else if (piece) {
      detail = t('已选{piece} {square} · 光点为合法落点', { piece: pieceName(piece.type), square: state.selected });
    } else {
      detail = t('你执{color} · 点击棋子或直接拖拽', { color: colorCn(state.humanColor) });
    }
    st = { state: 'your', title: t('轮到你走'), detail, chip: t('你的回合') };
  }

  dom.statusCard.dataset.state = st.state;
  dom.turnChip.dataset.state = st.state;
  dom.statusTitle.textContent = st.title;
  dom.statusDetail.textContent = st.detail;
  dom.turnChipText.textContent = st.chip;
  dom.humanBadge.textContent = t('你执{color}', { color: colorCn(state.humanColor) });
}

function hasHumanMove() {
  return state.history.some((h) => h.color === state.humanColor);
}

function anyModalOpen() {
  return !dom.promotionModal.hidden || !dom.historyModal.hidden || !dom.exportModal.hidden || !dom.coachModal.hidden;
}

function updateButtons() {
  if (!dom.btnUndo) return;
  const animating = state.animating;
  const reviewing = state.review.active;
  const humanTurn = state.hasGame && state.chess.turn() === state.humanColor;
  const canLiveAct = state.engineReady && !animating && !reviewing && !state.gameOver
    && !state.pendingPromotion && humanTurn && state.view === 'game';

  dom.btnUndo.disabled = animating || reviewing || Boolean(state.pendingPromotion) || !hasHumanMove();
  dom.btnHint.disabled = !(canLiveAct && !state.thinking && !state.hintLoading);
  dom.btnHint.classList.toggle('is-loading', state.hintLoading);
  dom.btnFlip.disabled = state.flipping || !state.hasGame;
  dom.btnReview.disabled = animating || (!reviewing && (state.thinking || state.hintLoading || state.history.length === 0));
  dom.btnReview.classList.toggle('is-active', reviewing);
  if (dom.btnReviewLabel) dom.btnReviewLabel.textContent = reviewing ? t('退出复盘') : t('复盘');
  if (dom.btnCoach) dom.btnCoach.disabled = animating || state.thinking || state.hintLoading || state.history.length === 0;
  if (dom.boardToolbar) dom.boardToolbar.classList.toggle('is-reviewing', reviewing);
  if (dom.startGameBtn) dom.startGameBtn.disabled = animating || Boolean(state.viewEntering);
}

function renderCaptured() {
  const byCapturer = { w: [], b: [] };
  for (const h of state.history) {
    if (!h.captured) continue;
    byCapturer[h.color].push({ type: h.captured, color: opposite(h.color) });
  }
  const sortCaptured = (arr) => arr.slice().sort((a, b) => (PIECE_ORDER[a.type] ?? 9) - (PIECE_ORDER[b.type] ?? 9));
  const renderInto = (el, arr) => {
    el.replaceChildren();
    if (!arr.length) {
      const empty = document.createElement('span');
      empty.className = 'cap-empty';
      empty.textContent = '—';
      empty.title = t('还没有吃子');
      el.appendChild(empty);
      return;
    }
    for (const cap of sortCaptured(arr)) {
      const span = document.createElement('span');
      span.className = `cap-piece cap-${cap.color}`;
      span.textContent = FILLED_GLYPHS[cap.type] || '';
      span.title = t('{color}{piece}', { color: colorName(cap.color), piece: pieceName(cap.type) });
      el.appendChild(span);
    }
  };
  const engineColor = opposite(state.humanColor);
  renderInto(dom.capturedByEngine, byCapturer[engineColor]);
  renderInto(dom.capturedByHuman, byCapturer[state.humanColor]);
}

function renderMoves() {
  const list = dom.moveList;
  list.replaceChildren();
  dom.moveCount.textContent = t('共 {n} 手', { n: state.history.length });
  if (!state.history.length) {
    const empty = document.createElement('div');
    empty.className = 'move-empty';
    empty.textContent = t('棋局从第一步开始。');
    list.appendChild(empty);
    return;
  }
  const rows = Math.ceil(state.history.length / 2);
  for (let row = 0; row < rows; row++) {
    const rowEl = document.createElement('div');
    rowEl.className = 'move-row';
    rowEl.setAttribute('role', 'listitem');
    const no = document.createElement('span');
    no.className = 'move-no';
    no.textContent = `${row + 1}.`;
    rowEl.appendChild(no);
    for (let offset = 0; offset < 2; offset++) {
      const idx = row * 2 + offset;
      const entry = state.history[idx];
      if (!entry) {
        const emptyCell = document.createElement('span');
        emptyCell.className = 'move-cell is-empty';
        emptyCell.textContent = '—';
        rowEl.appendChild(emptyCell);
        continue;
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'move-cell';
      btn.dataset.ply = String(idx + 1);
      btn.textContent = entry.san;
      if (entry.captured) btn.classList.add('is-capture');
      if (state.review.active && state.review.index === idx + 1) btn.classList.add('is-current');
      btn.title = t('第 {n} 回合 · {color} {san}（点击查看这一手）', { n: row + 1, color: colorName(entry.color), san: entry.san });
      rowEl.appendChild(btn);
    }
    list.appendChild(rowEl);
  }

  if (state.review.active) {
    const cur = list.querySelector('.is-current');
    if (cur) {
      const target = cur.offsetTop - list.clientHeight / 2 + cur.offsetHeight / 2;
      list.scrollTop = Math.max(0, target);
    }
  } else {
    list.scrollTop = list.scrollHeight;
  }
}

function renderPositionUi() {
  renderCaptured();
  renderMoves();
}

function updateReviewControls() {
  const total = state.history.length;
  const idx = state.review.index;
  dom.revSlider.max = String(total);
  dom.revSlider.value = String(idx);
  dom.revStep.textContent = String(idx);
  dom.revTotal.textContent = String(total);
  dom.revFirst.disabled = idx <= 0;
  dom.revPrev.disabled = idx <= 0;
  dom.revNext.disabled = idx >= total;
  dom.revLast.disabled = idx >= total;
}

// ---------------------------------------------------------------------------
// Markers and hint presentation
// ---------------------------------------------------------------------------

function isInCheckNow() {
  try { return state.chess.inCheck(); } catch (err) { return false; }
}

function findCheckedKing(chess) {
  try {
    if (!chess.inCheck()) return null;
    return squareOfKing(chess, chess.turn());
  } catch (err) {
    return null;
  }
}

function refreshMarkers() {
  if (!boardView) return;
  if (state.review.active) {
    const rc = state.review.chess;
    boardView.setMarkers({
      selected: null,
      lastMove: state.review.lastMove,
      legal: [],
      check: rc ? findCheckedKing(rc) : null,
    });
    return;
  }
  boardView.setMarkers({
    selected: state.gameOver ? null : state.selected,
    lastMove: state.lastMove,
    legal: state.gameOver ? [] : state.legalTargets.map((m) => ({ to: m.to, capture: Boolean(m.captured) })),
    check: findCheckedKing(state.chess),
  });
}

function clearHintState() {
  state.hint = null;
  if (dom.hintNote) {
    dom.hintNote.hidden = true;
    dom.hintText.textContent = '';
  }
  boardView?.clearHint();
}

function hintDescription(move) {
  const bits = [t('引擎推荐：{san}', { san: move.san }), t('{piece} {from} → {to}', { piece: pieceName(move.piece), from: move.from, to: move.to })];
  if (['k', 'q'].some((f) => move.flags.includes(f))) bits.push(t('王车易位'));
  if (move.captured) bits.push(t('吃子'));
  if (move.promotion) bits.push(t('升变为{piece}', { piece: pieceName(move.promotion) }));
  return bits.join(' · ');
}

// ---------------------------------------------------------------------------
// Engine status probe and board handlers
// ---------------------------------------------------------------------------

async function retryEngineConnection() {
  dom.engineRetry.disabled = true;
  const ok = await refreshEngineStatus();
  dom.engineRetry.disabled = false;
  if (ok) {
    showToast(t('已重新连接青岚引擎'));
    if (!state.review.active && !state.gameOver && !state.animating) {
      if (state.chess.turn() !== state.humanColor) {
        state.thinking = false;
        scheduleEngineMove();
      } else {
        requestEval();
      }
    } else if (state.gameOver) {
      setEvalIdleForTerminal();
    }
  } else {
    showToast(t('仍未能连接青岚，请检查引擎路径、Python 环境或服务器窗口。'));
    syncOfflineUi();
  }
  updateButtons();
  updateStatusUi();
}

function setEvalIdleForTerminal() {
  resetEvalScore('终局', { dim: true });
}

function canHumanActNow() {
  return state.view === 'game' && state.engineReady && !state.animating && !state.review.active && !state.gameOver
    && !state.pendingPromotion && !anyModalOpen() && state.chess.turn() === state.humanColor;
}

function canDragFrom(square) {
  if (!canHumanActNow()) return false;
  const p = state.chess.get(square);
  return Boolean(p && p.color === state.humanColor);
}

function getCursor(square, piece) {
  if (!canHumanActNow()) return 'default';
  if (piece && piece.color === state.humanColor) return 'grab';
  if (square && state.selected && state.legalTargets.some((m) => m.to === square)) return 'pointer';
  return 'default';
}

function selectSquare(square) {
  const piece = state.chess.get(square);
  if (!piece || piece.color !== state.humanColor) return false;
  state.selected = square;
  state.legalTargets = state.chess.moves({ square, verbose: true });
  refreshMarkers();
  updateStatusUi();
  updateButtons();
  return true;
}

function clearSelection() {
  state.selected = null;
  state.legalTargets = [];
  refreshMarkers();
  updateStatusUi();
  updateButtons();
}

function openPromotionChooser(from, to, color, moves) {
  if (state.pendingPromotion) return;
  state.pendingPromotion = { from, to, color, moves };
  dom.promotionSub.textContent = t('{pawn}抵达 {to}，请选择升变棋子：', { pawn: t(color === 'w' ? '白兵' : '黑兵'), to });
  for (const btn of dom.promoButtons) {
    const glyph = btn.querySelector('.promo-glyph');
    const promo = btn.dataset.promo;
    glyph.textContent = FILLED_GLYPHS[promo];
    glyph.classList.toggle('is-white', color === 'w');
    glyph.classList.toggle('is-black', color === 'b');
  }
  state.lastFocus = document.activeElement;
  dom.promotionModal.hidden = false;
  document.body.classList.add('modal-open');
  updateButtons();
  updateStatusUi();
  requestAnimationFrame(() => {
    const first = dom.promoButtons.find((b) => b.dataset.promo === 'q') || dom.promoButtons[0];
    first?.focus();
  });
}

function hidePromotionModal() {
  dom.promotionModal.hidden = true;
  if (dom.historyModal.hidden && dom.exportModal.hidden && dom.coachModal.hidden) document.body.classList.remove('modal-open');
}

function cancelPromotion() {
  if (!state.pendingPromotion) return;
  state.pendingPromotion = null;
  hidePromotionModal();
  updateButtons();
  updateStatusUi();
  refreshMarkers();
  if (state.lastFocus && typeof state.lastFocus.focus === 'function') state.lastFocus.focus();
}

function choosePromotion(promo) {
  const pending = state.pendingPromotion;
  if (!pending) return;
  const target = pending.moves.find((m) => m.promotion === promo);
  if (!target) return;
  state.pendingPromotion = null;
  hidePromotionModal();
  if (state.lastFocus && typeof state.lastFocus.focus === 'function') state.lastFocus.focus();
  executeHumanMove(target);
}

function onBoardSquareClick(square) {
  if (!square || !canHumanActNow()) return;
  if (state.selected && state.selected !== square) {
    const targets = state.legalTargets.filter((m) => m.to === square);
    if (targets.length) {
      if (targets.some((m) => m.promotion)) {
        openPromotionChooser(state.selected, square, state.humanColor, targets);
      } else {
        executeHumanMove(targets[0]);
      }
      return;
    }
  }
  const piece = state.chess.get(square);
  if (piece && piece.color === state.humanColor) {
    if (state.selected === square) {
      clearHintState();
      clearSelection();
    } else {
      clearHintState();
      selectSquare(square);
    }
    return;
  }
  clearHintState();
  clearSelection();
}

function onBoardDragStart(square) {
  if (!canDragFrom(square)) return;
  clearHintState();
  if (state.selected !== square) selectSquare(square);
  updateStatusUi();
  updateButtons();
}

function onBoardDrop(from, to) {
  if (!canHumanActNow() || !to) return false;
  const piece = state.chess.get(from);
  if (!piece || piece.color !== state.humanColor) return false;
  const allTargets = state.chess.moves({ square: from, verbose: true }).filter((m) => m.to === to);
  if (!allTargets.length) return false;
  if (state.selected !== from) {
    state.selected = from;
    state.legalTargets = state.chess.moves({ square: from, verbose: true });
  }
  if (allTargets.some((m) => m.promotion)) {
    openPromotionChooser(from, to, state.humanColor, allTargets);
    refreshMarkers();
    return false; // let the dragged pawn snap back while the chooser is open
  }
  // Accepted: the app takes ownership and animates the piece from its lifted
  // pointer position back down onto the target square.
  executeHumanMove(allTargets[0]);
  return true;
}

function onCameraSideChange(side) {
  setViewChip(side);
}

// ---------------------------------------------------------------------------
// Human and engine moves
// ---------------------------------------------------------------------------

function resetSelectionAndHintForMove() {
  state.selected = null;
  state.legalTargets = [];
  clearHintState();
  boardView.clearMarkers();
}

async function executeHumanMove(targetMove) {
  if (state.animating || state.gameOver || state.review.active || !state.engineReady) return;
  if (state.chess.turn() !== state.humanColor) return;

  state.version += 1;
  const version = state.version;
  state.animating = true;
  state.thinking = false;
  state.hintLoading = false;
  state.pendingPromotion = null;
  state.engineRetries = 0;
  hidePromotionModal();
  resetSelectionAndHintForMove();
  updateSettingsUi();
  updateEngineBadge();
  updateButtons();
  updateStatusUi();

  let move;
  try {
    move = state.chess.move({ from: targetMove.from, to: targetMove.to, promotion: targetMove.promotion });
  } catch (err) {
    state.animating = false;
    showToast(t('这一步无法执行，棋盘已重新同步。'));
    boardView.setPosition(state.chess.board());
    refreshMarkers();
    renderPositionUi();
    updateAllDynamic();
    return;
  }
  if (!move) {
    state.animating = false;
    updateAllDynamic();
    return;
  }

  state.history.push(moveEntry(move));
  state.lastMove = { from: move.from, to: move.to, san: move.san };
  renderPositionUi();

  try {
    await boardView.animateMove(move);
  } catch (err) {
    console.warn('[qinglan-3d] move animation fallback:', err);
    boardView.setPosition(state.chess.board());
  }
  if (version !== state.version) { state.animating = false; return; }

  state.animating = false;
  boardView.clearMarkers();
  const result = resultForHuman(state.chess, state.humanColor);
  if (result) {
    finishGame(result);
    return;
  }
  refreshMarkers();
  renderPositionUi();
  updateInteractionUi();
  requestEval();
  scheduleEngineMove();
}

function pickEngineMove(spec) {
  const all = state.chess.moves({ verbose: true });
  let candidates = all.filter((m) => m.from === spec.from && m.to === spec.to);
  if (!candidates.length) return null;
  if (spec.promotion) {
    const exact = candidates.find((m) => m.promotion === spec.promotion);
    if (exact) return exact;
  }
  return candidates.find((m) => m.promotion === 'q') || candidates.find((m) => !m.promotion) || candidates[0];
}

async function handleEngineReplyMove(spec) {
  if (!spec) { engineMoveFailed(t('引擎没有给出有效着法')); return; }
  const target = pickEngineMove(spec);
  if (!target) { engineMoveFailed(t('引擎返回了不合法的着法')); return; }

  state.version += 1;
  const version = state.version;
  state.animating = true;
  state.thinking = false;
  state.hintLoading = false;
  state.selected = null;
  state.legalTargets = [];
  state.hint = null;
  hideHintNoteOnly();
  boardView.clearHint();
  boardView.clearMarkers();
  updateEngineBadge();
  updateSettingsUi();
  updateButtons();
  updateStatusUi();

  let move;
  try {
    move = state.chess.move({ from: target.from, to: target.to, promotion: target.promotion });
  } catch (err) {
    console.warn('[qinglan-3d] engine move rejected:', err);
    engineMoveFailed(t('引擎着法没有被棋盘接受'));
    return;
  }
  if (!move) { engineMoveFailed(t('引擎没有走子')); return; }

  state.history.push(moveEntry(move));
  state.lastMove = { from: move.from, to: move.to, san: move.san };
  renderPositionUi();

  try {
    await boardView.animateMove(move);
  } catch (err) {
    console.warn('[qinglan-3d] engine animation fallback:', err);
    boardView.setPosition(state.chess.board());
  }
  if (version !== state.version) { state.animating = false; return; }

  state.animating = false;
  boardView.clearMarkers();
  const result = resultForHuman(state.chess, state.humanColor);
  if (result) {
    finishGame(result);
    return;
  }
  refreshMarkers();
  renderPositionUi();
  updateInteractionUi();
  requestEval();
}

function hideHintNoteOnly() {
  if (dom.hintNote) {
    dom.hintNote.hidden = true;
    dom.hintText.textContent = '';
  }
}

function scheduleEngineMove() {
  if (!state.engineReady || state.review.active || state.gameOver || state.animating || state.pendingPromotion) return;
  if (state.chess.turn() === state.humanColor) return;
  if (state.thinking) return;

  const version = state.version;
  const expectedFen = state.chess.fen();
  const sideToMove = state.chess.turn();
  const diff = DIFFICULTIES[state.difficulty];
  const timeMsSetting = state.timeMs;
  const engineVersion = state.engineVersion;
  const settings = { fullStrength: diff.full, depth: diff.depth, timeMs: timeMsSetting };
  const threadsUsed = currentThreads();
  const snapshot = new Chess(expectedFen);

  state.thinking = true;
  state.hintLoading = false;
  dom.evalLabel.textContent = t('青岚思考中…');
  updateSettingsUi();
  updateButtons();
  updateStatusUi();
  updateEngineBadge();

  engineClient.chooseMove(snapshot, settings).then((reply) => {
    if (version !== state.version || !state.thinking) return;
    if (!reply || !reply.ok) {
      engineMoveFailed(reply && reply.err ? reply.err : t('没有收到引擎回复'));
      return;
    }
    const spec = engineMoveFromReply(reply);
    if (!spec) {
      engineMoveFailed(t('引擎没有返回着法'));
      return;
    }
    state.engineRetries = 0;
    state.evalRetryCount = 0;
    applyEvalScore(reply, sideToMove);
    applyMoveSearchInfo(reply, { threadsUsed, difficultyId: diff.id, timeMsSetting, engineVersion });
    handleEngineReplyMove(spec);
  });
}

function engineMoveFailed(message) {
  state.thinking = false;
  state.animating = false;
  state.engineRetries += 1;
  updateSettingsUi();
  updateButtons();
  updateStatusUi();
  updateEngineBadge();
  if (state.engineRetries <= 2) {
    showToast(t('青岚这一步没有顺利完成（{message}），正在重试…', { message: t(String(message)) }));
    setTimeout(() => {
      if (state.engineReady && !state.review.active && !state.gameOver && !state.animating
        && !state.thinking && state.chess.turn() !== state.humanColor) {
        scheduleEngineMove();
      }
    }, 650);
    return;
  }
  state.engineReady = false;
  state.engineError = message;
  updateEngineBadge();
  syncOfflineUi();
  updateButtons();
  updateStatusUi();
  showToast(t('青岚引擎暂时没有回应，请点击「重新连接」再试。'));
}

function finishGame(result) {
  state.version += 1;
  state.animating = false;
  state.thinking = false;
  state.hintLoading = false;
  state.gameOver = true;
  state.result = result;
  state.selected = null;
  state.legalTargets = [];
  state.pendingPromotion = null;
  evalWanted = false;
  state.engineRetries = 0;
  state.evalRetryCount = 0;
  hideHintNoteOnly();
  boardView.clearHint();
  resetEvalScore('终局', { dim: true });
  boardView.clearMarkers();
  refreshMarkers();
  renderPositionUi();
  saveCurrentGame();
  showResultBanner();
  updateSettingsUi();
  updateInteractionUi();
}

function showResultBanner() {
  const r = state.result;
  if (!r) return;
  dom.resultEyebrow.textContent = t('对局结束');
  dom.resultTitle.textContent = t(r.title);
  // For draws the title already says 和棋 / 逼和, so the second line carries
  // the concrete reason (threefold, fifty-move, …) instead of repeating it.
  dom.resultReason.textContent = r.outcome === 'draw'
    ? t(r.reason || '和棋')
    : t('{outcome} · 你执{color}', { outcome: t(r.outcomeText), color: colorCn(state.humanColor) });
  dom.resultSub.textContent = r.outcome === 'draw'
    ? t('共 {n} 手', { n: state.history.length })
    : t('{reason} · 共 {n} 手', { reason: t(r.reason), n: state.history.length });
  dom.resultBanner.hidden = false;
}

function hideResultBanner() {
  dom.resultBanner.hidden = true;
}

function updateInteractionUi() {
  updateSettingsUi();
  updateButtons();
  updateStatusUi();
  updateEngineBadge();
  syncOfflineUi();
}

function updateAllDynamic() {
  renderCaptured();
  updateSettingsUi();
  updateButtons();
  updateStatusUi();
  updateEngineBadge();
  syncOfflineUi();
  updateReviewControls();
}

// ---------------------------------------------------------------------------
// New game, undo, color, review
// ---------------------------------------------------------------------------

function resetReviewUi() {
  state.review = { active: false, index: 0, chess: null, lastMove: null };
  dom.reviewBar.hidden = true;
  dom.btnReviewLabel.textContent = t('复盘');
  dom.btnReview.classList.remove('is-active');
  dom.evalCard.classList.remove('is-dimmed');
}

function leaveReviewForNewGame() {
  resetReviewUi();
}

function startNewGame({ initial = false, flip = false, toastText = null } = {}) {
  if (state.animating) return;
  state.hasGame = true;
  state.pendingHistoryEntry = null;
  state.pendingFreshGame = false;
  state.version += 1;
  state.startedAt = Date.now();
  evalWanted = false;
  state.chess = new Chess();
  state.history = [];
  state.lastMove = null;
  state.selected = null;
  state.legalTargets = [];
  state.thinking = false;
  state.hintLoading = false;
  state.animating = false;
  state.pendingPromotion = null;
  state.hint = null;
  state.gameOver = false;
  state.result = null;
  state.currentGameSaved = false;
  state.savedEntryUid = null;
  state.gameUid = newUid();
  state.engineRetries = 0;
  state.evalRetryCount = 0;
  leaveReviewForNewGame();
  hidePromotionModal();
  hideResultBanner();
  clearHintState();
  resetEvalDisplay('等待评估');
  boardView.setPosition(state.chess.board());
  boardView.clearHint();
  boardView.clearMarkers();
  syncColorUi();
  renderPositionUi();
  updateAllDynamic();

  if (initial) setViewChip(boardView.getCameraSide());
  if (flip && boardView.getCameraSide() !== state.humanColor) flipViewTo(state.humanColor);

  if (!initial) showToast(toastText || t('新局开始 · 你执{color}', { color: colorCn(state.humanColor) }));
  if (state.engineReady) {
    if (state.chess.turn() !== state.humanColor) scheduleEngineMove();
    else requestEval();
  } else if (state.engineProbed) {
    resetEvalDisplay('引擎离线', { meta: '引擎未连接 · 暂无走子数据', dim: true });
  }
  updateRouteChrome();
  updateHomeActions();
}

function undoMove() {
  if (state.animating || state.review.active || state.pendingPromotion) return;
  if (!hasHumanMove()) return;
  const wasOver = state.gameOver;
  if (wasOver && state.savedEntryUid) removeHistoryEntryById(state.savedEntryUid);
  hideResultBanner();
  state.savedEntryUid = null;
  evalWanted = false;
  state.version += 1;
  state.thinking = false;
  state.hintLoading = false;
  state.hint = null;
  state.selected = null;
  state.legalTargets = [];
  clearHintState();
  let undoneHuman = false;
  while (state.history.length) {
    const lastMover = opposite(state.chess.turn());
    state.chess.undo();
    state.history.pop();
    if (lastMover === state.humanColor) { undoneHuman = true; break; }
  }
  state.animating = false;
  state.gameOver = false;
  state.result = null;
  state.currentGameSaved = false;
  state.engineRetries = 0;
  state.evalRetryCount = 0;
  state.lastMove = state.history.length ? state.history[state.history.length - 1] : null;
  boardView.setPosition(state.chess.board());
  boardView.clearHint();
  boardView.clearMarkers();
  refreshMarkers();
  renderPositionUi();
  dom.evalCard.classList.remove('is-dimmed');
  resetEvalDisplay('等待评估');
  updateAllDynamic();
  if (undoneHuman) showToast(t('已悔棋，退回你上一次走子之前。'));
  if (state.engineReady) {
    if (state.chess.turn() !== state.humanColor) scheduleEngineMove();
    else requestEval();
  } else {
    resetEvalDisplay('引擎离线', { meta: '引擎未连接 · 暂无走子数据', dim: true });
  }
}

function flipViewTo(side) {
  if (state.flipping || state.animating) return;
  if (boardView.getCameraSide() === side && !boardView._cameraTweenActive) {
    setViewChip(side);
    return;
  }
  state.flipping = true;
  updateButtons();
  boardView.flipTo(side, 900).then(() => {
    state.flipping = false;
    updateButtons();
  });
}

function handleFlipClick() {
  if (state.flipping) return;
  const current = boardView.getCameraSide();
  flipViewTo(current === 'w' ? 'b' : 'w');
}

function handleColorChoice(color) {
  if (!['w', 'b'].includes(color) || color === state.setup.humanColor) return;
  state.setup.humanColor = color;
  syncSetupUi();
}

function handleEngineChoice(version) {
  if (!ENGINE_VERSIONS[version] || version === state.setup.engineVersion) return;
  state.setup.engineVersion = version;
  syncSetupUi();
}

function handleDifficultyChoice(id) {
  if (!DIFFICULTIES[id] || id === state.setup.difficulty) return;
  state.setup.difficulty = id;
  syncSetupUi();
}

function handleTimeChoice(value) {
  if (!TIME_OPTIONS.includes(value) || value === state.setup.timeMs) return;
  const diff = DIFFICULTIES[state.setup.difficulty] || DIFFICULTIES.full;
  if (!diff.full) return;
  state.setup.timeMs = value;
  syncSetupUi();
}

function handleSingleThreadChange() {
  state.setup.singleThread = dom.singleThread.checked;
  syncSetupUi();
}

function setReviewPosition(index) {
  if (!state.review.active) return;
  const total = state.history.length;
  const idx = clamp(Math.round(Number(index) || 0), 0, total);
  state.review.index = idx;
  let pos;
  if (idx <= 0) pos = new Chess();
  else pos = new Chess(state.history[idx - 1].after);
  state.review.chess = pos;
  state.review.lastMove = idx > 0 ? state.history[idx - 1] : null;
  boardView.setPosition(pos.board());
  boardView.clearHint();
  refreshMarkers();
  updateReviewControls();
  renderMoves();
  updateButtons();
  updateStatusUi();
}

function activateReview(index = state.history.length) {
  if (!state.history.length) { showToast(t('还没有可复盘的着法。')); return false; }
  if (state.animating || state.thinking || state.hintLoading) return false;
  if (state.review.active) { setReviewPosition(index); return true; }
  state.version += 1;
  evalWanted = false;
  state.selected = null;
  state.legalTargets = [];
  state.hintLoading = false;
  clearHintState();
  state.review.active = true;
  state.review.index = clamp(Math.round(Number(index) || 0), 0, state.history.length);
  dom.reviewBar.hidden = false;
  dom.btnReviewLabel.textContent = t('退出复盘');
  dom.btnReview.classList.add('is-active');
  dom.resultBanner.hidden = true;
  resetEvalScore('复盘模式', { dim: true });
  setReviewPosition(state.review.index);
  updateAllDynamic();
  return true;
}

function exitReview() {
  if (!state.review.active || state.animating) return;
  state.version += 1;
  evalWanted = false;
  resetReviewUi();
  boardView.setPosition(state.chess.board());
  boardView.clearHint();
  boardView.clearMarkers();
  refreshMarkers();
  renderPositionUi();
  if (state.gameOver) {
    setEvalIdleForTerminal();
    showResultBanner();
  } else {
    dom.evalCard.classList.remove('is-dimmed');
    resetEvalScore('等待评估');
    if (state.engineReady) {
      if (state.chess.turn() !== state.humanColor) scheduleEngineMove();
      else requestEval();
    } else {
      resetEvalDisplay('引擎离线', { meta: '引擎未连接 · 暂无走子数据', dim: true });
      syncOfflineUi();
    }
  }
  updateAllDynamic();
}

function toggleReviewFromButton() {
  if (state.review.active) exitReview();
  else activateReview(state.history.length);
}

// ---------------------------------------------------------------------------
// Hint
// ---------------------------------------------------------------------------

async function requestHint() {
  if (!canHumanActNow() || state.thinking || state.hintLoading) return;
  clearHintState();
  const version = state.version;
  const fen = state.chess.fen();
  const snapshot = new Chess(fen);
  state.hintLoading = true;
  updateSettingsUi();
  updateButtons();
  updateStatusUi();
  updateEngineBadge();

  const reply = await engineClient.hint(snapshot, { timeMs: HINT_MS });
  if (version !== state.version || state.review.active || state.gameOver || state.animating) return;
  state.hintLoading = false;

  const spec = reply && reply.ok ? engineMoveFromReply(reply) : null;
  const target = spec ? pickEngineMove(spec) : null;
  if (!reply || !reply.ok || !spec || !target) {
    updateSettingsUi();
    updateButtons();
    updateStatusUi();
    updateEngineBadge();
    showToast(t('提示搜索没有成功，请稍后再试一次。'));
    return;
  }

  state.hint = {
    from: spec.from,
    to: spec.to,
    promotion: target.promotion || null,
    san: target.san,
  };
  state.selected = spec.from;
  state.legalTargets = state.chess.moves({ square: spec.from, verbose: true });
  boardView.showHint(spec.from, spec.to);
  dom.hintText.textContent = hintDescription(target);
  dom.hintNote.hidden = false;
  refreshMarkers();
  updateSettingsUi();
  updateButtons();
  updateStatusUi();
  updateEngineBadge();
}

// ---------------------------------------------------------------------------
// History, import and review loading
// ---------------------------------------------------------------------------

function replayEntry(entry) {
  const chess = new Chess();
  const history = [];
  for (const lan of entry.moves) {
    const mv = chess.move(lanToMove(lan));
    if (!mv) throw new Error(t('无法重放 {lan}', { lan }));
    history.push(moveEntry(mv));
  }
  return { chess, history };
}

function dateText(t) {
  const d = new Date(t);
  const pad = (n) => String(n).padStart(2, '0');
  if (Number.isNaN(d.getTime())) return t('未知时间');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function outcomeFromEntry(entry) {
  if (!entry.resultWhite || entry.resultWhite === '*') return { cls: 'is-open', text: t('未完成') };
  if (entry.resultWhite === '1/2-1/2') return { cls: 'is-draw', text: t('和') };
  const human = entry.humanColor === 'b' ? 'b' : 'w';
  const humanWon = (entry.resultWhite === '1-0' && human === 'w') || (entry.resultWhite === '0-1' && human === 'b');
  return humanWon ? { cls: 'is-win', text: t('胜') } : { cls: 'is-lose', text: t('负') };
}

function renderHistoryList() {
  const list = readHistory();
  dom.historyList.replaceChildren();
  if (!list.length) {
    const empty = document.createElement('div');
    empty.className = 'history-empty';
    empty.textContent = t('还没有历史对局。下完一盘，或导入一段棋谱，就可以在这里回看。');
    dom.historyList.appendChild(empty);
    return;
  }
  list.forEach((entry, index) => {
    const item = document.createElement('div');
    item.className = 'history-item';
    const main = document.createElement('div');
    main.className = 'history-main';
    const title = document.createElement('div');
    title.className = 'history-title';
    const badge = document.createElement('span');
    const oc = outcomeFromEntry(entry);
    badge.className = `result-badge ${oc.cls}`;
    badge.textContent = oc.text;
    const name = document.createElement('b');
    name.textContent = dateText(entry.t);
    const label = document.createElement('span');
    const generatedLabel = entry.diffId && DIFFICULTIES[entry.diffId] && entry.engineVersion && ENGINE_VERSIONS[entry.engineVersion]
      ? historyLabelFor(entry.diffId, entry.engineVersion)
      : '';
    label.textContent = t('{label} · {n} 手', { label: generatedLabel || entry.label || t('青岚'), n: entry.moves.length });
    title.append(badge, name, label);
    const meta = document.createElement('div');
    meta.className = 'history-meta';
    const diff = DIFFICULTIES[entry.diffId];
    const time = entry.timeMs ? timeText(Number(entry.timeMs)) : '';
    const mode = diff && diff.full && time ? t('每步 {time}', { time }) : (diff && !diff.full ? t('深度 {depth}', { depth: diff.depth }) : '');
    const who = t('执{color}', { color: colorCn(entry.humanColor === 'b' ? 'b' : 'w') });
    meta.textContent = [who, mode, t(entry.reason || '未完成对局')].filter(Boolean).join(' · ');
    main.append(title, meta);

    const actions = document.createElement('div');
    actions.className = 'history-actions';
    const exportBtn = document.createElement('button');
    exportBtn.type = 'button';
    exportBtn.dataset.action = 'export';
    exportBtn.dataset.index = String(index);
    exportBtn.textContent = t('导出');
    exportBtn.title = t('把这盘棋谱以 PGN 文本打开，可复制或下载');
    const loadBtn = document.createElement('button');
    loadBtn.type = 'button';
    loadBtn.dataset.action = 'load';
    loadBtn.dataset.index = String(index);
    loadBtn.textContent = t('载入');
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.dataset.action = 'delete';
    delBtn.dataset.index = String(index);
    delBtn.className = 'is-delete';
    delBtn.textContent = t('删除');
    actions.append(exportBtn, loadBtn, delBtn);
    item.append(main, actions);
    dom.historyList.appendChild(item);
  });
}

function openHistoryModal() {
  if (state.animating) return;
  state.lastFocus = document.activeElement;
  renderHistoryList();
  dom.importPane.hidden = true;
  dom.importError.hidden = true;
  dom.importTextarea.value = '';
  dom.historyModal.hidden = false;
  document.body.classList.add('modal-open');
  requestAnimationFrame(() => dom.historyClose.focus());
}

function closeHistoryModal({ restoreFocus = true } = {}) {
  dom.historyModal.hidden = true;
  dom.importPane.hidden = true;
  dom.importError.hidden = true;
  if (dom.promotionModal.hidden && dom.exportModal.hidden && dom.coachModal.hidden) document.body.classList.remove('modal-open');
  if (restoreFocus && state.lastFocus && typeof state.lastFocus.focus === 'function') state.lastFocus.focus();
}

function loadHistoryEntry(index) {
  if (state.animating) { showToast(t('请等落子动画结束后再载入。')); return false; }
  const list = readHistory();
  const entry = list[index];
  if (!entry) { showToast(t('这条历史记录已经不存在。')); renderHistoryList(); return false; }
  let replay;
  try {
    replay = replayEntry(entry);
  } catch (err) {
    showToast(t('这条记录无法载入：{message}', { message: t(String(err.message)) }));
    return false;
  }

  state.pendingHistoryEntry = { entry, replay };
  state.pendingFreshGame = false;
  closeHistoryModal({ restoreFocus: false });
  if (location.hash === '#/game') {
    enterGameView();
  } else {
    location.hash = '#/game';
  }
  return true;
}

function applyLoadedEntry(entry, replay) {
  state.version += 1;
  evalWanted = false;
  state.thinking = false;
  state.hintLoading = false;
  state.animating = false;
  state.pendingPromotion = null;
  state.engineRetries = 0;
  state.evalRetryCount = 0;
  resetReviewUi();
  hideResultBanner();
  hidePromotionModal();
  attachLoadedPosition(entry, replay);
  activateReview(state.history.length);
  if (state.humanColor !== boardView.getCameraSide() && !state.flipping) flipViewTo(state.humanColor);
  state.hasGame = true;
  updateRouteChrome();
  updateHomeActions();
}

function attachLoadedPosition(entry, replay) {
  state.chess = replay.chess;
  state.history = replay.history;
  state.startedAt = Number(entry.t) || Date.now();
  state.humanColor = ['w', 'b'].includes(entry.humanColor) ? entry.humanColor : state.humanColor;
  writeStore(STORE.color, state.humanColor);
  syncColorUi();
  state.selected = null;
  state.legalTargets = [];
  state.hint = null;
  state.lastMove = state.history.length ? state.history[state.history.length - 1] : null;
  state.gameUid = newUid();
  const result = resultForHuman(state.chess, state.humanColor)
    || storedResultForHuman(entry, state.humanColor);
  state.result = result;
  state.gameOver = Boolean(result);
  state.currentGameSaved = Boolean(result);
  state.savedEntryUid = null;
  resetMoveInfo();
}

function deleteHistoryEntry(index) {
  const list = readHistory();
  list.splice(index, 1);
  writeHistory(list);
  renderHistoryList();
}

function parseCoordinateGame(text) {
  const tokens = text
    .replace(/\{[^}]*\}/gs, ' ')
    .replace(/;[^\n]*/g, ' ')
    .replace(/\r/g, '\n')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!tokens.length) return null;
  const game = new Chess();
  let count = 0;
  for (const raw of tokens) {
    let tok = raw;
    const numbered = /^\d+\.+(.*)$/.exec(tok);
    if (numbered) {
      tok = numbered[1];
      if (!tok) continue;
    }
    if (/^\d+\.\d+$/.test(tok)) continue;
    tok = tok.replace(/[!?]+$/g, '');
    if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(tok)) {
      if (count > 0) continue;
      return null;
    }
    let from = null;
    let to = null;
    let promo = null;
    const coord = /^([a-h][1-8])[x:-]?([a-h][1-8])(?:=?([qrbnQRBN]))?[+#]?$/.exec(tok);
    if (coord) {
      from = coord[1];
      to = coord[2];
      promo = coord[3] ? coord[3].toLowerCase() : null;
    } else if (/^(?:O-O-O|0-0-0|o-o-o)[+#]?$/.test(tok)) {
      const rank = game.turn() === 'w' ? '1' : '8';
      from = 'e' + rank;
      to = 'c' + rank;
    } else if (/^(?:O-O|0-0|o-o)[+#]?$/.test(tok)) {
      const rank = game.turn() === 'w' ? '1' : '8';
      from = 'e' + rank;
      to = 'g' + rank;
    } else {
      return null; // not coordinate-style; let PGN/SAN parsing try
    }
    const piece = game.get(from);
    if (!piece) throw new Error(t('第 {n} 步的起点 {from} 没有棋子：{tok}', { n: count + 1, from, tok }));
    if (piece.type === 'p' && (to[1] === '1' || to[1] === '8') && !promo) promo = 'q';
    let move;
    try {
      move = game.move(promo ? { from, to, promotion: promo } : { from, to });
    } catch (err) {
      throw new Error(t('第 {n} 步无法识别：{tok}', { n: count + 1, tok }));
    }
    if (!move) throw new Error(t('第 {n} 步无法走：{tok}', { n: count + 1, tok }));
    count += 1;
  }
  return count ? game : null;
}

function parseImportedGame(text) {
  const input = String(text || '').trim();
  if (!input) throw new Error(t('请先粘贴或输入一段棋谱。'));
  let game = parseCoordinateGame(input);
  if (!game) {
    game = new Chess();
    try {
      game.loadPgn(input, { strict: false });
    } catch (err) {
      throw new Error(t('无法解析这段棋谱。支持坐标记谱（如 e2e4）、O-O / O-O-O 和标准 PGN / SAN。'));
    }
    if (game.history().length === 0) throw new Error(t('没有识别到任何走法。'));
  }
  const moves = game.history({ verbose: true }).map((m) => m.lan);
  if (!moves.length) throw new Error(t('没有识别到任何走法。'));
  return { game, moves };
}

function handleImportSave() {
  if (state.animating) { showToast(t('请等落子动画结束后再导入。')); return; }
  dom.importError.hidden = true;
  let parsed;
  try {
    parsed = parseImportedGame(dom.importTextarea.value);
  } catch (err) {
    dom.importError.textContent = err.message || t('棋谱解析失败。');
    dom.importError.hidden = false;
    return;
  }
  const cls = classifyPosition(parsed.game);
  const entry = {
    id: newUid(),
    t: Date.now(),
    diffId: state.difficulty,
    label: historyLabelFor(state.difficulty, state.engineVersion),
    engineVersion: state.engineVersion,
    timeMs: state.timeMs,
    humanColor: state.humanColor,
    moves: parsed.moves,
    resultWhite: cls ? cls.resultWhite : '*',
    reason: cls ? (cls.type === 'checkmate'
      ? (cls.resultWhite === '1-0' ? '青岚的王被将死' : '你的王被将死')
      : cls.reason) : '未完成对局',
    source: 'import',
  };
  const list = readHistory();
  list.unshift(entry);
  if (!writeHistory(list)) return;
  dom.importTextarea.value = '';
  dom.importPane.hidden = true;
  dom.importError.hidden = true;
  const loaded = loadHistoryEntry(0);
  if (loaded) showToast(t('棋谱已导入，正在复盘。返回对局即可继续。'));
}

// ---------------------------------------------------------------------------
// PGN export / clipboard / download
// ---------------------------------------------------------------------------

function pgnHeaderDate(t) {
  const d = new Date(Number(t) || Date.now());
  if (Number.isNaN(d.getTime())) return '????.??.??';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}`;
}

function pgnTimestamp(t) {
  const d = new Date(Number(t) || Date.now());
  if (Number.isNaN(d.getTime())) return '00000000-0000';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
}

function setPgnHeader(chess, key, value) {
  if (value === undefined || value === null || value === '') return;
  const safe = String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]+/g, ' ');
  chess.setHeader(key, safe);
}

function currentGamePgnData() {
  const moves = state.history.map((h) => h.lan);
  if (!moves.length) return null;
  let replay;
  try {
    replay = replayEntry({ moves });
  } catch (err) {
    return null;
  }
  const cls = classifyPosition(replay.chess);
  const storedResult = state.result && ['1-0', '0-1', '1/2-1/2', '*'].includes(state.result.resultWhite)
    ? state.result.resultWhite
    : null;
  return {
    moves,
    humanColor: state.humanColor === 'b' ? 'b' : 'w',
    engineVersion: state.engineVersion,
    difficultyId: state.difficulty,
    timeMs: state.timeMs,
    resultWhite: storedResult || (cls ? cls.resultWhite : '*'),
    termination: (state.result && state.result.reason) || (cls ? cls.reason : ''),
    t: state.startedAt || Date.now(),
    source: 'game',
    label: historyLabelFor(state.difficulty, state.engineVersion),
  };
}

function historyEntryPgnData(entry) {
  if (!entry || !Array.isArray(entry.moves) || !entry.moves.length) return null;
  let version = ENGINE_VERSIONS[entry.engineVersion] ? entry.engineVersion : null;
  if (!version && typeof entry.label === 'string') {
    if (entry.label.includes('1.7')) version = '1.7';
    else if (entry.label.includes('2.1')) version = '2.1';
    else if (entry.label.includes('2.0')) version = '2.0';
  }
  return {
    moves: entry.moves,
    humanColor: entry.humanColor === 'b' ? 'b' : 'w',
    engineVersion: version,
    difficultyId: DIFFICULTIES[entry.diffId] ? entry.diffId : null,
    timeMs: Number(entry.timeMs) || 0,
    resultWhite: ['1-0', '0-1', '1/2-1/2', '*'].includes(entry.resultWhite) ? entry.resultWhite : '*',
    termination: entry.reason || '',
    t: Number(entry.t) || Date.now(),
    source: entry.source === 'import' ? 'import' : 'game',
    label: entry.label || '',
  };
}

function buildPgnFromData(data) {
  if (!data || !data.moves || !data.moves.length) return '';
  const replay = replayEntry({ moves: data.moves });
  const chess = replay.chess;
  const isImport = data.source === 'import';
  const version = data.engineVersion && ENGINE_VERSIONS[data.engineVersion] ? data.engineVersion : null;
  const engineName = version ? engineLabel(version) : t('青岚');
  const humanColor = data.humanColor === 'b' ? 'b' : 'w';
  const whiteName = isImport ? t('白方') : (humanColor === 'w' ? t('玩家') : engineName);
  const blackName = isImport ? t('黑方') : (humanColor === 'b' ? t('玩家') : engineName);
  const resultWhite = ['1-0', '0-1', '1/2-1/2', '*'].includes(data.resultWhite) ? data.resultWhite : '*';
  setPgnHeader(chess, 'Event', isImport ? t('青岚棋局 · 导入棋谱') : t('青岚棋局 · 3D 国际象棋'));
  setPgnHeader(chess, 'Site', isImport ? t('本地导入') : t('本地对局 · 127.0.0.1:8140'));
  setPgnHeader(chess, 'Date', pgnHeaderDate(data.t));
  setPgnHeader(chess, 'Round', '-');
  setPgnHeader(chess, 'White', whiteName);
  setPgnHeader(chess, 'Black', blackName);
  setPgnHeader(chess, 'Result', resultWhite);
  if (!isImport) {
    if (version) setPgnHeader(chess, 'EngineVersion', version);
    setPgnHeader(chess, 'HumanColor', humanColor === 'w' ? 'White' : 'Black');
    const diff = DIFFICULTIES[data.difficultyId];
    if (diff && diff.full) setPgnHeader(chess, 'MoveTime', `${Math.round((Number(data.timeMs) || 0) / 100) / 10}s`);
    else if (diff) setPgnHeader(chess, 'SearchDepth', String(diff.depth));
    const generatedLabel = data.difficultyId && DIFFICULTIES[data.difficultyId] && version
      ? historyLabelFor(data.difficultyId, version)
      : '';
    const gameLabel = generatedLabel || data.label || '';
    if (gameLabel) setPgnHeader(chess, 'GameLabel', gameLabel);
  }
  if (data.termination) setPgnHeader(chess, 'Termination', t(data.termination));
  return chess.pgn({ maxWidth: 80 });
}

function makePgnFilename(data) {
  const base = data.source === 'import' ? 'qinglan-import' : `qinglan-${data.engineVersion || 'game'}`;
  return `${base}_${pgnTimestamp(data.t)}.pgn`;
}

function setExportStatus(text, kind = '') {
  if (!dom.exportStatus) return;
  dom.exportStatus.textContent = text;
  dom.exportStatus.className = `export-status${kind ? ` is-${kind}` : ''}`;
}

function openExportModal(pgn, filename) {
  if (!pgn) {
    showToast(t('当前还没有可导出的棋谱，先走几步或选择一盘历史对局吧。'));
    return;
  }
  exportFilename = filename || 'qinglan.pgn';
  state.exportReturnFocus = document.activeElement;
  dom.exportTextarea.value = pgn;
  dom.exportTextarea.scrollTop = 0;
  setExportStatus(t('已生成完整棋谱，可以直接复制，或修改头信息后下载。'));
  dom.exportModal.hidden = false;
  document.body.classList.add('modal-open');
  requestAnimationFrame(() => dom.exportCopy.focus());
}

function closeExportModal({ restoreFocus = true } = {}) {
  dom.exportModal.hidden = true;
  if (dom.promotionModal.hidden && dom.historyModal.hidden && dom.coachModal.hidden) document.body.classList.remove('modal-open');
  if (restoreFocus && state.exportReturnFocus && typeof state.exportReturnFocus.focus === 'function') {
    state.exportReturnFocus.focus();
  }
  state.exportReturnFocus = null;
}

function exportCurrentGame() {
  const data = currentGamePgnData();
  if (!data) { showToast(t('当前还没有可导出的棋谱，先走几步吧。')); return; }
  try {
    openExportModal(buildPgnFromData(data), makePgnFilename(data));
  } catch (err) {
    showToast(t('棋谱导出失败：{message}', { message: err.message }));
  }
}

function exportHistoryEntry(index) {
  const entry = readHistory()[index];
  if (!entry) { showToast(t('这条历史记录已经不存在。')); renderHistoryList(); return; }
  const data = historyEntryPgnData(entry);
  if (!data) { showToast(t('这条记录暂时无法导出。')); return; }
  try {
    openExportModal(buildPgnFromData(data), makePgnFilename(data));
  } catch (err) {
    showToast(t('棋谱导出失败：{message}', { message: err.message }));
  }
}

async function copyExportPgn() {
  const text = dom.exportTextarea.value;
  if (!text) return;
  let copied = false;
  dom.exportTextarea.focus();
  dom.exportTextarea.select();
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      copied = true;
    }
  } catch (err) {
    copied = false;
  }
  if (!copied) {
    try { copied = document.execCommand('copy'); } catch (err) { copied = false; }
  }
  if (copied) {
    setExportStatus(t('已复制到剪贴板，可以直接粘贴了。'), 'ok');
  } else {
    dom.exportTextarea.focus();
    dom.exportTextarea.select();
    setExportStatus(t('浏览器不允许自动复制；棋谱已经全选，请按 Ctrl+C 复制。'), 'error');
  }
}

function downloadExportPgn() {
  const text = dom.exportTextarea.value;
  if (!text) return;
  const filename = exportFilename || 'qinglan.pgn';
  const blob = new Blob([text.endsWith('\n') ? text : `${text}\n`], { type: 'application/x-chess-pgn;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  setExportStatus(t('已开始下载 {filename}', { filename }), 'ok');
}

// ---------------------------------------------------------------------------
// Offline bilingual coach report
// ---------------------------------------------------------------------------

function coachUi() {
  return COACH_UI[state.lang === 'en' ? 'en' : 'zh'];
}

function coachNode(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

function openCoachModal() {
  state.coach.returnFocus = document.activeElement;
  dom.coachModal.hidden = false;
  document.body.classList.add('modal-open');
  renderCoachModal();
  requestAnimationFrame(() => dom.coachClose.focus());
}

function closeCoachModal({ restoreFocus = true } = {}) {
  if (dom.coachModal.hidden) return;
  dom.coachModal.hidden = true;
  if (dom.promotionModal.hidden && dom.historyModal.hidden && dom.exportModal.hidden) {
    document.body.classList.remove('modal-open');
  }
  const target = state.coach.returnFocus;
  state.coach.returnFocus = null;
  if (restoreFocus && target && typeof target.focus === 'function') target.focus();
}

async function fetchCoachReport(pgn, humanColor) {
  let response;
  try {
    response = await fetch('/coach', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pgn, humanColor, quality: 'standard' }),
    });
  } catch (err) {
    throw new Error('network');
  }
  let data = null;
  try {
    data = await response.json();
  } catch (err) {
    data = null;
  }
  if (!response.ok || !data || data.ok !== true) {
    const detail = data && data.error ? data.error : `HTTP ${response.status}`;
    throw new Error(detail);
  }
  return data;
}

function startCoachRequest(key, pgn, humanColor) {
  let pending = coachPending.get(key);
  if (!pending) {
    pending = fetchCoachReport(pgn, humanColor)
      .then((report) => {
        coachCache.set(key, report);
        if (coachCache.size > 4) {
          const oldest = coachCache.keys().next().value;
          if (oldest !== undefined) coachCache.delete(oldest);
        }
        return report;
      })
      .finally(() => { coachPending.delete(key); });
    coachPending.set(key, pending);
  }
  pending.then((report) => {
    if (state.coach.key !== key) return;
    state.coach.loading = false;
    state.coach.error = null;
    state.coach.report = report;
    if (!dom.coachModal.hidden) renderCoachModal();
  }).catch((err) => {
    if (state.coach.key !== key) return;
    state.coach.loading = false;
    state.coach.report = null;
    state.coach.error = err && err.message ? err.message : 'unknown';
    if (!dom.coachModal.hidden) renderCoachModal();
  });
}

function openCoachReview() {
  if (state.animating || state.thinking || state.hintLoading) {
    showToast(coachUi().busy);
    return;
  }
  const data = currentGamePgnData();
  if (!data) {
    showToast(coachUi().noGame);
    return;
  }
  let pgn;
  try {
    pgn = buildPgnFromData(data);
  } catch (err) {
    showToast(`${coachUi().pgnFailed}${err.message}`);
    return;
  }
  const humanColor = data.humanColor === 'b' ? 'b' : 'w';
  // The analysis only depends on the moves and the human side. Using that as
  // the cache key keeps the report (and both language narratives) reusable
  // when the interface language changes, even though the exported PGN headers
  // follow the current language.
  const key = `${humanColor}|${data.moves.join(' ')}`;
  state.coach.key = key;
  state.coach.pgn = pgn;
  state.coach.humanColor = humanColor;
  state.coach.error = null;
  if (coachCache.has(key)) {
    state.coach.report = coachCache.get(key);
    state.coach.loading = false;
  } else {
    state.coach.report = null;
    state.coach.loading = true;
  }
  openCoachModal();
  if (state.coach.loading) startCoachRequest(key, pgn, humanColor);
}

function retryCoachReview() {
  if (state.coach.loading || !state.coach.key || !state.coach.pgn) return;
  coachPending.delete(state.coach.key);
  state.coach.error = null;
  state.coach.report = null;
  state.coach.loading = true;
  renderCoachModal();
  startCoachRequest(state.coach.key, state.coach.pgn, state.coach.humanColor);
}

function renderCoachOverview(overview) {
  const section = coachNode('section', 'coach-section coach-overview');
  section.appendChild(coachNode('h3', 'coach-section-title', overview.title));
  const grid = coachNode('dl', 'coach-overview-grid');
  for (const item of overview.items || []) {
    const cell = coachNode('div', 'coach-overview-item');
    cell.appendChild(coachNode('dt', '', item.label));
    cell.appendChild(coachNode('dd', '', item.value));
    grid.appendChild(cell);
  }
  section.appendChild(grid);
  return section;
}

function renderCoachMoment(item) {
  const article = coachNode('article', 'coach-moment');
  article.dataset.severity = item.badge_kind;
  const head = coachNode('header', 'coach-moment-head');
  head.appendChild(coachNode('h4', 'coach-moment-move', item.move_label));
  head.appendChild(coachNode('span', `coach-badge is-${item.badge_kind}`, item.badge));
  article.appendChild(head);
  for (const para of item.paragraphs || []) article.appendChild(coachNode('p', 'coach-text', para));
  if (item.facts && item.facts.length) {
    const dl = coachNode('dl', 'coach-facts');
    for (const row of item.facts) {
      const fact = coachNode('div', 'coach-fact');
      fact.appendChild(coachNode('dt', 'coach-fact-label', row.label));
      fact.appendChild(coachNode('dd', `coach-fact-value${row.code ? ' is-code' : ''}`, row.value));
      dl.appendChild(fact);
    }
    article.appendChild(dl);
  }
  if (item.tags && item.tags.length) {
    const tags = coachNode('div', 'coach-tags');
    for (const tag of item.tags) tags.appendChild(coachNode('span', 'coach-tag', tag));
    article.appendChild(tags);
  }
  return article;
}

function renderCoachSection(sectionData) {
  const section = coachNode('section', 'coach-section');
  section.appendChild(coachNode('h3', 'coach-section-title', sectionData.title));
  if (sectionData.intro) section.appendChild(coachNode('p', 'coach-section-intro', sectionData.intro));
  for (const item of sectionData.items || []) section.appendChild(renderCoachMoment(item));
  return section;
}

function renderCoachModal() {
  if (!dom.coachModal) return;
  const lang = state.lang === 'en' ? 'en' : 'zh';
  const ui = COACH_UI[lang];
  const report = state.coach.report;
  const narrative = report && report.narratives ? report.narratives[lang] : null;
  dom.coachEyebrow.textContent = narrative ? narrative.eyebrow : ui.eyebrow;
  dom.coachTitle.textContent = narrative ? narrative.title : ui.title;
  dom.coachNote.textContent = ui.footer;
  dom.coachDownload.disabled = !report;
  dom.coachDownload.textContent = ui.download;
  dom.coachClose2.textContent = ui.close;
  dom.coachClose.setAttribute('aria-label', ui.close);
  dom.coachModal.dataset.lang = lang;
  dom.coachBody.replaceChildren();
  if (state.coach.loading) {
    const wrap = coachNode('div', 'coach-loading');
    const spinner = coachNode('div', 'coach-spinner');
    spinner.setAttribute('aria-hidden', 'true');
    wrap.append(
      spinner,
      coachNode('h3', 'coach-loading-title', ui.loadingTitle),
      coachNode('p', 'coach-loading-detail', ui.loadingDetail),
    );
    dom.coachBody.appendChild(wrap);
    return;
  }
  if (state.coach.error || !narrative) {
    const wrap = coachNode('div', 'coach-error');
    const detailText = state.coach.error === 'network' ? ui.requestFailed : (state.coach.error || ui.errorDetail);
    const retry = coachNode('button', 'btn-gold coach-retry', ui.retry);
    retry.type = 'button';
    retry.dataset.coachAction = 'retry';
    wrap.append(
      coachNode('h3', 'coach-error-title', ui.errorTitle),
      coachNode('p', 'coach-error-detail', detailText),
      coachNode('p', 'coach-error-hint', ui.retryHint),
      retry,
    );
    dom.coachBody.appendChild(wrap);
    return;
  }
  const hero = coachNode('div', 'coach-hero');
  hero.append(
    coachNode('p', 'coach-lead', narrative.lead),
    coachNode('p', 'coach-verdict', narrative.verdict),
  );
  dom.coachBody.appendChild(hero);
  dom.coachBody.appendChild(renderCoachOverview(narrative.overview));
  dom.coachBody.appendChild(renderCoachSection(narrative.mistakes));
  if (narrative.opponent) dom.coachBody.appendChild(renderCoachSection(narrative.opponent));
  const highlights = coachNode('section', 'coach-section');
  highlights.appendChild(coachNode('h3', 'coach-section-title', narrative.highlights.title));
  for (const para of narrative.highlights.paragraphs || []) highlights.appendChild(coachNode('p', 'coach-text', para));
  dom.coachBody.appendChild(highlights);
  const practice = coachNode('section', 'coach-section');
  practice.appendChild(coachNode('h3', 'coach-section-title', narrative.practice.title));
  const list = coachNode('ul', 'coach-practice-list');
  for (const item of narrative.practice.items || []) list.appendChild(coachNode('li', '', item));
  practice.appendChild(list);
  dom.coachBody.appendChild(practice);
  dom.coachBody.appendChild(coachNode('p', 'coach-footnote', narrative.footnote));
  dom.coachBody.scrollTop = 0;
}

function downloadCoachReport() {
  const report = state.coach.report;
  if (!report) return;
  const lang = state.lang === 'en' ? 'en' : 'zh';
  const markdown = report.markdown && report.markdown[lang];
  if (!markdown) return;
  const blob = new Blob([markdown.endsWith('\n') ? markdown : `${markdown}\n`], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `qinglan-coach-${lang}-${pgnTimestamp(Date.now())}.md`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast(COACH_UI[lang].downloadToast);
}

// ---------------------------------------------------------------------------
// Views, routing and lazy game bootstrap
// ---------------------------------------------------------------------------

function routeFromHash() {
  const raw = String(location.hash || '').replace(/^#\/?/, '').split('?')[0];
  if (raw === 'setup') return 'setup';
  if (raw === 'game') return 'game';
  if (raw === 'about') return 'about';
  return 'home';
}

function applyViewChrome(route) {
  state.view = route;
  const views = { home: dom.viewHome, setup: dom.viewSetup, game: dom.viewGame, about: dom.viewAbout };
  for (const name of Object.keys(views)) {
    const el = views[name];
    if (el) el.hidden = name !== route;
  }
  if (dom.siteFooter) dom.siteFooter.hidden = route === 'game';
  document.body.dataset.view = route;
  const navState = [
    [dom.navHome, route === 'home'],
    [dom.navPlay, route === 'setup' || route === 'game'],
    [dom.navAbout, route === 'about'],
  ];
  for (const [link, active] of navState) {
    if (!link) continue;
    link.classList.toggle('is-active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  updateRouteChrome();
  updateHomeActions();
}

function updateRouteChrome() {
  const route = state.view;
  let label = t('开始对弈');
  let action = 'setup';
  let hidden = false;
  if (route === 'game') {
    label = t('新对局');
    action = 'setup';
  } else if (route === 'setup') {
    if (state.hasGame) {
      label = t('继续当前对局');
      action = 'game';
    } else {
      hidden = true;
    }
  } else if (state.hasGame) {
    label = t('继续当前对局');
    action = 'game';
  }
  if (dom.siteCta) {
    dom.siteCta.hidden = hidden;
    dom.siteCta.textContent = label;
    dom.siteCta.dataset.action = action;
  }
  if (dom.navPlay) dom.navPlay.setAttribute('href', state.hasGame ? '#/game' : '#/setup');
  if (dom.setupNotice) dom.setupNotice.hidden = !state.hasGame;
  if (dom.startGameBtn) dom.startGameBtn.disabled = Boolean(state.animating) || Boolean(state.viewEntering);
  document.title = route === 'home'
    ? t('青岚棋局 · 本地国际象棋工作台')
    : route === 'setup'
      ? t('开始对弈 · 青岚棋局')
      : route === 'game'
        ? t('对弈 · 青岚棋局')
        : t('关于青岚棋局 · 青岚棋局');
}

function updateHomeActions() {
  if (!dom.homePrimaryBtn || !dom.homeSecondaryBtn) return;
  if (state.hasGame) {
    dom.homePrimaryBtn.textContent = t('继续当前对局');
    dom.homePrimaryBtn.dataset.action = 'game';
    dom.homeSecondaryBtn.textContent = t('开始新对局');
    dom.homeSecondaryBtn.dataset.action = 'setup';
  } else {
    dom.homePrimaryBtn.textContent = t('开始对弈');
    dom.homePrimaryBtn.dataset.action = 'setup';
    dom.homeSecondaryBtn.textContent = t('查看历史对局');
    dom.homeSecondaryBtn.dataset.action = 'history';
  }
  if (dom.homeBottomStartBtn) {
    dom.homeBottomStartBtn.textContent = state.hasGame ? t('继续当前对局') : t('开始对弈');
    dom.homeBottomStartBtn.dataset.action = state.hasGame ? 'game' : 'setup';
  }
}

function syncLangSwitch() {
  for (const btn of dom.langButtons) {
    const active = btn.dataset.lang === state.lang;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  }
}

// Re-applies every language-dependent label currently on screen after the
// global language changes. State, engine data and the running game are
// untouched: only presentation is refreshed.
function refreshLanguageUi() {
  applyStaticLanguage(state.lang);
  syncLangSwitch();
  syncEngineLabels();
  syncColorUi();
  syncSetupUi();
  updateEngineBadge();
  syncOfflineUi();

  if (state.review.active) {
    paintEvalIdle('复盘模式', { dim: true });
  } else if (state.gameOver) {
    paintEvalIdle('终局', { dim: true });
  } else if (state.thinking) {
    paintEvalIdle('青岚思考中…');
  } else if (state.lastEval) {
    const label = evalLabelFor(state.lastEval.whiteCp, state.lastEval.mate);
    state.lastEval.label = label;
    dom.evalLabel.textContent = label;
    dom.evalGauge.setAttribute('aria-label', t('引擎评估：{label}，{score}', { label, score: dom.evalScore.textContent }));
    dom.evalGauge.title = t('评估条（白方视角）：{label} · {score}', { label, score: dom.evalScore.textContent });
  } else if (state.engineProbed && !state.engineReady) {
    paintEvalIdle('引擎离线', { dim: true });
  } else {
    paintEvalIdle('等待评估');
  }

  if (state.lastMoveInfo) paintMoveSearchInfo(state.lastMoveInfo);
  else resetMoveInfo(state.engineProbed && !state.engineReady ? '引擎未连接 · 暂无走子数据' : MOVE_WAIT_META);

  renderCaptured();
  renderMoves();
  updateButtons();
  updateReviewControls();
  updateStatusUi();
  updateRouteChrome();
  updateHomeActions();
  if (!dom.historyModal.hidden) renderHistoryList();
  if (!dom.resultBanner.hidden && state.result) showResultBanner();
  if (!dom.coachModal.hidden) renderCoachModal();
}

function setLanguage(lang) {
  if (lang !== 'zh' && lang !== 'en') return;
  if (lang === state.lang) {
    syncLangSwitch();
    return;
  }
  state.lang = lang;
  writeStore(STORE.lang, lang);
  // Keep the legacy coach key in sync so an older tab/preference stays
  // consistent and the migration path remains stable.
  writeStore(STORE.coachLang, lang);
  document.documentElement.classList.remove('i18n-pending');
  refreshLanguageUi();
}

function prepareSetupView() {
  initSetupFromActive();
  syncSetupUi();
  updateRouteChrome();
}

function navigateTo(rawRoute) {
  let route = rawRoute;
  if (route === 'play') route = state.hasGame ? 'game' : 'setup';
  if (route === 'history') {
    openHistoryModal();
    return;
  }
  if (route === 'game') {
    if (location.hash === '#/game') enterGameView();
    else location.hash = '#/game';
    return;
  }
  if (!['home', 'setup', 'about'].includes(route)) route = 'home';
  const target = route === 'home' ? '#/' : `#/${route}`;
  if (location.hash === target) {
    if (state.view !== route) handleRoute();
    return;
  }
  location.hash = target;
}

async function handleRoute() {
  const route = routeFromHash();
  if (route === 'game') {
    await enterGameView();
    return;
  }
  state.view = route;
  applyViewChrome(route);
  if (route === 'setup') prepareSetupView();
  updateHomeActions();
  window.scrollTo(0, 0);
}

function startGameFromSetup() {
  if (state.animating || state.viewEntering) return;
  state.pendingHistoryEntry = null;
  state.pendingFreshGame = true;
  navigateTo('game');
}

function ensureEngineStatus(options = {}) {
  if (!engineClient) return Promise.resolve(false);
  if (state.engineStatusPromise) return state.engineStatusPromise;
  state.engineStatusPromise = refreshEngineStatus(options).finally(() => { state.engineStatusPromise = null; });
  return state.engineStatusPromise;
}

async function initBoardSession() {
  dom.loading.hidden = false;
  dom.loading.classList.remove('is-hidden');
  dom.webglError.hidden = true;
  await nextFrame();
  await nextFrame();
  try {
    boardView = new BoardView(dom.scene);
  } catch (err) {
    console.warn('[qinglan-3d] WebGL is unavailable:', err);
    dom.loading.hidden = true;
    dom.webglError.hidden = false;
    dom.statusTitle.textContent = t('无法启用 3D');
    dom.statusDetail.textContent = t('请开启浏览器硬件加速或换用最新版 Chrome / Edge。');
    dom.statusCard.dataset.state = 'offline';
    dom.turnChip.dataset.state = 'offline';
    dom.turnChipText.textContent = t('WebGL2 不可用');
    setEngineBadge('is-offline', t('不可用'));
    return false;
  }
  boardView.setHandlers({
    canDragFrom,
    getCursor,
    onDragStart: onBoardDragStart,
    onDrop: onBoardDrop,
    onSquareClick: onBoardSquareClick,
    onCameraSideChange,
  });
  boardView.setViewImmediate(state.humanColor);
  setViewChip(boardView.getCameraSide());
  if (!state.engineProbed || !state.engineReady) {
    await ensureEngineStatus({ initial: true });
  }
  await nextFrame();
  dom.loading.classList.add('is-hidden');
  setTimeout(() => { dom.loading.hidden = true; }, 450);
  return true;
}

function ensureBoardReady() {
  if (boardView) {
    boardView.resize();
    return Promise.resolve(true);
  }
  if (!state.boardInitPromise) {
    state.boardInitPromise = initBoardSession().finally(() => { state.boardInitPromise = null; });
  }
  return state.boardInitPromise;
}

async function enterGameView() {
  if (state.viewEntering) return;
  state.viewEntering = true;
  state.view = 'game';
  applyViewChrome('game');
  updateButtons();
  try {
    const ready = await ensureBoardReady();
    if (!ready) return;
    if (state.pendingHistoryEntry) {
      const { entry, replay } = state.pendingHistoryEntry;
      state.pendingHistoryEntry = null;
      applyLoadedEntry(entry, replay);
      updateRouteChrome();
      return;
    }
    const freshFromSetup = state.pendingFreshGame;
    if (!state.hasGame || freshFromSetup) {
      if (freshFromSetup) {
        applySetupToActive();
        boardView.setViewImmediate(state.humanColor);
        setViewChip(state.humanColor);
      }
      const firstGame = !state.hasGame;
      state.pendingFreshGame = false;
      startNewGame({
        initial: firstGame,
        flip: false,
        toastText: freshFromSetup ? t('对局开始 · 你执{color}', { color: colorCn(state.humanColor) }) : null,
      });
    } else {
      boardView.resize();
      updateAllDynamic();
      if (state.engineReady && !state.review.active && !state.gameOver && state.chess.turn() === state.humanColor) {
        requestEval();
      }
    }
  } finally {
    state.viewEntering = false;
    updateButtons();
    if (state.view === 'game') updateRouteChrome();
    updateHomeActions();
  }
}

// ---------------------------------------------------------------------------
// Event binding
// ---------------------------------------------------------------------------

function trapFocus(event, container) {
  const focusable = [...container.querySelectorAll('button:not(:disabled), textarea, select, [href], [tabindex]:not([tabindex="-1"])')]
    .filter((el) => !el.hidden && el.offsetParent !== null);
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function onKeyDown(event) {
  if (!dom.coachModal.hidden) {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeCoachModal();
    } else if (event.key === 'Tab') {
      trapFocus(event, dom.coachModal);
    }
    return;
  }
  if (!dom.promotionModal.hidden) {
    const key = event.key.toLowerCase();
    if (['q', 'r', 'b', 'n'].includes(key) && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      choosePromotion(key);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      cancelPromotion();
    } else if (event.key === 'Tab') {
      trapFocus(event, dom.promotionModal);
    }
    return;
  }
  if (!dom.exportModal.hidden) {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeExportModal();
    } else if (event.key === 'Tab') {
      trapFocus(event, dom.exportModal);
    }
    return;
  }
  if (!dom.historyModal.hidden) {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeHistoryModal();
    } else if (event.key === 'Tab') {
      trapFocus(event, dom.historyModal);
    }
  }
}

function bindUi() {
  dom.langButtons.forEach((btn) => btn.addEventListener('click', () => setLanguage(btn.dataset.lang)));
  for (const link of dom.routeLinks) {
    link.addEventListener('click', (event) => {
      const route = link.dataset.route;
      if (!route) return;
      event.preventDefault();
      navigateTo(route);
    });
  }
  dom.navHistory.addEventListener('click', openHistoryModal);
  dom.footerHistoryBtn.addEventListener('click', openHistoryModal);
  dom.siteCta.addEventListener('click', () => {
    const action = dom.siteCta.dataset.action || 'setup';
    navigateTo(action === 'game' ? 'game' : 'setup');
  });
  const homeClick = (event) => {
    const action = event.currentTarget.dataset.action || 'setup';
    if (action === 'history') openHistoryModal();
    else if (action === 'game') navigateTo('game');
    else navigateTo('setup');
  };
  dom.homePrimaryBtn.addEventListener('click', homeClick);
  dom.homeSecondaryBtn.addEventListener('click', homeClick);
  dom.homeBottomStartBtn.addEventListener('click', homeClick);
  dom.aboutStartBtn.addEventListener('click', () => navigateTo('setup'));

  dom.btnUndo.addEventListener('click', undoMove);
  dom.btnHint.addEventListener('click', requestHint);
  dom.btnFlip.addEventListener('click', handleFlipClick);
  dom.btnReview.addEventListener('click', toggleReviewFromButton);
  dom.btnCoach.addEventListener('click', openCoachReview);
  dom.hintClear.addEventListener('click', () => {
    clearHintState();
    updateStatusUi();
    updateButtons();
  });
  dom.resultNewBtn.addEventListener('click', () => startNewGame());
  dom.resultCoachBtn.addEventListener('click', openCoachReview);
  dom.resultReviewBtn.addEventListener('click', () => {
    hideResultBanner();
    activateReview(state.history.length);
  });
  dom.resultExportBtn.addEventListener('click', exportCurrentGame);
  dom.resultClose.addEventListener('click', hideResultBanner);
  dom.engineRetry.addEventListener('click', retryEngineConnection);

  dom.colorButtons.forEach((btn) => btn.addEventListener('click', () => handleColorChoice(btn.dataset.color)));
  dom.engineButtons.forEach((btn) => btn.addEventListener('click', () => handleEngineChoice(btn.dataset.engine)));
  dom.difficultyButtons.forEach((btn) => btn.addEventListener('click', () => handleDifficultyChoice(btn.dataset.difficulty)));
  dom.timeButtons.forEach((btn) => btn.addEventListener('click', () => handleTimeChoice(Number(btn.dataset.time))));
  dom.singleThread.addEventListener('change', handleSingleThreadChange);
  dom.startGameBtn.addEventListener('click', startGameFromSetup);
  dom.setupResumeBtn.addEventListener('click', () => navigateTo('game'));

  dom.promoButtons.forEach((btn) => btn.addEventListener('click', () => choosePromotion(btn.dataset.promo)));
  dom.promotionCancel.addEventListener('click', cancelPromotion);
  dom.promotionModal.addEventListener('pointerdown', (event) => {
    if (event.target === dom.promotionModal) cancelPromotion();
  });

  dom.revFirst.addEventListener('click', () => setReviewPosition(0));
  dom.revPrev.addEventListener('click', () => setReviewPosition(state.review.index - 1));
  dom.revNext.addEventListener('click', () => setReviewPosition(state.review.index + 1));
  dom.revLast.addEventListener('click', () => setReviewPosition(state.history.length));
  dom.revCoach.addEventListener('click', openCoachReview);
  dom.revExport.addEventListener('click', exportCurrentGame);
  dom.revExit.addEventListener('click', exitReview);
  dom.revSlider.addEventListener('input', () => setReviewPosition(Number(dom.revSlider.value)));
  dom.moveList.addEventListener('click', (event) => {
    const cell = event.target.closest('.move-cell[data-ply]');
    if (!cell) return;
    const ply = Number(cell.dataset.ply);
    if (state.animating || state.thinking || state.hintLoading) {
      showToast(t('等这一步完成后再回看。'));
      return;
    }
    if (state.review.active) setReviewPosition(ply);
    else activateReview(ply);
  });

  dom.historyClose.addEventListener('click', () => closeHistoryModal());
  dom.historyClose2.addEventListener('click', () => closeHistoryModal());
  dom.historyModal.addEventListener('pointerdown', (event) => {
    if (event.target === dom.historyModal) closeHistoryModal();
  });
  dom.historyClear.addEventListener('click', () => {
    if (!readHistory().length) return;
    if (!window.confirm(t('确定清空全部历史对局？此操作无法撤销。'))) return;
    writeHistory([]);
    renderHistoryList();
    showToast(t('历史对局已清空。'));
  });
  dom.historyImportToggle.addEventListener('click', () => {
    dom.importPane.hidden = !dom.importPane.hidden;
    dom.importError.hidden = true;
    if (!dom.importPane.hidden) requestAnimationFrame(() => dom.importTextarea.focus());
  });
  dom.importCancel.addEventListener('click', () => {
    dom.importPane.hidden = true;
    dom.importError.hidden = true;
  });
  dom.importSave.addEventListener('click', handleImportSave);
  dom.importTextarea.addEventListener('input', () => { dom.importError.hidden = true; });
  dom.historyList.addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-action][data-index]');
    if (!btn) return;
    const index = Number(btn.dataset.index);
    if (btn.dataset.action === 'export') exportHistoryEntry(index);
    else if (btn.dataset.action === 'load') loadHistoryEntry(index);
    else if (btn.dataset.action === 'delete') deleteHistoryEntry(index);
  });

  dom.exportCopy.addEventListener('click', copyExportPgn);
  dom.exportDownload.addEventListener('click', downloadExportPgn);
  dom.exportClose.addEventListener('click', () => closeExportModal());
  dom.exportClose2.addEventListener('click', () => closeExportModal());
  dom.exportModal.addEventListener('pointerdown', (event) => {
    if (event.target === dom.exportModal) closeExportModal();
  });
  dom.exportTextarea.addEventListener('input', () => {
    setExportStatus(t('棋谱已手动修改，复制或下载会使用上面的文本。'));
  });

  dom.coachClose.addEventListener('click', () => closeCoachModal());
  dom.coachClose2.addEventListener('click', () => closeCoachModal());
  dom.coachModal.addEventListener('pointerdown', (event) => {
    if (event.target === dom.coachModal) closeCoachModal();
  });
  dom.coachDownload.addEventListener('click', downloadCoachReport);
  dom.coachBody.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-coach-action="retry"]');
    if (btn) retryCoachReview();
  });

  window.addEventListener('keydown', onKeyDown);
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

function installDiagnostics() {
  window.__QINGLAN3D__ = {
    getSnapshot() {
      const render = boardView ? boardView.getRenderInfo() : {
        webgl2: false,
        drawCalls: 0,
        triangles: 0,
        pieceCount: 0,
        cameraSide: state.humanColor,
        cameraPosition: { x: 0, y: 0, z: 0 },
        cameraTarget: { x: 0, y: 0, z: 0 },
        cameraDistance: 0,
        aspect: 1,
        pixelRatio: 1,
        shadows: false,
        reflections: false,
        materialModel: 'matte-lambert',
      };
      return {
        lang: state.lang,
        view: state.view,
        hasGame: state.hasGame,
        fen: state.chess.fen(),
        humanColor: state.humanColor,
        engineColor: opposite(state.humanColor),
        difficulty: state.difficulty,
        timeMs: state.timeMs,
        engineVersion: state.engineVersion,
        engineLabel: engineLabel(),
        threads: currentThreads(),
        singleThread: state.singleThread,
        engineReady: state.engineReady,
        thinking: state.thinking,
        hintLoading: state.hintLoading,
        animating: state.animating,
        flipping: state.flipping,
        gameOver: state.gameOver,
        result: state.result ? { ...state.result } : null,
        history: state.history.map((h) => ({
          san: h.san,
          lan: h.lan,
          color: h.color,
          captured: h.captured,
          promotion: h.promotion,
          flags: h.flags,
          from: h.from,
          to: h.to,
        })),
        selected: state.selected,
        legalTargets: state.legalTargets.map((m) => ({ to: m.to, promotion: m.promotion || null, capture: Boolean(m.captured) })),
        hint: state.hint ? { ...state.hint } : null,
        review: { active: state.review.active, index: state.review.index, total: state.history.length },
        lastEval: state.lastEval ? { ...state.lastEval } : null,
        lastMoveInfo: state.lastMoveInfo ? { ...state.lastMoveInfo } : null,
        modal: {
          promotion: !dom.promotionModal.hidden,
          history: !dom.historyModal.hidden,
          export: !dom.exportModal.hidden,
          coach: !dom.coachModal.hidden,
        },
        coach: {
          open: !dom.coachModal.hidden,
          loading: Boolean(state.coach.loading),
          lang: state.lang,
          hasReport: Boolean(state.coach.report),
          threads: state.coach.report && state.coach.report.analysis ? state.coach.report.analysis.threads : null,
          error: state.coach.error || null,
        },
        setup: { ...state.setup },
        render,
      };
    },
    squareToScreen(square, y = BOARD_Y + 0.02) {
      return boardView ? boardView.projectSquare(square, y) : null;
    },
    clickPointForSquare(square) {
      return boardView ? boardView.findSquareClickPoint(square) : null;
    },
    getEngineInfo() {
      return {
        badge: dom.engineBadgeText.textContent,
        evalLabel: dom.evalLabel.textContent,
        evalScore: dom.evalScore.textContent,
        depth: dom.statDepth.textContent,
        nodes: dom.statNodes.textContent,
        nps: dom.statNps.textContent,
        meta: dom.engineMeta.textContent,
        engineVersion: state.engineVersion,
        engineLabel: engineLabel(),
        seatName: dom.engineSeatName ? dom.engineSeatName.textContent : '',
        footer: dom.engineFootLabel ? dom.engineFootLabel.textContent : '',
        fullLabel: fullStrengthLabel(),
        note: engineNote(),
      };
    },
  };
}

async function boot() {
  cacheDom();
  loadSettings();
  applyStaticLanguage(state.lang);
  syncLangSwitch();
  document.documentElement.classList.remove('i18n-pending');
  initSetupFromActive();
  syncColorUi();
  syncEngineLabels();
  syncSetupUi();
  resetEvalDisplay('等待评估');
  engineClient = new EngineClient(() => currentThreads(), () => state.engineVersion);
  bindUi();
  installDiagnostics();
  window.addEventListener('hashchange', () => {
    handleRoute().catch((err) => console.error('[qinglan-3d] route failed', err));
  });
  await handleRoute();
  if (!state.engineProbed) {
    ensureEngineStatus({ initial: true }).catch(() => {});
  }
}

boot().catch((err) => {
  console.error('[qinglan-3d] boot failed', err);
  document.documentElement.classList.remove('i18n-pending');
  if (dom.loading) dom.loading.hidden = true;
  if (dom.webglError) {
    dom.webglError.hidden = false;
    dom.webglError.innerHTML = '';
    const strong = document.createElement('strong');
    strong.textContent = t('页面启动失败');
    const p = document.createElement('p');
    p.textContent = t('请刷新重试；若问题持续，请查看服务器窗口中的日志。');
    dom.webglError.append(strong, p);
  }
});

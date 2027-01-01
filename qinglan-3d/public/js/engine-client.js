// Front-end client for the existing /engine bridge protocol.
// It sends a 64-square board + castling/ep state, and lets the local bridge
// translate that into UCI. Evaluation, hints and moves are all real searches.

export const EVAL_DEPTH = 14; // bridge uses its short EVAL_MS path when >= 14
export const FULL_DEPTH = 10;
export const HINT_MS = 700;

export function positionFromFen(fen) {
  const [placement, turn, castling, ep, half] = fen.split(' ');
  let board = '';
  for (const ch of placement) {
    if (ch === '/') continue;
    if (ch >= '1' && ch <= '8') board += '.'.repeat(Number(ch));
    else board += ch;
  }
  let epIndex = -1;
  if (ep && ep !== '-') {
    epIndex = (8 - parseInt(ep[1], 10)) * 8 + (ep.charCodeAt(0) - 97);
  }
  return {
    board,
    turn: turn === 'b' ? 1 : 0,
    cK: castling.includes('K') ? 1 : 0,
    cQ: castling.includes('Q') ? 1 : 0,
    ck: castling.includes('k') ? 1 : 0,
    cq: castling.includes('q') ? 1 : 0,
    ep: epIndex,
    half: parseInt(half, 10) || 0,
  };
}

export function uciSquareToName(sq) {
  const file = sq % 8;
  const rank = 8 - Math.floor(sq / 8);
  return String.fromCharCode(97 + file) + rank;
}

export function engineMoveFromReply(reply) {
  if (!reply || !reply.ok || !Number.isFinite(reply.mv) || reply.mv < 0) return null;
  const from = uciSquareToName((reply.mv >> 6) & 63);
  const to = uciSquareToName(reply.mv & 63);
  return { from, to, promotion: reply.promo || null };
}

export class EngineClient {
  constructor(getThreads, getEngine = () => '2.1') {
    this.getThreads = getThreads;
    this.getEngine = getEngine;
  }

  async status() {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    try {
      const res = await fetch('/engine/status', { cache: 'no-store', signal: ctrl.signal });
      if (!res.ok) return { native: false };
      return await res.json();
    } catch (err) {
      return { native: false, error: err.message };
    } finally {
      clearTimeout(timer);
    }
  }

  async _post(payload) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 40000);
    try {
      const res = await fetch('/engine', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        cache: 'no-store',
        signal: ctrl.signal,
      });
      if (!res.ok) return { ok: false, err: `HTTP ${res.status}` };
      return await res.json();
    } catch (err) {
      return { ok: false, err: err?.name === 'AbortError' ? '引擎请求超时' : '无法连接本机引擎' };
    } finally {
      clearTimeout(timer);
    }
  }

  evaluate(chess) {
    return this._post({
      ...positionFromFen(chess.fen()),
      timeMs: 1000, // maxDepth >= 14 selects the bridge's short EVAL_MS path
      maxDepth: EVAL_DEPTH,
      mode: 1,
      threads: this.getThreads(),
      engine: this.getEngine(),
    });
  }

  chooseMove(chess, { fullStrength, depth, timeMs }) {
    return this._post({
      ...positionFromFen(chess.fen()),
      timeMs: fullStrength ? timeMs : 0,
      maxDepth: fullStrength ? FULL_DEPTH : depth,
      mode: fullStrength ? 1 : 0,
      threads: this.getThreads(),
      engine: this.getEngine(),
    });
  }

  hint(chess, { timeMs = HINT_MS } = {}) {
    return this._post({
      ...positionFromFen(chess.fen()),
      timeMs,
      maxDepth: FULL_DEPTH,
      mode: 1,
      threads: this.getThreads(),
      engine: this.getEngine(),
    });
  }
}

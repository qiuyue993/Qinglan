import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { spawn, spawnSync } from 'child_process';

// Qinglan 3D has its own copy of the Node UI server, based on
// ../qinglan/server.mjs. It never touches the original page or server.
const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = parseInt(process.env.PORT || process.argv[2] || '8140', 10);
const ROOT = path.join(here, 'public');
const BRIDGE = path.join(here, 'qinglan_bridge.py');
const COACH = path.join(here, 'coach.py');
const PYTHON = process.env.PYTHON || 'python';
const NATIVE_DISABLE = process.env.NATIVE_DISABLE === '1';
const COACH_TIMEOUT_MS = 240000;
const COACH_MAX_BODY = 256 * 1024;
const DEFAULT_THREADS = 4;
const ENGINES = ['2.1', '2.0', '1.7'];
const DEFAULT_ENGINE = '2.1';
let currentEngine = DEFAULT_ENGINE;

let engineProc = null;
let engineBusy = false;
let engineStarting = false;
const engineQueue = [];
let engineLineBuf = '';
let enginePending = null;
let shuttingDown = false;

function engineAvailable() {
  return !NATIVE_DISABLE && engineProc !== null && engineProc.exitCode === null;
}

function startEngine() {
  if (NATIVE_DISABLE || !fs.existsSync(BRIDGE)) return;
  if (engineProc && engineProc.exitCode === null) return;
  if (engineStarting) return;
  engineStarting = true;
  try {
    const proc = spawn(PYTHON, ['-u', BRIDGE], {
      cwd: here,
      env: process.env,
      stdio: ['pipe', 'pipe', 'inherit'],
    });
    engineProc = proc;
    engineLineBuf = '';
    proc.stdout.on('data', (d) => {
      engineLineBuf += d.toString();
      let idx;
      while ((idx = engineLineBuf.indexOf('\n')) >= 0) {
        const line = engineLineBuf.slice(0, idx).trim();
        engineLineBuf = engineLineBuf.slice(idx + 1);
        if (line.startsWith('bestmove') && enginePending) {
          // from to score depth nodes [nps] [timeMs] [promo]
          const m = line.match(/^bestmove (-?\d+) (-?\d+) (-?\d+) (-?\d+) (-?\d+)(?: (-?\d+))?(?: (-?\d+))?(?: (\S+))?/);
          const p = enginePending;
          enginePending = null;
          engineBusy = false;
          const promo = m && m[8] && /^[qrbn]$/i.test(m[8]) ? m[8].toLowerCase() : null;
          p.resolve(m
            ? {
                ok: true,
                mv: parseInt(m[1], 10) < 0 ? -1 : parseInt(m[1], 10) * 64 + parseInt(m[2], 10),
                score: +m[3],
                depth: +m[4],
                nodes: +m[5],
                nps: m[6] ? +m[6] : 0,
                timeMs: m[7] ? +m[7] : 0,
                promo,
              }
            : { ok: false, err: 'bad reply: ' + line });
          nextEngineRequest();
        } else if (line.startsWith('error ') && enginePending) {
          // The bridge stays alive after a failed engine start or search so the
          // user can switch engines without restarting the server.
          const p = enginePending;
          enginePending = null;
          engineBusy = false;
          p.resolve({ ok: false, err: line.slice(6).trim() || 'engine error' });
          nextEngineRequest();
        }
      }
    });
    proc.on('error', (err) => {
      console.error('[qinglan-3d] bridge spawn error:', err.message);
    });
    proc.on('exit', () => {
      if (engineProc === proc) engineProc = null;
      engineStarting = false;
      engineBusy = false;
      if (enginePending) {
        const p = enginePending;
        enginePending = null;
        p.resolve({ ok: false, err: 'engine exited' });
      }
      if (!shuttingDown) {
        setTimeout(() => {
          startEngine();
          nextEngineRequest();
        }, 1000).unref?.();
      }
    });
  } catch (e) {
    engineStarting = false;
    engineProc = null;
    console.error('[qinglan-3d] cannot start engine bridge:', e.message);
  }
}

function stopEngine() {
  shuttingDown = true;
  if (engineProc && engineProc.exitCode === null) {
    try { engineProc.stdin.write('quit\n'); } catch (e) { /* ignore */ }
    const proc = engineProc;
    setTimeout(() => {
      if (proc.exitCode === null) {
        try { proc.kill(); } catch (e) { /* ignore */ }
      }
    }, 1500).unref?.();
  }
}

function nextEngineRequest() {
  if (engineBusy || !engineQueue.length || !engineAvailable()) return;
  const item = engineQueue.shift();
  engineBusy = true;
  enginePending = item;
  try {
    engineProc.stdin.write(item.cmd + '\n');
  } catch (e) {
    engineBusy = false;
    enginePending = null;
    item.resolve({ ok: false, err: 'write failed' });
    nextEngineRequest();
  }
}

function engineRequest(cmd, timeoutMs) {
  return new Promise((resolve) => {
    const item = { cmd, resolve, timer: null };
    item.timer = setTimeout(() => {
      const qi = engineQueue.indexOf(item);
      if (qi >= 0) {
        engineQueue.splice(qi, 1);
      } else if (enginePending === item) {
        enginePending = null;
        engineBusy = false;
        try { engineProc.kill(); } catch (e) { /* ignore */ }
        engineProc = null;
      }
      resolve({ ok: false, err: 'timeout' });
      nextEngineRequest();
    }, timeoutMs);
    engineQueue.push(item);
    startEngine();
    nextEngineRequest();
  });
}

function sendJson(res, status, obj) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(obj));
}

function handleEngine(req, res) {
  let body = '';
  let tooBig = false;
  req.on('data', (c) => {
    body += c;
    if (body.length > 65536) {
      tooBig = true;
      req.destroy();
    }
  });
  req.on('end', async () => {
    if (tooBig) return;
    let q = null;
    try { q = JSON.parse(body); } catch (e) { /* handled below */ }
    if (!q || typeof q.board !== 'string') {
      sendJson(res, 200, { ok: false, err: 'bad request' });
      return;
    }
    const engine = q.engine == null ? DEFAULT_ENGINE : String(q.engine);
    if (!ENGINES.includes(engine)) {
      sendJson(res, 200, { ok: false, err: `unknown engine: ${engine}` });
      return;
    }
    startEngine();
    if (!engineAvailable()) {
      sendJson(res, 200, { ok: false, err: 'no native engine' });
      return;
    }
    const board = q.board.replace(/\//g, '');
    if (board.length !== 64) {
      sendJson(res, 200, { ok: false, err: 'bad board' });
      return;
    }
    const timeMs = Math.max(0, Math.min(10000, Number(q.timeMs) || 0));
    const maxDepth = Math.max(1, Math.min(20, Math.floor(Number(q.maxDepth) || 10)));
    const threads = Math.max(1, Math.min(8, Math.floor(Number(q.threads) || 1)));
    const cmd = `engine ${engine}\nnnue 3\npos ${board} ${q.turn ? 1 : 0} ${q.cK ? 1 : 0} ${q.cQ ? 1 : 0} ${q.ck ? 1 : 0} ${q.cq ? 1 : 0} ${q.ep == null ? -1 : q.ep} ${q.half || 0}\nthreads ${threads}\ngo ${timeMs} ${maxDepth} ${q.mode ? 1 : 0}`;
    currentEngine = engine;
    const r = await engineRequest(cmd, timeMs + 20000);
    if (res.writableEnded) return;
    sendJson(res, 200, r);
  });
}

function killCoachProcess(child) {
  if (!child || child.exitCode !== null) return;
  try {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
      child.kill('SIGKILL');
    }
  } catch (e) {
    try { child.kill(); } catch (e2) { /* ignore */ }
  }
}

function handleCoach(req, res) {
  let body = '';
  let tooBig = false;
  req.setEncoding('utf8');
  req.on('data', (chunk) => {
    body += chunk;
    if (body.length > COACH_MAX_BODY) {
      tooBig = true;
      req.destroy();
    }
  });
  req.on('end', () => {
    if (tooBig) return;
    let q = null;
    try { q = JSON.parse(body); } catch (e) { /* handled below */ }
    const pgn = q && typeof q.pgn === 'string' ? q.pgn : '';
    if (!pgn.trim() || pgn.length > 180000) {
      sendJson(res, 200, { ok: false, error: 'The coach request needs a PGN of at most 180,000 characters.' });
      return;
    }
    const humanColor = q.humanColor === 'b' ? 'b' : 'w';
    const quality = q.quality === 'fast' ? 'fast' : 'standard';
    if (!fs.existsSync(COACH)) {
      sendJson(res, 200, { ok: false, error: 'coach.py is missing from the GUI folder.' });
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    let finished = false;
    let stdout = '';
    let stderr = '';
    let timer = null;
    const finish = (payload) => {
      if (finished) return;
      finished = true;
      if (timer) clearTimeout(timer);
      try { res.end(JSON.stringify(payload)); } catch (e) { /* client went away */ }
    };
    let child;
    try {
      child = spawn(PYTHON, ['-u', COACH, '--request-stdin'], {
        cwd: here,
        env: process.env,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (e) {
      finish({ ok: false, error: `Could not start the coach: ${e.message}` });
      return;
    }
    // Decode with StringDecoder so a multi-byte Chinese character split across
    // pipe chunks is never corrupted in the JSON report.
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    timer = setTimeout(() => {
      killCoachProcess(child);
      finish({ ok: false, error: 'Coach analysis timed out.' });
    }, COACH_TIMEOUT_MS);
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => {
      stderr += d.toString();
      // Keep the server console alive during the ~30 s analysis without
      // sending raw engine logs to the browser.
      const lines = stderr.split(/\r?\n/);
      stderr = lines.pop() || '';
      for (const line of lines) {
        if (line.trim()) console.log(`[qinglan-3d] ${line}`);
      }
    });
    child.on('error', (err) => {
      finish({ ok: false, error: `Coach process error: ${err.message}` });
    });
    child.on('close', (code) => {
      if (stderr.trim()) console.log(`[qinglan-3d] ${stderr.trim()}`);
      if (finished) return;
      let parsed = null;
      try { parsed = JSON.parse(stdout); } catch (e) { /* handled below */ }
      if (parsed && typeof parsed === 'object' && typeof parsed.ok === 'boolean') {
        finish(parsed);
        return;
      }
      console.error(`[qinglan-3d] coach failed (exit ${code}): ${(stderr || stdout).slice(-600)}`);
      finish({ ok: false, error: 'The local coach did not return a usable report.' });
    });
    try {
      child.stdin.write(JSON.stringify({ pgn, humanColor, quality }));
      child.stdin.end();
    } catch (e) {
      killCoachProcess(child);
      finish({ ok: false, error: 'Could not send the game to the coach.' });
    }
  });
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.woff2': 'font/woff2',
};

const server = http.createServer((req, res) => {
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname); }
  catch (e) { res.writeHead(400); res.end(); return; }

  if (req.method === 'POST' && pathname === '/engine') { handleEngine(req, res); return; }
  if (req.method === 'POST' && pathname === '/coach') { handleCoach(req, res); return; }
  if (req.method === 'GET' && pathname === '/engine/status') {
    sendJson(res, 200, {
      native: engineAvailable(),
      busy: engineBusy,
      queued: engineQueue.length,
      defaultThreads: DEFAULT_THREADS,
      port: PORT,
      engines: ENGINES,
      defaultEngine: DEFAULT_ENGINE,
      engine: currentEngine,
    });
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD, POST' });
    res.end('405 Method Not Allowed');
    return;
  }
  if (pathname === '/') pathname = '/index.html';

  const p = path.resolve(ROOT, '.' + pathname);
  const rel = path.relative(ROOT, p);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    res.writeHead(403); res.end('403 Forbidden'); return;
  }
  if (!fs.existsSync(p) || fs.statSync(p).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404 Not Found');
    return;
  }
  const ext = path.extname(p).toLowerCase();
  const isVendor = rel.split(path.sep)[0] === 'vendor';
  const headers = {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': isVendor ? 'public, max-age=86400' : 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  };
  res.writeHead(200, headers);
  if (req.method === 'HEAD') { res.end(); return; }
  fs.createReadStream(p).pipe(res);
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.error(`[qinglan-3d] 端口 ${PORT} 已被占用，无法启动。`);
    console.error(`[qinglan-3d] 如果 3D 版已经在运行，直接打开 http://127.0.0.1:${PORT}/ 即可。`);
    process.exit(1);
  }
  console.error('[qinglan-3d] 服务器错误:', e.message);
  process.exit(1);
});

server.listen(PORT, '127.0.0.1', () => {
  startEngine();
  console.log('============================================');
  console.log('  青岚 2.1 / 2.0 / 1.7 · 3D 桌面棋局 本地服务器已启动');
  console.log(`  网址: http://127.0.0.1:${PORT}/`);
  console.log('  青岚引擎: ' + (engineAvailable() ? 'UCI 桥接已连接（默认 2.1，可切换 2.0 / 1.7）' : '未启用'));
  console.log('  默认线程: 1（单线程，省 CPU）；关闭开关后恢复 4 线程');
  console.log('  关闭本窗口即停止服务器；旧版 8139 不受影响');
  console.log('============================================');
});

function shutdown() {
  stopEngine();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2500).unref?.();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('exit', () => {
  shuttingDown = true;
  if (engineProc && engineProc.exitCode === null) {
    try { engineProc.stdin.write('quit\n'); } catch (e) { /* ignore */ }
  }
});

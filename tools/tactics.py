#!/usr/bin/env python3
"""Run an EPD tactical suite (bm solutions) against Qinglan over UCI."""
import argparse
import queue
import re
import subprocess
import sys
import threading
import time
from pathlib import Path

import chess


class Engine:
    def __init__(self, exe, options=None):
        self.p = subprocess.Popen([str(exe)], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                  stderr=subprocess.PIPE, text=True, bufsize=1)
        self.q = queue.Queue()
        threading.Thread(target=self._reader, daemon=True).start()
        self.send("uci")
        self.wait_for("uciok", 10)
        for k, v in (options or {}).items():
            self.send(f"setoption name {k} value {v}")
        self.send("isready")
        self.wait_for("readyok", 10)

    def _reader(self):
        for line in self.p.stdout:
            self.q.put(line.rstrip("\r\n"))

    def send(self, command):
        self.p.stdin.write(command + "\n")
        self.p.stdin.flush()

    def wait_for(self, token, timeout=30):
        out = []
        deadline = time.time() + timeout
        while time.time() < deadline:
            try:
                line = self.q.get(timeout=max(0.01, deadline - time.time()))
            except queue.Empty:
                break
            out.append(line)
            if token in line:
                return out
        raise TimeoutError(f"timeout waiting for {token}; tail={out[-5:]}")

    def quit(self):
        try:
            self.send("quit")
            self.p.wait(timeout=5)
        except Exception:
            self.p.kill()


def parse_suite(path):
    tests = []
    text = Path(path).read_text(encoding="utf-8", errors="replace")
    for raw in text.splitlines():
        raw = raw.strip()
        if not raw or raw.startswith("#"):
            continue
        # FEN is the first four whitespace-separated fields.
        parts = raw.split()
        if len(parts) < 6:
            continue
        fen = " ".join(parts[:4])
        m = re.search(r"\bbm\s+([^;]+);", raw)
        if not m:
            continue
        san_tokens = m.group(1).split()
        board = chess.Board(fen)
        ucis = set()
        for san in san_tokens:
            san = san.strip().rstrip("!?")
            try:
                mv = board.parse_san(san)
                ucis.add(mv.uci())
            except Exception:
                try:
                    mv = board.parse_san(san.replace("0-0", "O-O"))
                    ucis.add(mv.uci())
                except Exception:
                    pass
        if not ucis:
            continue
        idm = re.search(r'\bid\s+"([^"]+)"', raw)
        tests.append((idm.group(1) if idm else f"pos{len(tests) + 1}", fen, ucis))
    return tests


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("suite")
    ap.add_argument("--engine", default="build/Release/qinglan.exe")
    ap.add_argument("--depth", type=int, default=10)
    ap.add_argument("--movetime", type=int, default=0)
    ap.add_argument("--nodes", type=int, default=0)
    ap.add_argument("--hash", type=int, default=64)
    ap.add_argument("--threads", type=int, default=1)
    ap.add_argument("--option", action="append", default=[], metavar="NAME=VALUE",
                    help="extra UCI option to set after Hash/Threads (repeatable)")
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--show-failures", action="store_true")
    ap.add_argument("--fresh-each", action="store_true",
                    help="send ucinewgame before each EPD position")
    args = ap.parse_args()

    tests = parse_suite(args.suite)
    if args.limit:
        tests = tests[:args.limit]
    options = {}
    if args.hash > 0:
        options["Hash"] = args.hash
    if args.threads > 0:
        options["Threads"] = args.threads
    for item in args.option:
        if "=" not in item:
            ap.error(f"--option expects NAME=VALUE, got {item!r}")
        key, value = item.split("=", 1)
        options[key.strip()] = value.strip()
    eng = Engine(args.engine, options)
    solved = 0
    total_nodes = 0
    start = time.time()
    failures = []
    for idx, (name, fen, bms) in enumerate(tests, 1):
        if args.fresh_each:
            eng.send("ucinewgame")
        eng.send(f"position fen {fen}")
        if args.movetime > 0:
            eng.send(f"go movetime {args.movetime}")
        elif args.nodes > 0:
            eng.send(f"go nodes {args.nodes}")
        else:
            eng.send(f"go depth {args.depth}")
        lines = eng.wait_for("bestmove", 120)
        best = ""
        info = {}
        for line in lines:
            if line.startswith("bestmove"):
                best = line.split()[1]
            elif line.startswith("info") and " pv " in line:
                info["line"] = line
        nodes = 0
        m = re.search(r"\bnodes (\d+)", info.get("line", ""))
        if m:
            nodes = int(m.group(1))
        total_nodes += nodes
        ok = best in bms
        solved += int(ok)
        if not ok:
            failures.append((name, fen, bms, best, info.get("line", "")))
            if args.show_failures:
                print(f"FAIL {name}: best={best} want={sorted(bms)} | {info.get('line','')}")
        if idx % 50 == 0:
            print(f"  progress {idx}/{len(tests)} solved={solved} ({time.time()-start:.1f}s)", flush=True)
    eng.quit()
    elapsed = time.time() - start
    print(f"\nSUITE {Path(args.suite).name}: {solved}/{len(tests)} solved "
          f"({100.0*solved/max(1,len(tests)):.1f}%) in {elapsed:.1f}s, info-nodes={total_nodes}")
    if failures and not args.show_failures:
        for row in failures[:25]:
            print(f"  FAIL {row[0]}: best={row[3]} want={sorted(row[2])}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

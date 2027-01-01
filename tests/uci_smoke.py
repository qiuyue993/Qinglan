#!/usr/bin/env python3
"""UCI protocol and search-stability smoke tests for Qinglan."""
import argparse
import re
import sys
import time
from pathlib import Path

import chess

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from tactics import Engine  # noqa: E402

FAILS = 0


def check(cond, msg):
    global FAILS
    print(("ok   " if cond else "FAIL ") + msg)
    if not cond:
        FAILS += 1


def best_from(lines):
    for line in reversed(lines):
        if line.startswith("bestmove"):
            return line.split()[1]
        if line.startswith("bestmove"):
            break
    return None


def legal_best(before, lines, fen):
    bm = None
    pv = []
    for line in lines:
        if line.startswith("bestmove"):
            parts = line.split()
            bm = parts[1]
        elif line.startswith("info") and " pv " in line:
            pv = line.split(" pv ", 1)[1].split()
    b = chess.Board(fen)
    ok = bm is not None and bm != "0000" and chess.Move.from_uci(bm) in b.legal_moves
    pv_ok = True
    if pv:
        c = b.copy()
        try:
            for mv in pv:
                c.push_uci(mv)
        except Exception:
            pv_ok = False
    return bm, ok, pv_ok, pv


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--engine", default="build/Release/qinglan.exe")
    args = ap.parse_args()
    e = Engine(args.engine, {"Hash": 64, "Threads": 1})
    start_fen = chess.STARTING_FEN

    # perft through the UCI extension
    e.send("position startpos")
    e.send("perft 4")
    lines = e.wait_for("Nodes searched:", 30)
    txt = "\n".join(lines)
    m = re.search(r"Nodes searched: (\d+)", txt)
    check(m is not None and int(m.group(1)) == 197281, "perft 4 startpos = 197281")

    # fixed depth search and PV legality
    e.send("position startpos")
    e.send("go depth 8")
    lines = e.wait_for("bestmove", 30)
    bm, ok, pv_ok, pv = legal_best(None, lines, start_fen)
    check(ok, f"depth 8 bestmove legal ({bm})")
    check(pv_ok, f"depth 8 PV legal ({' '.join(pv)})")

    # movetime roughly respected
    e.send("position startpos")
    t0 = time.time()
    e.send("go movetime 300")
    lines = e.wait_for("bestmove", 5)
    dt = time.time() - t0
    check(0.15 <= dt <= 1.0, f"movetime 300 completed in {dt:.3f}s")
    bm, ok, pv_ok, pv = legal_best(None, lines, start_fen)
    check(ok and pv_ok, "movetime search legal")

    # node limited search
    e.send("position startpos")
    t0 = time.time()
    e.send("go nodes 3000")
    lines = e.wait_for("bestmove", 5)
    dt = time.time() - t0
    bm, ok, pv_ok, pv = legal_best(None, lines, start_fen)
    check(ok and dt < 2.0, f"nodes 3000 fast legal ({dt:.3f}s)")

    # infinite + stop
    e.send("position startpos")
    e.send("go infinite")
    time.sleep(0.25)
    e.send("stop")
    lines = e.wait_for("bestmove", 5)
    bm, ok, pv_ok, pv = legal_best(None, lines, start_fen)
    check(ok, "go infinite + stop returns legal bestmove")

    # pondering: clock must only start after ponderhit
    e.send("position startpos moves e2e4 e7e5")
    e.send("go ponder wtime 1500 btime 1500 winc 10 binc 10")
    time.sleep(0.5)
    e.send("ponderhit")
    t0 = time.time()
    lines = e.wait_for("bestmove", 6)
    dt = time.time() - t0
    fen = "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2"
    bm, ok, pv_ok, pv = legal_best(None, lines, fen)
    check(ok and dt < 2.5, f"ponderhit resumes timing and returns legal move ({dt:.3f}s)")

    # MultiPV
    e.send("setoption name MultiPV value 3")
    e.send("position startpos")
    e.send("go depth 7")
    lines = e.wait_for("bestmove", 30)
    multi = set(re.search(r"multipv (\d+)", l).group(1) for l in lines if " multipv " in l)
    check({"1", "2", "3"}.issubset(multi), f"MultiPV 3 reports three lines ({sorted(multi)})")
    check(all(("score cp" in l) or ("score mate" in l) for l in lines if " multipv " in l), "MultiPV lines carry scores")
    e.send("setoption name MultiPV value 1")

    # searchmoves restriction
    e.send("position startpos")
    e.send("go depth 6 searchmoves a2a3 h2h3")
    lines = e.wait_for("bestmove", 30)
    bm = lines[-1].split()[1]
    check(bm in ("a2a3", "h2h3"), f"searchmoves restricted bestmove ({bm})")

    # checkmate and stalemate
    for label, fen in [("checkmate", "7k/6Q1/6K1/8/8/8/8/8 b - - 0 1"),
                       ("stalemate", "7k/5Q2/6K1/8/8/8/8/8 b - - 0 1")]:
        e.send("position fen " + fen)
        e.send("go depth 4")
        lines = e.wait_for("bestmove", 10)
        check(lines[-1].strip().startswith("bestmove 0000"), f"{label} returns bestmove 0000")

    # forced mate in one
    e.send("position fen 6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1")
    e.send("go depth 6")
    lines = e.wait_for("bestmove", 20)
    mate_lines = [l for l in lines if "score mate" in l]
    check(len(mate_lines) > 0 and ("score mate 1" in mate_lines[-1] or "score mate 2" in mate_lines[-1]),
          "finds a short forced mate (Ra8#)")
    check(lines[-1].split()[1] == "a1a8", f"plays the mating move ({lines[-1]})")

    # illegal trailing move should not crash
    e.send("position startpos moves e2e4 e7e5 e2e4")
    e.send("go depth 5")
    lines = e.wait_for("bestmove", 20)
    fen = "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2"
    bm, ok, pv_ok, pv = legal_best(None, lines, fen)
    check(ok, "illegal move in position list is ignored safely")

    # threads
    e.send("setoption name Threads value 4")
    e.send("position startpos")
    t0 = time.time()
    e.send("go movetime 500")
    lines = e.wait_for("bestmove", 10)
    dt = time.time() - t0
    bm, ok, pv_ok, pv = legal_best(None, lines, start_fen)
    check(ok and pv_ok and 0.2 <= dt <= 1.5, f"Threads=4 timed search legal ({dt:.3f}s)")
    e.send("setoption name Threads value 1")

    # bench
    e.send("bench 6")
    lines = e.wait_for("Nodes/second", 60)
    check(any("Nodes searched" in l for l in lines), "bench completes")

    # new game clears state
    e.send("ucinewgame")
    e.send("isready")
    e.wait_for("readyok", 10)
    e.send("position startpos")
    e.send("go depth 6")
    lines = e.wait_for("bestmove", 20)
    bm, ok, pv_ok, pv = legal_best(None, lines, start_fen)
    check(ok, "search works after ucinewgame")

    e.quit()
    print("\nUCI SMOKE:", "PASSED" if FAILS == 0 else f"{FAILS} FAILURE(S)")
    return 1 if FAILS else 0


if __name__ == "__main__":
    sys.exit(main())

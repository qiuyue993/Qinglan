#!/usr/bin/env python3
"""Run a cutechess-cli match between two UCI engines and print a summary.

This is a development helper used for Qinglan's search/eval experiments.
It needs a cutechess-cli executable (by default found under
tools/vendor/cutechess/ or on PATH).
"""
import argparse
import glob
import os
import shlex
import subprocess
import sys
from pathlib import Path


def find_cutechess():
    here = Path(__file__).resolve().parents[1]
    pats = [here / "tools/vendor/cutechess/**/cutechess-cli.exe",
            here / "tools/vendor/cutechess/**/cutechess-cli"]
    for p in pats:
        hits = glob.glob(str(p), recursive=True)
        if hits:
            return hits[0]
    return "cutechess-cli"


def engine_args(name, cmd, threads, hash_mb, extra, depth, tc, timemargin=None,
                extra_args=None, st=None):
    args = ["-engine", f"name={name}", f"cmd={cmd}", "proto=uci",
            f"option.Threads={threads}", f"option.Hash={hash_mb}"]
    for value in extra_args or []:
        args.append(f"arg={value}")
    for kv in extra:
        args.append("option." + kv)
    if depth:
        args += [f"depth={depth}", "tc=inf"]
    elif st is not None:
        args += [f"st={st:g}"]
        if timemargin is not None:
            args += [f"timemargin={timemargin}"]
    else:
        args += [f"tc={tc}"]
        if timemargin is not None:
            args += [f"timemargin={timemargin}"]
    return args


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("a")
    ap.add_argument("b")
    ap.add_argument("--a-name", default="EngineA")
    ap.add_argument("--b-name", default="EngineB")
    ap.add_argument("--depth", type=int, default=0)
    ap.add_argument("--tc", default="1+0.01")
    ap.add_argument("--st", type=float, default=None,
                    help="fixed seconds per move instead of --tc")
    ap.add_argument("--timemargin", type=int, default=None)
    ap.add_argument("--games", type=int, default=100)
    ap.add_argument("--threads-a", type=int, default=1)
    ap.add_argument("--threads-b", type=int, default=1)
    ap.add_argument("--hash-a", type=int, default=64)
    ap.add_argument("--hash-b", type=int, default=64)
    ap.add_argument("--opt-a", action="append", default=[])
    ap.add_argument("--opt-b", action="append", default=[])
    ap.add_argument("--a-arg", action="append", default=[],
                    help="extra command-line argument for engine A")
    ap.add_argument("--b-arg", action="append", default=[],
                    help="extra command-line argument for engine B")
    ap.add_argument("--concurrency", type=int, default=4)
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--maxmoves", type=int, default=160)
    ap.add_argument("--resign-score", type=int, default=800)
    ap.add_argument("--resign-count", type=int, default=4)
    ap.add_argument("--draw-score", type=int, default=12)
    ap.add_argument("--draw-count", type=int, default=8)
    ap.add_argument("--draw-movenumber", type=int, default=30)
    ap.add_argument("--openings", default="tests/openings/8moves_v3.pgn")
    ap.add_argument("--log", default="")
    ap.add_argument("--pgnout", default="")
    ap.add_argument("--no-adjudicate", action="store_true")
    ap.add_argument("--cutechess", default="")
    ap.add_argument("--quiet", action="store_true")
    args = ap.parse_args()
    cc = args.cutechess or find_cutechess()
    a = str(Path(args.a).resolve())
    b = str(Path(args.b).resolve())
    cmd = [cc]
    cmd += engine_args(args.a_name, a, args.threads_a, args.hash_a, args.opt_a,
                       args.depth, args.tc, timemargin=args.timemargin,
                       extra_args=args.a_arg, st=args.st)
    cmd += engine_args(args.b_name, b, args.threads_b, args.hash_b, args.opt_b,
                       args.depth, args.tc, timemargin=args.timemargin,
                       extra_args=args.b_arg, st=args.st)
    cmd += ["-rounds", str(args.games), "-repeat", "-concurrency", str(args.concurrency),
            "-openings", f"file={args.openings}", "format=pgn", "order=random",
            "-srand", str(args.seed), "-maxmoves", str(args.maxmoves)]
    if not args.no_adjudicate:
        cmd += ["-resign", f"movecount={args.resign_count}", f"score={args.resign_score}",
                "-draw", f"movenumber={args.draw_movenumber}", f"movecount={args.draw_count}",
                f"score={args.draw_score}"]
    if args.pgnout:
        cmd += ["-pgnout", args.pgnout]
    print("+", " ".join(shlex.quote(c) for c in cmd), flush=True)
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                            text=True, encoding="utf-8", errors="replace")
    lines = []
    for line in proc.stdout:
        lines.append(line.rstrip("\r\n"))
        if not args.quiet and (line.startswith("Score of ") or line.startswith("Elo difference")
                               or "Finished game" in line or "loses on time" in line):
            print(line.rstrip("\r\n"), flush=True)
    proc.wait()
    text = "\n".join(lines)
    if args.log:
        Path(args.log).parent.mkdir(parents=True, exist_ok=True)
        Path(args.log).write_text(text + "\n", encoding="utf-8")
    print("\n===== DUEL SUMMARY =====")
    for line in lines:
        if (line.startswith("Score of ") or line.startswith("Elo difference")
                or "playing White:" in line or "playing Black:" in line
                or "loses on time" in line or line.startswith("Finished match")):
            print(line)
    return 0


if __name__ == "__main__":
    sys.exit(main())

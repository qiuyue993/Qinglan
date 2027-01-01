#!/usr/bin/env python3
"""Alternating `bench` comparison between two engine binaries (single-thread)."""
import argparse
import re
import statistics
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from tactics import Engine  # noqa: E402


def run_bench(exe, depth, extra):
    e = Engine(exe, {"Threads": 1, "Hash": 64, **extra})
    e.send(f"bench {depth}")
    lines = e.wait_for("Nodes/second", 180)
    e.quit()
    txt = "\n".join(lines)
    t = float(re.search(r"Total time \(ms\) : ([\d.]+)", txt).group(1))
    nodes = int(re.search(r"Nodes searched\s+: (\d+)", txt).group(1))
    nps = int(re.search(r"Nodes/second\s+: (\d+)", txt).group(1))
    return t, nodes, nps


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("a")
    ap.add_argument("b")
    ap.add_argument("--reps", type=int, default=3)
    ap.add_argument("--depth", type=int, default=10)
    ap.add_argument("--opt-a", action="append", default=[])
    ap.add_argument("--opt-b", action="append", default=[])
    args = ap.parse_args()
    oa = dict(kv.split("=", 1) for kv in args.opt_a)
    ob = dict(kv.split("=", 1) for kv in args.opt_b)
    res = {args.a: [], args.b: []}
    for i in range(args.reps):
        for exe, opts in [(args.a, oa), (args.b, ob)]:
            r = run_bench(exe, args.depth, opts)
            res[exe].append(r)
            print(("A" if exe == args.a else "B"), i, r, flush=True)
    for exe, label in [(args.a, "A"), (args.b, "B")]:
        med = [statistics.median([x[j] for x in res[exe]]) for j in range(3)]
        print(f"{label} MEDIAN time={med[0]:.1f}ms nodes={med[1]:.0f} nps={med[2]:.0f}")


if __name__ == "__main__":
    main()

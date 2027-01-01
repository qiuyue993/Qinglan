#!/usr/bin/env python3
"""Download Syzygy endgame tablebases from the Lichess mirror.

Examples:
  python tools/download_syzygy.py --dest syzygy              # complete 3-4-5 set (~940 MB)
  python tools/download_syzygy.py --dest syzygy --set 3-4    # 3 and 4 piece tables (~4 MB)
  python tools/download_syzygy.py --dest syzygy --wdl-only   # only .rtbw files

Qinglan ships with the small 3-4 piece set already in ./syzygy. Put the 5 piece
files in the same directory (or set UCI option SyzygyPath) to upgrade to
perfect play with up to five pieces on the board.
"""
import argparse
import concurrent.futures
import os
import re
import sys
import time
import urllib.request

URLS = {
    "3-4-5": (
        "https://tablebase.lichess.ovh/tables/standard/3-4-5-wdl/",
        "https://tablebase.lichess.ovh/tables/standard/3-4-5-dtz/",
    ),
    "3-4": (
        "https://tablebase.lichess.ovh/tables/standard/3-4-5-wdl/",
        "https://tablebase.lichess.ovh/tables/standard/3-4-5-dtz/",
    ),
}


def pieces(name):
    m = re.match(r"([A-Z]+)v([A-Z]+)\.(rtbw|rtbz)$", name)
    return len(m.group(1)) + len(m.group(2)) if m else 99


def fetch(job):
    base, name, dest = job
    path = os.path.join(dest, name)
    if os.path.exists(path) and os.path.getsize(path) > 0:
        return name, os.path.getsize(path), "skip"
    for attempt in range(4):
        try:
            req = urllib.request.Request(base + name, headers={"User-Agent": "Qinglan-syzygy-downloader/1.0"})
            with urllib.request.urlopen(req, timeout=90) as r, open(path + ".part", "wb") as f:
                total = r.headers.get("Content-Length")
                while True:
                    chunk = r.read(1024 * 256)
                    if not chunk:
                        break
                    f.write(chunk)
            if total is not None and os.path.getsize(path + ".part") != int(total):
                raise IOError("short read")
            os.replace(path + ".part", path)
            return name, os.path.getsize(path), "ok"
        except Exception as e:  # noqa: BLE001
            if attempt == 3:
                return name, 0, "FAIL " + repr(e)
            time.sleep(1)
    return name, 0, "FAIL"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dest", default="syzygy")
    ap.add_argument("--set", choices=sorted(URLS), default="3-4-5")
    ap.add_argument("--wdl-only", action="store_true", help="download only .rtbw files")
    ap.add_argument("--workers", type=int, default=8)
    args = ap.parse_args()
    os.makedirs(args.dest, exist_ok=True)
    wdl_base, dtz_base = URLS[args.set]
    jobs = []
    for base, ext in [(wdl_base, ".rtbw"), (dtz_base, ".rtbz")]:
        if args.wdl_only and ext == ".rtbz":
            continue
        html = urllib.request.urlopen(base, timeout=30).read().decode("latin1")
        files = sorted(set(re.findall(r'href="([^"]+' + re.escape(ext) + ')"', html)))
        for f in files:
            if args.set == "3-4" and pieces(f) > 4:
                continue
            jobs.append((base, f, args.dest))
    print(f"{len(jobs)} files to fetch into {args.dest}", flush=True)
    total = 0
    done = 0
    failures = []
    start = time.time()
    with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as ex:
        for name, size, status in ex.map(fetch, jobs):
            done += 1
            total += size
            if status.startswith("FAIL"):
                failures.append((name, status))
            if done % 25 == 0 or done == len(jobs):
                print(f"  {done}/{len(jobs)} files, {total / 1024 ** 2:.1f} MB, {time.time() - start:.0f}s", flush=True)
    if failures:
        print("FAILED:", failures)
        return 1
    print("Done. Restart Qinglan or set the UCI option SyzygyPath to this directory.")
    return 0


if __name__ == "__main__":
    sys.exit(main())

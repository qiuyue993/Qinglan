#!/usr/bin/env python3
"""Bridge the Qinglan 2.1 / 2.0 / 1.7 UCI engines to the Qinglan 3D GUI protocol.

This is the bridge from qinglan/qinglan_bridge.py, kept deliberately close to
the original. The wire protocol is still tiny and text based:

    engine <2.1|2.0|1.7>
    pos <64 chars> <turn> <cK> <cQ> <ck> <cq> <ep> <half>
    threads <n>
    go <timeMs> <maxDepth> <mode>

    bestmove <from> <to> <score> <depth> <nodes> [nps] [timeMs] [promo]
    error <message>

`engine` selects the UCI executable lazily; if it is omitted the bridge uses
QINGLAN_ENGINE (default 2.1). Qinglan 2.1 and 2.0 load the bundled SFNNv1
network via the NNUEFile UCI option, while Qinglan 1.7 keeps its classical HCE
evaluation.
The old five leading fields of `bestmove` stay unchanged for compatibility:

* budget <= 0            depth-limited search (legacy levels 2-5)
* maxDepth >= 14         short evaluation search (EVAL_MS)
* budget > 0, maxDepth<14 full-strength search with the requested budget

No engine source is modified here; Qinglan is still driven over ordinary UCI.
"""
import os
import queue
import re
import subprocess
import sys
import threading
import time
from pathlib import Path

GUI_DIR = Path(__file__).resolve().parent
BUNDLED_ENGINES = GUI_DIR / "engines"
DEFAULT_ROOT = Path(r"D:\Users\Administrator\Documents\deepseek-harness\default-workspace\qinglan-chess")
EXPLICIT_ROOT = (os.environ.get("QINGLAN_ROOT") or "").strip()
QINGLAN_ROOT = Path(EXPLICIT_ROOT or str(DEFAULT_ROOT))
SYZYGY = Path(os.environ.get("QINGLAN_SYZYGY", str(QINGLAN_ROOT / "tools" / "vendor" / "syzygy" / "3-4-5")))


def env_int(name, default):
    try:
        return int(os.environ.get(name, str(default)))
    except (TypeError, ValueError):
        return default


FULL_MS = max(50, env_int("QINGLAN_FULL_MS", 1000))
EVAL_MS = max(50, env_int("QINGLAN_EVAL_MS", 200))
HASH_MB = max(1, env_int("QINGLAN_HASH_MB", 256))
DEFAULT_THREADS = max(1, env_int("QINGLAN_THREADS", 4))
MOVE_OVERHEAD = max(0, env_int("QINGLAN_MOVE_OVERHEAD", 50))
MIN_SEARCH_MS = 100
MAX_SEARCH_MS = 10000

FILES = "abcdefgh"


def resolve_21_exe():
    explicit = os.environ.get("QINGLAN_21_EXE")
    if explicit:
        return Path(explicit)
    bundled = BUNDLED_ENGINES / "qinglan_2.1.exe"
    if bundled.is_file():
        return bundled
    return Path(r"E:\qinglan-nnue\search\bin\qinglan_2.1.exe")


def resolve_21_nnue():
    explicit = os.environ.get("QINGLAN_21_NNUE")
    if explicit:
        return Path(explicit)
    bundled = BUNDLED_ENGINES / "nn-62ef826d1a6d.nnue"
    if bundled.is_file():
        return bundled
    return Path(r"E:\qinglan-nnue\oss\nets\nn-62ef826d1a6d.nnue")


def resolve_20_exe():
    explicit = os.environ.get("QINGLAN_20_EXE")
    if explicit:
        return Path(explicit)
    bundled = BUNDLED_ENGINES / "qinglan_2.0.exe"
    if bundled.is_file():
        return bundled
    return Path(r"E:\qinglan-nnue\search\bin\qinglan_2.0.exe")


def resolve_20_nnue():
    explicit = os.environ.get("QINGLAN_20_NNUE")
    if explicit:
        return Path(explicit)
    bundled = BUNDLED_ENGINES / "nn-62ef826d1a6d.nnue"
    if bundled.is_file():
        return bundled
    return Path(r"E:\qinglan-nnue\oss\nets\nn-62ef826d1a6d.nnue")


def resolve_17_exe():
    for name in ("QINGLAN_17_EXE", "QINGLAN_EXE"):
        value = os.environ.get(name)
        if value:
            return Path(value)
    # Preserve the old QINGLAN_ROOT override when the caller set it explicitly;
    # without that explicit variable the bundled 1.7 copy is the default.
    if EXPLICIT_ROOT:
        legacy = QINGLAN_ROOT / "dist" / "qinglan" / "qinglan.exe"
        if legacy.is_file():
            return legacy
    bundled = BUNDLED_ENGINES / "qinglan_1.7.exe"
    if bundled.is_file():
        return bundled
    return QINGLAN_ROOT / "dist" / "qinglan" / "qinglan.exe"


# The 2.1 and 2.0 profiles require their SFNNv1 network; 1.7 is pure HCE.
PROFILES = {
    "2.1": {
        "id": "2.1",
        "label": "Qinglan 2.1",
        "exe": resolve_21_exe(),
        "nnue": resolve_21_nnue(),
        "uses_nnue": True,
    },
    "2.0": {
        "id": "2.0",
        "label": "Qinglan 2.0",
        "exe": resolve_20_exe(),
        "nnue": resolve_20_nnue(),
        "uses_nnue": True,
    },
    "1.7": {
        "id": "1.7",
        "label": "Qinglan 1.7",
        "exe": resolve_17_exe(),
        "nnue": None,
        "uses_nnue": False,
    },
}
DEFAULT_ENGINE = (os.environ.get("QINGLAN_ENGINE") or "2.1").strip()


def square_to_uci(sq):
    """GUI square 0..63 (0 = a8, 63 = h1) -> UCI coordinate."""
    return FILES[sq % 8] + str(8 - sq // 8)


def uci_to_square(token):
    if len(token) < 2 or token[0].lower() not in FILES or token[1] not in "12345678":
        return -1
    return (8 - int(token[1])) * 8 + FILES.index(token[0].lower())


def board_to_fen(board, turn, cK, cQ, ck, cq, ep, half):
    if len(board) != 64:
        raise ValueError("board must contain exactly 64 characters")
    rows = []
    for r in range(8):
        row = board[r * 8:(r + 1) * 8]
        fen_row = []
        empty = 0
        for ch in row:
            if ch == ".":
                empty += 1
            else:
                if empty:
                    fen_row.append(str(empty))
                    empty = 0
                fen_row.append(ch)
        if empty:
            fen_row.append(str(empty))
        rows.append("".join(fen_row))
    side = "b" if turn else "w"
    castling = "".join(ch for ch, flag in (("K", cK), ("Q", cQ), ("k", ck), ("q", cq)) if flag) or "-"
    ep_sq = "-" if ep < 0 else square_to_uci(ep)
    return f"{'/'.join(rows)} {side} {castling} {ep_sq} {half} 1"


class UciEngine:
    def __init__(self, profile):
        self.profile = profile
        self.exe = Path(profile["exe"])
        self.nnue = Path(profile["nnue"]) if profile.get("nnue") else None
        self.threads = None
        self.closed = False
        if not self.exe.is_file():
            raise RuntimeError(f"{profile['label']} executable not found: {self.exe}")
        if profile.get("uses_nnue") and (self.nnue is None or not self.nnue.is_file()):
            raise RuntimeError(f"{profile['label']} NNUE network not found: {self.nnue}")
        self.proc = subprocess.Popen(
            [str(self.exe)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=None,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
            cwd=str(self.exe.parent),
        )
        self.lines = queue.Queue()
        threading.Thread(target=self._reader, daemon=True).start()
        try:
            self._send("uci")
            self._wait_for("uciok", 30.0)
            self._send(f"setoption name Hash value {HASH_MB}")
            self._send(f"setoption name Move Overhead value {MOVE_OVERHEAD}")
            if SYZYGY.is_dir():
                self._send(f"setoption name SyzygyPath value {SYZYGY}")
            if self.nnue is not None:
                self._send(f"setoption name NNUEFile value {self.nnue}")
            self.set_threads(DEFAULT_THREADS)
            # 2.1 and 2.0 report "info string NNUE loaded: ..." after the option is
            # applied. Do not silently fall back to classical evaluation if the
            # network is rejected: the NNUE profiles are meant to play with it.
            ready_lines = []
            self._send("isready")
            self._wait_for("readyok", 120.0, collect=ready_lines)
            if self.nnue is not None and not any("NNUE loaded:" in line for line in ready_lines):
                detail = next((line for line in ready_lines if "NNUE" in line), "no NNUE confirmation")
                raise RuntimeError(f"{profile['label']} could not load NNUE: {detail}")
        except Exception:
            self.close()
            raise

    def _reader(self):
        try:
            for line in self.proc.stdout:
                self.lines.put(line.rstrip("\r\n"))
        finally:
            self.lines.put(None)

    def _getline(self, timeout):
        try:
            return self.lines.get(timeout=max(0.01, timeout))
        except queue.Empty:
            raise TimeoutError("Qinglan did not answer in time")

    def _send(self, command):
        if self.proc.poll() is not None:
            raise RuntimeError(f"Qinglan exited with code {self.proc.returncode}")
        self.proc.stdin.write(command + "\n")
        self.proc.stdin.flush()

    def _wait_for(self, token, timeout, collect=None):
        deadline = time.time() + timeout
        while True:
            line = self._getline(deadline - time.time())
            if line is None:
                raise RuntimeError("Qinglan closed its output")
            if collect is not None:
                collect.append(line)
            if token in line:
                return line

    def set_threads(self, n):
        n = max(1, min(64, int(n)))
        if n != self.threads:
            self._send(f"setoption name Threads value {n}")
            self.threads = n

    def new_game(self):
        self._send("ucinewgame")
        self._send("isready")
        self._wait_for("readyok", 30.0)

    def search(self, fen, budget_ms, depth=None, threads=None):
        if threads is not None:
            self.set_threads(threads)
        self._send(f"position fen {fen}")
        if depth is not None:
            self._send(f"go depth {max(1, int(depth))}")
            timeout = 30.0
        else:
            self._send(f"go movetime {max(20, int(budget_ms))}")
            timeout = budget_ms / 1000.0 + 20.0
        deadline = time.time() + timeout
        score = 0
        reported_depth = 0
        nodes = 0
        nps = 0
        reported_time = 0
        while True:
            line = self._getline(deadline - time.time())
            if line is None:
                raise RuntimeError("Qinglan closed its output during search")
            if line.startswith("info "):
                m = re.search(r"\bdepth (\d+)", line)
                if m:
                    reported_depth = int(m.group(1))
                m = re.search(r"\bscore (cp|mate) (-?\d+)", line)
                if m:
                    if m.group(1) == "cp":
                        score = int(m.group(2))
                    else:
                        mate = int(m.group(2))
                        score = 30000 if mate > 0 else -30000
                m = re.search(r"\bnodes (\d+)", line)
                if m:
                    nodes = int(m.group(1))
                # Qinglan prints these in every info line. Keep the raw values
                # so the GUI can show real engine NPS rather than guessing it.
                m = re.search(r"\bnps (\d+)", line)
                if m:
                    nps = int(m.group(1))
                m = re.search(r"\btime (\d+)", line)
                if m:
                    reported_time = int(m.group(1))
            elif line.startswith("bestmove"):
                parts = line.split()
                best = parts[1] if len(parts) >= 2 else "0000"
                return best, score, reported_depth, nodes, nps, reported_time

    def close(self):
        if self.closed:
            return
        self.closed = True
        try:
            self._send("quit")
        except Exception:
            pass
        try:
            self.proc.wait(timeout=2)
        except Exception:
            try:
                self.proc.kill()
            except Exception:
                pass


class QinglanBridge:
    def __init__(self, profiles, default_engine):
        self.profiles = profiles
        self.engine_id = default_engine if default_engine in profiles else "2.1"
        self.engine = None
        self.fen = None
        self.threads = None

    def select_engine(self, engine_id):
        if engine_id not in self.profiles:
            available = ", ".join(self.profiles)
            raise ValueError(f"unknown engine '{engine_id}' (available: {available})")
        if engine_id != self.engine_id:
            self.close_engine()
            self.engine_id = engine_id
            self.fen = None
        elif self.engine is not None and self.engine.proc.poll() is not None:
            self.close_engine()

    def ensure_engine(self):
        if self.engine is None:
            profile = self.profiles[self.engine_id]
            nnue_note = f" (NNUE: {profile['nnue']})" if profile.get("nnue") else ""
            print(
                f"[qinglan-bridge] start {profile['label']}: {profile['exe']}{nnue_note}",
                file=sys.stderr,
                flush=True,
            )
            engine = UciEngine(profile)
            if self.threads is not None:
                engine.set_threads(self.threads)
            self.engine = engine
        return self.engine

    def set_threads(self, n):
        n = max(1, min(64, int(n)))
        self.threads = n
        if self.engine is not None:
            self.engine.set_threads(n)

    def new_game(self):
        if self.engine is not None:
            if self.engine.proc.poll() is not None:
                self.close_engine()
            else:
                self.engine.new_game()

    def close_engine(self):
        engine, self.engine = self.engine, None
        if engine is not None:
            engine.close()

    def close(self):
        self.close_engine()


def handle_position(parts):
    if len(parts) < 9:
        raise ValueError("pos needs board, turn, four castling flags, ep and halfmove")
    board = parts[1]
    turn = int(parts[2])
    cK, cQ, ck, cq = (int(x) for x in parts[3:7])
    ep = int(parts[7])
    half = int(parts[8])
    if len(board) != 64:
        raise ValueError(f"bad board length {len(board)}")
    return board_to_fen(board, turn, cK, cQ, ck, cq, ep, half)


def print_reply(frm, to, score, depth, nodes, nps, time_ms, promo="-"):
    print(f"bestmove {frm} {to} {score} {depth} {nodes} {nps} {time_ms} {promo}", flush=True)


def main():
    bridge = QinglanBridge(PROFILES, DEFAULT_ENGINE)
    if DEFAULT_ENGINE not in PROFILES:
        print(
            f"[qinglan-bridge] unknown QINGLAN_ENGINE={DEFAULT_ENGINE!r}; using 2.1",
            file=sys.stderr,
            flush=True,
        )
    print(
        "[qinglan-bridge] ready; available engines: "
        + ", ".join(f"{pid} ({p['label']})" for pid, p in PROFILES.items())
        + f"; default {bridge.engine_id}",
        file=sys.stderr,
        flush=True,
    )
    try:
        for raw in sys.stdin:
            line = raw.strip()
            if not line:
                continue
            parts = line.split()
            cmd = parts[0].lower()
            if cmd == "quit":
                break
            try:
                if cmd == "engine":
                    if len(parts) < 2:
                        raise ValueError("engine needs 2.1, 2.0 or 1.7")
                    bridge.select_engine(parts[1])
                elif cmd == "pos":
                    bridge.fen = handle_position(parts)
                elif cmd == "threads" and len(parts) >= 2:
                    bridge.set_threads(int(parts[1]))
                elif cmd == "nnue":
                    pass
                elif cmd == "clear":
                    bridge.new_game()
                elif cmd == "go" and len(parts) >= 4:
                    if bridge.fen is None:
                        raise ValueError("go before pos")
                    budget = int(parts[1])
                    max_depth = int(parts[2])
                    engine = bridge.ensure_engine()
                    if budget <= 0:
                        # Legacy depth-limited levels (2-5).
                        best, score, depth, nodes, nps, time_ms = engine.search(
                            bridge.fen, 0, depth=max_depth, threads=None)
                    elif max_depth >= 14:
                        # A short second opinion used by the evaluation bar/hint
                        # independent of the move time selected in the GUI.
                        best, score, depth, nodes, nps, time_ms = engine.search(
                            bridge.fen, EVAL_MS, depth=None, threads=None)
                    else:
                        # Full strength: honour the requested move budget, clamped
                        # to a sensible range. A 1000 ms request matches the old
                        # bridge's QINGLAN_FULL_MS default exactly.
                        budget_ms = max(MIN_SEARCH_MS, min(MAX_SEARCH_MS, budget or FULL_MS))
                        best, score, depth, nodes, nps, time_ms = engine.search(
                            bridge.fen, budget_ms, depth=None, threads=None)
                    if best in ("0000", "(none)"):
                        print_reply(-1, -1, 0, 0, 0, 0, 0, "-")
                    else:
                        frm = uci_to_square(best[:2])
                        to = uci_to_square(best[2:4])
                        promo = best[4].lower() if len(best) >= 5 and best[4].lower() in "qrbn" else "-"
                        if frm < 0 or to < 0:
                            print(f"[qinglan-bridge] bad bestmove: {best}", file=sys.stderr, flush=True)
                            print_reply(-1, -1, 0, 0, 0, 0, 0, "-")
                        else:
                            print_reply(frm, to, score, depth, nodes, nps, time_ms, promo)
            except Exception as exc:
                print(f"[qinglan-bridge] {exc}", file=sys.stderr, flush=True)
                # The Node server resolves the pending request immediately on
                # an error line; keep the bridge alive so the user can switch
                # back to the other engine without restarting the GUI.
                print(f"error {exc}", flush=True)
                if cmd == "go":
                    bridge.close_engine()
    except KeyboardInterrupt:
        pass
    except Exception as exc:
        print(f"[qinglan-bridge] {exc}", file=sys.stderr, flush=True)
        return 1
    finally:
        bridge.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())

#!/usr/bin/env python3
"""Minimal UCI adapter for the original native ChessBrain engine.

The old browser engine speaks a private line protocol:

    nnue 3
    threads 4
    clear
    pos <64-char board> <turn> <cK> <cQ> <ck> <cq> <ep> <halfmove>
    go <timeMs> <maxDepth> <mode>        -> bestmove <from> <to> <score> <depth> <nodes>

This adapter is only match infrastructure for Qinglan. It translates UCI
position/go commands to that protocol and maps the returned from/to square
back to a UCI move. ChessBrain's board indexing starts at a8, while
python-chess uses a1 = 0; the two conversions live in this file.

The old web UI always calls it with a time budget. A zero budget with more
than one thread makes its worker threads clamp their remaining budget to one
millisecond, so this adapter always gives it a positive budget and reserves
time for its stop latency. The UI capped depth at 10; for the match we let it
use maxDepth=30 by default (CHESSBRAIN_MAXDEPTH overrides it).
"""

import os
import re
import subprocess
import sys
import time
from pathlib import Path

import chess


DEFAULT_EXE = Path(r"D:\Users\Administrator\Desktop\chess-site\engine_native.exe")
DEFAULT_THREADS = 4
DEFAULT_NNUE = 3
DEFAULT_MAXDEPTH = 30


def board_string(board):
    """Return the engine's 64-character board, from a8 to h1."""
    out = []
    for rank in range(7, -1, -1):
        for file in range(8):
            piece = board.piece_at(chess.square(file, rank))
            out.append(piece.symbol() if piece else ".")
    return "".join(out)


def to_native_square(square):
    """python-chess square (a1=0) -> ChessBrain top-left index (a8=0)."""
    file = square & 7
    rank = square >> 3
    return (7 - rank) * 8 + file


def from_native_square(index):
    """ChessBrain top-left index (a8=0) -> python-chess square (a1=0)."""
    file = index & 7
    rank = 7 - (index >> 3)
    return chess.square(file, rank)


def native_position(board):
    castling = (
        int(board.has_kingside_castling_rights(chess.WHITE)),
        int(board.has_queenside_castling_rights(chess.WHITE)),
        int(board.has_kingside_castling_rights(chess.BLACK)),
        int(board.has_queenside_castling_rights(chess.BLACK)),
    )
    turn = 1 if board.turn == chess.BLACK else 0
    ep = -1 if board.ep_square is None else to_native_square(board.ep_square)
    fields = (board_string(board), turn, *castling, ep, board.halfmove_clock)
    return "pos " + " ".join(str(x) for x in fields)


def parse_position(tokens):
    if len(tokens) < 2:
        return chess.Board()
    if tokens[1] == "startpos":
        board = chess.Board()
        index = 2
    elif tokens[1] == "fen" and len(tokens) >= 8:
        board = chess.Board(" ".join(tokens[2:8]))
        index = 8
    else:
        raise ValueError("unsupported position command: " + " ".join(tokens))
    if index < len(tokens) and tokens[index] == "moves":
        for text in tokens[index + 1:]:
            board.push_uci(text)
    return board


def move_from_native(board, from_idx, to_idx):
    """Map the engine's from/to pair to a legal UCI move.

    The old engine only prints from/to; like its original web UI, a promotion
    is always a queen promotion.
    """
    from_sq = from_native_square(from_idx)
    to_sq = from_native_square(to_idx)
    candidates = [
        move for move in board.legal_moves
        if move.from_square == from_sq and move.to_square == to_sq
    ]
    if not candidates:
        return None
    for move in candidates:
        if move.promotion == chess.QUEEN:
            return move
    return candidates[0]


def allocate_time_ms(board, params):
    """Choose a positive ChessBrain budget in the spirit of Qinglan's clock.

    Qinglan's normal soft budget is roughly remain / 34 + increment / 2.
    A long-lived native ChessBrain process stops within about 1-2 ms of its
    budget (process startup is paid once, before the game). Reserve a small
    amount for adapter/pipe latency instead of a fixed 100 ms.
    """
    if "movetime" in params:
        return max(1, params["movetime"] - 50)
    clock = params.get("wtime" if board.turn == chess.WHITE else "btime")
    if clock is None:
        return 600000
    remain = max(1, int(clock))
    increment = max(0, int(params.get("winc" if board.turn == chess.WHITE else "binc", 0)))
    has_moves_to_go = "movestogo" in params
    moves_to_go = max(1, int(params.get("movestogo", 34)))
    if has_moves_to_go and moves_to_go == 1:
        soft = remain * 0.85
    else:
        moves_to_go = min(moves_to_go, 40) if has_moves_to_go else 34
        safe_remain = max(1, remain - 20)
        soft = min(safe_remain / moves_to_go + increment * 0.5, safe_remain * 0.30)
    reserve = min(10, max(0, int(soft) // 10))
    return max(1, int(soft) - reserve)


def parse_go(tokens):
    params = {}
    index = 1
    while index < len(tokens):
        key = tokens[index].lower()
        if key in ("wtime", "btime", "winc", "binc", "movestogo", "depth", "nodes", "movetime"):
            if index + 1 >= len(tokens):
                break
            params[key] = int(tokens[index + 1])
            index += 2
        else:
            index += 1
    return params


class NativeChessBrain:
    def __init__(self, exe, threads, nnue, max_depth):
        self.exe = Path(exe)
        self.threads = max(1, min(8, int(threads)))
        self.max_depth = max(1, int(max_depth))
        self.proc = subprocess.Popen(
            [str(self.exe)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=None,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
        )
        self.send(f"nnue {int(nnue)}")
        self.send(f"threads {self.threads}")
        self.send("clear")
        # The UCI handshake happens before the first game clock starts. Let
        # the native binary finish initializing here so its process startup is
        # not charged to the first move (about 100 ms on this machine).
        warmup = float(os.environ.get("CHESSBRAIN_WARMUP_S", "0.25"))
        if warmup > 0:
            time.sleep(warmup)

    def send(self, command):
        self.proc.stdin.write(command + "\n")
        self.proc.stdin.flush()

    def set_threads(self, value):
        self.threads = max(1, min(8, int(value)))
        self.send(f"threads {self.threads}")

    def new_game(self):
        self.send("clear")

    def search(self, board, time_ms, max_depth):
        self.send(native_position(board))
        t0 = time.perf_counter()
        # time_ms must be positive: see the worker-thread note in the module docstring.
        self.send(f"go {int(max(1, time_ms))} {int(max_depth)} 1")
        line = ""
        while True:
            line = self.proc.stdout.readline()
            if not line:
                raise RuntimeError("ChessBrain closed stdout during search")
            line = line.strip()
            if line.startswith("bestmove"):
                break
        extra = ""
        if self.threads > 1:
            # The native entry point prints "info ybw ..." after bestmove.
            extra = self.proc.stdout.readline().strip()
        elapsed_ms = max(1, int(round((time.perf_counter() - t0) * 1000)))
        match = re.match(r"bestmove\s+(-?\d+)\s+(-?\d+)\s+(-?\d+)\s+(-?\d+)\s+(\d+)", line)
        if not match:
            raise RuntimeError("cannot parse ChessBrain reply: " + repr(line))
        from_idx, to_idx, score, depth, nodes = (int(x) for x in match.groups())
        return from_idx, to_idx, score, depth, nodes, elapsed_ms, extra

    def close(self):
        if self.proc.poll() is None:
            try:
                self.send("quit")
            except (BrokenPipeError, OSError):
                pass
            try:
                self.proc.wait(timeout=3)
            except subprocess.TimeoutExpired:
                self.proc.kill()
                self.proc.wait()


class UciLoop:
    def __init__(self, native):
        self.native = native
        self.board = chess.Board()

    def respond(self, text):
        print(text, flush=True)

    def run(self):
        for raw in sys.stdin:
            line = raw.rstrip("\r\n")
            if not line:
                continue
            tokens = line.split()
            command = tokens[0].lower()
            if command == "uci":
                self.respond("id name ChessBrain Native")
                self.respond("id author ChessBrain")
                self.respond("option name Threads type spin default 4 min 1 max 8")
                # Kept for match drivers that always send Hash; the native
                # ChessBrain uses a fixed internal TT and ignores the value.
                self.respond("option name Hash type spin default 256 min 1 max 4096")
                self.respond("uciok")
            elif command == "isready":
                self.respond("readyok")
            elif command == "ucinewgame":
                self.native.new_game()
            elif command == "position":
                self.board = parse_position(tokens)
            elif command == "go":
                self.handle_go(parse_go(tokens))
            elif command == "stop":
                # The match adapter answers synchronously; stop is only for
                # benchmarks and is not used by cutechess in normal play.
                self.respond("bestmove 0000")
            elif command == "setoption":
                self.handle_setoption(line)
            elif command == "quit":
                return

    def handle_setoption(self, line):
        match = re.match(r"setoption\s+name\s+(\S+)\s+value\s+(\S+)", line, re.IGNORECASE)
        if not match:
            return
        name, value = match.group(1).lower(), match.group(2)
        if name == "threads":
            self.native.set_threads(int(value))

    def handle_go(self, params):
        depth = int(params.get("depth", self.native.max_depth))
        if "depth" in params and "wtime" not in params and "btime" not in params and "movetime" not in params:
            time_ms = 600000
        else:
            time_ms = allocate_time_ms(self.board, params)
        from_idx, to_idx, score, reached, nodes, elapsed, extra = self.native.search(
            self.board, time_ms, depth)
        move = move_from_native(self.board, from_idx, to_idx)
        if move is None:
            print(
                f"chessbrain_uci: illegal move {from_idx}->{to_idx} "
                f"fen={self.board.fen()!r} reply={extra!r}",
                file=sys.stderr,
                flush=True,
            )
            self.respond(f"info depth {reached} score cp {score} nodes {nodes} time {elapsed}")
            self.respond("bestmove 0000")
            return
        nps = nodes * 1000 // max(1, elapsed)
        self.respond(
            f"info depth {reached} score cp {score} nodes {nodes} "
            f"nps {nps} time {elapsed} pv {move.uci()}"
        )
        self.respond(f"bestmove {move.uci()}")


def main():
    exe = Path(os.environ.get("CHESSBRAIN_EXE", str(DEFAULT_EXE)))
    threads = int(os.environ.get("CHESSBRAIN_THREADS", str(DEFAULT_THREADS)))
    nnue = int(os.environ.get("CHESSBRAIN_NNUE", str(DEFAULT_NNUE)))
    max_depth = int(os.environ.get("CHESSBRAIN_MAXDEPTH", str(DEFAULT_MAXDEPTH)))
    if not exe.exists():
        print(f"chessbrain_uci: engine not found: {exe}", file=sys.stderr)
        return 2
    native = NativeChessBrain(exe, threads, nnue, max_depth)
    try:
        UciLoop(native).run()
    finally:
        native.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())

#!/usr/bin/env python3
"""Sanity-check Syzygy integration on random endgames.

For each random position covered by the tables, the engine's chosen root move
must be legal and must preserve the game-theoretic WDL outcome.
"""
import argparse
import os
import random
import sys
from pathlib import Path

import chess
import chess.syzygy

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from tactics import Engine  # noqa: E402


def random_position(rng, pieces):
    while True:
        board = chess.Board(None)
        squares = rng.sample(range(64), pieces)
        board.set_piece_at(squares[0], chess.Piece(chess.KING, chess.WHITE))
        board.set_piece_at(squares[1], chess.Piece(chess.KING, chess.BLACK))
        used_pawns = 0
        for sq in squares[2:]:
            pt = rng.choice([chess.PAWN, chess.KNIGHT, chess.BISHOP, chess.ROOK, chess.QUEEN])
            if pt == chess.PAWN:
                used_pawns += 1
                rank = chess.square_rank(sq)
                if rank in (0, 7) or used_pawns > 4:
                    break
                # Keep one side from having only pawns impossible to promote etc.;
                # set_piece_at's cleanup is handled by validity check below.
            color = rng.choice([chess.WHITE, chess.BLACK])
            board.set_piece_at(sq, chess.Piece(pt, color))
        else:
            board.turn = rng.choice([chess.WHITE, chess.BLACK])
            board.castling_rights = 0
            board.ep_square = None
            board.halfmove_clock = 0
            board.fullmove_number = 1
            if board.is_valid() and not board.is_game_over() and len(board.piece_map()) == pieces:
                return board


def outcome(wdl):
    return 1 if wdl > 0 else -1 if wdl < 0 else 0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--engine", default="build/Release/qinglan.exe")
    ap.add_argument("--tables", default="tools/vendor/syzygy/3-4-5")
    ap.add_argument("--pieces", type=int, default=5)
    ap.add_argument("--count", type=int, default=12)
    args = ap.parse_args()
    tables = os.path.abspath(args.tables)
    tb = chess.syzygy.open_tablebase(tables)
    rng = random.Random(20261225)
    eng = Engine(args.engine, {"Hash": 32, "Threads": 1})
    eng.send("setoption name SyzygyPath value " + tables)
    eng.send("isready")
    lines = eng.wait_for("readyok", 10)
    if not any("Syzygy tablebases loaded" in l for l in lines):
        print("Syzygy did not load; check the tables path")
        return 1

    checked = 0
    failures = 0
    while checked < args.count:
        board = random_position(rng, args.pieces)
        try:
            root_wdl = tb.probe_wdl(board)
        except Exception:
            continue
        eng.send("position fen " + board.fen())
        eng.send("go depth 3")
        lines = eng.wait_for("bestmove", 15)
        best = [l for l in lines if l.startswith("bestmove")][-1].split()[1]
        try:
            move = chess.Move.from_uci(best)
            legal = move in board.legal_moves
        except Exception:
            legal = False
        ok = legal
        if legal:
            board.push(move)
            try:
                child_wdl = tb.probe_wdl(board)
                ok = outcome(root_wdl) == -outcome(child_wdl)
            except Exception:
                ok = False
            board.pop()
        checked += 1
        if not ok:
            failures += 1
            print(f"FAIL {board.fen()} wdl={root_wdl} engine={best}")
        else:
            print(f"ok   {checked:2d} wdl={root_wdl:+d} move={best}  {board.fen()}")
    eng.quit()
    print(f"\nSYZYGY TEST: {checked - failures}/{checked} passed")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())

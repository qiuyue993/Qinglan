#!/usr/bin/env python3
"""Qinglan offline coach: engine facts + Chinese/English template report.

The script drives a local Qinglan 2.1 UCI executable through python-chess,
screens every position, re-checks the key positions with a longer search, and
then hands the resulting facts to ``coach_text.py`` for offline, bilingual
explanations.  It never uses the network or an external language model.

The default analysis uses 4 threads at fixed depths (screening 14, refinement
18).  Pass ``--threads 1`` when byte-for-byte reproducibility matters more than
speed; multi-threaded fixed-depth searches can vary slightly at the margins.

Typical use from the GUI server:

    python -u coach.py --request-stdin
        stdin:  {"pgn": "...", "humanColor": "w", "quality": "standard"}
        stdout: {"ok": true, ...report...}

Typical use from a terminal:

    python coach.py --pgn-file tests/fixtures/player_vs_qinglan_35moves.pgn \
        --json-out reports/game.json --zh-out reports/game.zh.md \
        --en-out reports/game.en.md
"""
from __future__ import annotations

import argparse
import io
import json
import os
import sys
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator

import chess
import chess.engine
import chess.pgn

from coach_text import build_bilingual


HERE = Path(__file__).resolve().parent

PV_MAX = 12
MATE_UTIL_BASE = 10000
MATE_UTIL_STEP = 100

THRESHOLDS = {"inaccuracy": 60, "mistake": 150, "blunder": 300}
MAX_KEY_MOMENTS = 5

QUALITY = {
    "fast": {
        "screen_depth": 12,
        "refine_depth": 15,
        "max_refine": 4,
        "refine_opponent": 1,
        "max_refined_positions": 14,
        "threads": 4,
        "hash_mb": 256,
        "multipv": 2,
    },
    "standard": {
        "screen_depth": 14,
        "refine_depth": 18,
        "max_refine": 7,
        "refine_opponent": 2,
        "max_refined_positions": 24,
        "threads": 4,
        "hash_mb": 256,
        "multipv": 2,
    },
}


class CoachError(Exception):
    """A user-facing failure that can be shown directly in the GUI."""


def _log(message: str) -> None:
    print(f"[coach] {message}", file=sys.stderr, flush=True)


def _first_existing(candidates: list[Any], *, directory: bool = False) -> Path | None:
    for candidate in candidates:
        if candidate is None or str(candidate) == "":
            continue
        path = Path(str(candidate)).expanduser()
        try:
            if directory:
                if path.is_dir():
                    return path.resolve()
            elif path.is_file():
                return path.resolve()
        except OSError:
            continue
    return None


def _resolve_engine(args: argparse.Namespace) -> tuple[Path, Path, Path | None, str | None]:
    exe = _first_existing(
        [
            args.engine,
            os.environ.get("QINGLAN_21_EXE"),
            HERE / "engines" / "qinglan_2.1.exe",
            Path(r"E:\qinglan-nnue\search\bin\qinglan_2.1.exe"),
        ]
    )
    if exe is None:
        raise CoachError("Qinglan 2.1 executable not found (looked in engines/qinglan_2.1.exe).")
    network = _first_existing(
        [
            args.network,
            os.environ.get("QINGLAN_21_NNUE"),
            HERE / "engines" / "nn-62ef826d1a6d.nnue",
            Path(r"E:\qinglan-nnue\oss\nets\nn-62ef826d1a6d.nnue"),
        ]
    )
    if network is None:
        raise CoachError("NNUE network nn-62ef826d1a6d.nnue not found.")
    root_env = os.environ.get("QINGLAN_ROOT")
    syzygy_candidates = [
        args.syzygy,
        os.environ.get("QINGLAN_SYZYGY"),
        HERE / "syzygy",
        HERE / "engines" / "syzygy",
        HERE / "syzygy" / "3-4-5",
    ]
    if root_env:
        syzygy_candidates.append(Path(root_env) / "tools" / "vendor" / "syzygy" / "3-4-5")
    syzygy_candidates.append(
        Path(r"D:\Users\Administrator\Documents\deepseek-harness\default-workspace\qinglan-chess\tools\vendor\syzygy\3-4-5")
    )
    syzygy_dir = _first_existing(syzygy_candidates, directory=True)
    if syzygy_dir is not None:
        try:
            if not any(syzygy_dir.glob("*.rtbw")):
                syzygy_dir = None
        except OSError:
            syzygy_dir = None
    syzygy_label: str | None = None
    if syzygy_dir is not None:
        if "3-4-5" in syzygy_dir.name or "3-4-5" in str(syzygy_dir):
            syzygy_label = "3-4-5"
        else:
            try:
                count = sum(1 for _ in syzygy_dir.glob("*.rtbw"))
            except OSError:
                count = 0
            syzygy_label = "3-4-5" if count >= 150 else "subset"
    return exe, network, syzygy_dir, syzygy_label


def _normalise_human_color(value: str | None, headers: dict[str, str], default: str = "w") -> str:
    if value:
        v = str(value).strip().lower()
        if v in ("w", "white"):
            return "w"
        if v in ("b", "black"):
            return "b"
    header = (headers.get("HumanColor") or "").strip().lower()
    if header in ("w", "white"):
        return "w"
    if header in ("b", "black"):
        return "b"
    white = (headers.get("White") or "").lower()
    black = (headers.get("Black") or "").lower()
    if "玩家" in white or "player" in white:
        return "w"
    if "玩家" in black or "player" in black:
        return "b"
    return default if default in ("w", "b") else "w"


def _parse_pgn(pgn_text: str, max_plies: int) -> tuple[chess.pgn.Game, list[chess.Move], list[chess.Board]]:
    text = (pgn_text or "").lstrip("\ufeff").strip()
    if not text:
        raise CoachError("The PGN is empty.")
    try:
        game = chess.pgn.read_game(io.StringIO(text))
    except Exception as exc:
        raise CoachError(f"Could not parse the PGN: {exc}") from exc
    if game is None:
        raise CoachError("Could not parse the PGN.")
    moves: list[chess.Move] = []
    positions: list[chess.Board] = []
    board = game.board()
    positions.append(board.copy())
    for node in game.mainline():
        move = node.move
        if move is None or move not in board.legal_moves:
            raise CoachError(f"The PGN contains an illegal move near ply {len(moves) + 1}.")
        moves.append(move)
        board.push(move)
        positions.append(board.copy())
        if len(moves) > max_plies:
            raise CoachError(
                f"This game has more than {max_plies} plies; the coach accepts up to {max_plies}."
            )
    if not moves:
        raise CoachError("The PGN contains no moves.")
    return game, moves, positions


def _terminal_kind(board: chess.Board) -> str | None:
    if board.is_checkmate():
        return "checkmate"
    if board.is_stalemate():
        return "stalemate"
    if board.is_insufficient_material():
        return "draw"
    if board.is_seventyfive_moves() or board.is_fivefold_repetition():
        return "draw"
    if board.is_game_over(claim_draw=False):
        return "draw"
    return None


def _negate(score: chess.engine.Score) -> chess.engine.Score:
    if score.is_mate():
        mate = score.mate()
        return chess.engine.Mate(-(mate or 0))
    return chess.engine.Cp(-(score.score() or 0))


def _pov_white(score: chess.engine.Score, color: chess.Color) -> chess.engine.Score:
    """Turn a White-perspective score into ``color``'s perspective."""
    return score if color == chess.WHITE else _negate(score)


def _score_util(score: chess.engine.Score) -> int:
    if score.is_mate():
        mate = score.mate()
        if mate is None:
            return 0
        return (MATE_UTIL_BASE - MATE_UTIL_STEP * abs(mate)) * (1 if mate > 0 else -1)
    return int(score.score() or 0)


def _score_json(score: chess.engine.Score | None) -> dict[str, Any]:
    if score is None:
        return {"cp": None, "mate": None, "text": "—"}
    if score.is_mate():
        mate = score.mate() or 0
        return {
            "cp": None,
            "mate": mate,
            "text": ("M" if mate > 0 else "-M") + str(abs(mate)),
        }
    cp = int(score.score() or 0)
    text = "0.00" if abs(cp) < 5 else f"{cp / 100:+.2f}"
    return {"cp": cp, "mate": None, "text": text}


def _pv_san(board: chess.Board, moves: list[chess.Move], limit: int = PV_MAX) -> tuple[list[str], list[chess.Move]]:
    san: list[str] = []
    legal: list[chess.Move] = []
    copy = board.copy()
    for move in moves[:limit]:
        try:
            san.append(copy.san(move))
            copy.push(move)
            legal.append(move)
        except Exception:
            break
    return san, legal


def _lines_from_engine(
    raw_infos: Any,
    board: chess.Board,
    multipv: int,
) -> list[dict[str, Any]]:
    if isinstance(raw_infos, dict):
        raw_infos = [raw_infos]
    if not isinstance(raw_infos, list):
        raw_infos = []
    ordered = sorted(
        raw_infos,
        key=lambda info: int(info.get("multipv", 1) or 1),
    )
    lines: list[dict[str, Any]] = []
    for idx, info in enumerate(ordered[:multipv]):
        pov_score = info.get("score")
        if pov_score is None:
            continue
        score_white = pov_score.pov(chess.WHITE)
        pv_moves = list(info.get("pv", []) or [])
        pv_san, legal_moves = _pv_san(board, pv_moves)
        best_move = legal_moves[0] if legal_moves else None
        lines.append(
            {
                "multipv": int(info.get("multipv", idx + 1) or (idx + 1)),
                "score_white": score_white,
                "depth": info.get("depth"),
                "seldepth": info.get("seldepth"),
                "nodes": info.get("nodes"),
                "pv_san": pv_san,
                "pv_moves": legal_moves,
                "best_move": best_move,
                "best_uci": best_move.uci() if best_move is not None else None,
                "best_san": pv_san[0] if pv_san else None,
            }
        )
    if not lines:
        raise CoachError("The engine returned no usable analysis lines.")
    return lines


@contextmanager
def _open_engine(
    exe: Path,
    network: Path,
    syzygy: Path | None,
    threads: int,
    hash_mb: int,
) -> Iterator[chess.engine.SimpleEngine]:
    engine: chess.engine.SimpleEngine | None = None
    try:
        try:
            engine = chess.engine.SimpleEngine.popen_uci(str(exe))
        except Exception as exc:
            raise CoachError(f"Could not start the Qinglan engine: {exc}") from exc
        options: dict[str, Any] = {
            "Threads": max(1, min(64, int(threads))),
            "Hash": max(1, int(hash_mb)),
            "NNUEFile": str(network),
        }
        if syzygy is not None:
            options["SyzygyPath"] = str(syzygy)
        try:
            engine.configure(options)
        except Exception as exc:
            raise CoachError(f"Could not configure the Qinglan engine: {exc}") from exc
        yield engine
    finally:
        if engine is not None:
            try:
                engine.quit()
            except Exception:
                try:
                    engine.close()
                except Exception:
                    pass


def _analyse_position(
    engine: chess.engine.SimpleEngine,
    board: chess.Board,
    depth: int,
    multipv: int,
) -> dict[str, Any]:
    if board.is_game_over(claim_draw=False):
        return {"terminal": _terminal_kind(board) or "draw", "lines": []}
    try:
        raw = engine.analyse(
            board.copy(),
            chess.engine.Limit(depth=max(1, int(depth))),
            multipv=max(1, int(multipv)),
        )
    except Exception as exc:
        raise CoachError(f"Engine analysis failed: {exc}") from exc
    return {"terminal": None, "lines": _lines_from_engine(raw, board, multipv)}


def _walk_mate_line(
    engine: chess.engine.SimpleEngine,
    board: chess.Board,
    max_plies: int,
    depth: int,
    seed_moves: list[chess.Move] | None = None,
) -> tuple[list[str], bool]:
    """Follow the engine's best moves from ``board`` until mate.

    Short time-limited searches sometimes report "mate in N" with only a
    two-ply principal variation.  Walking the proof one search at a time
    turns that into a complete, engine-verified mating line without guessing.
    """
    work = board.copy()
    line: list[str] = []
    for move in seed_moves or []:
        if len(line) >= max_plies or move not in work.legal_moves:
            break
        line.append(work.san(move))
        work.push(move)
        if work.is_checkmate():
            return line, True
        if work.is_game_over(claim_draw=False):
            return line, False
    try:
        while len(line) < max_plies and not work.is_game_over(claim_draw=False):
            raw = engine.analyse(
                work.copy(),
                chess.engine.Limit(depth=max(1, int(depth))),
                multipv=1,
            )
            infos = raw if isinstance(raw, list) else [raw]
            if not infos:
                break
            pv = list(infos[0].get("pv", []) or [])
            if not pv:
                break
            progressed = False
            for move in pv:
                if len(line) >= max_plies:
                    break
                if move not in work.legal_moves:
                    break
                line.append(work.san(move))
                work.push(move)
                progressed = True
                if work.is_checkmate():
                    return line, True
                if work.is_game_over(claim_draw=False):
                    return line, False
            if not progressed:
                break
    except Exception as exc:
        _log(f"mate-line extension failed: {exc}")
        return line, False
    return line, work.is_checkmate()


def _phase_for(board: chess.Board) -> str:
    non_pawns = sum(
        1
        for piece in board.piece_map().values()
        if piece.piece_type not in (chess.PAWN, chess.KING)
    )
    if board.fullmove_number <= 10:
        return "opening"
    if non_pawns <= 8 or board.fullmove_number >= 30:
        return "endgame"
    return "middlegame"


def _san_label(move_no: int, mover: str, san: str) -> str:
    return f"{move_no}.{san}" if mover == "w" else f"{move_no}...{san}"


def _build_records(
    moves: list[chess.Move],
    positions: list[chess.Board],
    analysis: list[dict[str, Any]],
    human_color: str,
    refined_indices: set[int],
) -> list[dict[str, Any]]:
    """Turn per-position engine output into one quality record per ply."""
    human = chess.WHITE if human_color == "w" else chess.BLACK
    records: list[dict[str, Any]] = []
    for i, move in enumerate(moves):
        mover = chess.WHITE if i % 2 == 0 else chess.BLACK
        mover_char = "w" if mover == chess.WHITE else "b"
        before_pos = positions[i]
        after_pos = positions[i + 1]
        before_an = analysis[i]
        after_an = analysis[i + 1]
        refined_before = i in refined_indices
        refined_after = (i + 1) in refined_indices
        mixed_refinement = refined_before != refined_after
        if before_an.get("terminal") or not before_an.get("lines"):
            raise CoachError("Internal error: missing analysis for a position before a move.")
        before_line = before_an["lines"][0]
        before_score_mover = _pov_white(before_line["score_white"], mover)
        best_uci = before_line["best_uci"]
        best_san = before_line["best_san"]
        played_uci = move.uci()
        played_san = before_pos.san(move)
        matched_best = bool(best_uci and played_uci == best_uci)

        after_terminal = after_an.get("terminal")
        after_score_mover: chess.engine.Score | None = None
        after_delivered_mate = False
        after_draw = False
        if after_terminal:
            if after_terminal == "checkmate":
                # The side to move in after_pos is checkmated, so the mover
                # delivered mate.
                after_delivered_mate = True
            else:
                after_draw = True
        else:
            after_line = after_an["lines"][0]
            after_score_mover = _pov_white(after_line["score_white"], mover)

        if matched_best or after_delivered_mate:
            loss_raw = 0.0
        elif after_draw:
            loss_raw = max(0.0, float(_score_util(before_score_mover)))
        else:
            assert after_score_mover is not None
            loss_raw = float(_score_util(before_score_mover) - _score_util(after_score_mover))

        before_neg_mate = before_score_mover.is_mate() and (before_score_mover.mate() or 0) < 0
        before_pos_mate = before_score_mover.is_mate() and (before_score_mover.mate() or 0) > 0
        after_neg_mate = (
            after_score_mover is not None
            and after_score_mover.is_mate()
            and (after_score_mover.mate() or 0) < 0
        )
        after_pos_mate = (
            after_score_mover is not None
            and after_score_mover.is_mate()
            and (after_score_mover.mate() or 0) > 0
        )
        allowed_mate = bool(after_neg_mate and not before_neg_mate and not matched_best)
        missed_mate = bool(before_pos_mate and not after_pos_mate and not matched_best)

        severity: str | None
        if matched_best or after_delivered_mate or mixed_refinement:
            severity = None
        elif allowed_mate or missed_mate:
            severity = "blunder"
        elif loss_raw >= THRESHOLDS["blunder"]:
            severity = "blunder"
        elif loss_raw >= THRESHOLDS["mistake"]:
            severity = "mistake"
        elif loss_raw >= THRESHOLDS["inaccuracy"]:
            severity = "inaccuracy"
        else:
            severity = None

        annot_suffix = {"inaccuracy": "?!", "mistake": "?", "blunder": "??"}.get(severity or "", "")
        phase = _phase_for(before_pos)
        tags = [phase]
        if allowed_mate:
            tags.append("allowed_mate")
        if missed_mate:
            tags.append("missed_mate")

        after_best_san: str | None = None
        after_best_uci: str | None = None
        after_best_is_capture = False
        after_best_is_check = False
        after_pv_san: list[str] = []
        after_pv_moves: list[chess.Move] = []
        if not after_terminal and after_an.get("lines"):
            after_best = after_an["lines"][0]
            after_best_san = after_best["best_san"]
            after_best_uci = after_best["best_uci"]
            after_pv_san = list(after_best.get("pv_san") or [])
            after_pv_moves = list(after_best.get("pv_moves") or [])
            best_reply_move = after_best.get("best_move")
            if best_reply_move is not None:
                try:
                    after_best_is_capture = after_pos.is_capture(best_reply_move)
                    after_best_is_check = after_pos.gives_check(best_reply_move)
                except Exception:
                    after_best_is_capture = False
                    after_best_is_check = False

        # before/after scores from the human's point of view.  For opponent
        # moves they are negated, so every exported evaluation reads naturally
        # as "your evaluation".
        before_human = before_score_mover if mover == human else _negate(before_score_mover)
        if after_delivered_mate:
            after_human: chess.engine.Score | None = None
        elif after_draw:
            after_human = chess.engine.Cp(0)
        else:
            assert after_score_mover is not None
            after_human = after_score_mover if mover == human else _negate(after_score_mover)

        records.append(
            {
                "ply": i + 1,
                "move_no": i // 2 + 1,
                "mover": mover_char,
                "played_san": played_san,
                "played_annot": played_san + annot_suffix,
                "played_uci": played_uci,
                "best_san": best_san,
                "best_uci": best_uci,
                "best_pv_san": list(before_line.get("pv_san") or []),
                "played_matches_best": matched_best,
                "after_best_san": after_best_san,
                "after_best_uci": after_best_uci,
                "after_best_is_capture": after_best_is_capture,
                "after_best_is_check": after_best_is_check,
                "after_pv_san": after_pv_san,
                "after_pv_moves": after_pv_moves,
                "before_mover": before_score_mover,
                "after_mover": after_score_mover,
                "before_human": before_human,
                "after_human": after_human,
                "after_terminal": after_terminal,
                "after_delivered_mate": after_delivered_mate,
                "after_draw": after_draw,
                "loss_raw": loss_raw,
                "allowed_mate": allowed_mate,
                "missed_mate": missed_mate,
                "severity": severity,
                "phase": phase,
                "tags": tags,
                "refined": refined_before and refined_after,
                "mixed_refinement": mixed_refinement,
            }
        )
    return records


def _error_records(records: list[dict[str, Any]], color: str) -> list[dict[str, Any]]:
    return [
        record
        for record in records
        if record["mover"] == color
        and record["severity"] is not None
        and not record["played_matches_best"]
    ]


def _select_key_moments(records: list[dict[str, Any]], human_color: str) -> list[dict[str, Any]]:
    errors = _error_records(records, human_color)
    if not errors:
        return []
    mate_errors = [record for record in errors if record["allowed_mate"] or record["missed_mate"]]
    mate_errors.sort(key=lambda record: record["ply"])
    chosen: list[dict[str, Any]] = mate_errors[:2]
    remaining = [
        record
        for record in errors
        if record not in chosen and _score_util(record["before_mover"]) > -500
    ]
    remaining.sort(key=lambda record: record["loss_raw"], reverse=True)
    for record in remaining:
        if len(chosen) >= MAX_KEY_MOMENTS:
            break
        chosen.append(record)
    if len(chosen) < MAX_KEY_MOMENTS:
        fill = [record for record in errors if record not in chosen]
        fill.sort(key=lambda record: record["loss_raw"], reverse=True)
        chosen.extend(fill[: MAX_KEY_MOMENTS - len(chosen)])
    chosen.sort(key=lambda record: record["ply"])
    return chosen


def _select_opponent_chances(records: list[dict[str, Any]], human_color: str) -> list[dict[str, Any]]:
    opponent = "b" if human_color == "w" else "w"
    errors = _error_records(records, opponent)
    meaningful = [
        record
        for record in errors
        if record["loss_raw"] >= 100
        and -500 < _score_util(record["before_mover"]) <= 500
    ]
    meaningful.sort(key=lambda record: record["loss_raw"], reverse=True)
    chosen = meaningful[:2]
    chosen.sort(key=lambda record: record["ply"])
    return chosen


def _moment_fact(
    record: dict[str, Any],
    human_color: str,
    *,
    response: dict[str, Any] | None = None,
) -> dict[str, Any]:
    mover = record["mover"]
    before_human = record["before_human"]
    after_human = record["after_human"]
    fact: dict[str, Any] = {
        "ply": record["ply"],
        "move_no": record["move_no"],
        "mover": mover,
        "played_san": record["played_san"],
        "played_annot": record["played_annot"],
        "played_uci": record["played_uci"],
        "best_san": record["best_san"],
        "best_uci": record["best_uci"],
        "best_pv_san": record["best_pv_san"],
        "after_best_san": record["after_best_san"],
        "after_best_uci": record["after_best_uci"],
        "after_best_is_capture": record["after_best_is_capture"],
        "after_best_is_check": record["after_best_is_check"],
        "after_pv_san": record["after_pv_san"],
        "eval_before": _score_json(before_human),
        "eval_after": _score_json(after_human),
        "loss_cp": int(round(max(0.0, record["loss_raw"]))),
        "severity": record["severity"],
        "phase": record["phase"],
        "tags": list(record["tags"]),
        "allowed_mate": record["allowed_mate"],
        "missed_mate": record["missed_mate"],
        "before_human_cp": _score_util(before_human),
        "refined": bool(record["refined"]),
    }
    if response is not None:
        fact["response"] = response
    return fact


def _response_fact(record: dict[str, Any]) -> dict[str, Any]:
    return {
        "ply": record["ply"],
        "move_no": record["move_no"],
        "mover": record["mover"],
        "san": record["played_san"],
        "annot": record["played_annot"],
        "best_san": record["best_san"],
        "best_uci": record["best_uci"],
        "matched_best": record["played_matches_best"],
        "loss_cp": int(round(max(0.0, record["loss_raw"]))),
        "severity": record["severity"],
    }


_KNOWN_TERMINATIONS: dict[str, dict[str, str]] = {
    "你的王被将死": {"zh": "你的王被将死", "en": "Your king was checkmated"},
    "青岚的王被将死": {"zh": "青岚的王被将死", "en": "Qinglan's king was checkmated"},
    "将死": {"zh": "将死", "en": "Checkmate"},
    "无子可动，逼和": {"zh": "逼和", "en": "Stalemate"},
    "子力不足，和棋": {"zh": "子力不足，和棋", "en": "Draw by insufficient material"},
    "三次重复局面，和棋": {"zh": "三次重复局面，和棋", "en": "Draw by threefold repetition"},
    "五十回合规则，和棋": {"zh": "五十回合规则，和棋", "en": "Draw by the fifty-move rule"},
    "和棋": {"zh": "和棋", "en": "Draw"},
    "未完成对局": {"zh": "未完成对局", "en": "Unfinished game"},
    "超时": {"zh": "超时", "en": "Time forfeit"},
    "Timeout": {"zh": "超时", "en": "Time forfeit"},
    "Time forfeit": {"zh": "超时", "en": "Time forfeit"},
    "Resignation": {"zh": "认输", "en": "Resignation"},
}


def _result_for_human(result: str, final_board: chess.Board, human_color: str) -> str:
    if result == "1-0":
        return "win" if human_color == "w" else "loss"
    if result == "0-1":
        return "loss" if human_color == "w" else "win"
    if result == "1/2-1/2":
        return "draw"
    if final_board.is_checkmate():
        mated = "w" if final_board.turn == chess.WHITE else "b"
        return "loss" if mated == human_color else "win"
    if final_board.is_stalemate() or final_board.is_insufficient_material():
        return "draw"
    if final_board.is_game_over(claim_draw=True):
        return "draw"
    return "unfinished"


def _describe_ending(
    final_board: chess.Board,
    headers: dict[str, str],
    human_color: str,
    result: str,
) -> tuple[str, dict[str, str]]:
    raw = (headers.get("Termination") or "").strip()
    if final_board.is_checkmate():
        mated = "w" if final_board.turn == chess.WHITE else "b"
        if mated == human_color:
            return "checkmate", {"zh": "你的王被将死", "en": "Your king was checkmated"}
        opponent_name = headers.get("Black", "") if human_color == "w" else headers.get("White", "")
        zh = "青岚的王被将死" if "青岚" in opponent_name else "对手的王被将死"
        return "checkmate", {"zh": zh, "en": "Your opponent's king was checkmated"}
    if final_board.is_stalemate():
        return "stalemate", {"zh": "逼和", "en": "Stalemate"}
    if final_board.is_insufficient_material():
        return "draw", {"zh": "子力不足，和棋", "en": "Draw by insufficient material"}
    try:
        if final_board.is_repetition(3):
            return "draw", {"zh": "三次重复局面，和棋", "en": "Draw by threefold repetition"}
    except Exception:
        pass
    try:
        if final_board.is_seventyfive_moves():
            return "draw", {"zh": "五十回合规则，和棋", "en": "Draw by the fifty-move rule"}
    except Exception:
        pass
    if raw in _KNOWN_TERMINATIONS:
        entry = _KNOWN_TERMINATIONS[raw]
        if raw in ("你的王被将死", "青岚的王被将死", "将死"):
            return "checkmate", entry
        if raw in ("无子可动，逼和",):
            return "stalemate", entry
        if raw in ("子力不足，和棋", "三次重复局面，和棋", "五十回合规则，和棋", "和棋"):
            return "draw", entry
        if raw == "未完成对局":
            return "unfinished", entry
        return "other", entry
    if result == "*":
        return "unfinished", {"zh": "未完成对局", "en": "Unfinished game"}
    if result == "1/2-1/2":
        return "draw", {"zh": "和棋", "en": "Draw"}
    if raw:
        return "other", {"zh": raw, "en": raw}
    return "other", {"zh": "对局结束", "en": "Game ended"}


def _opening_line(moves: list[chess.Move], positions: list[chess.Board]) -> str:
    parts: list[str] = []
    limit = min(len(moves), 8)
    for i in range(limit):
        san = positions[i].san(moves[i])
        if i % 2 == 0:
            parts.append(f"{i // 2 + 1}.{san}")
        else:
            parts.append(san)
    return " ".join(parts)


def _candidate_indices(
    records: list[dict[str, Any]],
    human_color: str,
    config: dict[str, Any],
    position_count: int,
    positions: list[chess.Board],
) -> list[int]:
    opponent = "b" if human_color == "w" else "w"
    human_errors = sorted(
        _error_records(records, human_color),
        key=lambda record: record["loss_raw"],
        reverse=True,
    )
    candidates = human_errors[: int(config["max_refine"])]
    for record in human_errors:
        if record["allowed_mate"] or record["missed_mate"]:
            if record not in candidates:
                candidates.append(record)
    opponent_errors = [
        record
        for record in _error_records(records, opponent)
        if record["loss_raw"] >= 100 and -500 < _score_util(record["before_mover"]) <= 500
    ]
    opponent_errors.sort(key=lambda record: record["loss_raw"], reverse=True)
    candidates.extend(opponent_errors[: int(config["refine_opponent"])])
    indices: set[int] = set()
    for record in candidates:
        for idx in (record["ply"] - 1, record["ply"]):
            if 0 <= idx < position_count and not positions[idx].is_game_over(claim_draw=False):
                indices.add(idx)
    return sorted(indices)


def analyze_pgn(
    pgn_text: str,
    *,
    human_color: str | None = None,
    quality: str = "standard",
    engine_path: str | None = None,
    network_path: str | None = None,
    syzygy_path: str | None = None,
    threads: int | None = None,
    hash_mb: int | None = None,
    multipv: int | None = None,
    screen_depth: int | None = None,
    refine_depth: int | None = None,
    max_plies: int = 300,
) -> dict[str, Any]:
    """Analyse one PGN and return the complete bilingual report."""
    started = time.time()
    if quality not in QUALITY:
        raise CoachError(f"Unknown quality '{quality}' (use fast or standard).")
    config = dict(QUALITY[quality])
    if threads is not None:
        config["threads"] = max(1, int(threads))
    if hash_mb is not None:
        config["hash_mb"] = max(1, int(hash_mb))
    if multipv is not None:
        config["multipv"] = max(1, min(8, int(multipv)))
    if screen_depth is not None:
        config["screen_depth"] = max(1, int(screen_depth))
    if refine_depth is not None:
        config["refine_depth"] = max(1, int(refine_depth))
    game, moves, positions = _parse_pgn(pgn_text, max_plies)
    headers = {str(k): str(v) for k, v in game.headers.items()}
    resolved_human = _normalise_human_color(human_color, headers)

    # Four threads is the default so a review finishes noticeably faster.
    # Fixed-depth searches stay close to deterministic; pass --threads 1 when
    # byte-for-byte repeatability matters more than speed. Very long games get
    # a slightly shallower screening pass; key positions are still re-checked
    # at the full refinement depth.
    screen_depth = max(1, int(config["screen_depth"]))
    if screen_depth > 12 and len(moves) > 180:
        screen_depth = 12
    elif screen_depth > 13 and len(moves) > 110:
        screen_depth = 13
    refine_depth = max(screen_depth, int(config["refine_depth"]))

    args_ns = argparse.Namespace(
        engine=engine_path,
        network=network_path,
        syzygy=syzygy_path,
    )
    exe, network, syzygy_dir, syzygy_label = _resolve_engine(args_ns)
    _log(
        f"engine={exe.name} network={network.name} syzygy={syzygy_label or 'none'} "
        f"positions={len(positions) - 1} screenDepth={screen_depth} "
        f"refineDepth={refine_depth} threads={config['threads']}"
    )

    analysis: list[dict[str, Any]] = [{} for _ in positions]
    screened = 0
    with _open_engine(
        exe,
        network,
        syzygy_dir,
        int(config["threads"]),
        int(config["hash_mb"]),
    ) as engine:
        engine_name = (engine.id.get("name") or "Qinglan").strip()
        total_positions = len(positions)
        for idx, board in enumerate(positions):
            if board.is_game_over(claim_draw=False):
                analysis[idx] = {"terminal": _terminal_kind(board) or "draw", "lines": []}
                continue
            analysis[idx] = _analyse_position(engine, board, screen_depth, int(config["multipv"]))
            screened += 1
            if (idx + 1) % 10 == 0 or idx + 1 == total_positions:
                _log(f"screening {idx + 1}/{total_positions}")

        initial_records = _build_records(moves, positions, analysis, resolved_human, set())
        refine_indices = _candidate_indices(
            initial_records,
            resolved_human,
            config,
            len(positions),
            positions,
        )
        refined_set: set[int] = set()
        budget = int(config.get("max_refined_positions", 24))

        def refine_positions(indices: list[int]) -> int:
            added = 0
            for idx in indices:
                if len(refined_set) >= budget:
                    break
                if idx in refined_set:
                    continue
                if not (0 <= idx < len(positions)) or positions[idx].is_game_over(claim_draw=False):
                    continue
                _log(f"refining position {idx + 1} ({len(refined_set) + 1}/{budget})")
                analysis[idx] = _analyse_position(
                    engine,
                    positions[idx],
                    refine_depth,
                    int(config["multipv"]),
                )
                refined_set.add(idx)
                added += 1
            return added

        refine_positions(refine_indices)
        # A refined neighbour can change which moves look like mistakes.  Rebuild
        # the records and make sure any selected key/opponent move has both of
        # its positions re-checked at the deeper limit.  Partial ("mixed")
        # positions are never reported as mistakes.
        for _ in range(2):
            interim = _build_records(moves, positions, analysis, resolved_human, refined_set)
            selected = _select_key_moments(interim, resolved_human)
            selected += _select_opponent_chances(interim, resolved_human)
            needed: set[int] = set()
            for record in selected:
                for idx in (record["ply"] - 1, record["ply"]):
                    if 0 <= idx < len(positions) and not positions[idx].is_game_over(claim_draw=False):
                        needed.add(idx)
            pending = [idx for idx in sorted(needed) if idx not in refined_set]
            if not pending or len(refined_set) >= budget:
                break
            refine_positions(pending)

        records = _build_records(moves, positions, analysis, resolved_human, refined_set)
        # Complete "mate in N" lines by walking the engine's best moves.  This
        # is only done for allowed-mate blunders; it costs a few short searches
        # and makes the report's forced-mate line readable and verifiable.
        for record in records:
            if not record["allowed_mate"]:
                continue
            after_mover = record["after_mover"]
            if after_mover is None or not after_mover.is_mate():
                continue
            mate_n = abs(after_mover.mate() or 0)
            if mate_n <= 0:
                continue
            limit = min(2 * mate_n + 1, 21)
            line, reached = _walk_mate_line(
                engine,
                positions[record["ply"]],
                limit,
                refine_depth,
                seed_moves=record.get("after_pv_moves"),
            )
            if reached and line:
                record["after_pv_san"] = line
                _log(f"forced-mate line completed ({len(line)} plies)")

    human_errors = _error_records(records, resolved_human)
    key_records = _select_key_moments(records, resolved_human)
    opponent_records = _select_opponent_chances(records, resolved_human)

    # Response to each opponent mistake: the human move on the following ply.
    by_ply = {record["ply"]: record for record in records}
    opponent_facts: list[dict[str, Any]] = []
    for record in opponent_records:
        following = by_ply.get(record["ply"] + 1)
        response = _response_fact(following) if following is not None else None
        opponent_facts.append(_moment_fact(record, resolved_human, response=response))
    key_facts = [_moment_fact(record, resolved_human) for record in key_records]

    final_board = positions[-1]
    raw_result = headers.get("Result", "").strip()
    valid_results = ("1-0", "0-1", "1/2-1/2", "*")
    result = raw_result if raw_result in valid_results else "*"
    if result == "*" and final_board.is_checkmate():
        mated_is_white = final_board.turn == chess.WHITE
        result = "0-1" if mated_is_white else "1-0"
    outcome = _result_for_human(result, final_board, resolved_human)
    terminal_type, termination = _describe_ending(final_board, headers, resolved_human, result)

    human_moves = sum(1 for record in records if record["mover"] == resolved_human)
    best_matches = sum(
        1
        for record in records
        if record["mover"] == resolved_human and record["played_matches_best"]
    )
    best_match_pct = int(round(100.0 * best_matches / human_moves)) if human_moves else 0
    matched_records = [
        record
        for record in records
        if record["mover"] == resolved_human and record["played_matches_best"]
    ]
    examples = [
        record for record in matched_records if _score_util(record["before_mover"]) > -300
    ][:3]
    examples.sort(key=lambda record: record["ply"])
    example_labels = [
        _san_label(record["move_no"], record["mover"], record["played_san"])
        for record in examples
    ]

    key_counts = {"inaccuracy": 0, "mistake": 0, "blunder": 0}
    for record in key_records:
        key_counts[record["severity"]] += 1
    all_counts = {"inaccuracy": 0, "mistake": 0, "blunder": 0}
    for record in human_errors:
        all_counts[record["severity"]] += 1
    def _crossed_into_trouble(record: dict[str, Any]) -> bool:
        before_cp = _score_util(record["before_human"])
        after_score = record["after_human"]
        after_cp = _score_util(after_score) if after_score is not None else -MATE_UTIL_BASE
        return before_cp >= -100 and after_cp < -100

    turning_record = next((record for record in key_records if _crossed_into_trouble(record)), None)
    if turning_record is None:
        turning_record = next(
            (record for record in key_records if record["severity"] in ("mistake", "blunder")),
            key_records[0] if key_records else None,
        )
    turning_point = None
    if turning_record is not None:
        first = turning_record
        turning_point = {
            "ply": first["ply"],
            "move_no": first["move_no"],
            "label": _san_label(first["move_no"], first["mover"], first["played_annot"]),
            "severity": first["severity"],
        }

    facts: dict[str, Any] = {
        "schema": 1,
        "game": {
            "white": headers.get("White", ""),
            "black": headers.get("Black", ""),
            "human_color": resolved_human,
            "result": result,
            "result_for_human": outcome,
            "terminal_type": terminal_type,
            "termination_raw": (headers.get("Termination") or "").strip(),
            "termination": termination,
            "plies": len(moves),
            "full_moves": (len(moves) + 1) // 2,
            "date": headers.get("Date", ""),
            "opening_line": _opening_line(moves, positions),
            "engine_version_header": headers.get("EngineVersion", ""),
            "label": headers.get("GameLabel", ""),
        },
        "analysis": {
            "engine": engine_name,
            "network": network.name,
            "syzygy_tables": syzygy_label,
            "threads": int(config["threads"]),
            "hash_mb": int(config["hash_mb"]),
            "multipv": int(config["multipv"]),
            "quality": quality,
            "mode": "fixed-depth",
            "screen_depth": int(screen_depth),
            "refine_depth": int(refine_depth),
            "screened_positions": screened,
            "refined_positions": len(refined_set),
            "refined_position_numbers": sorted(idx + 1 for idx in refined_set),
            "elapsed_s": round(time.time() - started, 1),
        },
        "thresholds": dict(THRESHOLDS),
        "metrics": {
            "human_moves": human_moves,
            "best_matches": best_matches,
            "best_match_pct": best_match_pct,
            "key_count": len(key_records),
            "key_error_counts": key_counts,
            "all_error_counts": all_counts,
            "turning_point": turning_point,
        },
        "key_moments": key_facts,
        "opponent_chances": opponent_facts,
        "highlights": {
            "best_matches": best_matches,
            "human_moves": human_moves,
            "best_match_pct": best_match_pct,
            "examples": [
                {
                    "ply": record["ply"],
                    "move_no": record["move_no"],
                    "label": label,
                }
                for record, label in zip(examples, example_labels)
            ],
        },
    }
    narratives, markdown = build_bilingual(facts)
    report = {
        "ok": True,
        **facts,
        "narratives": narratives,
        "markdown": markdown,
        "offline": True,
        "schema": 1,
    }
    return report


def _write_text(path: str, text: str) -> None:
    target = Path(path)
    if target.parent and not target.parent.exists():
        target.parent.mkdir(parents=True, exist_ok=True)
    with target.open("w", encoding="utf-8", newline="\n") as handle:
        handle.write(text)


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Qinglan offline bilingual coach")
    parser.add_argument("--pgn-file", default=None, help="PGN file path, or '-' for stdin")
    parser.add_argument("--request-stdin", action="store_true", help="read a JSON request from stdin")
    parser.add_argument("--json", action="store_true", help="print the JSON report to stdout")
    parser.add_argument("--json-out", default=None, help="write the JSON report to this path")
    parser.add_argument("--zh-out", default=None, help="write the Chinese Markdown report")
    parser.add_argument("--en-out", default=None, help="write the English Markdown report")
    parser.add_argument("--lang", choices=["zh", "en", "both"], default="both", help="Markdown language on stdout")
    parser.add_argument("--human-color", default="auto", choices=["auto", "w", "b", "white", "black"])
    parser.add_argument("--quality", default="standard", choices=["fast", "standard"])
    parser.add_argument("--engine", default=None)
    parser.add_argument("--network", default=None)
    parser.add_argument("--syzygy", default=None)
    parser.add_argument("--threads", type=int, default=None)
    parser.add_argument("--hash", type=int, default=None)
    parser.add_argument("--multipv", type=int, default=None)
    parser.add_argument("--screen-depth", type=int, default=None, help="fixed depth for screening (default 14)")
    parser.add_argument("--refine-depth", type=int, default=None, help="fixed depth for key positions (default 18)")
    parser.add_argument("--max-plies", type=int, default=300)
    parser.add_argument("--quiet", action="store_true")
    return parser


def main(argv: list[str] | None = None) -> int:
    for stream in (sys.stdin, sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8")
        except Exception:
            pass
    parser = _build_parser()
    args = parser.parse_args(argv)
    request_stdin = bool(args.request_stdin)
    req: dict[str, Any] = {}
    json_mode = bool(args.json or request_stdin)
    try:
        if request_stdin:
            raw = sys.stdin.read()
            try:
                req = json.loads(raw)
            except Exception as exc:
                raise CoachError(f"Invalid coach request JSON: {exc}") from exc
            if not isinstance(req, dict) or not isinstance(req.get("pgn"), str):
                raise CoachError("The coach request must contain a PGN string.")
            pgn_text = req["pgn"]
            human_color = req.get("humanColor", args.human_color)
            quality = req.get("quality") or args.quality
        else:
            if args.pgn_file in (None, "-"):
                pgn_text = sys.stdin.read()
            else:
                path = Path(args.pgn_file)
                if not path.is_file():
                    raise CoachError(f"PGN file not found: {path}")
                pgn_text = path.read_text(encoding="utf-8-sig")
            human_color = args.human_color
            quality = args.quality

        report = analyze_pgn(
            pgn_text,
            human_color=human_color,
            quality=quality,
            engine_path=args.engine,
            network_path=args.network,
            syzygy_path=args.syzygy,
            threads=args.threads,
            hash_mb=args.hash,
            multipv=args.multipv,
            screen_depth=args.screen_depth,
            refine_depth=args.refine_depth,
            max_plies=args.max_plies,
        )
        if args.json_out:
            _write_text(args.json_out, json.dumps(report, ensure_ascii=False, indent=2) + "\n")
        if args.zh_out:
            _write_text(args.zh_out, report["markdown"]["zh"])
        if args.en_out:
            _write_text(args.en_out, report["markdown"]["en"])
        if json_mode:
            sys.stdout.write(json.dumps(report, ensure_ascii=False))
            sys.stdout.write("\n")
        else:
            if args.lang == "both":
                sys.stdout.write(report["markdown"]["zh"])
                sys.stdout.write("\n")
                sys.stdout.write(report["markdown"]["en"])
            else:
                sys.stdout.write(report["markdown"][args.lang])
        return 0
    except CoachError as exc:
        if json_mode:
            sys.stdout.write(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False) + "\n")
        else:
            print(f"[coach] {exc}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        return 130
    except Exception as exc:  # defensive: the GUI should always get JSON
        if json_mode:
            sys.stdout.write(
                json.dumps({"ok": False, "error": f"Unexpected coach error: {exc}"}, ensure_ascii=False)
                + "\n"
            )
        else:
            print(f"[coach] unexpected error: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())

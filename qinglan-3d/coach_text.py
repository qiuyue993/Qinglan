#!/usr/bin/env python3
"""Offline Chinese/English copy for the Qinglan coach report.

This module turns the factual report produced by ``coach.py`` into readable
Chinese and English narratives plus Markdown.  It has no network or model
dependency: every sentence is assembled from local templates and numbers that
come from the engine analysis.
"""
from __future__ import annotations

from typing import Any


SEVERITY = {
    "inaccuracy": {"zh": "不精确", "en": "Inaccuracy"},
    "mistake": {"zh": "错误", "en": "Mistake"},
    "blunder": {"zh": "严重失误", "en": "Blunder"},
}

PHASE = {
    "opening": {"zh": "开局", "en": "Opening"},
    "middlegame": {"zh": "中局", "en": "Middlegame"},
    "endgame": {"zh": "残局", "en": "Endgame"},
}

TAG = {
    "opening": {"zh": "开局", "en": "Opening"},
    "middlegame": {"zh": "中局", "en": "Middlegame"},
    "endgame": {"zh": "残局", "en": "Endgame"},
    "allowed_mate": {"zh": "被强制将杀", "en": "Forced mate allowed"},
    "missed_mate": {"zh": "错失杀棋", "en": "Missed mate"},
}

TEXTS = {
    "zh": {
        "title": "教练复盘",
        "eyebrow": "青岚教练 · 离线分析",
        "overview": "对局概览",
        "key_mistakes": "关键失误",
        "key_intro": "按评估损失筛选，按回合顺序排列；关键节点已经加长思考复核。",
        "key_intro_none": "这盘没有发现达到「不精确」阈值（60 cp）的关键失误。",
        "opponent_title": "对手给过的机会",
        "opponent_intro": "对手的失误也是你的机会；下面按对手的评估损失列出最关键的两处。",
        "well_done": "做得不错的地方",
        "practice": "练习建议",
        "tags": "标签",
        "side_white": "白方",
        "side_black": "黑方",
        "result": "对局结果",
        "your_side": "你执",
        "length": "回合",
        "first_choice": "与引擎首选一致",
        "key_nodes": "关键节点",
        "opening": "开局",
        "first_choice_label": "引擎首选",
        "opponent_reply": "对手最佳回应",
        "engine_line": "引擎首选线",
        "mate_line": "对手杀棋线",
        "opponent_first_choice": "引擎更推荐",
        "your_reply": "你的最佳回应",
        "your_line": "你的最佳后续",
        "loss": "损失",
        "turning_point": "转折点",
        "length_value": "{moves} 回合 · {plies} 手",
        "first_choice_value": "{matched} / {total}（{pct}%）",
        "key_nodes_value": "{total} 个（{counts}）",
        "key_nodes_none": "0 个",
    },
    "en": {
        "title": "Qinglan Coach Review",
        "eyebrow": "QINGLAN COACH · OFFLINE ANALYSIS",
        "overview": "Game overview",
        "key_mistakes": "Key mistakes",
        "key_intro": "Selected by evaluation loss and listed in move order; key positions were re-checked with a longer search.",
        "key_intro_none": "No key mistakes reached the 60 cp inaccuracy threshold in this game.",
        "opponent_title": "Chances your opponent gave you",
        "opponent_intro": "Your opponent made mistakes too; these were the two most important chances in this game.",
        "well_done": "What went well",
        "practice": "Practice plan",
        "tags": "Tags",
        "side_white": "White",
        "side_black": "Black",
        "result": "Result",
        "your_side": "Your side",
        "length": "Length",
        "first_choice": "Matched engine's first choice",
        "key_nodes": "Key moments",
        "opening": "Opening",
        "first_choice_label": "Engine's first choice",
        "opponent_reply": "Opponent's best reply",
        "engine_line": "Engine's main line",
        "mate_line": "Forced-mate line",
        "opponent_first_choice": "Engine preferred",
        "your_reply": "Your best reply",
        "your_line": "Your best continuation",
        "loss": "Loss",
        "turning_point": "Turning point",
        "length_value": "{moves} full moves · {plies} plies",
        "first_choice_value": "{matched} of {total} ({pct}%)",
        "key_nodes_value": "{total} ({counts})",
        "key_nodes_none": "0",
    },
}


def _side(color: str, lang: str) -> str:
    return TEXTS[lang]["side_white"] if color == "w" else TEXTS[lang]["side_black"]


def _result_display(result: str) -> str:
    return (result or "*").replace("-", "–")


def _san_label(move_no: int, mover: str, san: str) -> str:
    return f"{move_no}.{san}" if mover == "w" else f"{move_no}...{san}"


def _moment_label(item: dict[str, Any]) -> str:
    return _san_label(item["move_no"], item["mover"], item["played_annot"])


def _moment_heading(item: dict[str, Any], lang: str) -> str:
    side = _side(item["mover"], lang)
    label = _moment_label(item)
    if lang == "zh":
        return f"第 {item['move_no']} 回合 · {side} {label}"
    return f"Move {item['move_no']} · {side} {label}"


def _reply_desc(item: dict[str, Any], lang: str) -> str:
    capture = bool(item.get("after_best_is_capture"))
    check = bool(item.get("after_best_is_check"))
    if lang == "zh":
        if capture and check:
            return "（吃子并将军）"
        if capture:
            return "（吃子）"
        if check:
            return "（将军）"
        return ""
    if capture and check:
        return " (a capture with check)"
    if capture:
        return " (a capture)"
    if check:
        return " (a check)"
    return ""


def _plural_en(n: int, singular: str, plural: str | None = None) -> str:
    word = singular if n == 1 else (plural or singular + "s")
    return f"{n} {word}"


def _join_en(items: list[str]) -> str:
    if not items:
        return ""
    if len(items) == 1:
        return items[0]
    if len(items) == 2:
        return f"{items[0]} and {items[1]}"
    return ", ".join(items[:-1]) + " and " + items[-1]


def _join_zh(items: list[str]) -> str:
    if not items:
        return ""
    if len(items) == 1:
        return items[0]
    if len(items) == 2:
        return f"{items[0]} 和 {items[1]}"
    return "、".join(items[:-1]) + " 和 " + items[-1]


def _counts(counts: dict[str, int], lang: str) -> str:
    if lang == "zh":
        parts: list[str] = []
        for key, word in (("blunder", "次严重失误"), ("mistake", "次错误"), ("inaccuracy", "次不精确")):
            if counts.get(key):
                parts.append(f"{counts[key]} {word}")
        return "、".join(parts)
    parts = []
    for key, singular, plural in (
        ("blunder", "blunder", "blunders"),
        ("mistake", "mistake", "mistakes"),
        ("inaccuracy", "inaccuracy", "inaccuracies"),
    ):
        if counts.get(key):
            parts.append(_plural_en(int(counts[key]), singular, plural))
    return _join_en(parts)


def _lead(facts: dict[str, Any], lang: str) -> str:
    game = facts["game"]
    side = _side(game["human_color"], lang)
    moves = int(game["full_moves"])
    result = _result_display(game["result"])
    outcome = game["result_for_human"]
    terminal = game["terminal_type"]
    termination = game["termination"][lang]
    if lang == "zh":
        side = "白" if game["human_color"] == "w" else "黑"
        if outcome == "loss" and terminal == "checkmate":
            return f"你执{side}，共 {moves} 回合，结果 {result}：你的王被将死。"
        if outcome == "win" and terminal == "checkmate":
            return f"你执{side}，共 {moves} 回合，结果 {result}：对手的王被将死。"
        if outcome == "draw":
            return f"你执{side}，共 {moves} 回合，结果 {result}（{termination}）。"
        if outcome == "unfinished":
            return f"你执{side}，目前下了 {moves} 回合，对局尚未结束。"
        return f"你执{side}，共 {moves} 回合，结果 {result}（{termination}）。"

    if outcome == "loss" and terminal == "checkmate":
        return f"You played {side} and lost after {moves} full moves: your king was checkmated."
    if outcome == "win" and terminal == "checkmate":
        return f"You played {side} and won after {moves} full moves: your opponent's king was checkmated."
    if outcome == "draw":
        if termination == "Draw":
            return f"You played {side}. The game lasted {moves} full moves and ended in a draw."
        return f"You played {side}. The game lasted {moves} full moves and ended in a draw ({termination})."
    if outcome == "unfinished":
        return f"You played {side}. The game is not finished yet ({moves} full moves played so far)."
    return f"You played {side}. The game lasted {moves} full moves and ended {result} ({termination})."


def _verdict(facts: dict[str, Any], lang: str) -> str:
    metrics = facts["metrics"]
    counts = metrics["key_error_counts"]
    total = sum(int(v) for v in counts.values())
    turning = metrics.get("turning_point")
    if total == 0:
        if lang == "zh":
            return "这盘下得很稳：没有发现达到「不精确」阈值（60 cp）的关键失误。"
        return "A steady game: no key mistake reached the 60 cp inaccuracy threshold."
    counts_text = _counts(counts, lang)
    if lang == "zh":
        text = f"本局筛出 {total} 个关键节点：{counts_text}。"
        if turning:
            text += f"转折点是第 {turning['move_no']} 回合的 {turning['label']}。"
        return text
    text = f"We found {total} key moments: {counts_text}."
    if turning:
        text += f" The turning point was {turning['label']} on move {turning['move_no']}."
    return text


def _overview(facts: dict[str, Any], lang: str) -> dict[str, Any]:
    t = TEXTS[lang]
    game = facts["game"]
    metrics = facts["metrics"]
    counts = metrics["key_error_counts"]
    key_total = sum(int(v) for v in counts.values())
    term = game["termination"][lang]
    if game["result"] in ("", "*"):
        result_value = term
    else:
        result_value = f"{_result_display(game['result'])} · {term}"
    items = [
        {"label": t["result"], "value": result_value},
        {"label": t["your_side"], "value": _side(game["human_color"], lang)},
        {"label": t["length"], "value": t["length_value"].format(moves=game["full_moves"], plies=game["plies"])},
        {
            "label": t["first_choice"],
            "value": t["first_choice_value"].format(
                matched=metrics["best_matches"],
                total=metrics["human_moves"],
                pct=metrics["best_match_pct"],
            ),
        },
        {
            "label": t["key_nodes"],
            "value": (
                t["key_nodes_none"]
                if key_total == 0
                else t["key_nodes_value"].format(total=key_total, counts=_counts(counts, lang))
            ),
        },
        {"label": t["opening"], "value": game.get("opening_line") or "—"},
    ]
    return {"title": t["overview"], "items": items}


def _human_paragraphs(item: dict[str, Any], lang: str) -> list[str]:
    mover = item["mover"]
    move_no = int(item["move_no"])
    best_label = _san_label(move_no, mover, item["best_san"])
    played_label = _san_label(move_no, mover, item["played_annot"])
    before = item["eval_before"]["text"]
    after = item["eval_after"]["text"]
    loss_cp = int(item["loss_cp"])
    before_cp = int(item["before_human_cp"])
    allowed = bool(item.get("allowed_mate"))
    missed = bool(item.get("missed_mate"))
    if lang == "zh":
        if allowed:
            mate = abs(int(item["eval_after"].get("mate") or 0))
            first = (
                f"青岚更推荐 {best_label}，而你走了 {played_label}。"
                f"你的评估从 {before} 直接掉进对手的强制将杀（M{mate}）。"
            )
            if before_cp <= -500:
                first += "当时你已经明显劣势；这一步之后，杀棋已经不可避免。"
        elif missed:
            first = (
                f"青岚更推荐 {best_label}，而你走了 {played_label}。"
                f"你本来有强制将杀（{before}），但这一步之后杀棋消失了。"
            )
        else:
            first = (
                f"青岚更推荐 {best_label}，而你走了 {played_label}。"
                f"按复核后的评估，你的局面从 {before} 变成 {after}，"
                f"这一步损失约 {loss_cp} cp（约 {loss_cp / 100:.2f} 个兵）。"
            )
            if before_cp <= -500:
                first += "当时你已经明显劣势，这一步让局面进一步恶化。"
        if item.get("after_best_san"):
            reply_no = (int(item["ply"]) + 2) // 2
            reply_mover = "b" if mover == "w" else "w"
            reply_label = _san_label(reply_no, reply_mover, item["after_best_san"])
            second = f"对手的最佳回应是 {reply_label}{_reply_desc(item, 'zh')}。"
        else:
            second = "对局在这一步之后结束。"
        return [first, second]

    if allowed:
        mate = abs(int(item["eval_after"].get("mate") or 0))
        first = (
            f"Qinglan preferred {best_label}, while you played {played_label}. "
            f"Your evaluation fell from {before} into a forced mate for your opponent (M{mate})."
        )
        if before_cp <= -500:
            first += " You were already clearly worse; after this move the mate was unavoidable."
    elif missed:
        first = (
            f"Qinglan preferred {best_label}, while you played {played_label}. "
            f"You had a forced mate ({before}), but it disappeared after this move."
        )
    else:
        first = (
            f"Qinglan preferred {best_label}, while you played {played_label}. "
            f"After re-checking, your evaluation went from {before} to {after}: "
            f"a loss of about {loss_cp} cp (roughly {loss_cp / 100:.2f} pawns)."
        )
        if before_cp <= -500:
            first += " You were already clearly worse; this move made things worse."
    if item.get("after_best_san"):
        reply_no = (int(item["ply"]) + 2) // 2
        reply_mover = "b" if mover == "w" else "w"
        reply_label = _san_label(reply_no, reply_mover, item["after_best_san"])
        second = f"Your opponent's best reply is {reply_label}{_reply_desc(item, 'en')}."
    else:
        second = "The game ended after this move."
    return [first, second]


def _human_moment_item(item: dict[str, Any], lang: str) -> dict[str, Any]:
    t = TEXTS[lang]
    mover = item["mover"]
    move_no = int(item["move_no"])
    best_label = _san_label(move_no, mover, item["best_san"])
    reply_label = None
    if item.get("after_best_san"):
        reply_no = (int(item["ply"]) + 2) // 2
        reply_mover = "b" if mover == "w" else "w"
        reply_label = _san_label(reply_no, reply_mover, item["after_best_san"])
    facts: list[dict[str, Any]] = [
        {"label": t["first_choice_label"], "value": best_label, "code": True},
    ]
    if reply_label:
        facts.append(
            {
                "label": t["opponent_reply"],
                "value": reply_label + _reply_desc(item, lang),
                "code": False,
            }
        )
    if item.get("allowed_mate"):
        line_moves = item.get("after_pv_san") or []
        line = " ".join(line_moves)
        if line and line_moves[-1].endswith("#"):
            facts.append({"label": t["mate_line"], "value": line, "code": True})
    else:
        line = " ".join(item.get("best_pv_san") or [])
        if line:
            facts.append({"label": t["engine_line"], "value": line, "code": True})
    tags = [TAG[tg][lang] for tg in item.get("tags", []) if tg in TAG]
    return {
        "move_label": _moment_heading(item, lang),
        "badge": SEVERITY[item["severity"]][lang],
        "badge_kind": item["severity"],
        "paragraphs": _human_paragraphs(item, lang),
        "facts": facts,
        "tags": tags,
    }


def _opponent_paragraphs(item: dict[str, Any], lang: str) -> list[str]:
    mover = item["mover"]
    move_no = int(item["move_no"])
    best_label = _san_label(move_no, mover, item["best_san"])
    played_label = _san_label(move_no, mover, item["played_annot"])
    before = item["eval_before"]["text"]
    after = item["eval_after"]["text"]
    loss_cp = int(item["loss_cp"])
    allowed = bool(item.get("allowed_mate"))
    missed = bool(item.get("missed_mate"))
    if lang == "zh":
        if allowed:
            mate = abs(int(item["eval_after"].get("mate") or 0))
            first = (
                f"对手走了 {played_label}，而引擎更推荐 {best_label}。"
                f"你的评估从 {before} 来到强制将杀（M{mate}）。"
            )
        elif missed:
            mate = abs(int(item["eval_before"].get("mate") or 0))
            first = (
                f"对手走了 {played_label}，而引擎更推荐 {best_label}。"
                f"对手本来有强制将杀（M{mate}），但这一步放过了。"
            )
        else:
            first = (
                f"对手走了 {played_label}，而引擎更推荐 {best_label}。"
                f"你的评估从 {before} 回升到 {after}，对手损失约 {loss_cp} cp。"
            )
        after_label = None
        if item.get("after_best_san"):
            reply_no = (int(item["ply"]) + 2) // 2
            reply_mover = "b" if mover == "w" else "w"
            after_label = _san_label(reply_no, reply_mover, item["after_best_san"])
            second = f"你的最佳回应是 {after_label}{_reply_desc(item, 'zh')}。"
        else:
            second = "对局在这一步之后结束。"
        response = item.get("response")
        if response:
            response_label = _san_label(response["move_no"], response["mover"], response["annot"])
            if response.get("matched_best") or int(response.get("loss_cp") or 0) < 60:
                second += f"你随后走了 {response_label}，抓住了这次机会。"
            else:
                response_best = _san_label(response["move_no"], response["mover"], response["best_san"])
                second += f"但你随后走了 {response_label}，没有抓住机会（引擎更推荐 {response_best}）。"
        elif after_label:
            second += "这是对手的最后一手。"
        return [first, second]

    if allowed:
        mate = abs(int(item["eval_after"].get("mate") or 0))
        first = (
            f"Your opponent played {played_label}, while the engine preferred {best_label}. "
            f"Your evaluation jumped from {before} to a forced mate (M{mate})."
        )
    elif missed:
        mate = abs(int(item["eval_before"].get("mate") or 0))
        first = (
            f"Your opponent played {played_label}, while the engine preferred {best_label}. "
            f"Your opponent had a forced mate (M{mate}) but let it slip."
        )
    else:
        first = (
            f"Your opponent played {played_label}, while the engine preferred {best_label}. "
            f"Your evaluation rose from {before} to {after}: your opponent lost about {loss_cp} cp."
        )
    after_label = None
    if item.get("after_best_san"):
        reply_no = (int(item["ply"]) + 2) // 2
        reply_mover = "b" if mover == "w" else "w"
        after_label = _san_label(reply_no, reply_mover, item["after_best_san"])
        second = f"Your best reply is {after_label}{_reply_desc(item, 'en')}."
    else:
        second = "The game ended after this move."
    response = item.get("response")
    if response:
        response_label = _san_label(response["move_no"], response["mover"], response["annot"])
        if response.get("matched_best") or int(response.get("loss_cp") or 0) < 60:
            second += f" You followed up with {response_label} and took the chance."
        else:
            response_best = _san_label(response["move_no"], response["mover"], response["best_san"])
            second += (
                f" But you followed up with {response_label} and did not take it "
                f"(the engine preferred {response_best})."
            )
    elif after_label:
        second += " That was your opponent's last move."
    return [first, second]


def _opponent_moment_item(item: dict[str, Any], lang: str) -> dict[str, Any]:
    t = TEXTS[lang]
    mover = item["mover"]
    move_no = int(item["move_no"])
    best_label = _san_label(move_no, mover, item["best_san"])
    facts: list[dict[str, Any]] = [
        {"label": t["opponent_first_choice"], "value": best_label, "code": True},
    ]
    if item.get("after_best_san"):
        reply_no = (int(item["ply"]) + 2) // 2
        reply_mover = "b" if mover == "w" else "w"
        reply_label = _san_label(reply_no, reply_mover, item["after_best_san"])
        facts.append(
            {
                "label": t["your_reply"],
                "value": reply_label + _reply_desc(item, lang),
                "code": False,
            }
        )
    line = " ".join(item.get("after_pv_san") or [])
    if line:
        facts.append({"label": t["your_line"], "value": line, "code": True})
    tags = [TAG[tg][lang] for tg in item.get("tags", []) if tg in TAG]
    return {
        "move_label": _moment_heading(item, lang),
        "badge": SEVERITY[item["severity"]][lang],
        "badge_kind": item["severity"],
        "paragraphs": _opponent_paragraphs(item, lang),
        "facts": facts,
        "tags": tags,
    }


def _highlights_paragraphs(facts: dict[str, Any], lang: str) -> list[str]:
    highlights = facts["highlights"]
    matched = int(highlights["best_matches"])
    total = int(highlights["human_moves"])
    pct = int(highlights["best_match_pct"])
    examples = [item["label"] for item in highlights.get("examples", [])]
    if lang == "zh":
        if matched == 0:
            return [f"这盘你的 {total} 步里没有与青岚首选完全一致的着法，可以把它当作下次对照的基线。"]
        text = f"你有 {matched} 步命中了青岚首选（共 {total} 步，占 {pct}%）。"
        if examples:
            text += f"其中 {'、'.join(examples)} 是在局面尚未明显崩盘时走出的首选。"
        else:
            text += "这些命中都出现在局面已经明显劣势之后；下局可以重点看看开局阶段的首选着法。"
        return [text]
    if matched == 0:
        return [f"None of your {total} moves matched Qinglan's first choice exactly; keep that as a baseline for next time."]
    text = f"You matched Qinglan's first choice on {matched} of your {total} moves ({pct}%)."
    if examples:
        text += f" Among them, {_join_en(examples)} were first-choice moves while the position was still playable."
    else:
        text += " All of them came after the position was already clearly lost; next time, focus on the first-choice moves in the opening."
    return [text]


def _practice(facts: dict[str, Any], lang: str) -> list[str]:
    moments = facts["key_moments"]
    opening = [m for m in moments if m["phase"] == "opening"]
    endgame = [m for m in moments if m["phase"] == "endgame"]
    has_mate = any(m.get("allowed_mate") or m.get("missed_mate") for m in moments)
    has_check_reply = any(m.get("after_best_is_check") for m in moments)
    has_serious = any(m["severity"] in ("blunder", "mistake") for m in moments)
    tips: list[str] = []
    if lang == "zh":
        if opening:
            labels = "、".join(_moment_label(m) for m in opening[:2])
            tips.append(f"开局阶段先处理中心兵和出子，别在还没易位时让对手的战术落地；可以重下本局的 {labels}。")
        if has_mate or has_check_reply:
            tips.append("每走一步前，先扫一眼对手的将军、吃子和弃子，尤其是王周围已经打开的线路。")
        if has_serious and not has_mate:
            tips.append("在关键局面多停几秒：先找对手最强硬的回应（将军、吃子、威胁），再决定走法。")
        if endgame and len(tips) < 3:
            tips.append("残局节点可以配合 Syzygy 残局库核对理论结果，再回来看引擎推荐。")
        if not moments:
            tips.append("这盘没有达到阈值的失误；可以试着把每步的思考时间缩短一点，继续保持稳定。")
        tips.append("把上面列出的关键局面重新摆出来，先不看引擎自己走一遍，再对照引擎首选线和评估变化。")
        return tips[:4]

    if opening:
        labels = _join_en([_moment_label(m) for m in opening[:2]])
        tips.append(f"In the opening, sort out the centre and development before launching play; re-play {labels} from this game.")
    if has_mate or has_check_reply:
        tips.append("Before every move, scan for your opponent's checks, captures and sacrifices, especially on open lines near your king.")
    if has_serious and not has_mate:
        tips.append("Pause a little longer at critical moments: look for your opponent's most forcing reply (checks, captures, threats) before committing.")
    if endgame and len(tips) < 3:
        tips.append("At endgame positions, check the theoretical result with the Syzygy tablebases, then compare it with the engine's recommendation.")
    if not moments:
        tips.append("No mistakes reached the threshold in this game; you can try reducing your thinking time slightly and keep this consistency.")
    tips.append("Set up the key positions above and try them yourself before checking the engine's first choice and evaluation.")
    return tips[:4]


def _footnote(facts: dict[str, Any], lang: str) -> str:
    a = facts["analysis"]
    engine = a.get("engine") or "Qinglan"
    network = a.get("network")
    syzygy = a.get("syzygy_tables")
    screen_depth = int(a["screen_depth"])
    refine_depth = int(a["refine_depth"])
    multipv = int(a["multipv"])
    threads = int(a["threads"])
    hash_mb = int(a["hash_mb"])
    if lang == "zh":
        engine_desc = f"{engine}（NNUE: {network}）" if network else engine
        syz = "完整 3-4-5" if syzygy == "3-4-5" else ("随包子集" if syzygy else "未使用")
        thread_desc = "单线程" if threads == 1 else f"{threads} 线程"
        reproducible = "固定深度、单线程下结果可复现。" if threads == 1 else "多线程固定深度下可能会有极小波动。"
        return (
            f"分析配置：{engine_desc}，完全本地运行；筛查固定深度 {screen_depth}、MultiPV {multipv}；"
            f"关键节点复核固定深度 {refine_depth}；{thread_desc}、Hash {hash_mb} MB；残局库：{syz}。"
            f"{reproducible}评分均以你的视角显示：正数对你有利，负数对你不利。"
            "失误分档：不精确 60–149 cp、错误 150–299 cp、严重失误 ≥300 cp；强制将杀单独标记。"
            "本报告完全离线生成，只使用本地模板，没有联网或调用外部语言模型。"
        )
    engine_desc = f"{engine} (NNUE: {network})" if network else engine
    syz = "full 3-4-5" if syzygy == "3-4-5" else ("bundled subset" if syzygy else "not used")
    thread_desc = "single thread" if threads == 1 else f"{threads} threads"
    reproducible = (
        "Fixed-depth single-thread analysis is reproducible. "
        if threads == 1
        else "Multi-threaded fixed-depth analysis can still show tiny variations. "
    )
    return (
        f"Analysis setup: {engine_desc}, fully local; screening at fixed depth {screen_depth} (MultiPV {multipv}); "
        f"key positions re-checked at fixed depth {refine_depth}; {thread_desc}, Hash {hash_mb} MB; tablebases: {syz}. "
        f"{reproducible}"
        "All evaluations are from your point of view: positive is good for you, negative is bad. "
        "Bands: inaccuracy 60–149 cp, mistake 150–299 cp, blunder ≥300 cp; forced mates are flagged separately. "
        "This report was generated fully offline from local templates; nothing was sent over the network and no external language model was used."
    )


def build_narratives(facts: dict[str, Any]) -> dict[str, Any]:
    """Return structured Chinese and English narratives for one report."""
    narratives: dict[str, Any] = {}
    for lang in ("zh", "en"):
        t = TEXTS[lang]
        key_items = [_human_moment_item(item, lang) for item in facts["key_moments"]]
        opponent_items = [_opponent_moment_item(item, lang) for item in facts["opponent_chances"]]
        narratives[lang] = {
            "title": t["title"],
            "eyebrow": t["eyebrow"],
            "lead": _lead(facts, lang),
            "verdict": _verdict(facts, lang),
            "overview": _overview(facts, lang),
            "mistakes": {
                "title": t["key_mistakes"],
                "intro": t["key_intro"] if key_items else t["key_intro_none"],
                "items": key_items,
            },
            "opponent": (
                {
                    "title": t["opponent_title"],
                    "intro": t["opponent_intro"],
                    "items": opponent_items,
                }
                if opponent_items
                else None
            ),
            "highlights": {
                "title": t["well_done"],
                "paragraphs": _highlights_paragraphs(facts, lang),
            },
            "practice": {
                "title": t["practice"],
                "items": _practice(facts, lang),
            },
            "footnote": _footnote(facts, lang),
            "tags_label": t["tags"],
        }
    return narratives


def render_markdown(facts: dict[str, Any], narrative: dict[str, Any]) -> str:
    """Render one language of the report as Markdown."""
    lines: list[str] = []
    lines.append(f"# {narrative['title']}")
    lines.append("")
    lines.append(f"*{narrative['eyebrow']}*")
    lines.append("")
    lines.append(narrative["lead"])
    lines.append("")
    lines.append(narrative["verdict"])
    lines.append("")
    lines.append(f"## {narrative['overview']['title']}")
    for item in narrative["overview"]["items"]:
        lines.append(f"- **{item['label']}**: {item['value']}")
    lines.append("")
    lines.append(f"## {narrative['mistakes']['title']}")
    lines.append("")
    lines.append(narrative["mistakes"]["intro"])
    for item in narrative["mistakes"]["items"]:
        lines.append("")
        lines.append(f"### {item['move_label']} · {item['badge']}")
        lines.append("")
        for para in item["paragraphs"]:
            lines.append(para)
            lines.append("")
        for row in item["facts"]:
            value = f"`{row['value']}`" if row.get("code") else row["value"]
            lines.append(f"- **{row['label']}**: {value}")
        if item.get("tags"):
            lines.append(f"- **{narrative['tags_label']}**: {' · '.join(item['tags'])}")
        lines.append("")
    opponent = narrative.get("opponent")
    if opponent:
        lines.append(f"## {opponent['title']}")
        lines.append("")
        lines.append(opponent["intro"])
        for item in opponent["items"]:
            lines.append("")
            lines.append(f"### {item['move_label']} · {item['badge']}")
            lines.append("")
            for para in item["paragraphs"]:
                lines.append(para)
                lines.append("")
            for row in item["facts"]:
                value = f"`{row['value']}`" if row.get("code") else row["value"]
                lines.append(f"- **{row['label']}**: {value}")
            if item.get("tags"):
                lines.append(f"- **{narrative['tags_label']}**: {' · '.join(item['tags'])}")
            lines.append("")
    lines.append(f"## {narrative['highlights']['title']}")
    lines.append("")
    for para in narrative["highlights"]["paragraphs"]:
        lines.append(para)
        lines.append("")
    lines.append(f"## {narrative['practice']['title']}")
    lines.append("")
    for item in narrative["practice"]["items"]:
        lines.append(f"- {item}")
    lines.append("")
    lines.append("---")
    lines.append("")
    lines.append(narrative["footnote"])
    lines.append("")
    return "\n".join(lines)


def build_bilingual(facts: dict[str, Any]) -> tuple[dict[str, Any], dict[str, str]]:
    narratives = build_narratives(facts)
    markdown = {
        lang: render_markdown(facts, narratives[lang])
        for lang in ("zh", "en")
    }
    return narratives, markdown

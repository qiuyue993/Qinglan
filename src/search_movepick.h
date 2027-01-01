#pragma once
// Qinglan chess engine - staged move picker for the modern search rewrite.
//
// Adapted from Stockfish 13's movepick.cpp/movepick.h to Qinglan's
// Position/Move/MoveList API.
//
// A MovePicker is constructed for one node and then polled with next() until it
// returns Move::none(). Every move in the picker's scope is returned exactly
// once. The picker owns fixed-size storage only; next() performs no allocation,
// no move generation and no SEE evaluation. Captures, evasions and QSearch /
// ProbCut tactical moves are scored once in the constructor. Main-search quiet
// moves are scored when the quiet stage is actually reached, after captures and
// refutations have been searched, so the history tables contain the updates
// from those subtrees (SF13's QUIET_INIT behaviour).
//
// Histories are plain int16_t tables owned by the caller (a nullptr table, or a
// nullptr continuation-history entry, reads as zero):
//   mainHistory    [2][64][64]   ((color * 64 + from) * 64 + to)
//   captureHistory [13][64][7]   ((piece * 64 + to) * 7 + capturedType)
//   contHist[n]    [13][64]      (piece * 64 + to)
//   lowPlyHistory  [4][64][64]   ((ply * 64 + from) * 64 + to)
//
// Ordering (all "legal" and "present" checks are done against the legal move
// list returned by Position::generateMoves):
//
//  Main, not in check:
//    TT move -> good captures/promotions (any promotion, or SEE at least the
//    soft threshold) -> killers[0], killers[1], counterMove (quiet, legal, not
//    the TT move, no duplicates) -> quiet moves -> bad captures (failed the
//    soft SEE test). skipQuiets only suppresses the quiet stage; refutations
//    and bad captures are still returned. TT/killer/counter moves are matched
//    by from/to/promo and the canonical generated move (with its capture, EP,
//    castling and double-push flags) is what gets returned.
//  Main or QSearch, in check:
//    TT move -> every other legal move by descending score
//    (captures/promotions: capture order score; quiet evasions: quiet evasion
//    score with the large negative offset). skipQuiets has no effect.
//  QSearch, not in check:
//    TT move (only if it is a legal tactical move) -> remaining legal tactical
//    moves by descending capture order score. Quiet moves are never returned.
//  ProbCut:
//    legal tactical moves with pos.see(m) >= probCutThreshold, descending by
//    capture order score; the TT move is first if it is present and passes the
//    SEE test. No quiet moves. ProbCut ignores the check state; like SF13 it
//    is meant to be called only when not in check.
//
// Ties inside a score bucket keep the legal-generation order (deterministic and
// closest to SF13's first-maximum selection).

#include "position.h"
#include "gives_check.h"

#include <algorithm>
#include <cstdint>

namespace ql {

struct MovePickerHistories {
    const int16_t* mainHistory;     // [2][64][64], flattened: (color * 64 + from) * 64 + to
    const int16_t* captureHistory;  // [13][64][7], flattened: ((piece * 64 + to) * 7 + capturedType); capturedType 0..5, 6 = NO_PIECE_TYPE
    const int16_t* contHist[6];     // each [13][64], flattened: piece * 64 + to; entries may be nullptr for indices 2 and 4
    const int16_t* lowPlyHistory;   // [4][64][64], flattened: (ply * 64 + from) * 64 + to; may be nullptr
};

enum class PickMode { Main, QSearch, QSearchChecks, ProbCut };

struct MovePickerConfig {
    Move ttMove = Move::none();
    Move counterMove = Move::none();
    Move killers[2] = { Move::none(), Move::none() };
    int depth = 0;                 // Main: remaining depth (>0). QSearch: <=0.
    int ply = 0;
    int probCutThreshold = 0;      // ProbCut mode: return tactical moves with pos.see(m) >= probCutThreshold
};

class MovePicker {
public:
    MovePicker(const Position& pos, const MovePickerHistories& hist,
               const MovePickerConfig& cfg, PickMode mode);
    Move next(bool skipQuiets = false);

private:
    // Stage tags. Lower tags are returned first. Only STAGE_QUIET can be
    // suppressed by next(true); evasions, refutations and bad captures are
    // never skipped.
    static constexpr uint8_t STAGE_TT = 0;
    static constexpr uint8_t STAGE_GOOD = 1;         // Main: good captures/promotions
    static constexpr uint8_t STAGE_EVASION = 1;      // Main/QSearch in check: all non-TT evasions
    static constexpr uint8_t STAGE_TACTICAL = 1;     // QSearch (not in check) / ProbCut
    static constexpr uint8_t STAGE_REFUTATION = 2;   // Main: killers + countermove
    static constexpr uint8_t STAGE_QUIET = 3;        // Main: quiet moves
    static constexpr uint8_t STAGE_BAD = 4;          // Main: SEE-losing captures

    // Soft SEE threshold for the good/bad capture split: a non-promotion
    // capture is good when SEE >= -69 * captureOrderScore / 1024. The score is
    // clamped so an extreme history value cannot make the threshold absurd.
    static constexpr int kSeeScale = 69;
    static constexpr int kSeeDiv = 1024;
    static constexpr int kCaptureScoreCap = 16384;

    // SF13's MG piece values converted to Qinglan centipawns (pawn = 100).
    // Used only for capture ordering, not for search/pruning thresholds.
    static constexpr int kCaptureMG[7] = { 61, 375, 397, 613, 1220, 0, 0 };

    struct Entry {
        Move move;
        int score;
        uint8_t order;   // index in the generated legal list (stable tie-break)
        uint8_t stage;
    };

    // A legal move is uniquely identified by from/to/promo; flags are implied by
    // the position. Comparing these three fields keeps TT/killer/counter moves
    // usable even when they were reconstructed from the TT without full flags.
    static bool sameMove(Move a, Move b) {
        return a.from() == b.from() && a.to() == b.to() && a.promo() == b.promo();
    }

    static int histValue(const int16_t* table, int index) {
        return table ? int(table[index]) : 0;
    }

    // Ordering score for captures, en passant and promotions:
    //   victimValue * 6 + captureHistory[movedPiece][to][capturedType]
    //   + (promotion ? 2 * PieceValueSEE[promo] : 0).
    // Promotions are ordered by this same score inside the good-capture stage.
    static int captureOrderScore(const Position& pos, const MovePickerHistories& hist, Move m) {
        const Piece moved = pos.board[m.from()];
        const Piece captured = pos.board[m.to()];
        // SF13 indexes capture history by type_of(piece_on(to)), which is
        // NO_PIECE_TYPE for en passant and quiet promotions.
        const int capturedType = (captured != NO_PIECE ? int(typeOf(captured)) : int(NO_PIECE_TYPE));
        const int victimValue = m.isEnPassant() ? kCaptureMG[PAWN]
                              : (captured != NO_PIECE ? kCaptureMG[typeOf(captured)] : 0);
        const int promotionBonus = m.promo() ? kCaptureMG[m.promo()] * 2 : 0;
        const int histIndex = (int(moved) * 64 + m.to()) * 7 + capturedType;
        return victimValue * 6 + histValue(hist.captureHistory, histIndex) + promotionBonus;
    }

    // Main-search quiet ordering score.
    static int mainQuietScore(const Position& pos, const MovePickerHistories& hist,
                              const MovePickerConfig& cfg, Move m) {
        const int us = int(pos.sideToMove);
        const int from = m.from();
        const int to = m.to();
        const int piece = int(pos.board[from]);
        int score = histValue(hist.mainHistory, (us * 64 + from) * 64 + to);
        score += 2 * histValue(hist.contHist[0], piece * 64 + to);
        score += histValue(hist.contHist[1], piece * 64 + to);
        score += histValue(hist.contHist[3], piece * 64 + to);
        score += histValue(hist.contHist[5], piece * 64 + to);
        if (hist.lowPlyHistory && cfg.ply >= 0 && cfg.ply < 4) {
            // The Main-search contract is depth > 0; guard negative values in
            // case a QSearch picker is ever built with PickMode::Main.
            const int depth = cfg.depth > 0 ? cfg.depth : 0;
            const int lowPlyWeight = std::min(4, depth / 3);
            score += lowPlyWeight * int(hist.lowPlyHistory[(cfg.ply * 64 + from) * 64 + to]);
        }
        return score;
    }

    // Evasion quiet ordering score: captures/promotions get captureOrderScore,
    // quiet evasions are pushed far below them by the -2^28 offset (SF13).
    static int evasionQuietScore(const Position& pos, const MovePickerHistories& hist, Move m) {
        const int us = int(pos.sideToMove);
        const int piece = int(pos.board[m.from()]);
        return histValue(hist.mainHistory, (us * 64 + m.from()) * 64 + m.to())
             + 2 * histValue(hist.contHist[0], piece * 64 + m.to())
             - (1 << 28);
    }

    void scoreQuiets();

    Entry entries_[MAX_MOVES];
    int count_ = 0;
    int index_ = 0;
    int quietBegin_ = -1;
    int quietEnd_ = -1;
    bool quietScored_ = false;
    const Position* pos_ = nullptr;
    MovePickerHistories hist_{};
    MovePickerConfig cfg_{};
};

inline MovePicker::MovePicker(const Position& pos, const MovePickerHistories& hist,
                              const MovePickerConfig& cfg, PickMode mode)
    : count_(0), index_(0) {
    pos_ = &pos;
    hist_ = hist;
    cfg_ = cfg;
    const bool inCheck = pos.inCheck();
    const bool probCut = mode == PickMode::ProbCut;
    const bool evasion = inCheck && !probCut;  // Main or QSearch while in check
    const bool qsearchNoCheck = mode == PickMode::QSearch && !inCheck;
    const bool qchecksNoCheck = mode == PickMode::QSearchChecks && !inCheck;
    const bool mainNoCheck = mode == PickMode::Main && !inCheck;

    // ProbCut and non-check QSearch only need tactical moves; the other paths
    // need the complete legal move list (all evasions, and the quiet moves used
    // for refutation verification and the quiet stage).
    MoveList list;
    pos.generateMoves(list, probCut || qsearchNoCheck);

    // Locate the TT move in the legal list. Matching by from/to/promo rather
    // than raw bits tolerates a TT move reconstructed with moveFromTT() (which
    // keeps no capture/EP/double-push flags): the canonical generated move is
    // always what gets returned.
    int ttIndex = -1;
    if (cfg.ttMove != Move::none()) {
        for (int i = 0; i < list.count; ++i) {
            if (sameMove(list.moves[i], cfg.ttMove)) {
                ttIndex = i;
                break;
            }
        }
    }

    Entry* const entries = entries_;
    int n = 0;

    for (int i = 0; i < list.count; ++i) {
        const Move m = list.moves[i];
        const uint8_t order = static_cast<uint8_t>(i);

        if (i == ttIndex) {
            // ProbCut only keeps the TT move when it passes the SEE test; if it
            // fails, it is excluded entirely (it is not a quiet-stage move).
            if (probCut && pos.see(m) < cfg.probCutThreshold)
                continue;
            // In QSearchChecks (not in check), only tactical or checking TT
            // moves are in scope.
            if (qchecksNoCheck && m.isQuiet() && !givesCheck(pos, m))
                continue;
            entries[n++] = Entry{ m, 0, order, STAGE_TT };
            continue;
        }

        if (probCut) {
            // SEE is evaluated exactly once for every legal tactical move.
            if (pos.see(m) >= cfg.probCutThreshold)
                entries[n++] = Entry{ m, captureOrderScore(pos, hist, m), order, STAGE_TACTICAL };
        } else if (qsearchNoCheck) {
            // The caller applies SEE pruning in qsearch, so no SEE is needed
            // here: just sort the legal tactical moves by capture order score.
            entries[n++] = Entry{ m, captureOrderScore(pos, hist, m), order, STAGE_TACTICAL };
        } else if (qchecksNoCheck) {
            // QSearch with checks at the first ply: tactical moves plus quiet
            // moves that give check (SF13's QCHECK stage).
            if (!m.isQuiet()) {
                entries[n++] = Entry{ m, captureOrderScore(pos, hist, m), order, STAGE_TACTICAL };
            } else if (givesCheck(pos, m)) {
                entries[n++] = Entry{ m, evasionQuietScore(pos, hist, m), order, STAGE_TACTICAL };
            }
        } else if (evasion) {
            const int score = m.isQuiet() ? evasionQuietScore(pos, hist, m)
                                          : captureOrderScore(pos, hist, m);
            entries[n++] = Entry{ m, score, order, STAGE_EVASION };
        } else {
            // Main search, not in check.
            if (m.isQuiet()) {
                // Defer quiet scoring until the quiet stage is reached; see
                // scoreQuiets(). Leaving score at zero keeps the initial sort
                // stable relative to generation order until then.
                entries[n++] = Entry{ m, 0, order, STAGE_QUIET };
            } else {
                const int score = captureOrderScore(pos, hist, m);
                bool good = m.isPromotion();  // every promotion is treated as good
                if (!good) {
                    // SEE is evaluated once for each non-promotion tactical move.
                    const int capped = std::min(kCaptureScoreCap, std::max(-kCaptureScoreCap, score));
                    const int seeThreshold = (-kSeeScale * capped) / kSeeDiv;
                    good = pos.see(m) >= seeThreshold;
                }
                entries[n++] = Entry{ m, score, order, good ? STAGE_GOOD : STAGE_BAD };
            }
        }
    }

    if (mainNoCheck) {
        // Tag legal quiet killers/countermove as refutations in priority order:
        // killers[0], killers[1], counterMove. Matching against quiet entries
        // proves legality and enforces "quiet only". The TT move is already
        // stage TT and cannot match; a duplicate refutation is already stage
        // REFUTATION after its first match and cannot match again.
        const Move refutations[3] = { cfg.killers[0], cfg.killers[1], cfg.counterMove };
        for (int r = 0; r < 3; ++r) {
            const Move refutation = refutations[r];
            if (refutation == Move::none())
                continue;
            for (int i = 0; i < n; ++i) {
                if (entries[i].stage != STAGE_QUIET || !sameMove(entries[i].move, refutation))
                    continue;
                entries[i].stage = STAGE_REFUTATION;
                entries[i].score = 2 - r;  // killers[0] > killers[1] > counterMove
                break;
            }
        }
    }

    std::sort(entries, entries + n, [](const Entry& a, const Entry& b) {
        if (a.stage != b.stage) return a.stage < b.stage;
        if (a.score != b.score) return a.score > b.score;
        return a.order < b.order;  // stable: keep generation order on ties
    });

    count_ = n;
    if (mainNoCheck) {
        for (int i = 0; i < count_; ++i) {
            if (entries_[i].stage != STAGE_QUIET) continue;
            if (quietBegin_ < 0) quietBegin_ = i;
            quietEnd_ = i + 1;
        }
    }
}

inline void MovePicker::scoreQuiets() {
    if (quietScored_ || quietBegin_ < 0) return;
    for (int i = quietBegin_; i < quietEnd_; ++i)
        entries_[i].score = mainQuietScore(*pos_, hist_, cfg_, entries_[i].move);
    std::sort(entries_ + quietBegin_, entries_ + quietEnd_, [](const Entry& a, const Entry& b) {
        if (a.score != b.score) return a.score > b.score;
        return a.order < b.order;
    });
    quietScored_ = true;
}

inline Move MovePicker::next(bool skipQuiets) {
    while (index_ < count_) {
        if (!quietScored_ && quietBegin_ >= 0 && index_ == quietBegin_) {
            if (skipQuiets) {
                // SF13 skips quiet generation entirely once move-count pruning
                // has kicked in before the quiet stage.
                index_ = quietEnd_;
                continue;
            }
            scoreQuiets();
        }
        // skipQuiets is evaluated per call so the caller can switch it on
        // partway through the list (move-count pruning). Skipping is permanent
        // for the remaining quiet entries, while later bad captures are still
        // returned by the same call, mirroring SF13's stage machine.
        if (skipQuiets && entries_[index_].stage == STAGE_QUIET) {
            ++index_;
            continue;
        }
        return entries_[index_++].move;
    }
    return Move::none();
}

} // namespace ql

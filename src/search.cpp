// Qinglan chess engine - search v3
//
// A structural rewrite of the search core following the Stockfish 13 search
// skeleton (alpha-beta steps, staged move picker, history heuristics, LMR,
// singular extension, ProbCut, IIR, root management), adapted to Qinglan's
// Position, NNUE evaluation, transposition table, Syzygy probing and UCI layer.
//
// Qinglan's evaluation is expressed in centipawns with a pawn = 100, while
// Stockfish 13's search constants are in internal units with a pawn = 208.
// Constants that live in evaluation units are converted with evalUnits();
// history-table constants (history ranges, thresholds on history scores,
// move-count/depth constants, ply constants) are kept at their SF13 values.
#include "search.h"
#include "search_movepick.h"
#include "gives_check.h"
#include "evaluate.h"
#include "syzygy.h"
#include "io.h"
#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <cstring>
#include <exception>
#include <iostream>
#include <limits>
#include <memory>
#include <sstream>
#include <vector>

namespace ql {

namespace {

// ---------------------------------------------------------------------------
// Constants and unit conversion
// ---------------------------------------------------------------------------

constexpr int SF_PAWN_EG = 208;

int64_t nowMs() {
    using namespace std::chrono;
    return duration_cast<milliseconds>(steady_clock::now().time_since_epoch()).count();
}

// Convert a value expressed in SF13's internal evaluation units (pawn = 208)
// to Qinglan's centipawn scale (pawn = 100).
constexpr int evalUnits(int sfUnits) { return sfUnits * 100 / SF_PAWN_EG; }
// Convert centipawns back to SF13 internal units (used for history bonuses that
// SF13 derives from static evaluations).
constexpr int toSfUnits(int cp) { return cp * SF_PAWN_EG / 100; }

constexpr int Tempo = 13;               // ~28 SF units in cp (null-move eval fallback)
constexpr int SF_TEMPO = 28;
constexpr int DEPTH_NONE = -126;        // TT sentinel for static-eval-only entries

constexpr int VALUE_KNOWN_WIN = 4808;   // SF13's VALUE_KNOWN_WIN (10000) in cp
constexpr int VALUE_TB_WIN_IN_MAX_PLY = VALUE_TB_WIN - MAX_PLY;
constexpr int VALUE_TB_LOSS_IN_MAX_PLY = -VALUE_TB_WIN_IN_MAX_PLY;

constexpr uint64_t TtHitAverageWindow = 4096;
constexpr uint64_t TtHitAverageResolution = 1024;
constexpr uint64_t TtHitLow = 432ULL * TtHitAverageResolution * TtHitAverageWindow / 1024;
constexpr uint64_t TtHitHigh = 537ULL * TtHitAverageResolution * TtHitAverageWindow / 1024;

constexpr int CounterMovePruneThreshold = 0;
constexpr int MAX_LPH = 4;

// SF13's EG piece values converted to Qinglan centipawns. Used for qsearch
// futility and LMR capture thresholds (not for SEE, which keeps its own table).
constexpr int PieceValueEG[7] = { 100, 411, 440, 663, 1289, 0, 0 };
// SF13's MG piece values in raw SF units, used for the last-capture material test.
constexpr int PieceValueMGSF[7] = { 126, 781, 825, 1276, 2538, 0, 0 };

int Reductions[MAX_MOVES];
void setReductionThreads(int threads);

inline int statBonus(int d) {
    return d > 14 ? 66 : 6 * d * d + 231 * d - 206;
}

inline int futilityMargin(int d, bool improving) {
    return evalUnits(234 * (d - (improving ? 1 : 0)));
}

inline int reduction(bool improving, int d, int mn) {
    const int r = Reductions[d] * Reductions[mn];
    return (r + 503) / 1024 + ((!improving && r > 915) ? 1 : 0);
}

inline int futilityMoveCount(bool improving, int depth) {
    return (3 + depth * depth) / (2 - (improving ? 1 : 0));
}

// ---------------------------------------------------------------------------
// History update helpers
// ---------------------------------------------------------------------------

template <int D>
inline void histUpdate(int16_t& entry, int bonus) {
    int v = int(entry) + bonus - int(entry) * std::abs(bonus) / D;
    entry = int16_t(v);
}

inline size_t contBlockIndex(bool inCheck, bool capture, int piece, int to) {
    return ((size_t(inCheck ? 1 : 0) * 2 + size_t(capture ? 1 : 0)) * WorkerHistory::PIECE_DIM
            + size_t(piece)) * 64 + size_t(to);
}

inline int16_t* contBlock(WorkerHistory& h, bool inCheck, bool capture, int piece, int to) {
    return h.continuationHistory.data() + contBlockIndex(inCheck, capture, piece, to) * WorkerHistory::CONT_BLOCK;
}

inline const int16_t* contBlock(const WorkerHistory& h, bool inCheck, bool capture, int piece, int to) {
    return h.continuationHistory.data() + contBlockIndex(inCheck, capture, piece, to) * WorkerHistory::CONT_BLOCK;
}

inline int16_t* sentinelBlock(WorkerHistory& h) {
    return contBlock(h, false, false, int(NO_PIECE), 0);
}

inline const int16_t* sentinelBlock(const WorkerHistory& h) {
    return contBlock(h, false, false, int(NO_PIECE), 0);
}

struct Stack {
    Move currentMove = Move::none();
    Move excludedMove = Move::none();
    Move killers[2] = { Move::none(), Move::none() };
    // SF13 zero-fills the sentinel frames (ss-7..ss-1), so their staticEval is
    // 0, not VALUE_NONE. Real nodes overwrite this before it is read.
    int staticEval = 0;
    int statScore = 0;
    int moveCount = 0;
    int ply = 0;
    bool inCheck = false;
    bool ttPv = false;
    bool ttHit = false;
    Move* pv = nullptr;
    int16_t* continuationHistory = nullptr;
};

struct RootMove {
    Move move;
    int score = -VALUE_INFINITE;
    int previousScore = -VALUE_INFINITE;
    int selDepth = 0;
    std::vector<Move> pv;
};

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

std::vector<Move> sanitizePv(const Position& root, const std::vector<Move>& in) {
    Position p = root;
    std::vector<Move> out;
    for (Move candidate : in) {
        Move actual;
        if (!p.findLegalMove(candidate, actual)) break;
        out.push_back(actual);
        p.makeMove(actual);
    }
    return out;
}

// SF13 indexes capture history by type_of(piece_on(to)). For en passant and
// quiet promotions the destination square is empty, hence NO_PIECE_TYPE.
inline int captureHistoryType(const Position& p, Move m) {
    const Piece pc = p.board[m.to()];
    return pc == NO_PIECE ? int(NO_PIECE_TYPE) : int(typeOf(pc));
}

// The piece actually captured by the move (SF13's captured_piece()): PAWN for
// en passant, NO_PIECE_TYPE for quiet moves/promotions.
inline int capturedPieceType(const Position& p, Move m) {
    if (m.isEnPassant()) return int(PAWN);
    const Piece pc = p.board[m.to()];
    return pc == NO_PIECE ? int(NO_PIECE_TYPE) : int(typeOf(pc));
}

inline int capturedValueEG(const Position& p, Move m) {
    if (m.isEnPassant()) return PieceValueEG[int(PAWN)];
    const Piece pc = p.board[m.to()];
    return pc == NO_PIECE ? 0 : PieceValueEG[int(typeOf(pc))];
}

inline bool isAdvancedPawnPush(const Position& p, Move m) {
    return typeOf(p.board[m.from()]) == PAWN
        && relativeRank(p.sideToMove, Square(m.to())) > 4;
}

int totalNonPawnSf(const Position& p) {
    int v = 0;
    for (int c = 0; c < 2; ++c)
        for (int pt = KNIGHT; pt <= QUEEN; ++pt)
            v += bb::popcount(p.byColor[c] & p.byType[pt]) * PieceValueMGSF[pt];
    return v;
}

// SF13's see_ge() shortcut for non-normal moves: EP, promotions and castling
// are treated as having SEE 0.
inline bool seeGe(const Position& p, Move m, int thresholdCp) {
    if (m.isPromotion() || m.isEnPassant() || m.isCastle()) return 0 >= thresholdCp;
    return p.see(m) >= thresholdCp;
}

// SEE for a move made by `mover` rather than by p.sideToMove. Used for SF13's
// reverse-move test in LMR: after a quiet move, p.sideToMove is the opponent,
// while the reverse move belongs to the side that just moved.
inline bool seeGeAs(const Position& p, Move m, Color mover, int thresholdCp) {
    if (m.isPromotion() || m.isEnPassant() || m.isCastle()) return 0 >= thresholdCp;
    return p.seeWithColor(m, mover) >= thresholdCp;
}

// SF13's is_discovered_check_on_king(~us, move): the moving piece currently
// blocks a friendly slider's line to the enemy king.
inline bool isDiscoveredCheckBlocker(const Position& p, Move m, Color us) {
    const Square from = Square(m.from());
    const Square enemyKing = p.kingSq[~us];
    const Bitboard fromBB = bb::squareBB(from);
    const Bitboard occ = p.occupied ^ fromBB;
    // The moving piece itself must be removed from the slider sets as well:
    // it cannot discover a check by itself.
    const Bitboard diagonals = p.byColor[us] & (p.byType[BISHOP] | p.byType[QUEEN]) & ~fromBB;
    const Bitboard lines = p.byColor[us] & (p.byType[ROOK] | p.byType[QUEEN]) & ~fromBB;
    return ((bb::bishopAttacks(enemyKing, occ) & diagonals) != 0)
        || ((bb::rookAttacks(enemyKing, occ) & lines) != 0);
}

inline uint64_t excludedMoveKey(uint64_t key, Move m) {
    uint64_t x = uint64_t(m.raw) + 0x9E3779B97F4A7C15ULL;
    x = (x ^ (x >> 30)) * 0xBF58476D1CE4E5B9ULL;
    x = (x ^ (x >> 27)) * 0x94D049BB133111EBULL;
    x ^= x >> 31;
    return key ^ x;
}

inline bool isDrawNode(Position& p) {
    if (p.halfmoveClock >= 4 && p.isRepetition()) return true;
    if (p.halfmoveClock >= 100) {
        if (!p.inCheck() || p.hasLegalMove()) return true;
    }
    return false;
}

inline void updatePVBuffer(Move* pv, Move move, Move* childPv) {
    for (*pv++ = move; childPv && *childPv != Move::none(); )
        *pv++ = *childPv++;
    *pv = Move::none();
}

// ---------------------------------------------------------------------------
// History updates (SF13 update_all_stats / update_quiet_stats / continuation)
// ---------------------------------------------------------------------------

void updateContinuationHistories(WorkerHistory& h, Stack* ss, Piece pc, int to, int bonus) {
    for (int i : { 1, 2, 4, 6 }) {
        if (ss->inCheck && i > 2) break;
        if ((ss - i)->currentMove) {
            int16_t* block = (ss - i)->continuationHistory;
            histUpdate<29952>(block[int(pc) * 64 + to], bonus);
        }
    }
}

void updateQuietStats(WorkerHistory& h, const Position& p, Stack* ss, Move move, int bonus, int depth) {
    if (ss->killers[0] != move) {
        ss->killers[1] = ss->killers[0];
        ss->killers[0] = move;
    }
    const Color us = p.sideToMove;
    const Piece pc = p.board[move.from()];
    histUpdate<13365>(h.mainHistory[int(us)][move.from()][move.to()], bonus);
    updateContinuationHistories(h, ss, pc, move.to(), bonus);

    if (typeOf(pc) != PAWN)
        histUpdate<13365>(h.mainHistory[int(us)][move.to()][move.from()], -bonus);

    if ((ss - 1)->currentMove) {
        const int prevSq = (ss - 1)->currentMove.to();
        const Piece prevPc = p.board[prevSq];
        h.counterMoves[int(prevPc)][prevSq] = move;
    }

    if (depth > 11 && ss->ply < MAX_LPH)
        histUpdate<10692>(h.lowPlyHistory[ss->ply][move.from()][move.to()], statBonus(depth - 7));
}

void updateAllStats(WorkerHistory& h, const Position& p, Stack* ss, Move bestMove, int bestValue,
                    int beta, int prevSq, Move* quiets, int quietCount,
                    Move* captures, int captureCount, int depth) {
    const Color us = p.sideToMove;
    const Piece movedPiece = p.board[bestMove.from()];
    const int bonus1 = statBonus(depth + 1);
    const int bonus2 = bestValue > beta + evalUnits(126) ? bonus1
                                                          : std::min(bonus1, statBonus(depth));
    const bool priorCapture = p.history.back().captured != NO_PIECE;

    if (bestMove.isQuiet()) {
        updateQuietStats(h, p, ss, bestMove, bonus2, depth);
        for (int i = 0; i < quietCount; ++i) {
            const Move m = quiets[i];
            const Piece pc = p.board[m.from()];
            histUpdate<13365>(h.mainHistory[int(us)][m.from()][m.to()], -bonus2);
            updateContinuationHistories(h, ss, pc, m.to(), -bonus2);
        }
    } else {
        histUpdate<10692>(h.captureHistory[int(movedPiece)][bestMove.to()][captureHistoryType(p, bestMove)], bonus1);
    }

    if ((ss - 1)->currentMove && prevSq != SQ_NONE && !priorCapture &&
        (((ss - 1)->moveCount == 1 + ((ss - 1)->ttHit ? 1 : 0)) ||
         ((ss - 1)->currentMove == (ss - 1)->killers[0]))) {
        updateContinuationHistories(h, ss - 1, p.board[prevSq], prevSq, -bonus1);
    }

    for (int i = 0; i < captureCount; ++i) {
        const Move m = captures[i];
        const Piece pc = p.board[m.from()];
        histUpdate<10692>(h.captureHistory[int(pc)][m.to()][captureHistoryType(p, m)], -bonus1);
    }
}

} // namespace

// ---------------------------------------------------------------------------
// Search worker
// ---------------------------------------------------------------------------
class SearchWorker {
public:
    SearchWorker(SearchManager& manager, int workerId);
    void iterativeDeepening();
    Move bestMove() const { return rootMoves.empty() ? Move::none() : rootMoves[0].move; }
    Move ponderMove() const {
        return (!rootMoves.empty() && rootMoves[0].pv.size() >= 2) ? rootMoves[0].pv[1] : Move::none();
    }
    int finalScoreValue() const { return finalScore; }
    int finalDepthValue() const { return finalDepth; }

private:
    SearchManager& mgr;
    int id;
    Position pos;
    WorkerHistory& hist_;
    std::vector<RootMove> rootMoves;

    uint64_t nodes = 0;
    Stack stack_[MAX_PLY + 16];
    int selDepth = 0;
    int finalDepth = 0;
    int finalScore = 0;

    int rootDepth_ = 0;
    int rootPvIdx_ = 0;
    int rootPvLast_ = 0;
    int bestMoveChanges_ = 0;
    int failedHighCnt_ = 0;
    uint64_t ttHitAverage = 0;
    int nmpMinPly_ = 0;
    Color nmpColor_ = WHITE;

    bool stopped() const { return mgr.stopFlag_.load(std::memory_order_relaxed); }

    bool tick() {
        ++nodes;
        if ((nodes & 1023ULL) == 0) {
            mgr.totalNodes_.fetch_add(1024, std::memory_order_relaxed);
            if (mgr.limits_.nodes > 0 && nodes >= mgr.limits_.nodes) {
                mgr.stopFlag_.store(true, std::memory_order_relaxed);
                return true;
            }
            if (id == 0 && !mgr.pondering_.load(std::memory_order_relaxed) &&
                mgr.hardTimeMs_ > 0 && mgr.elapsedMs() >= mgr.hardTimeMs_) {
                mgr.stopFlag_.store(true, std::memory_order_relaxed);
                return true;
            }
        }
        if (mgr.limits_.nodes > 0 && nodes >= mgr.limits_.nodes) {
            mgr.stopFlag_.store(true, std::memory_order_relaxed);
            return true;
        }
        return mgr.stopFlag_.load(std::memory_order_relaxed);
    }

    void flushNodes() {
        mgr.totalNodes_.fetch_add(nodes & 1023ULL, std::memory_order_relaxed);
    }

    Move completeTTMove(const Position& p, uint16_t raw) const {
        if (!raw) return Move::none();
        Move m = moveFromTT(raw);
        if (m.isCastle()) return m;
        const int from = m.from(), to = m.to();
        const Piece pc = p.board[from];
        if (pc == NO_PIECE) return Move::none();
        const PieceType pt = typeOf(pc);
        if (m.promo() && pt != PAWN) return Move::none();
        uint32_t fl = 0;
        if (pt == PAWN && p.epSquare == to) fl |= FLAG_EP | FLAG_CAPTURE;
        else if (p.board[to] != NO_PIECE) {
            if (colorOf(p.board[to]) == p.sideToMove) return Move::none();
            fl |= FLAG_CAPTURE;
        }
        if (pt == PAWN && std::abs(to - from) == 16) fl |= FLAG_DOUBLE;
        return Move(from, to, m.promo(), fl);
    }

    int findRootIndexInRange(Move m) const {
        for (int i = rootPvIdx_; i < rootPvLast_ && i < int(rootMoves.size()); ++i)
            if (rootMoves[i].move == m) return i;
        return -1;
    }

    void initRootMoves();
    void sanitizeRootPVs();
    void printInfo(int depth, int pvIndex, const RootMove& rm);

    template <bool PvNode>
    int search(Position& p, Stack* ss, int alpha, int beta, int depth, bool cutNode);
    template <bool PvNode>
    int qsearch(Position& p, Stack* ss, int alpha, int beta, int qdepth);
};

SearchWorker::SearchWorker(SearchManager& manager, int workerId)
    : mgr(manager), id(workerId), pos(manager.rootPos_),
      hist_(*manager.histories_[workerId]) {
    int16_t* sentinel = sentinelBlock(hist_);
    std::fill(sentinel, sentinel + WorkerHistory::CONT_BLOCK, int16_t(-1));
    for (Stack& s : stack_) s.continuationHistory = sentinel;
}

// ---------------------------------------------------------------------------
// Quiescence search (SF13-shaped)
// ---------------------------------------------------------------------------
template <bool PvNode>
int SearchWorker::qsearch(Position& p, Stack* ss, int alpha, int beta, int qdepth) {
    if (tick()) return 0;
    if (ss->ply >= MAX_PLY) return p.inCheck() ? VALUE_DRAW : evaluate(p);
    if (isDrawNode(p)) return VALUE_DRAW;
    if constexpr (PvNode) {
        if (selDepth < ss->ply + 1) selDepth = ss->ply + 1;
    }

    Move pv[MAX_PLY + 1];
    const int oldAlpha = alpha;
    if constexpr (PvNode) {
        (ss + 1)->pv = pv;
        ss->pv[0] = Move::none();
    }
    (ss + 1)->ply = ss->ply + 1;
    ss->inCheck = p.inCheck();
    (ss + 2)->killers[0] = Move::none();
    (ss + 2)->killers[1] = Move::none();

    // SF13: qsearch entries are tagged 0 (checks allowed, first ply) or -1
    // (captures only). We do not implement the recapture-only cutoff at
    // DEPTH_QS_RECAPTURES; capture chains are searched as long as they exist.
    const int ttDepth = (ss->inCheck || qdepth >= 0) ? 0 : -1;
    TTProbe pr = mgr.tt_.probe(p.key);
    const bool ttHit = pr.hit;
    const uint64_t tdata = ttHit ? pr.data : 0;
    int ttValue = VALUE_NONE, ttEval = VALUE_NONE, ttStoredDepth = -1;
    Bound ttBound = BOUND_NONE;
    Move ttMove = Move::none();
    bool pvHit = false;
    if (ttHit) {
        ttValue = TranspositionTable::scoreFromTT(TranspositionTable::getScore(tdata), ss->ply);
        ttEval = TranspositionTable::getEval(tdata);
        ttStoredDepth = TranspositionTable::getDepth(tdata);
        ttBound = TranspositionTable::getBound(tdata);
        ttMove = completeTTMove(p, TranspositionTable::getMove(tdata));
        pvHit = TranspositionTable::getPv(tdata);
        if (!PvNode && ttStoredDepth >= ttDepth && ttValue != VALUE_NONE &&
            (ttValue >= beta ? (ttBound & BOUND_LOWER) : (ttBound & BOUND_UPPER)))
            return ttValue;
    }

    int bestValue;
    if (ss->inCheck) {
        ss->staticEval = VALUE_NONE;
        bestValue = -VALUE_INFINITE;
    } else {
        if (ttHit) {
            bestValue = ttEval;
            if (bestValue == VALUE_NONE) bestValue = evaluate(p);
            ss->staticEval = bestValue;
            if (ttValue != VALUE_NONE &&
                (ttBound & ((ttValue > bestValue) ? BOUND_LOWER : BOUND_UPPER)))
                bestValue = ttValue;
        } else {
            // In a null-move subtree SF13 reuses the previous static eval with
            // the sign flipped and two tempi added.
            if (!(ss - 1)->currentMove) bestValue = -(ss - 1)->staticEval + 2 * Tempo;
            else bestValue = evaluate(p);
            ss->staticEval = bestValue;
        }
        if (bestValue >= beta) {
            if (!ttHit) {
                // SF13 stores stand-pat entries at DEPTH_NONE so they cache
                // the static eval without enabling qsearch cutoffs on their own.
                mgr.tt_.store(p.key, DEPTH_NONE, BOUND_LOWER,
                              TranspositionTable::scoreToTT(bestValue, ss->ply),
                              ss->staticEval, moveToTT(Move::none()), false);
            }
            return bestValue;
        }
        if (PvNode && bestValue > alpha) alpha = bestValue;
    }
    const int futilityBase = ss->inCheck ? -VALUE_INFINITE : bestValue + evalUnits(155);

    MovePickerHistories mh{};
    mh.mainHistory = &hist_.mainHistory[0][0][0];
    mh.captureHistory = &hist_.captureHistory[0][0][0];
    mh.lowPlyHistory = &hist_.lowPlyHistory[0][0][0];
    mh.contHist[0] = (ss - 1)->continuationHistory;
    mh.contHist[1] = (ss - 2)->continuationHistory;
    mh.contHist[2] = nullptr;
    mh.contHist[3] = (ss - 4)->continuationHistory;
    mh.contHist[4] = nullptr;
    mh.contHist[5] = (ss - 6)->continuationHistory;

    MovePickerConfig cfg;
    cfg.ttMove = ttMove;
    cfg.depth = qdepth;
    cfg.ply = ss->ply;
    const PickMode qmode = (qdepth >= 0) ? PickMode::QSearchChecks : PickMode::QSearch;
    MovePicker mp(p, mh, cfg, qmode);

    int moveCount = 0;
    Move bestMove = Move::none();
    Move move;
    while ((move = mp.next()) != Move::none()) {
        const bool givesCheck_ = givesCheck(p, move);
        const bool captureOrPromotion_ = !move.isQuiet();
        if (!ss->inCheck && !captureOrPromotion_ && !givesCheck_) continue;
        ++moveCount;

        if (bestValue > VALUE_TB_LOSS_IN_MAX_PLY && !givesCheck_ &&
            futilityBase > -VALUE_KNOWN_WIN && !isAdvancedPawnPush(p, move)) {
            if (moveCount > 2) continue;
            const int futilityValue = futilityBase + capturedValueEG(p, move);
            if (futilityValue <= alpha) {
                bestValue = std::max(bestValue, futilityValue);
                continue;
            }
            if (futilityBase <= alpha && !seeGe(p, move, 1)) {
                bestValue = std::max(bestValue, futilityBase);
                continue;
            }
        }

        if (bestValue > VALUE_TB_LOSS_IN_MAX_PLY && !seeGe(p, move, 0)) continue;

        const Piece movedPiece = p.board[move.from()];
        if (!captureOrPromotion_ && bestValue > VALUE_TB_LOSS_IN_MAX_PLY) {
            const int h0 = int(mh.contHist[0][int(movedPiece) * 64 + move.to()]);
            const int h1 = int(mh.contHist[1][int(movedPiece) * 64 + move.to()]);
            if (h0 < CounterMovePruneThreshold && h1 < CounterMovePruneThreshold) continue;
        }

        ss->currentMove = move;
        ss->continuationHistory = contBlock(hist_, ss->inCheck, captureOrPromotion_, int(movedPiece), move.to());
        p.makeMove(move);
        const int value = -qsearch<PvNode>(p, ss + 1, -beta, -alpha, qdepth - 1);
        p.unmakeMove(move);
        if (stopped()) return 0;

        if (value > bestValue) {
            bestValue = value;
            if (value > alpha) {
                bestMove = move;
                if constexpr (PvNode) updatePVBuffer(ss->pv, move, (ss + 1)->pv);
                if (PvNode && value < beta) alpha = value;
                else break;
            }
        }
    }

    if (ss->inCheck && bestValue == -VALUE_INFINITE) {
        if constexpr (PvNode) ss->pv[0] = Move::none();
        return -VALUE_MATE + ss->ply;
    }

    const Bound bound = bestValue >= beta ? BOUND_LOWER
                      : (PvNode && bestValue > oldAlpha ? BOUND_EXACT : BOUND_UPPER);
    mgr.tt_.store(p.key, ttDepth, bound, TranspositionTable::scoreToTT(bestValue, ss->ply),
                  ss->staticEval, moveToTT(bestMove), pvHit);
    return bestValue;
}

// ---------------------------------------------------------------------------
// Main search (alpha-beta with SF13's step order)
// ---------------------------------------------------------------------------
template <bool PvNode>
int SearchWorker::search(Position& p, Stack* ss, int alpha, int beta, int depth, bool cutNode) {
    if (tick()) return 0;
    if (ss->ply >= MAX_PLY) return p.inCheck() ? VALUE_DRAW : evaluate(p);
    if (depth <= 0) return qsearch<PvNode>(p, ss, alpha, beta, 0);
    if constexpr (PvNode) {
        if (selDepth < ss->ply + 1) selDepth = ss->ply + 1;
    }

    const bool rootNode = PvNode && ss->ply == 0;
    const int maxNextDepth = rootNode ? depth : depth + 1;

    if (!rootNode) {
        if (isDrawNode(p)) return VALUE_DRAW;
        alpha = std::max(alpha, -VALUE_MATE + ss->ply);
        beta = std::min(beta, VALUE_MATE - ss->ply - 1);
        if (alpha >= beta) return alpha;
    }

    ss->inCheck = p.inCheck();
    const bool inCheck = ss->inCheck;
    const Color us = p.sideToMove;
    const bool priorCapture = p.history.back().captured != NO_PIECE;
    (ss + 1)->ply = ss->ply + 1;
    (ss + 1)->ttPv = false;
    (ss + 1)->excludedMove = Move::none();
    (ss + 2)->killers[0] = Move::none();
    (ss + 2)->killers[1] = Move::none();
    if (!rootNode) (ss + 2)->statScore = 0;

    const Move excludedMove = ss->excludedMove;
    const uint64_t posKey = excludedMove ? excludedMoveKey(p.key, excludedMove) : p.key;

    // Step 4. Transposition table lookup
    TTProbe pr = mgr.tt_.probe(posKey);
    const bool ttHit = pr.hit;
    const uint64_t tdata = ttHit ? pr.data : 0;
    int ttScore = VALUE_NONE, ttEval = VALUE_NONE, ttDepth = -1;
    Bound ttBound = BOUND_NONE;
    Move ttMove = Move::none();
    bool ttPvHit = false;
    if (ttHit) {
        ttScore = TranspositionTable::scoreFromTT(TranspositionTable::getScore(tdata), ss->ply);
        ttEval = TranspositionTable::getEval(tdata);
        ttDepth = TranspositionTable::getDepth(tdata);
        ttBound = TranspositionTable::getBound(tdata);
        ttPvHit = TranspositionTable::getPv(tdata);
        ttMove = completeTTMove(p, TranspositionTable::getMove(tdata));
    }
    if (rootNode) {
        ttMove = (rootPvIdx_ < int(rootMoves.size()) && !rootMoves[rootPvIdx_].pv.empty())
               ? rootMoves[rootPvIdx_].pv[0] : Move::none();
    }
    ss->ttHit = ttHit;
    if (!excludedMove) ss->ttPv = PvNode || (ttHit && ttPvHit);
    const bool formerPv = ss->ttPv && !PvNode;

    // Update low-ply history for a previous move near the root.
    if (ss->ttPv && depth > 12 && ss->ply > 0 && ss->ply - 1 < MAX_LPH &&
        !priorCapture && (ss - 1)->currentMove) {
        const Move pm = (ss - 1)->currentMove;
        histUpdate<10692>(hist_.lowPlyHistory[ss->ply - 1][pm.from()][pm.to()], statBonus(depth - 5));
    }

    ttHitAverage = (TtHitAverageWindow - 1) * ttHitAverage / TtHitAverageWindow
                 + TtHitAverageResolution * (ttHit ? 1ULL : 0ULL);

    // Early TT cutoff at non-PV nodes
    if (!PvNode && ttHit && ttDepth >= depth && ttScore != VALUE_NONE &&
        (ttScore >= beta ? (ttBound & BOUND_LOWER) : (ttBound & BOUND_UPPER))) {
        if (ttMove) {
            if (ttScore >= beta) {
                if (ttMove.isQuiet())
                    updateQuietStats(hist_, p, ss, ttMove, statBonus(depth), depth);
                if ((ss - 1)->moveCount <= 2 && !priorCapture && (ss - 1)->currentMove) {
                    const int prevSq = (ss - 1)->currentMove.to();
                    updateContinuationHistories(hist_, ss - 1, p.board[prevSq], prevSq, -statBonus(depth + 1));
                }
            } else if (ttMove.isQuiet()) {
                const int penalty = -statBonus(depth);
                histUpdate<13365>(hist_.mainHistory[int(us)][ttMove.from()][ttMove.to()], penalty);
                updateContinuationHistories(hist_, ss, p.board[ttMove.from()], ttMove.to(), penalty);
            }
        }
        if (p.halfmoveClock < 90) return ttScore;
    }

    // Step 5. Open Syzygy WDL probe (exact, when available)
    if (!rootNode) {
        int tbValue;
        if (syzygyProbeWdl(p, tbValue)) return tbValue;
    }

    // Step 6. Static evaluation of the position
    int eval = VALUE_NONE;
    bool improving = false;
    if (!inCheck) {
        int rawEval;
        if (ttHit) {
            rawEval = ttEval;
            if (rawEval == VALUE_NONE) rawEval = evaluate(p);
            eval = rawEval;
            if (ttScore != VALUE_NONE &&
                (ttBound & ((ttScore > eval) ? BOUND_LOWER : BOUND_UPPER)))
                eval = ttScore;
        } else if (!rootNode && !(ss - 1)->currentMove) {
            rawEval = -(ss - 1)->staticEval + 2 * Tempo;
            eval = rawEval;
        } else {
            rawEval = evaluate(p);
            eval = rawEval;
        }
        ss->staticEval = rawEval;
        if (!ttHit) {
            // SF13 Step 6: cache the static evaluation even when there is no
            // searched result yet. VALUE_NONE/BOUND_NONE marks it as eval-only.
            mgr.tt_.store(posKey, DEPTH_NONE, BOUND_NONE, VALUE_NONE, rawEval,
                          moveToTT(Move::none()), false);
        }

        if ((ss - 1)->currentMove && !(ss - 1)->inCheck && !priorCapture &&
            (ss - 1)->staticEval != VALUE_NONE) {
            const int diff = toSfUnits((ss - 1)->staticEval + ss->staticEval) - 2 * SF_TEMPO;
            const int bonus = std::clamp(-depth * 4 * diff, -1000, 1000);
            const Move pm = (ss - 1)->currentMove;
            histUpdate<13365>(hist_.mainHistory[int(~us)][pm.from()][pm.to()], bonus);
        }

        improving = ((ss - 2)->staticEval == VALUE_NONE)
                  ? (ss->staticEval > (ss - 4)->staticEval || (ss - 4)->staticEval == VALUE_NONE)
                  : (ss->staticEval > (ss - 2)->staticEval);

        // Step 7. Reverse futility pruning (SF13 "futility pruning: child node")
        if (!PvNode && depth < 9 && eval - futilityMargin(depth, improving) >= beta &&
            eval < VALUE_KNOWN_WIN)
            return eval;

        // Step 8. Null move search with verification
        const bool prevWasNull = !(ss - 1)->currentMove;
        if (!PvNode && !prevWasNull && (ss - 1)->statScore < 22661 &&
            eval >= beta && eval >= ss->staticEval &&
            ss->staticEval >= beta - evalUnits(24 * depth + 34 * (improving ? 1 : 0))
                            + evalUnits(159) + (ss->ttPv ? evalUnits(162) : 0) &&
            !excludedMove && p.hasNonPawnMaterial(us) &&
            (ss->ply >= nmpMinPly_ || us != nmpColor_)) {
            const int R = (1062 + 68 * depth) / 256 + std::min((eval - beta) / 91, 3);
            ss->currentMove = Move::none(); // encodes a null move for the child
            ss->continuationHistory = sentinelBlock(hist_);
            p.makeNullMove();
            const int nullValue = -search<false>(p, ss + 1, -beta, -beta + 1, depth - R, !cutNode);
            p.unmakeNullMove();
            if (stopped()) return 0;
            if (nullValue >= beta) {
                int ret = nullValue;
                if (ret >= VALUE_TB_WIN_IN_MAX_PLY) ret = beta;
                if (nmpMinPly_ || (std::abs(beta) < VALUE_KNOWN_WIN && depth < 14))
                    return ret;
                nmpMinPly_ = ss->ply + 3 * (depth - R) / 4;
                nmpColor_ = us;
                const int v = search<false>(p, ss, beta - 1, beta, depth - R, false);
                nmpMinPly_ = 0;
                if (stopped()) return 0;
                if (v >= beta) return ret;
            }
        }

        // Step 9. ProbCut
        const int probCutBeta = beta + evalUnits(209) - evalUnits(44) * (improving ? 1 : 0);
        if (!PvNode && depth > 4 && std::abs(beta) < VALUE_TB_WIN_IN_MAX_PLY &&
            !(ttHit && ttDepth >= depth - 3 && ttScore != VALUE_NONE && ttScore < probCutBeta)) {
            if (ttHit && ttDepth >= depth - 3 && ttScore != VALUE_NONE && ttScore >= probCutBeta &&
                ttMove && !ttMove.isQuiet())
                return probCutBeta;

            MovePickerHistories pmh{};
            pmh.mainHistory = &hist_.mainHistory[0][0][0];
            pmh.captureHistory = &hist_.captureHistory[0][0][0];
            pmh.lowPlyHistory = &hist_.lowPlyHistory[0][0][0];
            pmh.contHist[0] = (ss - 1)->continuationHistory;
            pmh.contHist[1] = (ss - 2)->continuationHistory;
            pmh.contHist[3] = (ss - 4)->continuationHistory;
            pmh.contHist[5] = (ss - 6)->continuationHistory;
            MovePickerConfig pcfg;
            pcfg.ttMove = ttMove;
            pcfg.depth = depth;
            pcfg.ply = ss->ply;
            pcfg.probCutThreshold = probCutBeta - ss->staticEval;
            MovePicker pmp(p, pmh, pcfg, PickMode::ProbCut);
            const bool savedTtPv = ss->ttPv;
            ss->ttPv = false;
            int probCutCount = 0;
            Move move;
            while ((move = pmp.next()) != Move::none() && probCutCount < 2 + 2 * cutNode) {
                if (move == excludedMove) continue;
                ++probCutCount;
                ss->currentMove = move;
                ss->continuationHistory = contBlock(hist_, ss->inCheck, true, int(p.board[move.from()]), move.to());
                p.makeMove(move);
                int value = -qsearch<false>(p, ss + 1, -probCutBeta, -probCutBeta + 1, 0);
                if (value >= probCutBeta)
                    value = -search<false>(p, ss + 1, -probCutBeta, -probCutBeta + 1, depth - 4, !cutNode);
                p.unmakeMove(move);
                if (stopped()) {
                    ss->ttPv = savedTtPv;
                    return 0;
                }
                if (value >= probCutBeta) {
                    if (!(ttHit && ttDepth >= depth - 3 && ttScore != VALUE_NONE))
                        mgr.tt_.store(posKey, depth - 3, BOUND_LOWER,
                                      TranspositionTable::scoreToTT(value, ss->ply),
                                      ss->staticEval, moveToTT(move), savedTtPv);
                    ss->ttPv = savedTtPv;
                    return value;
                }
            }
            ss->ttPv = savedTtPv;
        }

        // Step 10. Internal iterative reduction
        if (PvNode && depth >= 6 && !ttMove) depth -= 2;
    } else {
        ss->staticEval = VALUE_NONE;
    }

    const int prevSq = (ss - 1)->currentMove ? (ss - 1)->currentMove.to() : SQ_NONE;
    const Piece prevPiece = (prevSq != SQ_NONE) ? p.board[prevSq] : NO_PIECE;
    const Move countermove = (prevSq != SQ_NONE) ? hist_.counterMoves[int(prevPiece)][prevSq] : Move::none();

    const int16_t* const contHist[6] = {
        (ss - 1)->continuationHistory,
        (ss - 2)->continuationHistory,
        nullptr,
        (ss - 4)->continuationHistory,
        nullptr,
        (ss - 6)->continuationHistory
    };

    MovePickerHistories mh{};
    mh.mainHistory = &hist_.mainHistory[0][0][0];
    mh.captureHistory = &hist_.captureHistory[0][0][0];
    mh.lowPlyHistory = &hist_.lowPlyHistory[0][0][0];
    for (int i = 0; i < 6; ++i) mh.contHist[i] = contHist[i];

    MovePickerConfig mcfg;
    mcfg.ttMove = ttMove;
    mcfg.counterMove = countermove;
    mcfg.killers[0] = ss->killers[0];
    mcfg.killers[1] = ss->killers[1];
    mcfg.depth = depth;
    mcfg.ply = ss->ply;
    MovePicker mp(p, mh, mcfg, PickMode::Main);

    int bestValue = -VALUE_INFINITE;
    Move bestMove = Move::none();
    int moveCount = 0;
    int quietCount = 0, captureCount = 0;
    Move quietsSearched[64];
    Move capturesSearched[32];
    bool moveCountPruning = false;
    bool singularQuietLMR = false;
    const bool ttCapture = ttMove && !ttMove.isQuiet();
    Move pv[MAX_PLY + 1];

    Move move;
    while ((move = mp.next(moveCountPruning)) != Move::none()) {
        if (move == excludedMove) continue;
        if (rootNode && findRootIndexInRange(move) < 0) continue;

        ++moveCount;
        ss->moveCount = moveCount;

        if constexpr (PvNode) (ss + 1)->pv = nullptr;

        int extension = 0;
        const Piece movedPiece = p.board[move.from()];
        const PieceType movedType = typeOf(movedPiece);
        const bool captureOrPromotion = !move.isQuiet();
        const int captureHistType = captureHistoryType(p, move);
        const int capturedPieceType_ = capturedPieceType(p, move);
        const int capturedValue = capturedValueEG(p, move);
        const bool givesCheck_ = givesCheck(p, move);

        // Step 12. Pruning at shallow depth
        int newDepth = depth - 1;
        if (!rootNode && p.hasNonPawnMaterial(us) && bestValue > VALUE_TB_LOSS_IN_MAX_PLY) {
            moveCountPruning = moveCount >= futilityMoveCount(improving, depth);
            const int lmrDepth = std::max(newDepth - reduction(improving, depth, moveCount), 0);

            if (captureOrPromotion || givesCheck_) {
                if (!givesCheck_ && lmrDepth < 1 &&
                    int(hist_.captureHistory[int(movedPiece)][move.to()][captureHistType]) < 0)
                    continue;
                if (!seeGe(p, move, -evalUnits(218 * depth))) continue;
            } else {
                if (lmrDepth < 4 + (((ss - 1)->statScore > 0 || (ss - 1)->moveCount == 1) ? 1 : 0) &&
                    int(contHist[0][int(movedPiece) * 64 + move.to()]) < CounterMovePruneThreshold &&
                    int(contHist[1][int(movedPiece) * 64 + move.to()]) < CounterMovePruneThreshold)
                    continue;

                if (lmrDepth < 7 && !inCheck &&
                    ss->staticEval + evalUnits(174 + 157 * lmrDepth) <= alpha &&
                    int(contHist[0][int(movedPiece) * 64 + move.to()])
                  + int(contHist[1][int(movedPiece) * 64 + move.to()])
                  + int(contHist[3][int(movedPiece) * 64 + move.to()])
                  + int(contHist[5][int(movedPiece) * 64 + move.to()]) / 3 < 26237)
                    continue;

                if (!seeGe(p, move, -evalUnits((30 - std::min(lmrDepth, 18)) * lmrDepth * lmrDepth)))
                    continue;
            }
        }

        // Step 13. Extensions
        if (depth >= 7 && move == ttMove && !rootNode && !excludedMove &&
            std::abs(ttScore) < VALUE_KNOWN_WIN && (ttBound & BOUND_LOWER) &&
            ttDepth >= depth - 3) {
            const int singularBeta = ttScore - evalUnits((((formerPv ? 1 : 0) + 4) * depth) / 2);
            const int singularDepth = (depth - 1 + 3 * (formerPv ? 1 : 0)) / 2;
            ss->excludedMove = move;
            int value = search<false>(p, ss, singularBeta - 1, singularBeta, singularDepth, cutNode);
            ss->excludedMove = Move::none();
            if (stopped()) return 0;
            if (value < singularBeta) {
                extension = 1;
                singularQuietLMR = !ttCapture;
            } else if (singularBeta >= beta) {
                return singularBeta;
            } else if (ttScore >= beta) {
                ss->excludedMove = move;
                value = search<false>(p, ss, beta - 1, beta, (depth + 3) / 2, cutNode);
                ss->excludedMove = Move::none();
                if (stopped()) return 0;
                if (value >= beta) return beta;
            }
        } else if (givesCheck_ && (isDiscoveredCheckBlocker(p, move, us) || seeGe(p, move, 0))) {
            extension = 1;
        } else if (capturedPieceType_ != int(NO_PIECE_TYPE) && capturedPieceType_ != int(PAWN) &&
                   totalNonPawnSf(p) <= 2 * PieceValueMGSF[int(ROOK)]) {
            extension = 1;
        }
        newDepth += extension;

        // Step 14. Make the move
        ss->currentMove = move;
        ss->continuationHistory = contBlock(hist_, ss->inCheck, captureOrPromotion, int(movedPiece), move.to());
        p.makeMove(move);

        // Step 15. Reduced-depth search (LMR)
        bool doFullDepthSearch;
        bool didLMR = false;
        const bool likelyFailLow = PvNode && ttMove && (ttBound & BOUND_UPPER) &&
                                   ttScore < alpha + evalUnits(200) + evalUnits(100) * depth &&
                                   ttDepth >= depth;
        if (depth >= 3 && moveCount > 1 + 2 * (rootNode ? 1 : 0) &&
            (!captureOrPromotion || moveCountPruning ||
             ss->staticEval + capturedValue <= alpha || cutNode ||
             (!PvNode && !formerPv &&
              int(hist_.captureHistory[int(movedPiece)][move.to()][capturedPieceType_]) < 4506) ||
             ttHitAverage < TtHitLow)) {
            int r = reduction(improving, depth, moveCount);
            if (ttHitAverage > TtHitHigh) --r;
            if (ss->ttPv && !likelyFailLow) r -= 2;
            if ((rootNode || !PvNode) && rootDepth_ > 10 && bestMoveChanges_ <= 2) ++r;
            if (moveCountPruning && !formerPv) ++r;
            if ((ss - 1)->moveCount > 13) --r;
            if (singularQuietLMR) --r;

            if (captureOrPromotion) {
                if (!givesCheck_ && ss->staticEval + capturedValue + evalUnits(210 * depth) <= alpha)
                    ++r;
            } else {
                if (ttCapture) ++r;
                r += rootNode ? failedHighCnt_ * failedHighCnt_ * moveCount / 512 : 0;
                if (cutNode) r += 2;
                else if (!move.isCastle() && !move.isPromotion() &&
                         !seeGeAs(p, Move(move.to(), move.from()), us, 0))
                    // SF13's escape-a-capture term: the piece moved away from
                    // a square the opponent could profitably attack; reduce
                    // less. Castling is excluded (its encoding breaks SEE).
                    r -= 2 + (ss->ttPv ? 1 : 0) - (movedType == PAWN ? 1 : 0);
                ss->statScore = int(hist_.mainHistory[int(us)][move.from()][move.to()])
                              + int(contHist[0][int(movedPiece) * 64 + move.to()])
                              + int(contHist[1][int(movedPiece) * 64 + move.to()])
                              + int(contHist[3][int(movedPiece) * 64 + move.to()])
                              - 5337;
                if (ss->statScore >= -89 && (ss - 1)->statScore < -116) --r;
                else if ((ss - 1)->statScore >= -112 && ss->statScore < -100) ++r;

                if (ss->inCheck)
                    r -= (int(hist_.mainHistory[int(us)][move.from()][move.to()])
                        + int(contHist[0][int(movedPiece) * 64 + move.to()]) - 4341) / 16384;
                else
                    r -= ss->statScore / 14382;
            }

            const int d = std::clamp(newDepth - r, 1, newDepth);
            int value = -search<false>(p, ss + 1, -alpha - 1, -alpha, d, true);
            if (stopped()) {
                p.unmakeMove(move);
                return 0;
            }
            doFullDepthSearch = value > alpha && d != newDepth;
            didLMR = true;

            if (doFullDepthSearch) {
                value = -search<false>(p, ss + 1, -alpha - 1, -alpha, newDepth, !cutNode);
                if (didLMR && !captureOrPromotion) {
                    const int bonus = value > alpha ? statBonus(newDepth) : -statBonus(newDepth);
                    updateContinuationHistories(hist_, ss, movedPiece, move.to(), bonus);
                }
            }
            if (stopped()) {
                p.unmakeMove(move);
                return 0;
            }

            if (PvNode && (moveCount == 1 || (value > alpha && (rootNode || value < beta)))) {
                (ss + 1)->pv = pv;
                (ss + 1)->pv[0] = Move::none();
                value = -search<true>(p, ss + 1, -beta, -alpha, std::min(maxNextDepth, newDepth), false);
            }
            p.unmakeMove(move);
            if (stopped()) return 0;

            // Step 18. New best move
            if (rootNode) {
                const int rootIdx = findRootIndexInRange(move);
                if (rootIdx >= 0) {
                    RootMove& rm = rootMoves[rootIdx];
                    if (moveCount == 1 || value > alpha) {
                        rm.score = value;
                        rm.selDepth = selDepth;
                        rm.pv.assign(1, move);
                        for (Move* m = (ss + 1)->pv; m && *m != Move::none(); ++m)
                            rm.pv.push_back(*m);
                        if (moveCount > 1) ++bestMoveChanges_;
                    } else {
                        rm.score = -VALUE_INFINITE;
                    }
                }
            }

            if (value > bestValue) {
                bestValue = value;
                if (value > alpha) {
                    bestMove = move;
                    if constexpr (PvNode) {
                        if (!rootNode) updatePVBuffer(ss->pv, move, (ss + 1)->pv);
                    }
                    if (PvNode && value < beta) alpha = value;
                    else {
                        ss->statScore = 0;
                        break;
                    }
                }
            }
            if (move != bestMove) {
                if (captureOrPromotion && captureCount < 32) capturesSearched[captureCount++] = move;
                else if (!captureOrPromotion && quietCount < 64) quietsSearched[quietCount++] = move;
            }
            continue;
        }

        // Step 16. Full-depth search when LMR is skipped
        int value;
        if (PvNode && moveCount == 1) {
            (ss + 1)->pv = pv;
            (ss + 1)->pv[0] = Move::none();
            value = -search<true>(p, ss + 1, -beta, -alpha, std::min(maxNextDepth, newDepth), false);
        } else {
            value = -search<false>(p, ss + 1, -alpha - 1, -alpha, newDepth, !cutNode);
            if (stopped()) {
                p.unmakeMove(move);
                return 0;
            }
            if (PvNode && value > alpha && (rootNode || value < beta)) {
                (ss + 1)->pv = pv;
                (ss + 1)->pv[0] = Move::none();
                value = -search<true>(p, ss + 1, -beta, -alpha, std::min(maxNextDepth, newDepth), false);
            }
        }
        p.unmakeMove(move);
        if (stopped()) return 0;

        if (rootNode) {
            const int rootIdx = findRootIndexInRange(move);
            if (rootIdx >= 0) {
                RootMove& rm = rootMoves[rootIdx];
                if (moveCount == 1 || value > alpha) {
                    rm.score = value;
                    rm.selDepth = selDepth;
                    rm.pv.assign(1, move);
                    for (Move* m = (ss + 1)->pv; m && *m != Move::none(); ++m)
                        rm.pv.push_back(*m);
                    if (moveCount > 1) ++bestMoveChanges_;
                } else {
                    rm.score = -VALUE_INFINITE;
                }
            }
        }

        if (value > bestValue) {
            bestValue = value;
            if (value > alpha) {
                bestMove = move;
                if constexpr (PvNode) {
                    if (!rootNode) updatePVBuffer(ss->pv, move, (ss + 1)->pv);
                }
                if (PvNode && value < beta) alpha = value;
                else {
                    ss->statScore = 0;
                    break;
                }
            }
        }
        if (move != bestMove) {
            if (captureOrPromotion && captureCount < 32) capturesSearched[captureCount++] = move;
            else if (!captureOrPromotion && quietCount < 64) quietsSearched[quietCount++] = move;
        }
    }

    // Step 19. Mate and stalemate
    if (!moveCount)
        bestValue = excludedMove ? alpha
                   : (inCheck ? -VALUE_MATE + ss->ply : VALUE_DRAW);
    else if (bestMove)
        updateAllStats(hist_, p, ss, bestMove, bestValue, beta, prevSq,
                       quietsSearched, quietCount, capturesSearched, captureCount, depth);
    else if ((depth >= 3 || PvNode) && !priorCapture && prevSq != SQ_NONE)
        updateContinuationHistories(hist_, ss - 1, prevPiece, prevSq, statBonus(depth));

    if (bestValue <= alpha)
        ss->ttPv = ss->ttPv || ((ss - 1)->ttPv && depth > 3);
    else if (depth > 3)
        ss->ttPv = ss->ttPv && (ss + 1)->ttPv;

    if (!excludedMove && !(rootNode && rootPvIdx_ > 0)) {
        const Bound bound = bestValue >= beta ? BOUND_LOWER
                          : (PvNode && bestMove ? BOUND_EXACT : BOUND_UPPER);
        mgr.tt_.store(posKey, depth, bound, TranspositionTable::scoreToTT(bestValue, ss->ply),
                      ss->staticEval, moveToTT(bestMove), ss->ttPv);
    }

    return bestValue;
}

// ---------------------------------------------------------------------------
// Root / iterative deepening helpers
// ---------------------------------------------------------------------------
void SearchWorker::initRootMoves() {
    rootMoves.clear();
    MoveList list;
    pos.generateMoves(list);
    for (Move m : list) {
        if (!mgr.limits_.searchMoves.empty()) {
            bool wanted = false;
            for (Move sm : mgr.limits_.searchMoves) {
                if (sm == m) { wanted = true; break; }
            }
            if (!wanted) continue;
        }
        RootMove rm;
        rm.move = m;
        rm.pv.push_back(m); // SF13 RootMove ctor initializes pv with the move
        rootMoves.push_back(rm);
    }
    if (!rootMoves.empty()) {
        Move tbMove;
        if (syzygyRootMove(pos, tbMove)) {
            int idx = -1;
            for (int i = 0; i < int(rootMoves.size()); ++i) {
                const Move m = rootMoves[i].move;
                if (m.from() == tbMove.from() && m.to() == tbMove.to() && m.promo() == tbMove.promo()) {
                    idx = i;
                    break;
                }
            }
            if (idx >= 0) {
                RootMove only = rootMoves[idx];
                rootMoves.clear();
                rootMoves.push_back(only);
            }
        }
    }
}

void SearchWorker::sanitizeRootPVs() {
    for (RootMove& rm : rootMoves) {
        if (rm.pv.empty()) {
            rm.pv.assign(1, rm.move);
            continue;
        }
        std::vector<Move> clean = sanitizePv(pos, rm.pv);
        if (clean.empty() || clean[0] != rm.move) clean.assign(1, rm.move);
        rm.pv.swap(clean);
    }
}

void SearchWorker::printInfo(int depth, int pvIndex, const RootMove& rm) {
    if (mgr.silent_.load(std::memory_order_relaxed) || id != 0) return;
    const int64_t time = std::max<int64_t>(1, mgr.elapsedMs());
    const uint64_t n = mgr.totalNodes_.load(std::memory_order_relaxed) + (nodes & 1023ULL);
    std::ostringstream out;
    out << "info depth " << depth << " seldepth " << std::max(1, rm.selDepth);
    if (mgr.multiPV_ > 1) out << " multipv " << (pvIndex + 1);
    out << " score ";
    const int sc = rm.score;
    if (sc >= VALUE_MATE_BOUND || sc <= -VALUE_MATE_BOUND)
        out << "mate " << mateInMoves(sc);
    else
        out << "cp " << sc;
    out << " nodes " << n << " nps " << (n * 1000 / uint64_t(time))
        << " hashfull " << mgr.hashfull() << " time " << time << " pv";
    for (Move m : rm.pv) out << ' ' << moveToUci(m);
    std::lock_guard<std::mutex> lock(ioMutex());
    std::cout << out.str() << "\n" << std::flush;
}

void SearchWorker::iterativeDeepening() {
    initRootMoves();
    finalDepth = 0;
    finalScore = 0;
    selDepth = 0;

    int16_t* sentinel = sentinelBlock(hist_);
    for (Stack& s : stack_) {
        s = Stack();
        s.continuationHistory = sentinel;
    }
    Stack* ss = stack_ + 8;
    ss->ply = 0;

    nmpMinPly_ = 0;
    nmpColor_ = WHITE;
    ttHitAverage = TtHitAverageWindow * TtHitAverageResolution / 2;

    // Age the low-ply history as SF13 does at the start of an ID search.
    std::memcpy(&hist_.lowPlyHistory[0][0][0], &hist_.lowPlyHistory[2][0][0],
                2 * 64 * 64 * sizeof(int16_t));
    std::memset(&hist_.lowPlyHistory[2][0][0], 0, 2 * 64 * 64 * sizeof(int16_t));

    if (rootMoves.empty()) {
        finalDepth = 0;
        finalScore = 0;
        return;
    }

    const bool main = (id == 0);
    const int multiPV = std::min(mgr.multiPV_, int(rootMoves.size()));
    int maxDepth = mgr.limits_.depth > 0 ? std::min(mgr.limits_.depth, MAX_PLY - 4) : MAX_PLY - 4;
    if (maxDepth < 1) maxDepth = 1;

    int alpha = -VALUE_INFINITE, beta = VALUE_INFINITE;
    int delta = 8;
    Move lastBestMove = Move::none();

    for (rootDepth_ = 1; rootDepth_ <= maxDepth; ++rootDepth_) {
        if (stopped()) break;

        for (RootMove& rm : rootMoves) rm.previousScore = rm.score;
        // For single-PV search, resetting the current scores makes a partially
        // completed iteration safe to sort (unsearched moves are -INF).
        if (multiPV == 1) {
            for (RootMove& rm : rootMoves) rm.score = -VALUE_INFINITE;
        }
        bestMoveChanges_ = 0;
        rootPvLast_ = int(rootMoves.size());

        for (rootPvIdx_ = 0; rootPvIdx_ < multiPV && !stopped(); ++rootPvIdx_) {
            selDepth = 0;
            if (rootDepth_ >= 4 && rootMoves[rootPvIdx_].previousScore > -VALUE_INFINITE / 2) {
                const int prev = rootMoves[rootPvIdx_].previousScore;
                delta = 8;
                alpha = std::max(-VALUE_INFINITE, prev - delta);
                beta = std::min(VALUE_INFINITE, prev + delta);
            } else {
                alpha = -VALUE_INFINITE;
                beta = VALUE_INFINITE;
            }
            failedHighCnt_ = 0;

            while (true) {
                const int s = search<true>(pos, ss, alpha, beta, rootDepth_, false);
                std::stable_sort(rootMoves.begin() + rootPvIdx_, rootMoves.begin() + rootPvLast_,
                                 [](const RootMove& a, const RootMove& b) {
                                     if (a.score != b.score) return a.score > b.score;
                                     return a.previousScore > b.previousScore;
                                 });
                if (stopped()) break;
                if (s <= alpha) {
                    beta = (alpha + beta) / 2;
                    alpha = std::max(s - delta, -VALUE_INFINITE);
                    failedHighCnt_ = 0;
                } else if (s >= beta) {
                    beta = std::min(s + delta, VALUE_INFINITE);
                    ++failedHighCnt_;
                } else {
                    break;
                }
                delta += delta / 4 + 2;
            }
            std::stable_sort(rootMoves.begin(), rootMoves.begin() + rootPvIdx_ + 1,
                             [](const RootMove& a, const RootMove& b) {
                                 if (a.score != b.score) return a.score > b.score;
                                 return a.previousScore > b.previousScore;
                             });
            if (stopped()) break;
        }
        if (stopped()) break;

        sanitizeRootPVs();
        lastBestMove = rootMoves[0].move;
        finalDepth = rootDepth_;
        finalScore = rootMoves[0].score;

        if (main) {
            mgr.lastBest_.store(rootMoves[0].move.raw, std::memory_order_relaxed);
            mgr.lastScore_.store(finalScore, std::memory_order_relaxed);
            mgr.lastDepth_.store(rootDepth_, std::memory_order_relaxed);
            const int lines = std::min(multiPV, int(rootMoves.size()));
            for (int i = 0; i < lines; ++i) printInfo(rootDepth_, i, rootMoves[i]);

            if (!mgr.pondering_.load(std::memory_order_relaxed) &&
                mgr.softTimeMs_ > 0 && mgr.elapsedMs() >= mgr.softTimeMs_)
                break;
            if (finalScore > VALUE_MATE_BOUND && mgr.limits_.depth == 0 &&
                !mgr.limits_.infinite && !mgr.limits_.ponder &&
                (mgr.softTimeMs_ > 0 || mgr.hardTimeMs_ > 0))
                break;
        }
    }
    flushNodes();
}

// ---------------------------------------------------------------------------
// SearchManager
// ---------------------------------------------------------------------------
SearchManager::SearchManager() {
    initSearchTables();
    unsigned hw = std::thread::hardware_concurrency();
    threads_ = std::max(1, std::min(4, int(hw ? hw : 1)));
    tt_.resize(hashMB_);
}

SearchManager::~SearchManager() {
    stop();
}

void SearchManager::setHash(int mb) {
    hashMB_ = std::max(1, std::min(4096, mb));
    tt_.resize(hashMB_);
}

void SearchManager::clearHash() {
    tt_.clear();
}

void SearchManager::clearWorkerHistories() {
    for (auto& hp : histories_) {
        if (!hp) continue;
        WorkerHistory& h = *hp;
        std::memset(h.mainHistory, 0, sizeof(h.mainHistory));
        std::memset(h.captureHistory, 0, sizeof(h.captureHistory));
        h.continuationHistory.fill(0);
        std::memset(h.lowPlyHistory, 0, sizeof(h.lowPlyHistory));
        std::memset(h.counterMoves, 0, sizeof(h.counterMoves));
        int16_t* sentinel = sentinelBlock(h);
        std::fill(sentinel, sentinel + WorkerHistory::CONT_BLOCK, int16_t(-1));
    }
}

int64_t SearchManager::elapsedMs() const {
    return nowMs() - startTimeMs_.load(std::memory_order_acquire);
}

void SearchManager::computeTimeLimits() {
    softTimeMs_ = 0;
    hardTimeMs_ = 0;
    if (limits_.infinite) return;

    if (limits_.movetime >= 0) {
        int64_t mt = limits_.movetime;
        int64_t over = std::min<int64_t>(moveOverhead_, mt / 4);
        int64_t safety = std::max<int64_t>(over, std::min<int64_t>(mt / 20, 100));
        softTimeMs_ = hardTimeMs_ = std::max<int64_t>(1, mt - safety);
        return;
    }

    int us = rootPos_.sideToMove;
    int64_t remain = limits_.time[us];
    if (remain <= 0) return;
    int64_t inc = std::max<int64_t>(0, limits_.inc[us]);
    int64_t over = std::min<int64_t>(moveOverhead_, remain / 8);
    remain -= over;
    if (remain < 1) remain = 1;

    if (limits_.movestogo == 1) {
        softTimeMs_ = std::max<int64_t>(1, remain * 85 / 100);
        hardTimeMs_ = std::max(softTimeMs_, remain * 92 / 100);
        return;
    }

    int mtg = limits_.movestogo > 0 ? std::min(limits_.movestogo, 40) : 34;
    double base = double(remain) / mtg + double(inc) * 0.5;
    double softD = std::min(base, double(remain) * 0.30);
    double hardD = std::min(base * 1.6 + double(inc) * 0.2, double(remain) * 0.40);
    double sustain = double(inc) * 0.70 + double(remain) / 20.0;
    hardD = std::min(hardD, sustain);
    if (remain < 200) {
        softD = double(remain) * 0.30;
        hardD = std::min(hardD, double(remain) * 0.45);
    }
    softTimeMs_ = std::max<int64_t>(1, int64_t(softD));
    hardTimeMs_ = std::max(softTimeMs_, int64_t(hardD));
}

void SearchManager::resetForSearch(const Position& pos, const SearchLimits& limits, bool silent) {
    rootPos_ = pos;
    limits_ = limits;
    silent_.store(silent, std::memory_order_relaxed);
    stopFlag_.store(false, std::memory_order_relaxed);
    pondering_.store(limits.ponder, std::memory_order_relaxed);
    totalNodes_.store(0, std::memory_order_relaxed);
    lastBest_.store(0, std::memory_order_relaxed);
    lastScore_.store(0, std::memory_order_relaxed);
    lastDepth_.store(0, std::memory_order_relaxed);
    tt_.newSearch();
    computeTimeLimits();
    startTimeMs_.store(nowMs(), std::memory_order_release);
}

void SearchManager::start(const Position& pos, const SearchLimits& limits, bool silent) {
    if (searching_.load(std::memory_order_acquire))
        stop();
    else
        wait();
    resetForSearch(pos, limits, silent);
    searching_.store(true, std::memory_order_release);
    searchThread_ = std::thread([this]() { runSearch(); });
}

void SearchManager::stop() {
    stopFlag_.store(true, std::memory_order_release);
    wait();
}

void SearchManager::wait() {
    if (searchThread_.joinable()) searchThread_.join();
}

void SearchManager::ponderhit() {
    if (!searching_.load(std::memory_order_acquire)) return;
    bool wasPondering = pondering_.exchange(false, std::memory_order_acq_rel);
    if (wasPondering)
        startTimeMs_.store(nowMs(), std::memory_order_release);
}

void SearchManager::runSearch() {
    std::vector<std::thread> helpers;
    std::unique_ptr<SearchWorker> mainWorker;
    try {
        int n = std::max(1, threads_);
        if (limits_.nodes > 0) n = 1;
        // SF13 initializes its reduction table with the active thread count.
        setReductionThreads(n);
        while (int(histories_.size()) < n)
            histories_.push_back(std::make_unique<WorkerHistory>());
        helpers.reserve(size_t(n - 1));
        for (int i = 1; i < n; ++i) {
            helpers.emplace_back([this, i]() {
                try {
                    auto w = std::make_unique<SearchWorker>(*this, i);
                    w->iterativeDeepening();
                } catch (...) {
                }
            });
        }
        mainWorker = std::make_unique<SearchWorker>(*this, 0);
        mainWorker->iterativeDeepening();
        stopFlag_.store(true, std::memory_order_release);
        for (auto& th : helpers) th.join();
        Move best = mainWorker->bestMove();
        Move ponder = mainWorker->ponderMove();
        lastBest_.store(best.raw, std::memory_order_relaxed);
        lastScore_.store(mainWorker->finalScoreValue(), std::memory_order_relaxed);
        lastDepth_.store(mainWorker->finalDepthValue(), std::memory_order_relaxed);
        if (!silent_.load(std::memory_order_relaxed)) {
            std::ostringstream out;
            if (!best) {
                out << "bestmove 0000\n";
            } else if (ponder) {
                out << "bestmove " << moveToUci(best) << " ponder " << moveToUci(ponder) << "\n";
            } else {
                out << "bestmove " << moveToUci(best) << "\n";
            }
            std::lock_guard<std::mutex> lock(ioMutex());
            std::cout << out.str() << std::flush;
        }
    } catch (const std::exception& e) {
        stopFlag_.store(true, std::memory_order_release);
        for (auto& th : helpers) if (th.joinable()) th.join();
        if (!silent_.load(std::memory_order_relaxed)) {
            std::lock_guard<std::mutex> lock(ioMutex());
            std::cout << "info string search error: " << e.what() << "\nbestmove 0000\n" << std::flush;
        }
    } catch (...) {
        stopFlag_.store(true, std::memory_order_release);
        for (auto& th : helpers) if (th.joinable()) th.join();
        if (!silent_.load(std::memory_order_relaxed)) {
            std::lock_guard<std::mutex> lock(ioMutex());
            std::cout << "info string search error\nbestmove 0000\n" << std::flush;
        }
    }
    searching_.store(false, std::memory_order_release);
}

void initSearchTables() {
    static bool initialized = false;
    if (initialized) return;
    initialized = true;
    setReductionThreads(1);
}

namespace {
void setReductionThreads(int threads) {
    const double base = 21.3 + 2.0 * std::log(double(std::max(1, threads)));
    for (int i = 1; i < MAX_MOVES; ++i)
        Reductions[i] = int(base * std::log(double(i) + 0.25 * std::log(double(i))));
    Reductions[0] = 0;
}
} // namespace

} // namespace ql

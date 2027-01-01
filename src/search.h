// Qinglan chess engine - search manager and UCI-facing options
#pragma once

#include "position.h"
#include "tt.h"
#include <array>
#include <atomic>
#include <thread>
#include <vector>
#include <chrono>
#include <cstdint>
#include <memory>

namespace ql {

struct SearchLimits {
    int64_t time[COLOR_NB] = { 0, 0 };
    int64_t inc[COLOR_NB] = { 0, 0 };
    int movestogo = 0;
    int depth = 0;          // 0 = no fixed depth limit
    uint64_t nodes = 0;     // 0 = no node limit
    int movetime = -1;      // milliseconds, -1 = unset
    bool infinite = false;
    bool ponder = false;
    std::vector<Move> searchMoves;
};

// Search statistics owned by SearchManager, one instance per worker id.
// They survive across moves inside a game; ucinewgame (and each bench
// position) clears them explicitly.
//
// v3 layout follows the SF13 design:
//   mainHistory[color][from][to]                 (butterfly history, range D=13365)
//   captureHistory[piece][to][capturedType]      (capture history, D=10692)
//   continuationHistory[inCheck][capture][piece][to] -> [piece2][to2]
//                                                (continuation history, D=29952)
//   lowPlyHistory[ply][from][to]                 (D=10692)
//   counterMoves[previousPiece][previousTo]
// Piece indices include NO_PIECE (12); captured type uses NO_PIECE_TYPE (6)
// for quiet promotions.
struct WorkerHistory {
    static constexpr int PIECE_DIM = 13;   // 12 pieces + NO_PIECE sentinel
    static constexpr int CAPTURE_DIM = 7;  // 6 piece types + NO_PIECE_TYPE
    static constexpr int CONT_BLOCK = PIECE_DIM * 64;
    static constexpr int CONT_BLOCKS = 2 * 2 * PIECE_DIM * 64;

    int16_t mainHistory[COLOR_NB][64][64]{};
    int16_t captureHistory[PIECE_DIM][64][CAPTURE_DIM]{};
    std::array<int16_t, CONT_BLOCKS * CONT_BLOCK> continuationHistory{};
    int16_t lowPlyHistory[4][64][64]{};
    Move counterMoves[PIECE_DIM][64]{};
};

class SearchManager {
public:
    SearchManager();
    ~SearchManager();

    void setHash(int mb);
    int hashMB() const { return hashMB_; }
    void clearHash();
    void clearWorkerHistories();
    void setThreads(int n) { threads_ = std::max(1, std::min(64, n)); }
    int threads() const { return threads_; }
    void setMultiPV(int n) { multiPV_ = std::max(1, std::min(256, n)); }
    int multiPV() const { return multiPV_; }
    void setMoveOverhead(int ms) { moveOverhead_ = std::max(0, std::min(5000, ms)); }
    int moveOverhead() const { return moveOverhead_; }

    // Starts a search in an internal thread. Returns quickly.
    void start(const Position& pos, const SearchLimits& limits, bool silent = false);
    // Signals stop and waits for the search thread (which prints bestmove itself).
    void stop();
    // Joins a finished search thread without signalling stop.
    void wait();
    bool searching() const { return searching_.load(std::memory_order_acquire); }
    void ponderhit();
    bool isPondering() const { return pondering_.load(std::memory_order_relaxed); }

    int64_t elapsedMs() const;
    int hashfull() const { return tt_.hashfull(); }
    uint32_t lastBestMove() const { return lastBest_.load(std::memory_order_relaxed); }
    int lastScore() const { return lastScore_.load(std::memory_order_relaxed); }
    int lastDepth() const { return lastDepth_.load(std::memory_order_relaxed); }
    uint64_t totalNodes() const { return totalNodes_.load(std::memory_order_relaxed); }

    TranspositionTable& tt() { return tt_; }
    const TranspositionTable& tt() const { return tt_; }

    // Shared search state (used by SearchWorker)
    SearchLimits limits_;
    std::atomic<bool> stopFlag_{ false };
    std::atomic<bool> pondering_{ false };
    std::atomic<bool> silent_{ false };
    std::atomic<uint64_t> totalNodes_{ 0 };
    int64_t softTimeMs_ = 0;
    int64_t hardTimeMs_ = 0;

private:
    void runSearch();
    void computeTimeLimits();
    void resetForSearch(const Position& pos, const SearchLimits& limits, bool silent);

    TranspositionTable tt_;
    int hashMB_ = 128;
    int threads_ = 1;
    int multiPV_ = 1;
    int moveOverhead_ = 40;

    Position rootPos_;
    std::thread searchThread_;
    std::atomic<bool> searching_{ false };
    std::atomic<int64_t> startTimeMs_{ 0 };
    std::atomic<uint32_t> lastBest_{ 0 };
    std::atomic<int> lastScore_{ 0 };
    std::atomic<int> lastDepth_{ 0 };
    std::vector<std::unique_ptr<WorkerHistory>> histories_;

    friend class SearchWorker;
};

void initSearchTables();

} // namespace ql

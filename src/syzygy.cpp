#include "syzygy.h"
#include "tbprobe.h"
#include <atomic>
#include <mutex>

namespace ql {

namespace {
std::atomic<bool> gReady{ false };
std::atomic<int> gLargest{ 0 };
std::mutex gInitMutex;

inline unsigned epArg(const Position& pos) {
    return pos.epSquare == SQ_NONE ? 0u : unsigned(pos.epSquare);
}
} // namespace

void syzygyInit(const std::string& path) {
    std::lock_guard<std::mutex> lock(gInitMutex);
    tb_free();
    gReady.store(false, std::memory_order_release);
    gLargest.store(0, std::memory_order_release);
    if (path.empty() || path == "<empty>") return;
    bool ok = tb_init(path.c_str());
    if (ok) {
        gLargest.store(int(TB_LARGEST), std::memory_order_release);
        gReady.store(true, std::memory_order_release);
    }
}

bool syzygyEnabled() {
    return gReady.load(std::memory_order_acquire) && gLargest.load(std::memory_order_acquire) > 0;
}

int syzygyMaxPieces() {
    return gLargest.load(std::memory_order_acquire);
}

bool syzygyRootMove(const Position& pos, Move& out) {
    if (!syzygyEnabled() || pos.castling != 0) return false;
    if (bb::popcount(pos.occupied) > gLargest.load(std::memory_order_relaxed)) return false;
    unsigned res = tb_probe_root(
        pos.byColor[WHITE], pos.byColor[BLACK],
        pos.byType[KING], pos.byType[QUEEN], pos.byType[ROOK],
        pos.byType[BISHOP], pos.byType[KNIGHT], pos.byType[PAWN],
        unsigned(std::min(pos.halfmoveClock, 100)), 0u, epArg(pos),
        pos.sideToMove == WHITE, nullptr);
    if (res == TB_RESULT_FAILED || res == TB_RESULT_CHECKMATE || res == TB_RESULT_STALEMATE)
        return false;
    int from = int(TB_GET_FROM(res));
    int to = int(TB_GET_TO(res));
    int prom = int(TB_GET_PROMOTES(res));
    static const int promoMap[5] = { 0, QUEEN, ROOK, BISHOP, KNIGHT };
    if (prom < 0 || prom > 4) return false;
    if (from < 0 || from > 63 || to < 0 || to > 63 || from == to) return false;
    out = Move(from, to, promoMap[prom], 0);
    return true;
}

bool syzygyProbeWdl(const Position& pos, int& value) {
    if (!syzygyEnabled() || pos.castling != 0 || pos.halfmoveClock != 0) return false;
    if (bb::popcount(pos.occupied) > gLargest.load(std::memory_order_relaxed)) return false;
    unsigned res = tb_probe_wdl(
        pos.byColor[WHITE], pos.byColor[BLACK],
        pos.byType[KING], pos.byType[QUEEN], pos.byType[ROOK],
        pos.byType[BISHOP], pos.byType[KNIGHT], pos.byType[PAWN],
        0u, 0u, epArg(pos), pos.sideToMove == WHITE);
    if (res == TB_RESULT_FAILED) return false;
    if (res == TB_WIN) value = VALUE_TB_WIN;
    else if (res == TB_LOSS) value = VALUE_TB_LOSS;
    else value = VALUE_DRAW; // draw, blessed loss or cursed win: treat as a draw
    return true;
}

} // namespace ql

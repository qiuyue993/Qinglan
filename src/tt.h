// Qinglan chess engine - lock-less transposition table
#pragma once

#include "types.h"
#include <atomic>
#include <memory>
#include <algorithm>

namespace ql {

// One 16-byte entry: the key and the packed data are each written atomically.
struct TTEntry {
    std::atomic<uint64_t> key{ 0 };
    std::atomic<uint64_t> data{ 0 };
};

struct TTProbe {
    TTEntry* entry = nullptr;
    bool hit = false;
    uint64_t data = 0;
};

class TranspositionTable {
public:
    TranspositionTable() { resize(128); }

    void resize(int megabytes) {
        size_t bytes = size_t(std::max(1, megabytes)) * 1024ULL * 1024ULL;
        size_t entries = bytes / sizeof(TTEntry);
        size_t n = 2;
        while ((n << 1) <= entries) n <<= 1;
        table_.reset(new TTEntry[n]);
        count_ = n;
        mask_ = n - 1;
        gen_.store(1, std::memory_order_relaxed);
    }

    void clear() {
        for (size_t i = 0; i < count_; ++i) {
            table_[i].data.store(0, std::memory_order_relaxed);
            table_[i].key.store(0, std::memory_order_relaxed);
        }
        gen_.store(1, std::memory_order_relaxed);
    }

    void newSearch() {
        gen_.store(uint8_t((gen_.load(std::memory_order_relaxed) + 1) & 31), std::memory_order_relaxed);
    }
    int generation() const { return gen_.load(std::memory_order_relaxed); }

    static int scoreToTT(int score, int ply) {
        if (score == VALUE_NONE) return score;
        if (score >= VALUE_MATE_IN_MAX_PLY) return score + ply;
        if (score <= -VALUE_MATE_IN_MAX_PLY) return score - ply;
        return score;
    }
    static int scoreFromTT(int score, int ply) {
        if (score == VALUE_NONE) return score;
        if (score >= VALUE_MATE_IN_MAX_PLY) return score - ply;
        if (score <= -VALUE_MATE_IN_MAX_PLY) return score + ply;
        return score;
    }

    static uint16_t getMove(uint64_t d) { return uint16_t(d >> 32); }
    static int getScore(uint64_t d) { return int(int16_t(uint16_t(d & 0xFFFF))); }
    static int getEval(uint64_t d) { return int(int16_t(uint16_t((d >> 16) & 0xFFFF))); }
    static int getDepth(uint64_t d) { return int(int8_t(uint8_t((d >> 48) & 0xFF))); }
    static Bound getBound(uint64_t d) { return Bound((d >> 56) & 3); }
    static int getAge(uint64_t d) { return int((d >> 58) & 31); }
    static bool getPv(uint64_t d) { return ((d >> 63) & 1) != 0; }

    static uint64_t packData(int score, int eval, uint16_t move, int depth, Bound bound, bool pv, int gen) {
        depth = std::max(-126, std::min(126, depth));
        score = std::max(-32500, std::min(32500, score));
        eval = std::max(-32500, std::min(32500, eval));
        uint8_t bg = uint8_t(uint8_t(bound) | (uint8_t(gen & 31) << 2) | (pv ? 0x80 : 0));
        return uint64_t(uint16_t(int16_t(score)))
             | (uint64_t(uint16_t(int16_t(eval))) << 16)
             | (uint64_t(move) << 32)
             | (uint64_t(uint8_t(int8_t(depth))) << 48)
             | (uint64_t(bg) << 56);
    }

    TTProbe probe(uint64_t key) const {
        size_t idx = size_t(key & mask_) & ~size_t(1);
        TTEntry* slots = const_cast<TTEntry*>(&table_[idx]);
        for (int i = 0; i < 2; ++i) {
            uint64_t k = slots[i].key.load(std::memory_order_relaxed);
            if (k == key && k != 0) {
                uint64_t d = slots[i].data.load(std::memory_order_acquire);
                if (slots[i].key.load(std::memory_order_relaxed) == k)
                    return TTProbe{ &slots[i], true, d };
            }
        }
        auto quality = [&](TTEntry* e) -> int {
            uint64_t k = e->key.load(std::memory_order_relaxed);
            if (k == 0) return -100000;
            uint64_t d = e->data.load(std::memory_order_relaxed);
            int dep = int(int8_t(uint8_t((d >> 48) & 0xFF)));
            int age = (int(gen_.load(std::memory_order_relaxed)) - getAge(d)) & 31;
            int b = int(getBound(d));
            return dep - 8 * age - (b == 0 ? 1000 : 0);
        };
        TTEntry* victim = quality(&slots[1]) < quality(&slots[0]) ? &slots[1] : &slots[0];
        return TTProbe{ victim, false, 0 };
    }

    void store(uint64_t key, int depth, Bound bound, int score, int eval, uint16_t move, bool pv) {
        TTProbe pr = probe(key);
        TTEntry* e = pr.entry;
        int gen = generation();
        if (pr.hit) {
            int oldDepth = getDepth(pr.data);
            uint16_t oldMove = getMove(pr.data);
            bool oldPv = getPv(pr.data);
            if (depth + 3 < oldDepth && bound != BOUND_EXACT)
                return; // keep a substantially deeper result
            if (move == 0) move = oldMove;
            pv = pv || oldPv;
        }
        uint64_t packed = packData(score, eval, move, depth, bound, pv, gen);
        e->data.store(packed, std::memory_order_release);
        e->key.store(key, std::memory_order_release);
    }

    int hashfull() const {
        size_t sample = std::min<size_t>(1000, count_);
        int used = 0;
        for (size_t i = 0; i < sample; ++i) {
            uint64_t k = table_[i].key.load(std::memory_order_relaxed);
            if (!k) continue;
            uint64_t d = table_[i].data.load(std::memory_order_relaxed);
            int age = (generation() - getAge(d)) & 31;
            if (age <= 1) ++used;
        }
        return int(used * 1000 / std::max<size_t>(1, sample));
    }

    size_t entryCount() const { return count_; }

private:
    std::unique_ptr<TTEntry[]> table_;
    size_t count_ = 0;
    size_t mask_ = 0;
    std::atomic<uint8_t> gen_{ 1 };
};

} // namespace ql

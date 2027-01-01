#include "bitboard.h"
#include <vector>
#include <cstring>

namespace ql {
namespace bb {

Bitboard PawnAttacks[COLOR_NB][64];
Bitboard KnightAttacks[64];
Bitboard KingAttacks[64];
Bitboard Between[64][64];
Bitboard Line[64][64];
Bitboard AdjacentFiles[8];
Bitboard PassedPawnMask[COLOR_NB][64];
Bitboard ForwardFileMask[COLOR_NB][64];

Magic RookMagics[64];
Magic BishopMagics[64];

static Bitboard RookTables[64][4096];
static Bitboard BishopTables[64][512];

static inline Bitboard slowSliding(Square sq, Bitboard occ, bool rook) {
    static const int rookDirs[4][2] = { { 1, 0 }, { -1, 0 }, { 0, 1 }, { 0, -1 } };
    static const int bishopDirs[4][2] = { { 1, 1 }, { 1, -1 }, { -1, 1 }, { -1, -1 } };
    const int (*dirs)[2] = rook ? rookDirs : bishopDirs;
    Bitboard result = 0;
    int r0 = rankOf(sq), f0 = fileOf(sq);
    for (int d = 0; d < 4; ++d) {
        int r = r0 + dirs[d][0], f = f0 + dirs[d][1];
        while (r >= 0 && r < 8 && f >= 0 && f < 8) {
            Square s = makeSquare(f, r);
            result |= squareBB(s);
            if (occ & squareBB(s)) break;
            r += dirs[d][0];
            f += dirs[d][1];
        }
    }
    return result;
}

static inline Bitboard relevantMask(Square sq, bool rook) {
    static const int rookDirs[4][2] = { { 1, 0 }, { -1, 0 }, { 0, 1 }, { 0, -1 } };
    static const int bishopDirs[4][2] = { { 1, 1 }, { 1, -1 }, { -1, 1 }, { -1, -1 } };
    const int (*dirs)[2] = rook ? rookDirs : bishopDirs;
    Bitboard result = 0;
    int r0 = rankOf(sq), f0 = fileOf(sq);
    for (int d = 0; d < 4; ++d) {
        int r = r0 + dirs[d][0], f = f0 + dirs[d][1];
        // Leave out the last square in each direction: if a slider reaches it,
        // all squares before it are empty anyway.
        while (r + dirs[d][0] >= 0 && r + dirs[d][0] < 8 &&
               f + dirs[d][1] >= 0 && f + dirs[d][1] < 8) {
            result |= squareBB(makeSquare(f, r));
            r += dirs[d][0];
            f += dirs[d][1];
        }
    }
    return result;
}

static void initMagics(bool rook) {
    Magic* magics = rook ? RookMagics : BishopMagics;
    uint64_t rngState = rook ? 0x9E3779B97F4A7C15ULL : 0xD1B54A32D192ED03ULL;
    auto rng = [&]() -> uint64_t {
        uint64_t z = (rngState += 0x9E3779B97F4A7C15ULL);
        z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
        z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
        return z ^ (z >> 31);
    };

    for (int sqi = 0; sqi < 64; ++sqi) {
        Square sq = Square(sqi);
        Magic& m = magics[sqi];
        m.mask = relevantMask(sq, rook);
        int bits = popcount(m.mask);
        m.shift = 64 - bits;
        int size = 1 << bits;

        // Enumerate all subsets of the relevant occupancy mask and compute reference attacks.
        std::vector<Bitboard> subset(size), ref(size);
        Bitboard sub = 0;
        for (int i = 0; i < size; ++i) {
            subset[i] = sub;
            ref[i] = slowSliding(sq, sub, rook);
            sub = (sub - m.mask) & m.mask;
        }

        uint64_t magic = 0;
        std::vector<Bitboard> probe(size);
        for (;;) {
            magic = rng() & rng() & rng();
            if (popcount((m.mask * magic) >> 56) < 6) continue;
            std::fill(probe.begin(), probe.end(), 0);
            bool ok = true;
            for (int i = 0; i < size; ++i) {
                unsigned idx = unsigned(((subset[i] * magic) >> m.shift));
                if (probe[idx] == 0) probe[idx] = ref[i];
                else if (probe[idx] != ref[i]) { ok = false; break; }
            }
            if (ok) break;
        }
        m.magic = magic;
        // For bishops, keep the table compact inside BishopTables[sqi][0..511].
        Bitboard* base = rook ? &RookTables[sqi][0] : &BishopTables[sqi][0];
        m.attacks = base;
        std::memcpy(base, probe.data(), sizeof(Bitboard) * size);
    }
}

void init() {
    // Pawn attacks
    for (int c = 0; c < 2; ++c) {
        for (int s = 0; s < 64; ++s) {
            int r = rankOf(Square(s)), f = fileOf(Square(s));
            int dr = c == WHITE ? 1 : -1;
            Bitboard a = 0;
            if (r + dr >= 0 && r + dr < 8) {
                if (f > 0) a |= squareBB(makeSquare(f - 1, r + dr));
                if (f < 7) a |= squareBB(makeSquare(f + 1, r + dr));
            }
            PawnAttacks[c][s] = a;
        }
    }

    // Knight attacks
    static const int knightDelta[8][2] = {
        { -2, -1 }, { -2, 1 }, { -1, -2 }, { -1, 2 },
        { 1, -2 }, { 1, 2 }, { 2, -1 }, { 2, 1 }
    };
    for (int s = 0; s < 64; ++s) {
        int r = rankOf(Square(s)), f = fileOf(Square(s));
        Bitboard a = 0;
        for (auto& d : knightDelta) {
            int nr = r + d[0], nf = f + d[1];
            if (nr >= 0 && nr < 8 && nf >= 0 && nf < 8) a |= squareBB(makeSquare(nf, nr));
        }
        KnightAttacks[s] = a;
    }

    // King attacks
    for (int s = 0; s < 64; ++s) {
        int r = rankOf(Square(s)), f = fileOf(Square(s));
        Bitboard a = 0;
        for (int dr = -1; dr <= 1; ++dr)
            for (int df = -1; df <= 1; ++df) {
                if (!dr && !df) continue;
                int nr = r + dr, nf = f + df;
                if (nr >= 0 && nr < 8 && nf >= 0 && nf < 8) a |= squareBB(makeSquare(nf, nr));
            }
        KingAttacks[s] = a;
    }

    // Aligned-square helpers: squares strictly between two squares, and the
    // complete rank/file/diagonal line through both squares.
    static const int lineDirs[8][2] = {
        { 1, 0 }, { -1, 0 }, { 0, 1 }, { 0, -1 },
        { 1, 1 }, { 1, -1 }, { -1, 1 }, { -1, -1 }
    };
    for (int s1 = 0; s1 < 64; ++s1) {
        for (int s2 = 0; s2 < 64; ++s2) {
            Between[s1][s2] = 0;
            Line[s1][s2] = 0;
        }
        int r1 = rankOf(Square(s1)), f1 = fileOf(Square(s1));
        for (auto& d : lineDirs) {
            Bitboard full = 0, between = 0;
            int r = r1 + d[0], f = f1 + d[1];
            while (r >= 0 && r < 8 && f >= 0 && f < 8) {
                Bitboard b = squareBB(makeSquare(f, r));
                Square cur = makeSquare(f, r);
                Between[s1][int(cur)] = between;
                between |= b;
                full |= b;
                r += d[0];
                f += d[1];
            }
            // A line through s1 in this direction: both rays plus s1 itself.
            if (full) {
                Bitboard whole = squareBB(Square(s1));
                int rr = r1, ff = f1;
                for (;;) {
                    rr -= d[0];
                    ff -= d[1];
                    if (rr < 0 || rr >= 8 || ff < 0 || ff >= 8) break;
                    whole |= squareBB(makeSquare(ff, rr));
                }
                whole |= full;
                Bitboard tmp = full;
                while (tmp) {
                    Square cur = bb::lsb(tmp);
                    tmp &= tmp - 1;
                    Line[s1][int(cur)] = whole;
                }
            }
        }
    }

    // File helpers
    for (int f = 0; f < 8; ++f) {
        Bitboard adj = 0;
        if (f > 0) adj |= FILE_BB[f - 1];
        if (f < 7) adj |= FILE_BB[f + 1];
        AdjacentFiles[f] = adj;
    }
    for (int c = 0; c < 2; ++c) {
        for (int s = 0; s < 64; ++s) {
            int r = rankOf(Square(s)), f = fileOf(Square(s));
            Bitboard forward = 0, forwardFiles = 0;
            for (int rr = 0; rr < 8; ++rr) {
                if (c == WHITE ? rr <= r : rr >= r) continue;
                Bitboard rankMask = RANK_BB[rr];
                forwardFiles |= rankMask & (FILE_BB[f] | AdjacentFiles[f]);
                forward |= rankMask & FILE_BB[f];
            }
            ForwardFileMask[c][s] = forward;
            PassedPawnMask[c][s] = forwardFiles;
        }
    }

    initMagics(false);
    initMagics(true);
}

} // namespace bb
} // namespace ql

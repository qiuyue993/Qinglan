// Qinglan chess engine - bitboards and precomputed attack tables
#pragma once

#include "types.h"
#include <cstring>

#if defined(_MSC_VER)
#include <intrin.h>
#endif

namespace ql {
namespace bb {

constexpr Bitboard FILE_A = 0x0101010101010101ULL;
constexpr Bitboard FILE_B = FILE_A << 1;
constexpr Bitboard FILE_C = FILE_A << 2;
constexpr Bitboard FILE_D = FILE_A << 3;
constexpr Bitboard FILE_E = FILE_A << 4;
constexpr Bitboard FILE_F = FILE_A << 5;
constexpr Bitboard FILE_G = FILE_A << 6;
constexpr Bitboard FILE_H = FILE_A << 7;
constexpr Bitboard RANK_1 = 0xFFULL;
constexpr Bitboard RANK_2 = RANK_1 << 8;
constexpr Bitboard RANK_3 = RANK_1 << 16;
constexpr Bitboard RANK_4 = RANK_1 << 24;
constexpr Bitboard RANK_5 = RANK_1 << 32;
constexpr Bitboard RANK_6 = RANK_1 << 40;
constexpr Bitboard RANK_7 = RANK_1 << 48;
constexpr Bitboard RANK_8 = RANK_1 << 56;
constexpr Bitboard FILE_BB[8] = { FILE_A, FILE_B, FILE_C, FILE_D, FILE_E, FILE_F, FILE_G, FILE_H };
constexpr Bitboard RANK_BB[8] = { RANK_1, RANK_2, RANK_3, RANK_4, RANK_5, RANK_6, RANK_7, RANK_8 };
constexpr Bitboard ALL_BB = ~0ULL;
constexpr Bitboard DARK_SQUARES = 0xAA55AA55AA55AA55ULL;

inline Bitboard squareBB(Square s) { return 1ULL << int(s); }

inline int popcount(Bitboard b) {
#if defined(_MSC_VER)
    return int(__popcnt64(b));
#else
    return __builtin_popcountll(b);
#endif
}

inline Square lsb(Bitboard b) {
#if defined(_MSC_VER)
    unsigned long idx;
    _BitScanForward64(&idx, b);
    return Square(int(idx));
#else
    return Square(__builtin_ctzll(b));
#endif
}

inline Square msb(Bitboard b) {
#if defined(_MSC_VER)
    unsigned long idx;
    _BitScanReverse64(&idx, b);
    return Square(int(idx));
#else
    return Square(63 - __builtin_clzll(b));
#endif
}

inline Square popLsb(Bitboard& b) {
    Square s = lsb(b);
    b &= b - 1;
    return s;
}

inline int lsbIndex(Bitboard b) { return int(lsb(b)); }

extern Bitboard PawnAttacks[COLOR_NB][64];
extern Bitboard KnightAttacks[64];
extern Bitboard KingAttacks[64];
extern Bitboard Between[64][64];
extern Bitboard Line[64][64];
extern Bitboard AdjacentFiles[8];
extern Bitboard PassedPawnMask[COLOR_NB][64];
extern Bitboard ForwardFileMask[COLOR_NB][64];

struct Magic {
    Bitboard mask = 0;
    Bitboard magic = 0;
    Bitboard* attacks = nullptr;
    int shift = 0;
};

extern Magic RookMagics[64];
extern Magic BishopMagics[64];

inline Bitboard bishopAttacks(Square sq, Bitboard occ) {
    const Magic& m = BishopMagics[sq];
    return m.attacks[((occ & m.mask) * m.magic) >> m.shift];
}
inline Bitboard rookAttacks(Square sq, Bitboard occ) {
    const Magic& m = RookMagics[sq];
    return m.attacks[((occ & m.mask) * m.magic) >> m.shift];
}
inline Bitboard queenAttacks(Square sq, Bitboard occ) {
    return bishopAttacks(sq, occ) | rookAttacks(sq, occ);
}

inline Bitboard attacks(PieceType pt, Square sq, Bitboard occ) {
    switch (pt) {
    case KNIGHT: return KnightAttacks[sq];
    case BISHOP: return bishopAttacks(sq, occ);
    case ROOK:   return rookAttacks(sq, occ);
    case QUEEN:  return queenAttacks(sq, occ);
    case KING:   return KingAttacks[sq];
    default:     return 0;
    }
}

void init();

} // namespace bb
} // namespace ql

// Qinglan's classical evaluation.
//
// The material + piece-square baseline uses the published PeSTO tables by
// Ronald Friederich (Chess Programming Wiki, CC BY-SA 3.0). Around that
// baseline this file adds pawn structure, passed pawns, mobility, bishop pair,
// rook files, knight outposts, king shelter / attackers, pawn threats, tempo,
// and drawish-material detection. All extra terms are original to Qinglan.

#include "evaluate.h"
#include "nnue.h"
#include "nnue_sf.h"
#include <algorithm>
#include <cstdlib>

namespace ql {

namespace {

// ---- PeSTO baseline (a8..h1 order) ----------------------------------------
const int MG_VALUE[6] = { 82, 337, 365, 477, 1025, 0 };
const int EG_VALUE[6] = { 94, 281, 297, 512, 936, 0 };
const int PHASE_INC[6] = { 0, 1, 1, 2, 4, 0 };

const int MG_PAWN[64] = {
      0,   0,   0,   0,   0,   0,   0,   0,
     98, 134,  61,  95,  68, 126,  34, -11,
     -6,   7,  26,  31,  65,  56,  25, -20,
    -14,  13,   6,  21,  23,  12,  17, -23,
    -27,  -2,  -5,  12,  17,   6,  10, -25,
    -26,  -4,  -4, -10,   3,   3,  33, -12,
    -35,  -1, -20, -23, -15,  24,  38, -22,
      0,   0,   0,   0,   0,   0,   0,   0
};
const int EG_PAWN[64] = {
      0,   0,   0,   0,   0,   0,   0,   0,
    178, 173, 158, 134, 147, 132, 165, 187,
     94, 100,  85,  67,  56,  53,  82,  84,
     32,  24,  13,   5,  -2,   4,  17,  17,
     13,   9,  -3,  -7,  -7,  -8,   3,  -1,
      4,   7,  -6,   1,   0,  -5,  -1,  -8,
     13,   8,   8,  10,  13,   0,   2,  -7,
      0,   0,   0,   0,   0,   0,   0,   0
};
const int MG_KNIGHT[64] = {
   -167, -89, -34, -49,  61, -97, -15, -107,
    -73, -41,  72,  36,  23,  62,   7,  -17,
    -47,  60,  37,  65,  84, 129,  73,   44,
     -9,  17,  19,  53,  37,  69,  18,   22,
    -13,   4,  16,  13,  28,  19,  21,   -8,
    -23,  -9,  12,  10,  19,  17,  25,  -16,
    -29, -53, -12,  -3,  -1,  18, -14,  -19,
   -105, -21, -58, -33, -17, -28, -19,  -23
};
const int EG_KNIGHT[64] = {
    -58, -38, -13, -28, -31, -27, -63, -99,
    -25,  -8, -25,  -2,  -9, -25, -24, -52,
    -24, -20,  10,   9,  -1,  -9, -19, -41,
    -17,   3,  22,  22,  22,  11,   8, -18,
    -18,  -6,  16,  25,  16,  17,   4, -18,
    -23,  -3,  -1,  15,  10,  -3, -20, -22,
    -42, -20, -10,  -5,  -2, -20, -23, -44,
    -29, -51, -23, -15, -22, -18, -50, -64
};
const int MG_BISHOP[64] = {
    -29,   4, -82, -37, -25, -42,   7,  -8,
    -26,  16, -18, -13,  30,  59,  18, -47,
    -16,  37,  43,  40,  35,  50,  37,  -2,
     -4,   5,  19,  50,  37,  37,   7,  -2,
     -6,  13,  13,  26,  34,  12,  10,   4,
      0,  15,  15,  15,  14,  27,  18,  10,
      4,  15,  16,   0,   7,  21,  33,   1,
    -33,  -3, -14, -21, -13, -12, -39, -21
};
const int EG_BISHOP[64] = {
    -14, -21, -11,  -8,  -7,  -9, -17, -24,
     -8,  -4,   7, -12,  -3, -13,  -4, -14,
      2,  -8,   0,  -1,  -2,   6,   0,   4,
     -3,   9,  12,   9,  14,  10,   3,   2,
     -6,   3,  13,  19,   7,  10,  -3,  -9,
    -12,  -3,   8,  10,  13,   3,  -7, -15,
    -14, -18,  -7,  -1,   4,  -9, -15, -27,
    -23,  -9, -23,  -5,  -9, -16,  -5, -17
};
const int MG_ROOK[64] = {
     32,  42,  32,  51,  63,   9,  31,  43,
     27,  32,  58,  62,  80,  67,  26,  44,
     -5,  19,  26,  36,  17,  45,  61,  16,
    -24, -11,   7,  26,  24,  35,  -8, -20,
    -36, -26, -12,  -1,   9,  -7,   6, -23,
    -45, -25, -16, -17,   3,   0,  -5, -33,
    -44, -16, -20,  -9,  -1,  11,  -6, -71,
    -19, -13,   1,  17,  16,   7, -37, -26
};
const int EG_ROOK[64] = {
     13,  10,  18,  15,  12,  12,   8,   5,
     11,  13,  13,  11,  -3,   3,   8,   3,
      7,   7,   7,   5,   4,  -3,  -5,  -3,
      4,   3,  13,   1,   2,   1,  -1,   2,
      3,   5,   8,   4,  -5,  -6,  -8, -11,
     -4,   0,  -5,  -1,  -7, -12,  -8, -16,
     -6,  -6,   0,   2,  -9,  -9, -11,  -3,
     -9,   2,   3,  -1,  -5, -13,   4, -20
};
const int MG_QUEEN[64] = {
    -28,   0,  29,  12,  59,  44,  43,  45,
    -24, -39,  -5,   1, -16,  57,  28,  54,
    -13, -17,   7,   8,  29,  56,  47,  57,
    -27, -27, -16, -16,  -1,  17,  -2,   1,
     -9, -26,  -9, -10,  -2,  -4,   3,  -3,
    -14,   2, -11,  -2,  -5,   2,  14,   5,
    -35,  -8,  11,   2,   8,  15,  -3,   1,
     -1, -18,  -9,  10, -15, -25, -31, -50
};
const int EG_QUEEN[64] = {
     -9,  22,  22,  27,  27,  19,  10,  20,
    -17,  20,  32,  41,  58,  25,  30,   0,
    -20,   6,   9,  49,  47,  35,  19,   9,
      3,  22,  24,  45,  57,  40,  57,  36,
    -18,  28,  19,  47,  31,  34,  39,  23,
    -16, -27,  15,   6,   9,  17,  10,   5,
    -22, -23, -30, -16, -16, -23, -36, -32,
    -33, -28, -22, -43,  -5, -32, -20, -41
};
const int MG_KING[64] = {
    -65,  23,  16, -15, -56, -34,   2,  13,
     29,  -1, -20,  -7,  -8,  -4, -38, -29,
     -9,  24,   2, -16, -20,   6,  22, -22,
    -17, -20, -12, -27, -30, -25, -14, -36,
    -49,  -1, -27, -39, -46, -44, -33, -51,
    -14, -14, -22, -46, -44, -30, -15, -27,
      1,   7,  -8, -64, -43, -16,   9,   8,
    -15,  36,  12, -54,   8, -28,  24,  14
};
const int EG_KING[64] = {
    -74, -35, -18, -18, -11,  15,   4, -17,
    -12,  17,  14,  17,  17,  38,  23,  11,
     10,  17,  23,  15,  20,  45,  44,  13,
     -8,  22,  24,  27,  26,  33,  26,   3,
    -18,  -4,  21,  24,  27,  23,   9, -11,
    -19,  -3,  11,  21,  23,  16,   7,  -9,
    -27, -11,   4,  13,  14,   4,  -5, -17,
    -53, -34, -21, -11, -28, -14, -24, -43
};

const int* const MG_RAW[6] = { MG_PAWN, MG_KNIGHT, MG_BISHOP, MG_ROOK, MG_QUEEN, MG_KING };
const int* const EG_RAW[6] = { EG_PAWN, EG_KNIGHT, EG_BISHOP, EG_ROOK, EG_QUEEN, EG_KING };

struct EvalTables {
    int mgPst[6][64];
    int egPst[6][64];
    EvalTables() {
        for (int p = 0; p < 6; ++p) {
            for (int sq = 0; sq < 64; ++sq) {
                // Raw tables are listed from rank 8 down to rank 1.
                int rel = sq ^ 56;
                mgPst[p][sq] = MG_VALUE[p] + MG_RAW[p][rel];
                egPst[p][sq] = EG_VALUE[p] + EG_RAW[p][rel];
            }
        }
    }
};

inline const EvalTables& tables() {
    static const EvalTables t;
    return t;
}

// ---- Additional evaluation parameters --------------------------------------
const int PASSED_MG[8] = { 0, 2, 10, 18, 32, 52, 82, 0 };
const int PASSED_EG[8] = { 0, 6, 14, 26, 46, 76, 120, 0 };

const int KNIGHT_MOB_MG[9] = { -22, -10, 0, 6, 12, 18, 24, 30, 36 };
const int KNIGHT_MOB_EG[9] = { -26, -12, 0, 7, 13, 19, 25, 31, 37 };
const int BISHOP_MOB_MG[14] = { -20, -9, 0, 6, 12, 18, 24, 30, 36, 42, 48, 54, 60, 66 };
const int BISHOP_MOB_EG[14] = { -24, -11, 0, 7, 13, 19, 25, 31, 37, 43, 49, 55, 61, 67 };
const int ROOK_MOB_MG[15] = { -18, -7, 0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60 };
const int ROOK_MOB_EG[15] = { -22, -9, 0, 6, 12, 18, 24, 30, 36, 42, 48, 54, 60, 66, 72 };
const int QUEEN_MOB_MG[28] = {
    -16, -7, 0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44,
     48,  52, 56, 60, 64, 68, 72, 76, 80, 84, 88, 92, 96, 100
};
const int QUEEN_MOB_EG[28] = {
    -20, -9, 0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44,
     48,  52, 56, 60, 64, 68, 72, 76, 80, 84, 88, 92, 96, 100
};

inline int chebyshev(Square a, Square b) {
    int df = std::abs(fileOf(a) - fileOf(b));
    int dr = std::abs(rankOf(a) - rankOf(b));
    return std::max(df, dr);
}

inline int kingDangerMG(int units) {
    if (units <= 2) return 0;
    return std::min(320, units * units / 2 + 2 * units - 4);
}
inline int kingDangerEG(int units) {
    if (units <= 2) return 0;
    return std::min(120, units * 2 + units * units / 10 - 4);
}

} // namespace

int evaluate(const Position& pos) {
    // Dead-material draws (checkmate still takes precedence in the search).
    if (pos.hasInsufficientMaterial()) return VALUE_DRAW;
    if (nnue_sf::enabled()) return nnue_sf::evaluate(pos);
    if (nnue::enabled()) return nnue::evaluate(pos);

    const EvalTables& T = tables();
    const Bitboard occ = pos.occupied;
    int mg = 0, eg = 0, phase = 0;

    // Material + piece-square tables
    for (int c = 0; c < COLOR_NB; ++c) {
        const Color col = Color(c);
        const int sign = c == WHITE ? 1 : -1;
        for (int pt = PAWN; pt <= KING; ++pt) {
            Bitboard b = pos.pieces(col, PieceType(pt));
            if (!b) continue;
            phase += bb::popcount(b) * PHASE_INC[pt];
            while (b) {
                Square sq = bb::popLsb(b);
                int rel = c == WHITE ? int(sq) : (int(sq) ^ 56);
                mg += sign * T.mgPst[pt][rel];
                eg += sign * T.egPst[pt][rel];
            }
        }
    }
    phase = std::min(phase, 24);

#ifndef QL_PESTO_ONLY
    // Enemy pawn attack maps, used by mobility and threats.
    Bitboard pawnAttacksFrom[COLOR_NB] = { 0, 0 };
    for (int c = 0; c < COLOR_NB; ++c) {
        Bitboard b = pos.pieces(Color(c), PAWN);
        while (b) {
            Square sq = bb::popLsb(b);
            pawnAttacksFrom[c] |= bb::PawnAttacks[c][int(sq)];
        }
    }
    Bitboard kingZone[COLOR_NB];
    for (int c = 0; c < COLOR_NB; ++c)
        kingZone[c] = bb::KingAttacks[int(pos.kingSq[c])] | bb::squareBB(pos.kingSq[c]);
    int attackUnitsBy[COLOR_NB] = { 0, 0 };

    for (int ci = 0; ci < COLOR_NB; ++ci) {
        const Color c = Color(ci), them = ~c;
        const int sign = ci == WHITE ? 1 : -1;
        const Bitboard own = pos.pieces(c);
        const Bitboard ownPawns = pos.pieces(c, PAWN), enemyPawns = pos.pieces(them, PAWN);
        const Bitboard ownBishops = pos.pieces(c, BISHOP);
        const Bitboard ownKnights = pos.pieces(c, KNIGHT);
        const Bitboard ownRooks = pos.pieces(c, ROOK);
        const Bitboard ownQueens = pos.pieces(c, QUEEN);
        const Bitboard enemyBishops = pos.pieces(them, BISHOP);
        const Bitboard enemyKnights = pos.pieces(them, KNIGHT);
        const Bitboard enemyRooks = pos.pieces(them, ROOK);
        const Bitboard enemyQueens = pos.pieces(them, QUEEN);
        // Bishop pair
        if (bb::popcount(ownBishops) >= 2) {
            mg += sign * 26;
            eg += sign * 46;
        }

        // Mobility (squares not controlled by enemy pawns and not occupied by own pieces)
        const Bitboard mobArea = ~own & ~pawnAttacksFrom[them];
        {
            Bitboard b = ownKnights;
            while (b) {
                Square sq = bb::popLsb(b);
                const Bitboard att = bb::KnightAttacks[int(sq)];
                int m = bb::popcount(att & mobArea);
                mg += sign * KNIGHT_MOB_MG[m];
                eg += sign * KNIGHT_MOB_EG[m];
                if (att & kingZone[them]) attackUnitsBy[ci] += 2;
                // Knight outpost: on a useful rank, defended by a pawn, and no
                // enemy pawn on an adjacent file ahead of it.
                int rr = relativeRank(c, sq);
                if (rr >= 3 && rr <= 5 &&
                    (ownPawns & bb::PawnAttacks[them][int(sq)]) &&
                    !(enemyPawns & bb::AdjacentFiles[fileOf(sq)] & bb::PassedPawnMask[c][int(sq)])) {
                    mg += sign * 18;
                    eg += sign * 12;
                }
            }
            b = ownBishops;
            while (b) {
                Square sq = bb::popLsb(b);
                const Bitboard att = bb::bishopAttacks(sq, occ);
                int m = bb::popcount(att & mobArea);
                mg += sign * BISHOP_MOB_MG[m];
                eg += sign * BISHOP_MOB_EG[m];
                if (att & kingZone[them]) attackUnitsBy[ci] += 2;
            }
            b = ownRooks;
            while (b) {
                Square sq = bb::popLsb(b);
                const Bitboard att = bb::rookAttacks(sq, occ);
                int m = bb::popcount(att & mobArea);
                mg += sign * ROOK_MOB_MG[m];
                eg += sign * ROOK_MOB_EG[m];
                if (att & kingZone[them]) attackUnitsBy[ci] += 3;
                int f = fileOf(sq);
                Bitboard fileMask = bb::FILE_BB[f];
                if (!(ownPawns & fileMask)) {
                    if (!(enemyPawns & fileMask)) { mg += sign * 24; eg += sign * 12; }
                    else { mg += sign * 12; eg += sign * 8; }
                }
                // Rook on the seventh rank
                int rr = relativeRank(c, sq);
                if (rr == 6) {
                    const int enemyBackRank = (c == WHITE) ? 7 : 0;
                    const int enemyPawnRank = (c == WHITE) ? 6 : 1;
                    if (pos.kingSq[them] != SQ_NONE && rankOf(pos.kingSq[them]) == enemyBackRank)
                        { mg += sign * 12; eg += sign * 22; }
                    else if (enemyPawns & bb::RANK_BB[enemyPawnRank])
                        { mg += sign * 10; eg += sign * 16; }
                }
            }
            b = ownQueens;
            while (b) {
                Square sq = bb::popLsb(b);
                const Bitboard att = bb::queenAttacks(sq, occ);
                int m = bb::popcount(att & mobArea);
                mg += sign * QUEEN_MOB_MG[m];
                eg += sign * QUEEN_MOB_EG[m];
                if (att & kingZone[them]) attackUnitsBy[ci] += 5;
            }
        }

        // Connected rooks on the same rank with an unobstructed line between them
        if (bb::popcount(ownRooks) >= 2) {
            Bitboard b = ownRooks;
            Square first = bb::popLsb(b);
            while (b) {
                Square second = bb::popLsb(b);
                if (rankOf(first) == rankOf(second)) {
                    Bitboard between = bb::rookAttacks(first, bb::squareBB(second)) & bb::rookAttacks(second, bb::squareBB(first));
                    if (!(between & occ)) { mg += sign * 10; eg += sign * 14; }
                }
            }
        }

        // Pawn structure and passed pawns
        for (int f = 0; f < 8; ++f) {
            int cnt = bb::popcount(ownPawns & bb::FILE_BB[f]);
            if (cnt > 1) {
                mg -= sign * (cnt - 1) * 11;
                eg -= sign * (cnt - 1) * 22;
            }
        }
        {
            Bitboard b = ownPawns;
            while (b) {
                Square sq = bb::popLsb(b);
                int f = fileOf(sq);
                int rr = relativeRank(c, sq);
                if (bb::PawnAttacks[c][int(sq)] & kingZone[them]) ++attackUnitsBy[ci];
                if (!(ownPawns & bb::AdjacentFiles[f])) { mg -= sign * 14; eg -= sign * 15; }
                if (ownPawns & bb::PawnAttacks[them][int(sq)]) { mg += sign * 7; eg += sign * 10; }
                if (ownPawns & bb::AdjacentFiles[f] & bb::RANK_BB[rankOf(sq)]) { mg += sign * 5; eg += sign * 8; }

                if (!(enemyPawns & bb::PassedPawnMask[c][int(sq)])) {
                    mg += sign * PASSED_MG[rr];
                    eg += sign * PASSED_EG[rr];
                    Square ahead = Square(c == WHITE ? int(sq) + 8 : int(sq) - 8);
                    if (rr < 6 && pos.board[int(ahead)] != NO_PIECE) {
                        mg -= sign * 12;
                        eg -= sign * 18;
                    }
                    int promoRank = c == WHITE ? 7 : 0;
                    Square promoSq = makeSquare(f, promoRank);
                    int kd = chebyshev(pos.kingSq[c], promoSq);
                    int ekd = chebyshev(pos.kingSq[them], promoSq);
                    if (kd < 6) eg += sign * (6 - kd) * 3;
                    if (ekd < 6) eg -= sign * (6 - ekd) * 4;
                }
            }
        }

        // Pawn threats against enemy pieces
        {
            int minors = bb::popcount(pawnAttacksFrom[c] & (enemyKnights | enemyBishops));
            int majors = bb::popcount(pawnAttacksFrom[c] & (enemyRooks | enemyQueens));
            mg += sign * (minors * 42 + majors * 52);
            eg += sign * (minors * 28 + majors * 36);
        }

    }

    // King safety uses the attack counts collected during both colour passes.
    for (int ci = 0; ci < COLOR_NB; ++ci) {
        const Color c = Color(ci), them = ~c;
        const int sign = ci == WHITE ? 1 : -1;
        const Bitboard ownPawns = pos.pieces(c, PAWN);
        const Square ksq = pos.kingSq[c];
        const int kr = relativeRank(c, ksq);
        if (kr <= 1) {
            int kf = fileOf(ksq);
            for (int df = -1; df <= 1; ++df) {
                int f = kf + df;
                if (f < 0 || f > 7) continue;
                Bitboard shield = 0;
                for (int d = 1; d <= 2; ++d) {
                    int rr2 = kr + d;
                    if (rr2 > 7) continue;
                    int boardRank = c == WHITE ? rr2 : 7 - rr2;
                    shield |= bb::FILE_BB[f] & bb::RANK_BB[boardRank];
                }
                if (!(ownPawns & shield)) { mg -= sign * 13; eg -= sign * 3; }
            }
        }

        const int units = attackUnitsBy[them];
        int dm = kingDangerMG(units), de = kingDangerEG(units);
        if (!pos.pieces(them, QUEEN)) { dm = dm * 2 / 3; de = de * 2 / 3; }
        mg -= sign * dm;
        eg -= sign * de;
    }
#endif // QL_PESTO_ONLY

    int score = (mg * phase + eg * (24 - phase)) / 24;
    // Tempo belongs to the side to move, so apply it after converting from
    // White's point of view (otherwise White and Black would not be symmetric).
    return (pos.sideToMove == WHITE ? score : -score) + 12;
}

} // namespace ql

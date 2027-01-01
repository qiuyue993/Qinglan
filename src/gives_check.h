// Qinglan chess engine - fast pre-move check detection
//
// givesCheck(pos, m) reports whether making the legal move m would leave the
// opponent in check. It is equivalent to
//     pos.makeMove(m); bool c = pos.inCheck(); pos.unmakeMove(m);
// but works on local bitboards and does not touch the NNUE accumulators or the
// move history. Used by the new search core for extensions and pruning.
#pragma once

#include "position.h"

namespace ql {

inline bool givesCheck(const Position& p, Move m) {
    const Color us = p.sideToMove;
    const Color them = ~us;
    const Square ksq = p.kingSq[them];
    const Piece moving = p.board[m.from()];
    if (moving == NO_PIECE) return false;

    const Bitboard fromBB = bb::squareBB(Square(m.from()));
    const Bitboard toBB = bb::squareBB(Square(m.to()));
    Bitboard our[6];
    for (int pt = 0; pt < 6; ++pt) our[pt] = p.byType[pt] & p.byColor[us];

    const PieceType mpt = typeOf(moving);
    our[mpt] &= ~fromBB;

    Bitboard occ = p.occupied;
    occ &= ~fromBB;
    occ |= toBB;

    if (m.isEnPassant()) {
        const Square capSq = Square(us == WHITE ? m.to() - 8 : m.to() + 8);
        occ &= ~bb::squareBB(capSq);
    }

    if (m.isCastle()) {
        const bool kingSide = m.to() > m.from();
        const Square rookFrom = makeSquare(kingSide ? 7 : 0, rankOf(Square(m.from())));
        const Square rookTo = makeSquare(kingSide ? 5 : 3, rankOf(Square(m.from())));
        our[ROOK] &= ~bb::squareBB(rookFrom);
        our[ROOK] |= bb::squareBB(rookTo);
        occ &= ~bb::squareBB(rookFrom);
        occ |= bb::squareBB(rookTo);
        our[KING] |= toBB;
    } else if (m.promo()) {
        our[PieceType(m.promo())] |= toBB;
    } else {
        our[mpt] |= toBB;
    }

    if (bb::PawnAttacks[int(them)][int(ksq)] & our[PAWN]) return true;
    if (bb::KnightAttacks[int(ksq)] & our[KNIGHT]) return true;
    if (bb::KingAttacks[int(ksq)] & our[KING]) return true;
    if (bb::bishopAttacks(ksq, occ) & (our[BISHOP] | our[QUEEN])) return true;
    if (bb::rookAttacks(ksq, occ) & (our[ROOK] | our[QUEEN])) return true;
    return false;
}

} // namespace ql

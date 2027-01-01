// Qinglan chess engine - board representation, FEN, move generation and make/unmake
#pragma once

#include "types.h"
#include "bitboard.h"
#include <vector>
#include <string>

namespace ql {

extern uint64_t ZPiece[12][64];
extern uint64_t ZCastle[16];
extern uint64_t ZEpFile[8];
extern uint64_t ZSide;

void initZobrist();

struct StateInfo {
    uint64_t key;
    Bitboard checkers;
    Piece captured;
    int8_t epSquare;
    uint8_t castling;
    uint16_t halfmove;
    uint8_t lastNull;
    uint8_t padding = 0;
};

class Position {
public:
    static constexpr int NNUE_MAX_HIDDEN = 1024;
    static constexpr int NNUE_SF_HIDDEN = 256;

    Position();

    // Board state
    Piece board[64];
    Bitboard byType[6];
    Bitboard byColor[2];
    Bitboard occupied;
    Square kingSq[2];
    Color sideToMove;
    int8_t epSquare;         // en-passant target square, or SQ_NONE
    uint8_t castling;        // CastlingRight bitmask
    int halfmoveClock;
    int fullmoveNumber;
    uint64_t key;
    // Incremental NNUE accumulators: one for each perspective (white/black).
    // Stamps tie the cached accumulators to the currently loaded network.
    alignas(64) int16_t nnueAcc[2][NNUE_MAX_HIDDEN]{};
    uint32_t nnueStamp = 0;
    // Experimental SFNNv1 evaluator (HalfKP 256x2), independent of v3 storage.
    alignas(64) int16_t nnueSfAcc[2][NNUE_SF_HIDDEN]{};
    uint32_t nnueSfStamp = 0;

    // history[0] holds the initial position's state; each make pushes one entry.
    std::vector<StateInfo> history;

    void setStartpos();
    void setFen(const std::string& fen);
    std::string fen() const;
    uint64_t computeKeyFromScratch() const;

    Bitboard pieces(Color c, PieceType pt) const { return byColor[c] & byType[pt]; }
    Bitboard pieces(PieceType pt) const { return byType[pt]; }
    Bitboard pieces(Color c) const { return byColor[c]; }
    Piece pieceOn(Square s) const { return board[int(s)]; }
    Square kingSquare(Color c) const { return kingSq[c]; }
    Color side() const { return sideToMove; }
    bool inCheck() const { return history.back().checkers != 0; }
    Bitboard checkers() const { return history.back().checkers; }
    bool lastMoveWasNull() const { return history.back().lastNull != 0; }
    int plyFromStart() const { return int(history.size()) - 1; }

    Bitboard attackersTo(Square s, Bitboard occ) const;
    bool isAttacked(Square s, Color by) const {
        return (attackersTo(s, occupied) & byColor[by]) != 0;
    }
    bool epHashable() const {
        return epSquare != SQ_NONE &&
               (bb::PawnAttacks[~sideToMove][int(epSquare)] & pieces(sideToMove, PAWN)) != 0;
    }
    bool isLegalAfterMake() const {
        // After make, sideToMove is the opponent; the mover's king (~sideToMove)
        // must not be attacked by the new side to move.
        return (attackersTo(kingSq[~sideToMove], occupied) & byColor[sideToMove]) == 0;
    }

    // Move generation. tacticalOnly = captures, en passant and promotions only.
    void generateMoves(MoveList& list, bool tacticalOnly = false) const;
    void makeMove(Move m);
    void unmakeMove(Move m);
    void makeNullMove();
    void unmakeNullMove();

    bool isRepetition() const;
    bool hasInsufficientMaterial() const;
    bool hasNonPawnMaterial(Color c) const {
        return (byColor[c] & (byType[KNIGHT] | byType[BISHOP] | byType[ROOK] | byType[QUEEN])) != 0;
    }
    bool hasLegalMove();
    bool findLegalMove(Move candidate, Move& out);
    bool isLegalMove(Move candidate);

    int see(Move m) const;
    // Same SEE, but for a move made by `us` rather than by sideToMove. Needed
    // for the SF13 reverse-move test after makeMove() has flipped the side.
    int seeWithColor(Move m, Color us) const;
    // True if the moved piece itself attacks the enemy king after the move
    // (a cheap direct-check test used only for move ordering; discovered
    // checks are not required for that purpose).
    bool givesDirectCheck(Move m) const;
    uint64_t perft(int depth);
    void print() const;

private:
    inline void putPiece(Piece pc, Square s) {
        Bitboard b = bb::squareBB(s);
        board[int(s)] = pc;
        byType[typeOf(pc)] |= b;
        byColor[colorOf(pc)] |= b;
        occupied |= b;
        if (typeOf(pc) == KING) kingSq[colorOf(pc)] = s;
        key ^= ZPiece[pc][int(s)];
    }
    inline Piece removePiece(Square s) {
        Piece pc = board[int(s)];
        Bitboard b = bb::squareBB(s);
        byType[typeOf(pc)] &= ~b;
        byColor[colorOf(pc)] &= ~b;
        occupied &= ~b;
        board[int(s)] = NO_PIECE;
        key ^= ZPiece[pc][int(s)];
        return pc;
    }
    StateInfo makeState(Piece captured, bool lastNull) const {
        return StateInfo{
            key,
            attackersTo(kingSq[sideToMove], occupied) & byColor[~sideToMove],
            captured,
            epSquare,
            castling,
            uint16_t(std::min(halfmoveClock, 65535)),
            uint8_t(lastNull ? 1 : 0),
            0
        };
    }
    static uint8_t castleLossMask(Square s);
    friend void initZobrist();
};

void initAll();

} // namespace ql

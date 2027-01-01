// Qinglan chess engine - basic types and constants
#pragma once

#include <cstdint>
#include <cassert>
#include <string>
#include <algorithm>

namespace ql {

using Bitboard = uint64_t;

constexpr int MAX_PLY = 128;
constexpr int MAX_MOVES = 256;

enum Color : int { WHITE = 0, BLACK = 1, COLOR_NB = 2 };
constexpr Color operator~(Color c) { return Color(c ^ 1); }

enum PieceType : int {
    PAWN = 0, KNIGHT = 1, BISHOP = 2, ROOK = 3, QUEEN = 4, KING = 5,
    NO_PIECE_TYPE = 6, ALL_PIECES = 7
};
enum Piece : int {
    WPAWN = 0, WKNIGHT, WBISHOP, WROOK, WQUEEN, WKING,
    BPAWN, BKNIGHT, BBISHOP, BROOK, BQUEEN, BKING,
    NO_PIECE = 12
};

constexpr Piece makePiece(Color c, PieceType pt) { return Piece(int(c) * 6 + int(pt)); }
constexpr Color colorOf(Piece p) { return Color(int(p) / 6); }
constexpr PieceType typeOf(Piece p) { return PieceType(int(p) % 6); }

enum Square : int {
    SQ_A1 = 0, SQ_B1, SQ_C1, SQ_D1, SQ_E1, SQ_F1, SQ_G1, SQ_H1,
    SQ_A2, SQ_B2, SQ_C2, SQ_D2, SQ_E2, SQ_F2, SQ_G2, SQ_H2,
    SQ_A3, SQ_B3, SQ_C3, SQ_D3, SQ_E3, SQ_F3, SQ_G3, SQ_H3,
    SQ_A4, SQ_B4, SQ_C4, SQ_D4, SQ_E4, SQ_F4, SQ_G4, SQ_H4,
    SQ_A5, SQ_B5, SQ_C5, SQ_D5, SQ_E5, SQ_F5, SQ_G5, SQ_H5,
    SQ_A6, SQ_B6, SQ_C6, SQ_D6, SQ_E6, SQ_F6, SQ_G6, SQ_H6,
    SQ_A7, SQ_B7, SQ_C7, SQ_D7, SQ_E7, SQ_F7, SQ_G7, SQ_H7,
    SQ_A8, SQ_B8, SQ_C8, SQ_D8, SQ_E8, SQ_F8, SQ_G8, SQ_H8,
    SQ_NONE = -1
};

constexpr int fileOf(Square s) { return int(s) & 7; }
constexpr int rankOf(Square s) { return int(s) >> 3; }
constexpr Square makeSquare(int file, int rank) { return Square(rank * 8 + file); }
constexpr Square relativeSquare(Color c, Square s) { return c == WHITE ? s : Square(int(s) ^ 56); }
// Rank counted from the given side's own back rank (0..7).
constexpr int relativeRank(Color c, Square s) { return c == WHITE ? rankOf(s) : 7 - rankOf(s); }

inline std::string squareToString(Square s) {
    if (s == SQ_NONE) return "-";
    std::string r;
    r += char('a' + fileOf(s));
    r += char('1' + rankOf(s));
    return r;
}
inline Square parseSquare(const std::string& s) {
    if (s.size() != 2 || s[0] < 'a' || s[0] > 'h' || s[1] < '1' || s[1] > '8') return SQ_NONE;
    return makeSquare(s[0] - 'a', s[1] - '1');
}

// Move flags (stored in bits 15..18 of Move::raw)
enum MoveFlag : uint32_t {
    FLAG_CAPTURE = 1,
    FLAG_EP      = 2,
    FLAG_CASTLE  = 4,
    FLAG_DOUBLE  = 8
};

struct Move {
    uint32_t raw = 0;

    constexpr Move() = default;
    constexpr Move(int from, int to, int promo = 0, uint32_t flags = 0)
        : raw(uint32_t(from) | (uint32_t(to) << 6) | (uint32_t(promo) << 12) | (flags << 15)) {}

    constexpr int from() const { return int(raw & 63); }
    constexpr int to() const { return int((raw >> 6) & 63); }
    // 0 = no promotion, otherwise KNIGHT..QUEEN
    constexpr int promo() const { return int((raw >> 12) & 7); }
    constexpr uint32_t flags() const { return (raw >> 15) & 15; }
    constexpr bool isCapture() const { return (flags() & FLAG_CAPTURE) != 0; }
    constexpr bool isEnPassant() const { return (flags() & FLAG_EP) != 0; }
    constexpr bool isCastle() const { return (flags() & FLAG_CASTLE) != 0; }
    constexpr bool isDoublePush() const { return (flags() & FLAG_DOUBLE) != 0; }
    constexpr bool isPromotion() const { return promo() != 0; }
    constexpr bool isQuiet() const { return !isCapture() && !isPromotion(); }
    constexpr explicit operator bool() const { return raw != 0; }

    constexpr bool operator==(const Move& o) const { return raw == o.raw; }
    constexpr bool operator!=(const Move& o) const { return raw != o.raw; }

    static constexpr Move none() { return Move(); }
};

inline std::string moveToUci(Move m) {
    if (!m) return "0000";
    std::string s = squareToString(Square(m.from())) + squareToString(Square(m.to()));
    if (m.promo()) s += " nbrq"[m.promo()];
    return s;
}

// Compact TT move: from(6) | to(6) | promo(3) | castle(1)
inline uint16_t moveToTT(Move m) {
    return uint16_t(m.from() | (m.to() << 6) | (m.promo() << 12) | (m.isCastle() ? (1 << 15) : 0));
}
inline Move moveFromTT(uint16_t t) {
    return Move(t & 63, (t >> 6) & 63, (t >> 12) & 7, (t & (1 << 15)) ? FLAG_CASTLE : 0);
}

// Search score constants. Scores are centipawns from the side to move's view.
constexpr int VALUE_INFINITE = 32500;
constexpr int VALUE_MATE = 32000;
constexpr int VALUE_NONE = 32002;
constexpr int VALUE_DRAW = 0;
constexpr int VALUE_MATE_IN_MAX_PLY = VALUE_MATE - 2 * MAX_PLY;
constexpr int VALUE_MATE_BOUND = VALUE_MATE - MAX_PLY;
constexpr int VALUE_TB = 31000;
constexpr int VALUE_TB_WIN = 30000;
constexpr int VALUE_TB_LOSS = -30000;

inline constexpr int mateInMoves(int score) {
    return score > 0 ? (VALUE_MATE - score + 1) / 2 : -(VALUE_MATE + score + 1) / 2;
}

// Material values used by SEE and move ordering. The real evaluation has its own tables.
constexpr int PieceValueSEE[7] = { 100, 320, 330, 500, 900, 20000, 0 };

enum Bound : uint8_t { BOUND_NONE = 0, BOUND_UPPER = 1, BOUND_LOWER = 2, BOUND_EXACT = 3 };

enum CastlingRight : uint8_t {
    WHITE_OO  = 1,
    WHITE_OOO = 2,
    BLACK_OO  = 4,
    BLACK_OOO = 8
};

struct MoveList {
    Move moves[MAX_MOVES];
    int count = 0;
    void add(Move m) { moves[count++] = m; }
    Move* begin() { return moves; }
    Move* end() { return moves + count; }
    const Move* begin() const { return moves; }
    const Move* end() const { return moves + count; }
};

} // namespace ql

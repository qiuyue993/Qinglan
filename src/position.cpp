#include "position.h"
#include "nnue.h"
#include "nnue_sf.h"
#include <sstream>
#include <stdexcept>
#include <cstring>
#include <iostream>

namespace ql {

uint64_t ZPiece[12][64];
uint64_t ZCastle[16];
uint64_t ZEpFile[8];
uint64_t ZSide;

void initZobrist() {
    uint64_t s = 0x51A3F2C4D5E60718ULL;
    auto rnd = [&]() -> uint64_t {
        uint64_t z = (s += 0x9E3779B97F4A7C15ULL);
        z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
        z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
        return z ^ (z >> 31);
    };
    for (int p = 0; p < 12; ++p)
        for (int sq = 0; sq < 64; ++sq) ZPiece[p][sq] = rnd();
    for (int i = 0; i < 16; ++i) ZCastle[i] = rnd();
    for (int i = 0; i < 8; ++i) ZEpFile[i] = rnd();
    ZSide = rnd();
}

void initAll() {
    bb::init();
    initZobrist();
}

Position::Position() {
    std::fill(std::begin(board), std::end(board), NO_PIECE);
    std::memset(byType, 0, sizeof(byType));
    std::memset(byColor, 0, sizeof(byColor));
    occupied = 0;
    kingSq[WHITE] = kingSq[BLACK] = SQ_NONE;
    sideToMove = WHITE;
    epSquare = SQ_NONE;
    castling = 0;
    halfmoveClock = 0;
    fullmoveNumber = 1;
    key = 0;
}

void Position::setStartpos() {
    setFen("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1");
}

uint8_t Position::castleLossMask(Square s) {
    switch (s) {
    case SQ_A1: return uint8_t(~WHITE_OOO);
    case SQ_E1: return uint8_t(~(WHITE_OO | WHITE_OOO));
    case SQ_H1: return uint8_t(~WHITE_OO);
    case SQ_A8: return uint8_t(~BLACK_OOO);
    case SQ_E8: return uint8_t(~(BLACK_OO | BLACK_OOO));
    case SQ_H8: return uint8_t(~BLACK_OO);
    default: return 0xFF;
    }
}

void Position::setFen(const std::string& fenStr) {
    std::istringstream ss(fenStr);
    std::string placement, sideStr, castleStr, epStr;
    if (!(ss >> placement >> sideStr >> castleStr >> epStr))
        throw std::invalid_argument("FEN is missing required fields");
    int hm = 0, fm = 1;
    if (ss >> hm) {
        if (!(ss >> fm)) fm = 1;
    }
    if (hm < 0 || fm < 1) throw std::invalid_argument("invalid FEN move counters");

    std::fill(std::begin(board), std::end(board), NO_PIECE);
    std::memset(byType, 0, sizeof(byType));
    std::memset(byColor, 0, sizeof(byColor));
    occupied = 0;
    kingSq[WHITE] = kingSq[BLACK] = SQ_NONE;
    sideToMove = WHITE;
    epSquare = SQ_NONE;
    castling = 0;
    halfmoveClock = hm;
    fullmoveNumber = fm;
    key = 0;
    nnueStamp = 0;
    nnueSfStamp = 0;
    history.clear();

    int rank = 7, file = 0;
    for (char c : placement) {
        if (c == '/') {
            if (file != 8) throw std::invalid_argument("invalid FEN rank width");
            --rank;
            file = 0;
            if (rank < 0) throw std::invalid_argument("too many FEN ranks");
        } else if (c >= '1' && c <= '8') {
            file += c - '0';
            if (file > 8) throw std::invalid_argument("invalid FEN file count");
        } else {
            PieceType pt;
            switch (c) {
            case 'p': case 'P': pt = PAWN; break;
            case 'n': case 'N': pt = KNIGHT; break;
            case 'b': case 'B': pt = BISHOP; break;
            case 'r': case 'R': pt = ROOK; break;
            case 'q': case 'Q': pt = QUEEN; break;
            case 'k': case 'K': pt = KING; break;
            default: throw std::invalid_argument("invalid FEN piece character");
            }
            if (file > 7 || rank < 0) throw std::invalid_argument("invalid FEN placement");
            Color pcColor = (c >= 'A' && c <= 'Z') ? WHITE : BLACK;
            Piece pc = makePiece(pcColor, pt);
            Square s = makeSquare(file, rank);
            board[int(s)] = pc;
            byType[pt] |= bb::squareBB(s);
            byColor[pcColor] |= bb::squareBB(s);
            occupied |= bb::squareBB(s);
            if (pt == KING) kingSq[pcColor] = s;
            ++file;
        }
    }
    if (rank != 0 || file != 8) throw std::invalid_argument("invalid FEN board layout");
    if (kingSq[WHITE] == SQ_NONE || kingSq[BLACK] == SQ_NONE)
        throw std::invalid_argument("FEN must contain both kings");

    if (sideStr == "w") sideToMove = WHITE;
    else if (sideStr == "b") sideToMove = BLACK;
    else throw std::invalid_argument("invalid FEN side to move");

    if (castleStr != "-") {
        for (char c : castleStr) {
            switch (c) {
            case 'K': castling |= WHITE_OO; break;
            case 'Q': castling |= WHITE_OOO; break;
            case 'k': castling |= BLACK_OO; break;
            case 'q': castling |= BLACK_OOO; break;
            default: throw std::invalid_argument("invalid FEN castling field");
            }
        }
    }

    if (epStr != "-") {
        Square s = parseSquare(epStr);
        if (s == SQ_NONE) throw std::invalid_argument("invalid FEN en-passant square");
        epSquare = int8_t(s);
    }

    key = computeKeyFromScratch();
    history.push_back(makeState(NO_PIECE, false));
}

uint64_t Position::computeKeyFromScratch() const {
    uint64_t k = 0;
    for (int sq = 0; sq < 64; ++sq)
        if (board[sq] != NO_PIECE) k ^= ZPiece[board[sq]][sq];
    k ^= ZCastle[castling];
    if (sideToMove == BLACK) k ^= ZSide;
    if (epSquare != SQ_NONE &&
        (bb::PawnAttacks[~sideToMove][int(epSquare)] & pieces(sideToMove, PAWN)))
        k ^= ZEpFile[fileOf(Square(epSquare))];
    return k;
}

std::string Position::fen() const {
    std::string out;
    static const char* names = "PNBRQKpnbrqk";
    for (int r = 7; r >= 0; --r) {
        int empty = 0;
        for (int f = 0; f < 8; ++f) {
            Piece p = board[r * 8 + f];
            if (p == NO_PIECE) { ++empty; continue; }
            if (empty) { out += char('0' + empty); empty = 0; }
            out += names[int(p)];
        }
        if (empty) out += char('0' + empty);
        if (r) out += '/';
    }
    out += sideToMove == WHITE ? " w " : " b ";
    std::string cr;
    if (castling & WHITE_OO) cr += 'K';
    if (castling & WHITE_OOO) cr += 'Q';
    if (castling & BLACK_OO) cr += 'k';
    if (castling & BLACK_OOO) cr += 'q';
    out += cr.empty() ? "-" : cr;
    out += ' ';
    out += epSquare == SQ_NONE ? "-" : squareToString(Square(epSquare));
    out += ' ' + std::to_string(halfmoveClock) + ' ' + std::to_string(fullmoveNumber);
    return out;
}

void Position::print() const {
    static const char* names = "PNBRQKpnbrqk";
    for (int r = 7; r >= 0; --r) {
        std::cout << (r + 1) << "  ";
        for (int f = 0; f < 8; ++f) {
            Piece p = board[r * 8 + f];
            std::cout << (p == NO_PIECE ? '.' : names[int(p)]) << ' ';
        }
        std::cout << '\n';
    }
    std::cout << "   a b c d e f g h\n";
    std::cout << "FEN: " << fen() << "\n";
    std::cout << "key: " << std::hex << key << std::dec << "\n";
}

Bitboard Position::attackersTo(Square s, Bitboard occ) const {
    return (bb::PawnAttacks[BLACK][int(s)] & byColor[WHITE] & byType[PAWN])
         | (bb::PawnAttacks[WHITE][int(s)] & byColor[BLACK] & byType[PAWN])
         | (bb::KnightAttacks[int(s)] & byType[KNIGHT])
         | (bb::KingAttacks[int(s)] & byType[KING])
         | (bb::bishopAttacks(s, occ) & (byType[BISHOP] | byType[QUEEN]))
         | (bb::rookAttacks(s, occ) & (byType[ROOK] | byType[QUEEN]));
}

void Position::generateMoves(MoveList& list, bool tacticalOnly) const {
    list.count = 0;
    const Color us = sideToMove, them = ~us;
    const Bitboard own = byColor[us], opp = byColor[them], occNow = occupied;
    const Square ksq = kingSq[us];
    const Bitboard checkerBB = history.back().checkers;
    const bool inCheck = checkerBB != 0;
    const bool doubleCheck = inCheck && (checkerBB & (checkerBB - 1)) != 0;
    const Bitboard theirPieces = byColor[them];
    const Bitboard ownPawns = byType[PAWN] & own;
    const Bitboard kingOcc = occNow ^ bb::squareBB(ksq);
    const Bitboard promoMask = us == WHITE ? bb::RANK_8 : bb::RANK_1;
    const int up = us == WHITE ? 8 : -8;
    const int startRank = us == WHITE ? 1 : 6;

    auto attackedWith = [&](Square s, Bitboard occ) {
        return (attackersTo(s, occ) & theirPieces) != 0;
    };

    // King moves. The king is removed from the occupancy so x-ray attacks
    // through its old square are taken into account.
    {
        Bitboard km = bb::KingAttacks[int(ksq)] & ~own;
        if (tacticalOnly) km &= opp;
        while (km) {
            Square to = bb::popLsb(km);
            if (attackedWith(to, kingOcc)) continue;
            list.add(Move(int(ksq), int(to), 0, (opp & bb::squareBB(to)) ? FLAG_CAPTURE : 0));
        }
    }

    // Castling. F1/G1 (or D1/C1) attacks are tested with the king removed from
    // E1/E8, since the king's departure can uncover a slider attack.
    if (!tacticalOnly && !inCheck) {
        if (us == WHITE) {
            if ((castling & WHITE_OO) && board[SQ_E1] == WKING && board[SQ_H1] == WROOK &&
                !(occNow & (bb::squareBB(SQ_F1) | bb::squareBB(SQ_G1))) &&
                !attackedWith(SQ_E1, occNow) && !attackedWith(SQ_F1, kingOcc) &&
                !attackedWith(SQ_G1, kingOcc))
                list.add(Move(SQ_E1, SQ_G1, 0, FLAG_CASTLE));
            if ((castling & WHITE_OOO) && board[SQ_E1] == WKING && board[SQ_A1] == WROOK &&
                !(occNow & (bb::squareBB(SQ_B1) | bb::squareBB(SQ_C1) | bb::squareBB(SQ_D1))) &&
                !attackedWith(SQ_E1, occNow) && !attackedWith(SQ_D1, kingOcc) &&
                !attackedWith(SQ_C1, kingOcc))
                list.add(Move(SQ_E1, SQ_C1, 0, FLAG_CASTLE));
        } else {
            if ((castling & BLACK_OO) && board[SQ_E8] == BKING && board[SQ_H8] == BROOK &&
                !(occNow & (bb::squareBB(SQ_F8) | bb::squareBB(SQ_G8))) &&
                !attackedWith(SQ_E8, occNow) && !attackedWith(SQ_F8, kingOcc) &&
                !attackedWith(SQ_G8, kingOcc))
                list.add(Move(SQ_E8, SQ_G8, 0, FLAG_CASTLE));
            if ((castling & BLACK_OOO) && board[SQ_E8] == BKING && board[SQ_A8] == BROOK &&
                !(occNow & (bb::squareBB(SQ_B8) | bb::squareBB(SQ_C8) | bb::squareBB(SQ_D8))) &&
                !attackedWith(SQ_E8, occNow) && !attackedWith(SQ_D8, kingOcc) &&
                !attackedWith(SQ_C8, kingOcc))
                list.add(Move(SQ_E8, SQ_C8, 0, FLAG_CASTLE));
        }
    }

    if (doubleCheck) return;

    // Pinned pieces: a single own blocker between the king and an enemy slider.
    Bitboard pinned = 0;
    {
        const Bitboard snipers =
            ((bb::rookAttacks(ksq, 0) & (byType[ROOK] | byType[QUEEN])) |
             (bb::bishopAttacks(ksq, 0) & (byType[BISHOP] | byType[QUEEN]))) & theirPieces;
        Bitboard s = snipers;
        while (s) {
            Square sniper = bb::popLsb(s);
            Bitboard b = bb::Between[int(ksq)][int(sniper)] & occNow;
            if (b && !(b & (b - 1)) && (b & own)) pinned |= b;
        }
    }

    Bitboard allowed = ~0ULL;
    if (inCheck) {
        Square checkerSq = bb::lsb(checkerBB);
        allowed = checkerBB | bb::Between[int(ksq)][int(checkerSq)];
    }

    // Pawns
    {
        Bitboard pawns = ownPawns;
        while (pawns) {
            Square from = bb::popLsb(pawns);
            Bitboard pinMask = (pinned & bb::squareBB(from)) ? bb::Line[int(ksq)][int(from)] : ~0ULL;
            int to1 = int(from) + up;
            if (to1 >= 0 && to1 < 64 && !(occNow & bb::squareBB(Square(to1)))) {
                Bitboard t1 = bb::squareBB(Square(to1));
                if (t1 & allowed & pinMask) {
                    if (t1 & promoMask) {
                        for (int p = KNIGHT; p <= QUEEN; ++p)
                            list.add(Move(int(from), to1, p, 0));
                    } else if (!tacticalOnly) {
                        list.add(Move(int(from), to1, 0, 0));
                    }
                }
                if (rankOf(from) == startRank && !tacticalOnly) {
                    int to2 = int(from) + 2 * up;
                    Bitboard t2 = bb::squareBB(Square(to2));
                    if (!(occNow & t2) && (t2 & allowed & pinMask))
                        list.add(Move(int(from), to2, 0, FLAG_DOUBLE));
                }
            }
            for (int df = -1; df <= 1; df += 2) {
                int nf = fileOf(from) + df;
                if (nf < 0 || nf > 7) continue;
                int to = int(from) + up + df;
                if (to < 0 || to >= 64) continue;
                Bitboard tb = bb::squareBB(Square(to));
                if (!(tb & opp) || !(tb & allowed & pinMask)) continue;
                if (tb & promoMask) {
                    for (int p = KNIGHT; p <= QUEEN; ++p)
                        list.add(Move(int(from), to, p, FLAG_CAPTURE));
                } else {
                    list.add(Move(int(from), to, 0, FLAG_CAPTURE));
                }
            }
        }
    }

    // En passant needs a full legality test: removing both pawns can uncover a
    // rank or diagonal attack on the king. It is rare, so a local copy is fine.
    if (epSquare != SQ_NONE) {
        Bitboard attackers = bb::PawnAttacks[them][int(epSquare)] & ownPawns;
        while (attackers) {
            Square from = bb::popLsb(attackers);
            Move m(int(from), int(epSquare), 0, FLAG_CAPTURE | FLAG_EP);
            Position copy(*this);
            copy.makeMove(m);
            if (copy.isLegalAfterMake()) list.add(m);
        }
    }

    // Knights, bishops, rooks and queens
    const Bitboard destMask = (tacticalOnly ? opp : ~own) & allowed;
    for (int pt = KNIGHT; pt <= QUEEN; ++pt) {
        Bitboard b = byType[pt] & own;
        while (b) {
            Square from = bb::popLsb(b);
            Bitboard dest = bb::attacks(PieceType(pt), from, occNow) & destMask;
            if (pinned & bb::squareBB(from)) dest &= bb::Line[int(ksq)][int(from)];
            while (dest) {
                Square to = bb::popLsb(dest);
                list.add(Move(int(from), int(to), 0, (opp & bb::squareBB(to)) ? FLAG_CAPTURE : 0));
            }
        }
    }
}

void Position::makeMove(Move m) {
    const Color us = sideToMove, them = ~us;
    const int from = m.from(), to = m.to();
    const uint32_t fl = m.flags();
    const Piece moving = board[from];
    const PieceType pt = typeOf(moving);
    Piece placedAfter = m.promo() ? makePiece(us, PieceType(m.promo())) : moving;
    Piece captured = NO_PIECE;
    Square capSq = SQ_NONE;

    // Remove old hash state components
    if (epHashable()) key ^= ZEpFile[fileOf(Square(epSquare))];
    key ^= ZCastle[castling];
    key ^= ZSide;

    int newHalfmove = halfmoveClock + 1;

    removePiece(Square(from));
    if (fl & FLAG_EP) {
        capSq = Square(us == WHITE ? to - 8 : to + 8);
        captured = removePiece(capSq);
        placedAfter = moving;
        putPiece(moving, Square(to));
    } else {
        if (board[to] != NO_PIECE) {
            captured = removePiece(Square(to));
            capSq = Square(to);
        }
        putPiece(placedAfter, Square(to));
    }

    if (fl & FLAG_CASTLE) {
        bool kingSide = to > from;
        Square rookFrom = makeSquare(kingSide ? 7 : 0, rankOf(Square(from)));
        Square rookTo = makeSquare(kingSide ? 5 : 3, rankOf(Square(from)));
        Piece rook = removePiece(rookFrom);
        putPiece(rook, rookTo);
    }

    if (pt == PAWN || captured != NO_PIECE) newHalfmove = 0;

    uint8_t newCastling = uint8_t(castling & castleLossMask(Square(from)) & castleLossMask(Square(to)));
    int newEp = SQ_NONE;
    if ((fl & FLAG_DOUBLE) && pt == PAWN)
        newEp = us == WHITE ? from + 8 : from - 8;

    if (us == BLACK) ++fullmoveNumber;
    sideToMove = them;
    halfmoveClock = newHalfmove;
    epSquare = int8_t(newEp);
    castling = newCastling;

    if (newEp != SQ_NONE &&
        (bb::PawnAttacks[~sideToMove][newEp] & pieces(sideToMove, PAWN)))
        key ^= ZEpFile[fileOf(Square(newEp))];
    key ^= ZCastle[castling];

    history.push_back(makeState(captured, false));
    nnue::afterMakeMove(*this, m, moving, placedAfter, captured, capSq);
    nnue_sf::afterMakeMove(*this, m, moving, placedAfter, captured, capSq);
}

void Position::unmakeMove(Move m) {
    StateInfo cur = history.back();
    history.pop_back();

    const Color us = ~sideToMove; // side that made the move
    const Color them = sideToMove;
    const int from = m.from(), to = m.to();
    const uint32_t fl = m.flags();
    const Piece placedBefore = board[to];

    if (m.promo()) {
        removePiece(Square(to));
        putPiece(makePiece(us, PAWN), Square(from));
    } else {
        Piece moved = removePiece(Square(to));
        putPiece(moved, Square(from));
    }

    if (fl & FLAG_EP) {
        Square epCapSq = Square(us == WHITE ? to - 8 : to + 8);
        putPiece(makePiece(them, PAWN), epCapSq);
    } else if (cur.captured != NO_PIECE) {
        putPiece(cur.captured, Square(to));
    }

    if (fl & FLAG_CASTLE) {
        bool kingSide = to > from;
        Square rookFrom = makeSquare(kingSide ? 7 : 0, rankOf(Square(from)));
        Square rookTo = makeSquare(kingSide ? 5 : 3, rankOf(Square(from)));
        Piece rook = removePiece(rookTo);
        putPiece(rook, rookFrom);
    }

    sideToMove = us;
    if (us == BLACK) --fullmoveNumber;

    const StateInfo& prev = history.back();
    key = prev.key;
    epSquare = prev.epSquare;
    castling = prev.castling;
    halfmoveClock = prev.halfmove;
    Square capSq = SQ_NONE;
    if (fl & FLAG_EP) capSq = Square(us == WHITE ? to - 8 : to + 8);
    else if (cur.captured != NO_PIECE) capSq = Square(to);
    nnue::afterUnmakeMove(*this, m, placedBefore, board[from], cur.captured, capSq);
    nnue_sf::afterUnmakeMove(*this, m, placedBefore, board[from], cur.captured, capSq);
}

void Position::makeNullMove() {
    if (epHashable()) key ^= ZEpFile[fileOf(Square(epSquare))];
    key ^= ZSide;
    epSquare = SQ_NONE;
    ++halfmoveClock;
    sideToMove = ~sideToMove;
    history.push_back(makeState(NO_PIECE, true));
}

void Position::unmakeNullMove() {
    history.pop_back();
    sideToMove = ~sideToMove;
    const StateInfo& prev = history.back();
    key = prev.key;
    epSquare = prev.epSquare;
    castling = prev.castling;
    halfmoveClock = prev.halfmove;
}

bool Position::isRepetition() const {
    const int end = int(history.size()) - 1;
    const int hm = std::min(halfmoveClock, end);
    for (int i = end - 2; i >= 0 && (end - i) <= hm; i -= 2)
        if (history[i].key == key) return true;
    return false;
}

bool Position::hasInsufficientMaterial() const {
    if (byType[PAWN] | byType[ROOK] | byType[QUEEN]) return false;
    Bitboard minors = byType[KNIGHT] | byType[BISHOP];
    int wm = bb::popcount(byColor[WHITE] & minors);
    int bm = bb::popcount(byColor[BLACK] & minors);
    if (wm <= 1 && bm <= 1) return true; // K vs K, K+minor vs K, or one minor each
    if (bm == 0 && wm == 2 && bb::popcount(byColor[WHITE] & byType[KNIGHT]) == 2) return true;
    if (wm == 0 && bm == 2 && bb::popcount(byColor[BLACK] & byType[KNIGHT]) == 2) return true;
    return false;
}

bool Position::hasLegalMove() {
    MoveList list;
    generateMoves(list);
    return list.count > 0;
}

bool Position::findLegalMove(Move candidate, Move& out) {
    MoveList list;
    generateMoves(list);
    for (Move m : list) {
        if (m.from() != candidate.from() || m.to() != candidate.to() || m.promo() != candidate.promo())
            continue;
        out = m;
        return true;
    }
    return false;
}

bool Position::isLegalMove(Move candidate) {
    Move out;
    return findLegalMove(candidate, out);
}

int Position::see(Move m) const {
    return seeWithColor(m, sideToMove);
}

int Position::seeWithColor(Move m, Color us) const {
    if (m.isCastle()) return 0;
    const Color them = ~us;
    const Square from = Square(m.from()), to = Square(m.to());
    const Piece moving = board[int(from)];
    const PieceType mpt = typeOf(moving);

    int C[34];
    int n = 1;
    Square capSq = SQ_NONE;
    if (m.isEnPassant()) {
        C[0] = PieceValueSEE[PAWN];
        capSq = Square(us == WHITE ? int(to) - 8 : int(to) + 8);
    } else if (board[int(to)] != NO_PIECE) {
        C[0] = PieceValueSEE[typeOf(board[int(to)])];
    } else {
        C[0] = 0;
    }
    if (m.promo()) C[0] += PieceValueSEE[m.promo()] - PieceValueSEE[PAWN];

    Bitboard occ2 = occupied ^ bb::squareBB(from);
    if (capSq != SQ_NONE) occ2 ^= bb::squareBB(capSq);
    else if (board[int(to)] != NO_PIECE) occ2 ^= bb::squareBB(to);

    int onTarget = m.promo() ? PieceValueSEE[m.promo()] : PieceValueSEE[mpt];
    Color side = them;
    while (n < 33) {
        Bitboard att = attackersTo(to, occ2) & occ2 & byColor[side];
        if (!att) break;
        PieceType apt = NO_PIECE_TYPE;
        Square asq = SQ_NONE;
        for (int t = PAWN; t <= KING; ++t) {
            Bitboard x = att & byType[t];
            if (x) { apt = PieceType(t); asq = bb::lsb(x); break; }
        }
        C[n++] = onTarget;
        onTarget = PieceValueSEE[int(apt)];
        occ2 ^= bb::squareBB(asq);
        side = ~side;
    }

    int v = 0;
    for (int i = n - 1; i >= 1; --i) v = std::max(0, C[i] - v);
    return C[0] - v;
}

bool Position::givesDirectCheck(Move m) const {
    if (m.isCastle()) return false;
    const Color us = sideToMove, them = ~us;
    const int from = m.from(), to = m.to();
    if (from < 0 || from >= 64 || to < 0 || to >= 64 || from == to) return false;
    const Piece moving = board[from];
    if (moving == NO_PIECE) return false;
    const PieceType pt = m.promo() ? PieceType(m.promo()) : typeOf(moving);
    const Bitboard kingBB = bb::squareBB(kingSq[them]);
    switch (pt) {
    case PAWN:
        return (bb::PawnAttacks[us][to] & kingBB) != 0;
    case KNIGHT:
        return (bb::KnightAttacks[to] & kingBB) != 0;
    case BISHOP:
    case ROOK:
    case QUEEN: {
        Bitboard occ2 = occupied ^ bb::squareBB(Square(from));
        return (bb::attacks(pt, Square(to), occ2) & kingBB) != 0;
    }
    default:
        return false;
    }
}

uint64_t Position::perft(int depth) {
    if (depth <= 0) return 1;
    MoveList list;
    generateMoves(list);
    if (depth == 1) return uint64_t(list.count);
    uint64_t nodes = 0;
    for (Move m : list) {
        makeMove(m);
        nodes += perft(depth - 1);
        unmakeMove(m);
    }
    return nodes;
}

} // namespace ql

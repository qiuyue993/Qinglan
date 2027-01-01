// Core correctness tests: incremental state, FEN round-trip, move generation (perft), SEE.
#include "position.h"
#include <iostream>
#include <vector>
#include <string>
#include <random>
#include <chrono>

using namespace ql;

static int failures = 0;
#define CHECK(cond, msg) do { if (!(cond)) { std::cout << "FAIL: " << (msg) << " [" << __FILE__ << ":" << __LINE__ << "]\n"; ++failures; } } while (0)

struct PerftCase { const char* name; const char* fen; std::vector<uint64_t> expected; };

static void checkPerft(const PerftCase& tc) {
    Position p;
    p.setFen(tc.fen);
    uint64_t total = 0;
    auto t0 = std::chrono::steady_clock::now();
    for (size_t d = 1; d <= tc.expected.size(); ++d) {
        auto s = std::chrono::steady_clock::now();
        uint64_t n = p.perft(int(d));
        auto e = std::chrono::steady_clock::now();
        double ms = std::chrono::duration<double, std::milli>(e - s).count();
        total += n;
        bool ok = n == tc.expected[d - 1];
        std::cout << (ok ? "ok   " : "FAIL ") << tc.name << " depth " << d << ": " << n
                  << " expected " << tc.expected[d - 1] << " (" << ms << " ms)\n";
        if (!ok) ++failures;
        if (p.fen() != std::string(tc.fen)) { std::cout << "FAIL: FEN changed during perft\n"; ++failures; }
        if (p.key != p.computeKeyFromScratch()) { std::cout << "FAIL: key changed during perft\n"; ++failures; }
    }
    (void)total;
    (void)t0;
}

static void incrementalTest(int plies) {
    Position p;
    p.setStartpos();
    std::mt19937_64 rng(12345);
    std::vector<std::string> fens;
    for (int i = 0; i < plies; ++i) {
        fens.push_back(p.fen());
        MoveList list;
        p.generateMoves(list);
        std::vector<Move> legal;
        for (Move m : list) {
            p.makeMove(m);
            if (p.isLegalAfterMake()) legal.push_back(m);
            p.unmakeMove(m);
        }
        if (legal.empty()) break;
        Move m = legal[rng() % legal.size()];
        uint64_t beforeKey = p.key;
        std::string beforeFen = p.fen();
        int beforeHist = int(p.history.size());
        p.makeMove(m);
        CHECK(p.isLegalAfterMake(), "random legal move stays legal");
        CHECK(p.key == p.computeKeyFromScratch(), "incremental key after make");
        uint64_t afterKey = p.key;
        std::string afterFen = p.fen();
        p.unmakeMove(m);
        CHECK(p.fen() == beforeFen, "fen restored by unmake");
        CHECK(p.key == beforeKey, "key restored by unmake");
        CHECK(int(p.history.size()) == beforeHist, "history size restored");
        CHECK(p.key == p.computeKeyFromScratch(), "key after unmake");
        p.makeMove(m);
        CHECK(p.fen() == afterFen && p.key == afterKey, "make/unmake/make reproducible");
    }
}

static void fuzzTest(int games, int maxPlies) {
    std::mt19937_64 rng(987654321);
    for (int g = 0; g < games; ++g) {
        Position p;
        p.setStartpos();
        for (int ply = 0; ply < maxPlies; ++ply) {
            CHECK(p.key == p.computeKeyFromScratch(), "fuzz key matches scratch");
            MoveList list;
            p.generateMoves(list);
            std::vector<Move> legal;
            for (Move m : list) {
                std::string before = p.fen();
                uint64_t beforeKey = p.key;
                p.makeMove(m);
                CHECK(p.key == p.computeKeyFromScratch(), "fuzz key after make");
                if (p.isLegalAfterMake()) legal.push_back(m);
                p.unmakeMove(m);
                if (p.fen() != before || p.key != beforeKey) {
                    std::cout << "FAIL: fuzz unmake mismatch after " << moveToUci(m) << " at " << before << "\n";
                    ++failures;
                    return;
                }
            }
            if (legal.empty()) break;
            Move m = legal[rng() % legal.size()];
            p.makeMove(m);
            if (p.lastMoveWasNull()) { std::cout << "FAIL: unexpected null flag\n"; ++failures; }
        }
    }
}

int main(int argc, char** argv) {
    std::cout.setf(std::ios::unitbuf);
    initAll();
    std::cout << "=== Core tests ===\n";

    // FEN round-trip
    const char* fens[] = {
        "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
        "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1",
        "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1",
        "r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1",
        "rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8",
        "r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10",
        "4k3/8/8/8/8/8/8/4K3 w - - 0 1"
    };
    for (const char* f : fens) {
        Position p; p.setFen(f);
        CHECK(p.fen() == f, std::string("FEN round-trip: ") + f);
        CHECK(p.key == p.computeKeyFromScratch(), std::string("initial key: ") + f);
    }

    // SEE sanity checks
    {
        Position p;
        p.setFen("4k3/8/2p5/3p4/4P3/8/8/4K3 w - - 0 1");
        Move m;
        CHECK(p.findLegalMove(Move(SQ_E4, SQ_D5, 0, FLAG_CAPTURE), m), "find exd5");
        CHECK(p.see(m) == 0, "SEE pawn takes defended pawn = 0");
        Position q;
        q.setFen("4k3/4r3/8/8/8/8/4r3/4K3 w - - 0 1");
        CHECK(q.see(Move(SQ_E1, SQ_E2, 0, FLAG_CAPTURE)) < 0, "king capturing defended rook is bad for SEE");
        Position r;
        r.setFen("4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1");
        CHECK(r.see(Move(SQ_E4, SQ_D5, 0, FLAG_CAPTURE)) == 100, "free pawn SEE = +100");
        Position s;
        s.setFen("4k3/8/8/3r4/4P3/8/8/4K3 w - - 0 1");
        CHECK(s.see(Move(SQ_E4, SQ_D5, 0, FLAG_CAPTURE)) == 500, "undefended rook SEE = +500");
    }

    // Legal move generator edge cases (reference counts from python-chess)
    {
        struct LegalCase { const char* fen; int count; const char* mustHave; const char* mustNot; };
        const LegalCase cases[] = {
            // En passant would expose the king along the fifth rank: illegal.
            { "8/8/8/K2pP2r/8/8/8/7k w - d6 0 1", 6, "e5e6", "e5d6" },
            // Both sides may castle on an otherwise empty board.
            { "r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1", 26, "e1g1", nullptr },
            // Double check: only king moves are legal (3 of them).
            { "4r1k1/8/8/8/1b6/8/8/4K3 w - - 0 1", 3, "e1d1", "e1e2" },
            // Single rook check: king moves and captures; no interpositions exist.
            { "4k3/8/8/8/8/8/4r3/4K3 w - - 0 1", 3, "e1e2", "e1d2" },
            { "4k3/8/8/8/8/8/8/R3K2R w KQ - 0 1", 26, "e1c1", nullptr }
        };
        for (const auto& tc : cases) {
            Position p;
            p.setFen(tc.fen);
            MoveList ml;
            p.generateMoves(ml);
            CHECK(ml.count == tc.count, std::string("legal move count for ") + tc.fen);
            bool has = false, hasNot = true;
            for (Move m : ml) {
                std::string u = moveToUci(m);
                if (tc.mustHave && u == tc.mustHave) has = true;
                if (tc.mustNot && u == tc.mustNot) hasNot = false;
            }
            if (tc.mustHave) CHECK(has, std::string("legal generator should include ") + tc.mustHave);
            if (tc.mustNot) CHECK(hasNot, std::string("legal generator must exclude ") + tc.mustNot);
        }
        Position p;
        p.setFen("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1");
        MoveList ml;
        p.generateMoves(ml);
        int castles = 0;
        for (Move m : ml) if (m.isCastle()) ++castles;
        CHECK(castles == 2, "both white castles generated");
    }

    incrementalTest(150);
    fuzzTest(30, 120);
    std::cout << (failures ? "Basic state tests had failures\n" : "Basic state tests passed\n");

    int maxDepth = argc > 1 ? std::atoi(argv[1]) : 0; // 0 = quick suite, 1 = full suite
    std::vector<PerftCase> cases = {
        { "startpos", "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
          { 20, 400, 8902, 197281, 4865609 } },
        { "kiwipete", "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1",
          { 48, 2039, 97862, 4085603 } },
        { "pos3", "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1",
          { 14, 191, 2812, 43238, 674624 } },
        { "pos4", "r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1",
          { 6, 264, 9467, 422333 } },
        { "pos5", "rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8",
          { 44, 1486, 62379, 2103487 } },
        { "pos6", "r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10",
          { 46, 2079, 89890, 3894594 } }
    };
    if (maxDepth == 1) {
        cases[0].expected = { 20, 400, 8902, 197281, 4865609, 119060324 };
        cases[1].expected = { 48, 2039, 97862, 4085603, 193690690 };
        cases[2].expected = { 14, 191, 2812, 43238, 674624, 11030083 };
        cases[3].expected = { 6, 264, 9467, 422333, 15833292 };
        cases[4].expected = { 44, 1486, 62379, 2103487, 89941194 };
        cases[5].expected = { 46, 2079, 89890, 3894594, 164075551 };
    }
    for (auto& c : cases) checkPerft(c);

    if (failures == 0) std::cout << "ALL CORE TESTS PASSED\n";
    else std::cout << failures << " CORE TEST FAILURE(S)\n";
    return failures ? 1 : 0;
}

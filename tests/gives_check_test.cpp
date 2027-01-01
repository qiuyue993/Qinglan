// Verify the fast pre-move check detector against makeMove()/inCheck()/unmakeMove().
#include "gives_check.h"
#include "position.h"
#include <iostream>
#include <random>
#include <string>
#include <vector>

using namespace ql;

static long long tested = 0;
static int failures = 0;

static void testTree(Position& p, int depth) {
    MoveList list;
    p.generateMoves(list);
    for (Move m : list) {
        const std::string fen = p.fen();
        const bool fast = givesCheck(p, m);
        p.makeMove(m);
        const bool slow = p.inCheck();
        p.unmakeMove(m);
        ++tested;
        if (fast != slow) {
            ++failures;
            if (failures <= 30)
                std::cout << "FAIL fen=" << fen << " move=" << moveToUci(m)
                          << " fast=" << fast << " slow=" << slow << "\n";
        }
        if (depth > 1) {
            p.makeMove(m);
            testTree(p, depth - 1);
            p.unmakeMove(m);
        }
    }
}

int main() {
    initAll();
    const std::vector<std::pair<const char*, int>> cases = {
        { "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", 3 },
        { "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1", 2 },
        { "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1", 3 },
        { "r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1", 3 },
        { "rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8", 2 },
        { "r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10", 2 },
        { "rnbqkbnr/ppp1pppp/8/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 3", 3 },
        { "8/8/8/8/k2Pp2Q/8/8/4K3 w - e5 0 1", 3 },
        { "8/P7/8/8/8/8/8/4K2k w - - 0 1", 3 },
        { "r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1", 3 },
        { "4k3/8/8/8/8/8/8/R3K2R b KQ - 0 1", 3 },
        { "8/8/8/8/8/8/2k1P3/4K3 w - - 0 1", 4 }
    };

    for (const auto& tc : cases) {
        Position p;
        p.setFen(tc.first);
        std::cout << "checking " << tc.first << " depth " << tc.second << "\n";
        testTree(p, tc.second);
    }

    // Random walks from several positions, checking every legal move at each node.
    std::mt19937_64 rng(20270101);
    const std::vector<const char*> walkFens = {
        "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
        "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1",
        "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1",
        "r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1"
    };
    for (const char* fen : walkFens) {
        for (int game = 0; game < 12; ++game) {
            Position p;
            p.setFen(fen);
            for (int ply = 0; ply < 40; ++ply) {
                MoveList list;
                p.generateMoves(list);
                if (list.count == 0) break;
                for (Move m : list) {
                    const std::string f = p.fen();
                    const bool fast = givesCheck(p, m);
                    p.makeMove(m);
                    const bool slow = p.inCheck();
                    p.unmakeMove(m);
                    ++tested;
                    if (fast != slow) {
                        ++failures;
                        if (failures <= 30)
                            std::cout << "FAIL fen=" << f << " move=" << moveToUci(m)
                                      << " fast=" << fast << " slow=" << slow << "\n";
                    }
                }
                const Move m = list.moves[rng() % list.count];
                p.makeMove(m);
            }
        }
    }

    std::cout << "tested " << tested << " legal moves, failures " << failures << "\n";
    std::cout << (failures ? "GIVES_CHECK TEST FAILED\n" : "GIVES_CHECK TEST PASSED\n");
    return failures ? 1 : 0;
}

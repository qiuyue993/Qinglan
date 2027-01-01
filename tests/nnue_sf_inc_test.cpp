// Development test: SFNNv1 incremental accumulators must match a full rebuild
// across make/unmake, including king moves, castling, en passant and promotions.
#include "position.h"
#include "nnue_sf.h"

#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <random>
#include <string>
#include <vector>

using namespace ql;

namespace {

std::mt19937 rng(20261229);
uint64_t checks = 0;

void check(Position& pos, const char* where) {
    ++checks;
    const float diff = nnue_sf::verifyAccumulators(pos);
    if (diff < 0.0f || diff > 1e-4f) {
        std::fprintf(stderr, "FAIL %s: max accumulator diff = %g\n", where, diff);
        std::exit(1);
    }
}

Move findMove(Position& pos, const std::string& uci) {
    const int from = parseSquare(uci.substr(0, 2));
    const int to = parseSquare(uci.substr(2, 2));
    int promo = 0;
    if (uci.size() >= 5) promo = int(std::string(" nbrq").find(uci[4]));
    Move actual;
    if (from == SQ_NONE || to == SQ_NONE || !pos.findLegalMove(Move(from, to, promo), actual)) {
        std::fprintf(stderr, "bad test move %s (from=%d to=%d promo=%d)\n",
                     uci.c_str(), from, to, promo);
        MoveList list;
        pos.generateMoves(list);
        std::fprintf(stderr, "legal moves:");
        for (Move m : list)
            std::fprintf(stderr, " %s", moveToUci(m).c_str());
        std::fprintf(stderr, "\nfen=%s side=%d\n", pos.fen().c_str(), int(pos.sideToMove));
        std::exit(1);
    }
    return actual;
}

void play(Position& pos, const std::vector<std::string>& line) {
    std::vector<Move> made;
    for (const std::string& uci : line) {
        Move m = findMove(pos, uci);
        pos.makeMove(m);
        made.push_back(m);
        nnue_sf::evaluate(pos);
        check(pos, uci.c_str());
    }
    while (!made.empty()) {
        pos.unmakeMove(made.back());
        made.pop_back();
        check(pos, "unmake line");
    }
}

void walk(Position& pos, int depth, int branch) {
    check(pos, "walk");
    if (depth == 0) return;
    MoveList list;
    pos.generateMoves(list);
    if (list.count == 0) return;
    for (int t = 0; t < branch; ++t) {
        Move m = list.moves[rng() % list.count];
        pos.makeMove(m);
        nnue_sf::evaluate(pos);
        walk(pos, depth - 1, branch);
        pos.unmakeMove(m);
        check(pos, "walk unmake");
    }
}

} // namespace

int main(int argc, char** argv) {
    if (argc < 2) {
        std::fprintf(stderr, "usage: %s <sfnnv1.nnue>\n", argv[0]);
        return 2;
    }
    initAll();
    if (!nnue_sf::load(argv[1])) {
        std::fprintf(stderr, "failed to load %s\n", argv[1]);
        return 2;
    }
    {
        Position pos;
        pos.setStartpos();
        nnue_sf::evaluate(pos);
        check(pos, "startpos");
        play(pos, {"e2e4", "e7e5", "g1f3", "b8c6", "f1b5", "a7a6",
                   "b5a4", "g8f6", "e1g1"});
        play(pos, {"e2e4", "a7a6", "e4e5", "d7d5", "e5d6"});
        walk(pos, 5, 4);
    }
    {
        Position pos;
        pos.setFen("7k/P7/8/8/8/8/8/K7 w - - 0 1");
        nnue_sf::evaluate(pos);
        check(pos, "promotion fen");
        play(pos, {"a7a8q"});
    }
    {
        Position pos;
        pos.setFen("1b5k/P7/8/8/8/8/8/K7 w - - 0 1");
        nnue_sf::evaluate(pos);
        check(pos, "capture promotion fen");
        play(pos, {"a7b8q"});
    }
    {
        Position pos;
        pos.setFen("8/8/8/3p4/4K3/8/8/7k w - - 0 1");
        nnue_sf::evaluate(pos);
        check(pos, "king capture fen");
        play(pos, {"e4d5", "h1g1", "d5e4", "g1h1"});
    }
    std::printf("SFNNv1 INCREMENTAL TEST PASSED: %llu checks\n",
                static_cast<unsigned long long>(checks));
    return 0;
}

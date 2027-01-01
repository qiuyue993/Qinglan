// Experimental probe: compare SFNNv1 raw evaluations and check incremental
// accumulator consistency. Reads one FEN per stdin line.
#include "position.h"
#include "nnue_sf.h"

#include <cstdio>
#include <exception>
#include <iostream>
#include <string>

using namespace ql;

int main(int argc, char** argv) {
    if (argc < 2) {
        std::fprintf(stderr, "usage: %s <sfnnv1.nnue> < fens.txt\n", argv[0]);
        return 2;
    }
    initAll();
    if (!nnue_sf::load(argv[1])) {
        std::fprintf(stderr, "failed to load %s\n", argv[1]);
        return 2;
    }
    std::fprintf(stderr, "SFNNv1 loaded [%s]\n", nnue_sf::isaName());
    std::string line;
    while (std::getline(std::cin, line)) {
        if (!line.empty() && line.back() == '\r') line.pop_back();
        if (line.empty() || line[0] == '#') continue;
        try {
            Position p;
            p.setFen(line);
            const int rawStm = nnue_sf::evaluateRaw(p);
            const int rawWhite = p.sideToMove == WHITE ? rawStm : -rawStm;
            const int cpStm = nnue_sf::evaluate(p);
            const float diff = nnue_sf::verifyAccumulators(p);
            std::printf("%d\t%d\t%d\t%.0f\t%s\n", rawStm, rawWhite, cpStm, diff, line.c_str());
        } catch (const std::exception& e) {
            std::fprintf(stderr, "bad FEN: %s (%s)\n", line.c_str(), e.what());
        }
    }
    return 0;
}

// Qinglan chess engine - UCI front end and command line entry point
#include "position.h"
#include "evaluate.h"
#include "search.h"
#include "syzygy.h"
#include "nnue.h"
#include "nnue_sf.h"
#include "io.h"
#include <iostream>
#include <sstream>
#include <vector>
#include <string>
#include <chrono>
#include <algorithm>
#include <cctype>
#include <cstdlib>
#include <filesystem>
#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#endif

using namespace ql;

namespace {

const char* const ENGINE_NAME = "Qinglan 2.1";
const char* const ENGINE_AUTHOR = "Qinglan Project";

std::vector<std::string> split(const std::string& s) {
    std::istringstream iss(s);
    std::vector<std::string> out;
    std::string t;
    while (iss >> t) out.push_back(t);
    return out;
}

std::string lower(std::string s) {
    for (char& c : s) c = char(std::tolower(static_cast<unsigned char>(c)));
    return s;
}

void send(const std::string& s) {
    std::lock_guard<std::mutex> lock(ioMutex());
    std::cout << s << "\n" << std::flush;
}

bool parseMoveString(const std::string& s, Move& out, const Position& pos) {
    if (s.size() < 4 || s.size() > 5) return false;
    Square from = parseSquare(s.substr(0, 2));
    Square to = parseSquare(s.substr(2, 2));
    if (from == SQ_NONE || to == SQ_NONE) return false;
    int promo = 0;
    if (s.size() == 5) {
        char c = char(std::tolower(static_cast<unsigned char>(s[4])));
        if (c == 'n') promo = KNIGHT;
        else if (c == 'b') promo = BISHOP;
        else if (c == 'r') promo = ROOK;
        else if (c == 'q') promo = QUEEN;
        else return false;
    }
    Position& mp = const_cast<Position&>(pos);
    Move actual;
    if (!mp.findLegalMove(Move(int(from), int(to), promo, 0), actual)) return false;
    out = actual;
    return true;
}

const char* const BENCH_FENS[] = {
    "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
    "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1",
    "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1",
    "r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1",
    "rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8",
    "r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10",
    "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4",
    "r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 0 7",
    "r3k2r/pppq1ppp/2npbn2/2b1p3/2B1P3/2NP1N2/PPP1QPPP/R1B2RK1 w kq - 6 8",
    "4rrk1/pp1n1ppp/2pb4/3p4/2PP4/1P2PN2/PB3PPP/3RR1K1 w - - 0 1",
    "8/8/8/8/5kp1/P7/8/1K1N4 w - - 0 1",
    "8/8/8/3p4/8/8/8/K1k5 w - - 0 1"
};

class UCI {
public:
    UCI() {
        unsigned hw = std::thread::hardware_concurrency();
        defaultThreads_ = std::max(1, std::min(4, int(hw ? hw : 1)));
        manager_.setThreads(defaultThreads_);
        root_.setStartpos();
    }

    void loop() {
        std::string line;
        while (std::getline(std::cin, line)) {
            if (!line.empty() && line.back() == '\r') line.pop_back();
            std::vector<std::string> tok = split(line);
            if (tok.empty()) continue;
            std::string cmd = lower(tok[0]);

            if (cmd == "uci") {
                send(std::string("id name ") + ENGINE_NAME);
                send(std::string("id author ") + ENGINE_AUTHOR);
                send("option name Hash type spin default 128 min 1 max 4096");
                send("option name Threads type spin default " + std::to_string(defaultThreads_) + " min 1 max 64");
                send("option name MultiPV type spin default 1 min 1 max 256");
                send("option name Move Overhead type spin default 40 min 0 max 5000");
                send("option name Ponder type check default false");
                send("option name SyzygyPath type string default <empty>");
                send("option name NNUEFile type string default <empty>");
                send("uciok");
            } else if (cmd == "isready") {
                send("readyok");
            } else if (cmd == "ucinewgame") {
                manager_.stop();
                manager_.clearHash();
                manager_.clearWorkerHistories();
            } else if (cmd == "setoption") {
                handleSetOption(tok);
            } else if (cmd == "position") {
                handlePosition(tok);
            } else if (cmd == "go") {
                handleGo(tok);
            } else if (cmd == "stop") {
                manager_.stop();
            } else if (cmd == "ponderhit") {
                manager_.ponderhit();
            } else if (cmd == "quit") {
                manager_.stop();
                break;
            } else if (cmd == "perft" || cmd == "divide") {
                int depth = tok.size() > 1 ? std::atoi(tok[1].c_str()) : 1;
                doPerft(std::max(0, depth), cmd == "divide" || (tok.size() > 2 && tok[2] == "divide"));
            } else if (cmd == "bench") {
                int depth = tok.size() > 1 ? std::atoi(tok[1].c_str()) : 10;
                runBench(std::max(1, depth));
            } else if (cmd == "eval") {
                manager_.stop();
                int v = evaluate(root_);
                send("info string static eval (side to move): " + std::to_string(v) + " cp");
            } else if (cmd == "d") {
                manager_.stop();
                std::ostringstream out;
                std::streambuf* old = std::cout.rdbuf(out.rdbuf());
                root_.print();
                std::cout.rdbuf(old);
                send(out.str());
            } else if (cmd == "debug" || cmd == "register") {
                // accepted and ignored
            }
            // Unknown commands are ignored, as required by the UCI protocol.
        }
        manager_.stop();
    }

    // Look for bundled Syzygy tables next to the executable, then in the
    // current working directory. Runs silently before the UCI loop starts.
    void autoLoadSyzygy(const char* argv0) {
        namespace fs = std::filesystem;
        std::vector<fs::path> candidates;
        try {
            fs::path exeDir;
#ifdef _WIN32
            char buf[4096];
            DWORD n = GetModuleFileNameA(nullptr, buf, sizeof(buf));
            if (n > 0 && n < sizeof(buf)) exeDir = fs::path(std::string(buf, n)).parent_path();
#elif defined(__linux__)
            exeDir = fs::read_symlink("/proc/self/exe").parent_path();
#endif
            if (exeDir.empty() && argv0) exeDir = fs::absolute(fs::path(argv0)).parent_path();
            if (!exeDir.empty()) candidates.push_back(exeDir / "syzygy");
            candidates.push_back(fs::current_path() / "syzygy");
            for (const fs::path& d : candidates) {
                if (!fs::is_directory(d)) continue;
                bool hasTables = false;
                for (const auto& ent : fs::directory_iterator(d)) {
                    if (ent.is_regular_file() && ent.path().extension() == ".rtbw") { hasTables = true; break; }
                }
                if (hasTables) {
                    syzygyPath_ = d.string();
                    syzygyInit(syzygyPath_);
                    break;
                }
            }
        } catch (...) {
            // Tablebase auto-detection is best-effort only.
        }
    }

private:
    Position root_;
    SearchManager manager_;
    int defaultThreads_ = 1;
    std::string syzygyPath_;
    std::string nnuePath_;

    void handleSetOption(const std::vector<std::string>& tok) {
        size_t i = 1;
        if (i >= tok.size() || lower(tok[i]) != "name") return;
        ++i;
        std::string name;
        while (i < tok.size() && lower(tok[i]) != "value") {
            if (!name.empty()) name += ' ';
            name += tok[i++];
        }
        std::string value;
        if (i < tok.size() && lower(tok[i]) == "value") {
            ++i;
            while (i < tok.size()) {
                if (!value.empty()) value += ' ';
                value += tok[i++];
            }
        }
        name = lower(name);
        if (manager_.searching()) manager_.stop();
        else manager_.wait();

        if (name == "hash") {
            int v = std::atoi(value.c_str());
            if (v >= 1) manager_.setHash(v);
        } else if (name == "threads") {
            int v = std::atoi(value.c_str());
            if (v >= 1) manager_.setThreads(v);
        } else if (name == "multipv") {
            int v = std::atoi(value.c_str());
            if (v >= 1) manager_.setMultiPV(v);
        } else if (name == "move overhead") {
            int v = std::atoi(value.c_str());
            if (v >= 0) manager_.setMoveOverhead(v);
        } else if (name == "clear hash") {
            manager_.clearHash();
        } else if (name == "syzygypath") {
            syzygyPath_ = (value == "<empty>") ? "" : value;
            syzygyInit(syzygyPath_);
            if (syzygyEnabled())
                send("info string Syzygy tablebases loaded (up to " + std::to_string(syzygyMaxPieces()) + " pieces)");
            else if (!value.empty() && value != "<empty>")
                send("info string Syzygy tablebases not found at: " + value);
        } else if (name == "nnuefile") {
            nnuePath_ = (value == "<empty>") ? "" : value;
            nnue::unload();
            nnue_sf::unload();
            if (nnuePath_.empty()) {
                manager_.clearHash();
                send("info string NNUE disabled, using classical evaluation");
            } else if (nnue::load(nnuePath_)) {
                manager_.clearHash();
                send("info string NNUE loaded: " + nnuePath_ + " [" + nnue::isaName() + "]");
            } else if (nnue_sf::load(nnuePath_)) {
                manager_.clearHash();
                send(std::string("info string NNUE loaded: ") + nnuePath_ +
                     " [SF " + nnue_sf::name() + ", " + nnue_sf::isaName() + "]");
            } else {
                manager_.clearHash();
                send("info string NNUE load failed: " + nnuePath_);
            }
        }
    }

    void handlePosition(const std::vector<std::string>& tok) {
        manager_.stop();
        if (tok.size() < 2) return;
        Position p;
        size_t i = 1;
        try {
            if (lower(tok[i]) == "startpos") {
                p.setStartpos();
                ++i;
            } else if (lower(tok[i]) == "fen") {
                ++i;
                std::string fen;
                int fields = 0;
                while (i < tok.size() && lower(tok[i]) != "moves" && fields < 6) {
                    if (!fen.empty()) fen += ' ';
                    fen += tok[i++];
                    ++fields;
                }
                if (fields < 4) { send("info string invalid FEN"); return; }
                p.setFen(fen);
            } else {
                send("info string invalid position command");
                return;
            }
        } catch (const std::exception& e) {
            send(std::string("info string invalid FEN: ") + e.what());
            return;
        }

        if (i < tok.size() && lower(tok[i]) == "moves") {
            ++i;
            for (; i < tok.size(); ++i) {
                Move m;
                if (!parseMoveString(tok[i], m, p)) {
                    send("info string illegal move ignored: " + tok[i]);
                    break;
                }
                p.makeMove(m);
            }
        }
        root_ = p;
    }

    void handleGo(const std::vector<std::string>& tok) {
        if (tok.size() > 1 && lower(tok[1]) == "perft") {
            int depth = tok.size() > 2 ? std::atoi(tok[2].c_str()) : 1;
            doPerft(std::max(0, depth), true);
            return;
        }

        SearchLimits lim;
        lim.movetime = -1;
        bool hasLimit = false;
        for (size_t i = 1; i < tok.size(); ++i) {
            std::string t = lower(tok[i]);
            auto next = [&](long long def = 0) -> long long {
                if (i + 1 < tok.size()) return std::atoll(tok[++i].c_str());
                return def;
            };
            if (t == "wtime") { lim.time[WHITE] = next(); hasLimit = true; }
            else if (t == "btime") { lim.time[BLACK] = next(); hasLimit = true; }
            else if (t == "winc") { lim.inc[WHITE] = next(); hasLimit = true; }
            else if (t == "binc") { lim.inc[BLACK] = next(); hasLimit = true; }
            else if (t == "movestogo") { lim.movestogo = int(next(1)); hasLimit = true; }
            else if (t == "depth") { lim.depth = int(next(0)); hasLimit = true; }
            else if (t == "nodes") { lim.nodes = uint64_t(std::max<long long>(0, next())); hasLimit = true; }
            else if (t == "movetime") { lim.movetime = int(next(1)); hasLimit = true; }
            else if (t == "mate") { int n = int(next(0)); lim.depth = std::max(1, 2 * n); hasLimit = true; }
            else if (t == "infinite") { lim.infinite = true; hasLimit = true; }
            else if (t == "ponder") { lim.ponder = true; hasLimit = true; }
            else if (t == "searchmoves") {
                for (size_t j = i + 1; j < tok.size(); ++j) {
                    Move m;
                    if (parseMoveString(tok[j], m, root_)) lim.searchMoves.push_back(m);
                }
                i = tok.size();
            }
        }
        if (!hasLimit) lim.infinite = true;
        if (lim.depth < 0) lim.depth = 0;
        manager_.start(root_, lim, false);
    }

    void doPerft(int depth, bool divide) {
        manager_.stop();
        using namespace std::chrono;
        auto t0 = steady_clock::now();
        std::ostringstream out;
        uint64_t total = 0;
        if (depth <= 0) {
            total = 1;
        } else if (divide) {
            MoveList list;
            root_.generateMoves(list);
            std::vector<std::pair<Move, uint64_t>> rows;
            for (Move m : list) {
                root_.makeMove(m);
                uint64_t n = 0;
                if (root_.isLegalAfterMake()) n = root_.perft(depth - 1);
                root_.unmakeMove(m);
                if (n > 0) { rows.push_back({ m, n }); total += n; }
            }
            std::sort(rows.begin(), rows.end(), [](const auto& a, const auto& b) { return a.first.raw < b.first.raw; });
            for (const auto& r : rows) out << moveToUci(r.first) << ": " << r.second << "\n";
        } else {
            total = root_.perft(depth);
        }
        auto t1 = steady_clock::now();
        double ms = std::max(0.001, duration<double, std::milli>(t1 - t0).count());
        out << "\nNodes searched: " << total << "\n";
        out << "Time: " << ms << " ms  NPS: " << uint64_t(double(total) * 1000.0 / ms) << "\n";
        send(out.str());
    }

    void runBench(int depth) {
        manager_.stop();
        Position savedRoot = root_;
        int savedHash = manager_.hashMB();
        int savedThreads = manager_.threads();
        int savedMultiPV = manager_.multiPV();
        std::string savedSyzygy = syzygyPath_;

        manager_.setThreads(1);
        manager_.setMultiPV(1);
        manager_.setHash(64);
        manager_.clearHash();
        manager_.clearWorkerHistories();
        // Bench is kept independent of tablebases for reproducibility.
        if (syzygyEnabled()) syzygyInit("");

        using namespace std::chrono;
        auto t0 = steady_clock::now();
        uint64_t totalNodes = 0;
        std::ostringstream out;
        int idx = 0;
        for (const char* f : BENCH_FENS) {
            Position p;
            try {
                p.setFen(f);
            } catch (const std::exception& e) {
                out << "bench error on FEN " << idx << ": " << e.what() << "\n";
                ++idx;
                continue;
            }
            SearchLimits lim;
            lim.depth = depth;
            manager_.clearWorkerHistories();
            manager_.start(p, lim, true);
            manager_.wait();
            uint64_t n = manager_.totalNodes();
            totalNodes += n;
            Move best;
            best.raw = manager_.lastBestMove();
            out << "bench " << idx << " bestmove " << moveToUci(best)
                << " score " << manager_.lastScore() << " nodes " << n << "\n";
            ++idx;
        }
        auto t1 = steady_clock::now();
        double ms = std::max(0.001, duration<double, std::milli>(t1 - t0).count());
        out << "===========================\n";
        out << "Total time (ms) : " << ms << "\n";
        out << "Nodes searched  : " << totalNodes << "\n";
        out << "Nodes/second    : " << uint64_t(double(totalNodes) * 1000.0 / ms) << "\n";

        root_ = savedRoot;
        manager_.setThreads(savedThreads);
        manager_.setMultiPV(savedMultiPV);
        manager_.setHash(savedHash);
        manager_.clearHash();
        manager_.clearWorkerHistories();
        if (!savedSyzygy.empty()) syzygyInit(savedSyzygy);
        send(out.str());
    }
};

} // namespace

int main(int argc, char** argv) {
    initAll();
    UCI uci;
    uci.autoLoadSyzygy(argc > 0 ? argv[0] : nullptr);
    uci.loop();
    return 0;
}

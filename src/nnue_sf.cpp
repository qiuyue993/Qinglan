// Experimental SFNNv1 (Stockfish 12/13-era HalfKP 256x2-32-32) evaluator.
//
// The CC0 network weights are read directly from the original .nnue file.
// This file implements the old SFNNv1 forward pass and incremental HalfKP
// accumulator independently, without reusing Stockfish's GPLv3 source.
#include "nnue_sf.h"

#include <algorithm>
#include <array>
#include <cstdint>
#include <cstring>
#include <cstdlib>
#include <fstream>
#include <memory>
#include <string>
#include <vector>

#if defined(QL_SFNNUE_RUNTIME_AVX512)
#include <intrin.h>
#include "nnue_sf_avx512.h"
#endif

#if defined(__AVX2__) || defined(_M_AVX2)
#include <immintrin.h>
#define QL_SFNNUE_AVX2 1
#else
#define QL_SFNNUE_AVX2 0
#endif

namespace ql {
namespace nnue_sf {
namespace {

// Archival SFNNv1 layout: HalfKP(Friend), 64 king squares x 641 piece-square
// slots (1..640 used, 0 and the unused king slots are gaps).
constexpr int SF_PS_END = 641;
constexpr int SF_FEATURES = 64 * SF_PS_END; // 41024
constexpr int SF_HIDDEN = 256;
constexpr int SF_HEAD1 = 32;
constexpr int SF_HEAD2 = 32;
constexpr int SF_H1_INPUTS = SF_HIDDEN * 2; // the two perspectives
constexpr int SF_H2_INPUTS = SF_HEAD1;
constexpr int SF_OUT_INPUTS = SF_HEAD2;

constexpr uint32_t SF_FILE_VERSION = 0x7AF32F16u;
constexpr uint32_t SF_FT_HEADER = 0x5D69D7B8u;
constexpr uint32_t SF_NET_HEADER = 0x63337156u;

// Stockfish 13 constants used only for converting the network's raw value to
// the same scale as Qinglan's centipawn-based search.
constexpr int SF_PAWN_VALUE_MG = 126;
constexpr int SF_PAWN_VALUE_EG = 208;
constexpr int SF_TEMPO = 28;

struct SfWeights {
    std::array<int16_t, SF_HIDDEN> b0{};
    std::vector<int16_t> w0; // [feature][hidden], row-major as in the file
    std::array<int32_t, SF_HEAD1> b1{};
    std::array<int8_t, SF_HEAD1 * SF_H1_INPUTS> w1{};
    std::array<int32_t, SF_HEAD2> b2{};
    std::array<int8_t, SF_HEAD2 * SF_H2_INPUTS> w2{};
    int32_t b3 = 0;
    std::array<int8_t, SF_OUT_INPUTS> w3{};
};

std::unique_ptr<SfWeights> gNet;
bool gEnabled = false;
uint32_t gStamp = 1;

#if defined(QL_SFNNUE_RUNTIME_AVX512)
bool gUseAvx512 = false;

bool detectAvx512() {
    int regs[4] = {};
    __cpuid(regs, 0);
    if (regs[0] < 7) return false;
    __cpuidex(regs, 7, 0);
    const bool hasF = (regs[1] & (1 << 16)) != 0;
    const bool hasBW = (regs[1] & (1 << 30)) != 0;
    const unsigned long long xcr0 = _xgetbv(0);
    // F and BW are what nnue_sf_avx512.cpp uses; OS must save ZMM/opmask.
    return hasF && hasBW && ((xcr0 & 0xE6ULL) == 0xE6ULL);
}
#endif

template <typename T>
bool readArray(std::ifstream& in, T* dst, size_t count) {
    if (count == 0) return true;
    in.read(reinterpret_cast<char*>(dst), std::streamsize(count * sizeof(T)));
    return bool(in);
}

template <typename T>
bool readOne(std::ifstream& in, T& value) {
    return readArray(in, &value, 1);
}

bool readNetwork(const std::string& path, SfWeights& w) {
    std::ifstream in(path, std::ios::binary);
    if (!in) return false;

    uint32_t version = 0, hash = 0, descLen = 0;
    if (!readOne(in, version) || !readOne(in, hash) || !readOne(in, descLen)) return false;
    if (version != SF_FILE_VERSION || descLen > 4096) return false;
    (void)hash;

    std::string desc(descLen, '\0');
    if (descLen && !in.read(desc.data(), std::streamsize(descLen))) return false;
    if (desc.find("Features=HalfKP(Friend)[41024->256x2]") == std::string::npos ||
        desc.find("InputSlice[512(0:512)]") == std::string::npos ||
        desc.find("AffineTransform[1<-32]") == std::string::npos ||
        desc.find("AffineTransform[32<-512]") == std::string::npos)
        return false;

    uint32_t ftHeader = 0, netHeader = 0;
    if (!readOne(in, ftHeader) || ftHeader != SF_FT_HEADER) return false;
    if (!readArray(in, w.b0.data(), SF_HIDDEN)) return false;
    w.w0.resize(size_t(SF_FEATURES) * SF_HIDDEN);
    if (!readArray(in, w.w0.data(), w.w0.size())) return false;

    if (!readOne(in, netHeader) || netHeader != SF_NET_HEADER) return false;
    if (!readArray(in, w.b1.data(), w.b1.size())) return false;
    if (!readArray(in, w.w1.data(), w.w1.size())) return false;
    if (!readArray(in, w.b2.data(), w.b2.size())) return false;
    if (!readArray(in, w.w2.data(), w.w2.size())) return false;
    if (!readOne(in, w.b3)) return false;
    if (!readArray(in, w.w3.data(), w.w3.size())) return false;

    // The original Stockfish reader requires the file to end here.
    if (in.peek() != std::char_traits<char>::eof()) return false;
    return true;
}

inline uint8_t clampActivation(int x) {
    return uint8_t(x <= 0 ? 0 : (x >= 127 ? 127 : x));
}

inline int featureIndex(Color perspective, Piece pc, Square s, Square kingSq) {
    int sq = int(s);
    int ksq = int(kingSq);
    if (perspective == BLACK) {
        sq ^= 63;
        ksq ^= 63;
    }
    const int relType = int(typeOf(pc)); // PAWN..QUEEN = 0..4, kings skipped
    const int psBase = 1 + 2 * relType * 64 + (colorOf(pc) == perspective ? 0 : 64);
    return psBase + sq + SF_PS_END * ksq;
}

inline void addRow(int16_t* acc, const int16_t* row, bool add) {
#if defined(QL_SFNNUE_RUNTIME_AVX512)
    if (gUseAvx512) {
        avx512::addRow(acc, row, add);
        return;
    }
#endif
#if QL_SFNNUE_AVX2
    for (int j = 0; j < SF_HIDDEN; j += 16) {
        __m256i a = _mm256_loadu_si256(reinterpret_cast<const __m256i*>(acc + j));
        const __m256i b = _mm256_loadu_si256(reinterpret_cast<const __m256i*>(row + j));
        a = add ? _mm256_add_epi16(a, b) : _mm256_sub_epi16(a, b);
        _mm256_storeu_si256(reinterpret_cast<__m256i*>(acc + j), a);
    }
#else
    for (int j = 0; j < SF_HIDDEN; ++j) {
        const int v = int(acc[j]) + (add ? int(row[j]) : -int(row[j]));
        acc[j] = int16_t(v);
    }
#endif
}

inline void addFeature(int16_t* acc, int index, bool add) {
    addRow(acc, gNet->w0.data() + size_t(index) * SF_HIDDEN, add);
}

inline int dotActivation(const uint8_t* inputs, const int8_t* weights, int n) {
#if defined(QL_SFNNUE_RUNTIME_AVX512)
    if (gUseAvx512 && n == SF_H1_INPUTS)
        return avx512::dot512(inputs, weights);
#endif
#if QL_SFNNUE_AVX2
    __m256i sum = _mm256_setzero_si256();
    const __m256i ones = _mm256_set1_epi16(1);
    for (int i = 0; i < n; i += 32) {
        const __m256i x = _mm256_loadu_si256(
            reinterpret_cast<const __m256i*>(inputs + i));
        const __m256i w = _mm256_loadu_si256(
            reinterpret_cast<const __m256i*>(weights + i));
        const __m256i products = _mm256_maddubs_epi16(x, w);
        sum = _mm256_add_epi32(sum, _mm256_madd_epi16(products, ones));
    }
    __m128i s = _mm_add_epi32(_mm256_castsi256_si128(sum),
                              _mm256_extracti128_si256(sum, 1));
    s = _mm_add_epi32(s, _mm_shuffle_epi32(s, _MM_SHUFFLE(1, 0, 3, 2)));
    s = _mm_add_epi32(s, _mm_shuffle_epi32(s, _MM_SHUFFLE(2, 3, 0, 1)));
    return _mm_cvtsi128_si32(s);
#else
    int sum = 0;
    for (int i = 0; i < n; ++i) sum += int(inputs[i]) * int(weights[i]);
    return sum;
#endif
}

inline void buildInput(const int16_t* stmAcc, const int16_t* oppAcc, uint8_t* out) {
#if defined(QL_SFNNUE_RUNTIME_AVX512)
    if (gUseAvx512) {
        avx512::buildInput(stmAcc, oppAcc, out);
        return;
    }
#endif
#if QL_SFNNUE_AVX2
    const __m256i zero = _mm256_setzero_si256();
    const __m256i upper = _mm256_set1_epi16(127);
    for (int side = 0; side < 2; ++side) {
        const int16_t* src = side == 0 ? stmAcc : oppAcc;
        uint8_t* dst = out + side * SF_HIDDEN;
        for (int j = 0; j < SF_HIDDEN; j += 16) {
            __m256i v = _mm256_loadu_si256(
                reinterpret_cast<const __m256i*>(src + j));
            v = _mm256_min_epi16(_mm256_max_epi16(v, zero), upper);
            const __m128i lo = _mm256_castsi256_si128(v);
            const __m128i hi = _mm256_extracti128_si256(v, 1);
            _mm_storeu_si128(reinterpret_cast<__m128i*>(dst + j),
                             _mm_packus_epi16(lo, hi));
        }
    }
#else
    for (int j = 0; j < SF_HIDDEN; ++j) {
        out[j] = clampActivation(stmAcc[j]);
        out[SF_HIDDEN + j] = clampActivation(oppAcc[j]);
    }
#endif
}

void computeFreshAccumulator(const Position& pos, Color c, int16_t* dst) {
    std::memcpy(dst, gNet->b0.data(), sizeof(int16_t) * SF_HIDDEN);
    const Square ksq = pos.kingSq[c];
    for (int s = 0; s < 64; ++s) {
        const Piece pc = pos.board[s];
        if (pc == NO_PIECE || typeOf(pc) == KING) continue;
        addFeature(dst, featureIndex(c, pc, Square(s), ksq), true);
    }
}

void rebuild(Position& pos) {
    if (!gEnabled || !gNet) return;
    computeFreshAccumulator(pos, WHITE, pos.nnueSfAcc[WHITE]);
    computeFreshAccumulator(pos, BLACK, pos.nnueSfAcc[BLACK]);
    pos.nnueSfStamp = gStamp;
}

} // namespace

bool load(const std::string& path) {
    auto w = std::make_unique<SfWeights>();
    if (!readNetwork(path, *w)) return false;
#if defined(QL_SFNNUE_RUNTIME_AVX512)
    gUseAvx512 = detectAvx512();
#endif
    gNet = std::move(w);
    gEnabled = true;
    if (++gStamp == 0) gStamp = 1;
    return true;
}

void unload() {
    gEnabled = false;
    gNet.reset();
    if (++gStamp == 0) gStamp = 1;
}

bool enabled() {
    return gEnabled;
}

const char* name() {
    return "SFNNv1 HalfKP 256x2-32-32";
}

const char* isaName() {
#if defined(QL_SFNNUE_RUNTIME_AVX512)
    if (gUseAvx512) return "AVX-512";
#endif
    return QL_SFNNUE_AVX2 ? "AVX2" : "scalar";
}

void ensure(Position& pos) {
    if (!gEnabled || !gNet) return;
    if (pos.nnueSfStamp != gStamp) rebuild(pos);
}

float verifyAccumulators(const Position& pos) {
    if (!gEnabled || !gNet || pos.nnueSfStamp != gStamp) return -1.0f;
    int16_t fresh[SF_HIDDEN];
    int maxDiff = 0;
    for (int c = 0; c < COLOR_NB; ++c) {
        computeFreshAccumulator(pos, Color(c), fresh);
        for (int j = 0; j < SF_HIDDEN; ++j)
            maxDiff = std::max(maxDiff, std::abs(int(fresh[j]) - int(pos.nnueSfAcc[c][j])));
    }
    return float(maxDiff);
}

void afterMakeMove(Position& pos, Move move, Piece movedBefore, Piece placedAfter,
                   Piece captured, Square capturedSquare) {
    if (!gEnabled || !gNet || pos.nnueSfStamp != gStamp) return;
    if (typeOf(movedBefore) == KING) {
        // Castling also moves a rook, which is not in our arguments, so both
        // perspectives need a refresh. A plain king move leaves the other
        // perspective's HalfKP features unchanged (kings are not features).
        if (move.flags() & FLAG_CASTLE) {
            rebuild(pos);
        } else {
            const Color mover = ~pos.sideToMove;
            computeFreshAccumulator(pos, mover, pos.nnueSfAcc[mover]);
            // A king capture removes a non-king piece from the other
            // perspective's feature list; the moving king itself is not a
            // HalfKP feature.
            if (captured != NO_PIECE && capturedSquare != SQ_NONE) {
                const Color other = ~mover;
                addFeature(pos.nnueSfAcc[other],
                           featureIndex(other, captured, capturedSquare, pos.kingSq[other]),
                           false);
            }
        }
        return;
    }
    for (int c = 0; c < COLOR_NB; ++c) {
        int16_t* acc = pos.nnueSfAcc[c];
        const Square ksq = pos.kingSq[c];
        if (movedBefore != NO_PIECE)
            addFeature(acc, featureIndex(Color(c), movedBefore, Square(move.from()), ksq), false);
        if (placedAfter != NO_PIECE)
            addFeature(acc, featureIndex(Color(c), placedAfter, Square(move.to()), ksq), true);
        if (captured != NO_PIECE && capturedSquare != SQ_NONE)
            addFeature(acc, featureIndex(Color(c), captured, capturedSquare, ksq), false);
    }
}

void afterUnmakeMove(Position& pos, Move move, Piece placedBefore, Piece movedAfter,
                     Piece captured, Square capturedSquare) {
    if (!gEnabled || !gNet || pos.nnueSfStamp != gStamp) return;
    if (typeOf(movedAfter) == KING) {
        if (move.flags() & FLAG_CASTLE) {
            rebuild(pos);
        } else {
            const Color mover = pos.sideToMove;
            computeFreshAccumulator(pos, mover, pos.nnueSfAcc[mover]);
            if (captured != NO_PIECE && capturedSquare != SQ_NONE) {
                const Color other = ~mover;
                addFeature(pos.nnueSfAcc[other],
                           featureIndex(other, captured, capturedSquare, pos.kingSq[other]),
                           true);
            }
        }
        return;
    }
    for (int c = 0; c < COLOR_NB; ++c) {
        int16_t* acc = pos.nnueSfAcc[c];
        const Square ksq = pos.kingSq[c];
        if (placedBefore != NO_PIECE)
            addFeature(acc, featureIndex(Color(c), placedBefore, Square(move.to()), ksq), false);
        if (movedAfter != NO_PIECE)
            addFeature(acc, featureIndex(Color(c), movedAfter, Square(move.from()), ksq), true);
        if (captured != NO_PIECE && capturedSquare != SQ_NONE)
            addFeature(acc, featureIndex(Color(c), captured, capturedSquare, ksq), true);
    }
}

int evaluateRaw(const Position& pos) {
    if (!gEnabled || !gNet) return 0;
    Position& mp = const_cast<Position&>(pos);
    ensure(mp);

    const Color stm = pos.sideToMove;
    const Color opp = ~stm;
    alignas(32) uint8_t input[SF_H1_INPUTS];
    buildInput(pos.nnueSfAcc[stm], pos.nnueSfAcc[opp], input);

    alignas(32) uint8_t h1[SF_HEAD1];
    for (int o = 0; o < SF_HEAD1; ++o) {
        const int pre = gNet->b1[o] +
            dotActivation(input, gNet->w1.data() + size_t(o) * SF_H1_INPUTS, SF_H1_INPUTS);
        h1[o] = clampActivation(pre >> 6);
    }

    alignas(32) uint8_t h2[SF_HEAD2];
    for (int o = 0; o < SF_HEAD2; ++o) {
        const int pre = gNet->b2[o] +
            dotActivation(h1, gNet->w2.data() + size_t(o) * SF_H2_INPUTS, SF_H2_INPUTS);
        h2[o] = clampActivation(pre >> 6);
    }

    const int out = gNet->b3 + dotActivation(h2, gNet->w3.data(), SF_OUT_INPUTS);
    return out / 16; // same truncation as the SF13 output layer's FV_SCALE
}

int evaluate(const Position& pos) {
    if (!gEnabled || !gNet) return 0;
    const int raw = evaluateRaw(pos);

    // Stockfish 13's adjusted_NNUE(), copied in arithmetic (not code):
    //   mat = non_pawn_material + 2*PawnValueMg*pawns
    //   v = raw * (641 + mat/32 - 4*rule50) / 1024 + Tempo
    // followed by the 50-move damping and the UCI cp conversion (PawnValueEg).
    const int pawns = bb::popcount(pos.byType[PAWN]);
    const int nonPawn = bb::popcount(pos.byType[KNIGHT]) * 781 +
                        bb::popcount(pos.byType[BISHOP]) * 825 +
                        bb::popcount(pos.byType[ROOK]) * 1276 +
                        bb::popcount(pos.byType[QUEEN]) * 2538;
    const int mat = nonPawn + 2 * SF_PAWN_VALUE_MG * pawns;
    const int rule50 = pos.halfmoveClock;
    const int adjusted = int((long long)raw * (641 + mat / 32 - 4 * rule50) / 1024) + SF_TEMPO;
    int v = int((long long)adjusted * (100 - rule50) / 100);
    // SF13 VALUE_TB_WIN_IN_MAX_PLY = VALUE_MATE - 2 * MAX_PLY (MAX_PLY = 246).
    v = std::clamp(v, -(32000 - 2 * 246), 32000 - 2 * 246);
    const int cp = int((long long)v * 100 / SF_PAWN_VALUE_EG);
    return std::clamp(cp, -30000, 30000);
}

} // namespace nnue_sf
} // namespace ql

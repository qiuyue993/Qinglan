#include "nnue.h"

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <fstream>
#include <vector>

#if defined(__AVX2__) || defined(_M_AVX2)
#include <immintrin.h>
#define QL_NNUE_AVX2 1
#else
#define QL_NNUE_AVX2 0
#endif

#ifdef QL_NNUE_RUNTIME_AVX512
#include <intrin.h>
#include "nnue_avx512.h"
#endif

namespace ql {
namespace nnue {
namespace {

constexpr int NUM_FEATURES = 32 * 11 * 64; // 22528 HalfKA-style features
constexpr int MAX_HIDDEN = Position::NNUE_MAX_HIDDEN;
constexpr int MAX_HEAD = 256;
constexpr int MAX_BUCKETS = 16;
constexpr int ACT_SCALE = 255;
constexpr char MAGIC[8] = {'Q', 'L', 'N', 'N', 'U', 'E', '1', '\0'};

struct Weights {
    int numFeatures = 0;
    int hidden = 0;
    int head1 = 0;
    int head2 = 0;
    int buckets = 0;
    float scale = 400.0f;
    int featureScale = 1;
    int featureShift = 0;
    int head2Scale = 1;
    int outScale = 1;
    std::vector<int16_t> w0;  // [numFeatures][hidden]
    std::vector<int16_t> b0;  // [hidden]
    std::vector<int8_t> w1;   // [head1][hidden], per-row scaled int8
    std::vector<float> b1;    // [head1], float bias
    std::vector<float> w1Inv; // [head1], 1 / (127 * rowScale)
    std::vector<int16_t> w2;  // [head2][head1]
    std::vector<int32_t> b2;  // [head2]
    std::vector<int16_t> wo;  // [buckets][head2]
    std::vector<int32_t> bo;  // [buckets]
};

struct FloatWeights {
    std::vector<float> w0, b0, w1, b1, w2, b2, wo, bo;
};

Weights gWeights;
bool gEnabled = false;
uint32_t gStamp = 1;

#ifdef QL_NNUE_RUNTIME_AVX512
bool gUseAVX512 = false;

bool detectAVX512() {
    int regs[4] = {};
    __cpuid(regs, 0);
    if (regs[0] < 7) return false;
    __cpuidex(regs, 7, 0);
    const bool hasF = (regs[1] & (1 << 16)) != 0;
    const bool hasBW = (regs[1] & (1 << 30)) != 0;
    const unsigned long long xcr0 = _xgetbv(0);
    // OS must save the opmask and ZMM state (bits 5, 6, 7) plus AVX (bit 2).
    return hasF && hasBW && ((xcr0 & 0xE6ULL) == 0xE6ULL);
}
#endif

struct Geometry {
    int flipRank;
    bool mirror;
    int kingBucket;
};

Geometry makeGeometry(const Position& pos, Color perspective) {
    const Square ownKing = pos.kingSq[perspective];
    const int flipRank = (perspective == BLACK) ? 56 : 0;
    const int oriented0 = int(ownKing) ^ flipRank;
    const bool mirror = fileOf(Square(oriented0)) >= 4;
    const int oriented = oriented0 ^ (mirror ? 7 : 0);
    return {flipRank, mirror,
            (rankOf(Square(oriented)) << 2) | fileOf(Square(oriented))};
}

int featureIndex(Piece pc, int sq, Color perspective, const Geometry& g) {
    if (pc == NO_PIECE) return -1;
    if (colorOf(pc) == perspective && typeOf(pc) == KING) return -1;
    int psq = sq ^ g.flipRank;
    if (g.mirror) psq ^= 7;
    const int relType = (colorOf(pc) == perspective)
        ? int(typeOf(pc))
        : 5 + int(typeOf(pc));
    return ((g.kingBucket * 11 + relType) * 64) + psq;
}

bool readFloatVector(std::ifstream& in, std::vector<float>& v, size_t count) {
    v.resize(count);
    if (count == 0) return true;
    in.read(reinterpret_cast<char*>(v.data()), std::streamsize(count * sizeof(float)));
    return bool(in);
}

int16_t quantizeInt16(float x, int scale) {
    long q = std::lrint(double(x) * double(scale));
    return int16_t(std::clamp<long>(q, -32768L, 32767L));
}

int chooseHeadScale(const std::vector<float>& w, int inputDim) {
    double maxAbs = 0.0;
    for (float x : w) maxAbs = std::max(maxAbs, std::abs(double(x)));
    if (maxAbs == 0.0) return 1;
    const uint64_t limit64 = (1ULL << 30) /
        (uint64_t(ACT_SCALE) * uint64_t(std::max(1, inputDim)));
    const int limit = int(std::min<uint64_t>(limit64, 8192ULL));
    int maxQ = 1;
    while ((maxQ << 1) <= limit) maxQ <<= 1;
    int s = int(std::floor(double(maxQ) / maxAbs));
    return std::max(1, std::min(s, 16384));
}

int featureShiftFor(int f) {
    int s = 0;
    while ((1 << s) < f) ++s;
    return s;
}

#if QL_NNUE_AVX2
inline void addRow(int16_t* acc, const int16_t* row, int n, int sign) {
    int j = 0;
    if (sign > 0) {
        for (; j + 16 <= n; j += 16) {
            __m256i a = _mm256_loadu_si256(reinterpret_cast<const __m256i*>(acc + j));
            __m256i b = _mm256_loadu_si256(reinterpret_cast<const __m256i*>(row + j));
            _mm256_storeu_si256(reinterpret_cast<__m256i*>(acc + j), _mm256_add_epi16(a, b));
        }
    } else {
        for (; j + 16 <= n; j += 16) {
            __m256i a = _mm256_loadu_si256(reinterpret_cast<const __m256i*>(acc + j));
            __m256i b = _mm256_loadu_si256(reinterpret_cast<const __m256i*>(row + j));
            _mm256_storeu_si256(reinterpret_cast<__m256i*>(acc + j), _mm256_sub_epi16(a, b));
        }
    }
    for (; j < n; ++j) acc[j] = int16_t(int(acc[j]) + sign * int(row[j]));
}

inline int hsum8(__m256i v) {
    __m128i lo = _mm256_castsi256_si128(v);
    __m128i hi = _mm256_extracti128_si256(v, 1);
    __m128i s = _mm_add_epi32(lo, hi);
    s = _mm_hadd_epi32(s, s);
    s = _mm_hadd_epi32(s, s);
    return _mm_cvtsi128_si32(s);
}

inline int dot16(const int16_t* a, const int16_t* b, int n) {
    int j = 0;
    __m256i acc = _mm256_setzero_si256();
    for (; j + 16 <= n; j += 16) {
        __m256i av = _mm256_loadu_si256(reinterpret_cast<const __m256i*>(a + j));
        __m256i bv = _mm256_loadu_si256(reinterpret_cast<const __m256i*>(b + j));
        acc = _mm256_add_epi32(acc, _mm256_madd_epi16(av, bv));
    }
    int sum = hsum8(acc);
    for (; j < n; ++j) sum += int(a[j]) * int(b[j]);
    return sum;
}

// Compute `rows` dot products, sharing each activation load across four rows.
inline void dot16Rows(const int16_t* a, const int16_t* w, int rows, int n, int32_t* out) {
    int r = 0;
    for (; r + 4 <= rows; r += 4) {
        const int16_t* w0 = w + size_t(r) * n;
        const int16_t* w1 = w0 + n;
        const int16_t* w2 = w1 + n;
        const int16_t* w3 = w2 + n;
        __m256i a0 = _mm256_setzero_si256();
        __m256i a1 = _mm256_setzero_si256();
        __m256i a2 = _mm256_setzero_si256();
        __m256i a3 = _mm256_setzero_si256();
        int j = 0;
        for (; j + 16 <= n; j += 16) {
            __m256i av = _mm256_loadu_si256(reinterpret_cast<const __m256i*>(a + j));
            a0 = _mm256_add_epi32(a0, _mm256_madd_epi16(
                av, _mm256_loadu_si256(reinterpret_cast<const __m256i*>(w0 + j))));
            a1 = _mm256_add_epi32(a1, _mm256_madd_epi16(
                av, _mm256_loadu_si256(reinterpret_cast<const __m256i*>(w1 + j))));
            a2 = _mm256_add_epi32(a2, _mm256_madd_epi16(
                av, _mm256_loadu_si256(reinterpret_cast<const __m256i*>(w2 + j))));
            a3 = _mm256_add_epi32(a3, _mm256_madd_epi16(
                av, _mm256_loadu_si256(reinterpret_cast<const __m256i*>(w3 + j))));
        }
        int s0 = hsum8(a0), s1 = hsum8(a1), s2 = hsum8(a2), s3 = hsum8(a3);
        for (; j < n; ++j) {
            const int av = a[j];
            s0 += av * w0[j];
            s1 += av * w1[j];
            s2 += av * w2[j];
            s3 += av * w3[j];
        }
        out[r] = s0;
        out[r + 1] = s1;
        out[r + 2] = s2;
        out[r + 3] = s3;
    }
    for (; r < rows; ++r) out[r] = dot16(a, w + size_t(r) * n, n);
}

inline int dot8(const uint8_t* a, const int8_t* b, int n) {
    int j = 0;
    __m256i acc = _mm256_setzero_si256();
    const __m256i ones = _mm256_set1_epi16(1);
    for (; j + 32 <= n; j += 32) {
        __m256i av = _mm256_loadu_si256(reinterpret_cast<const __m256i*>(a + j));
        __m256i bv = _mm256_loadu_si256(reinterpret_cast<const __m256i*>(b + j));
        __m256i p = _mm256_maddubs_epi16(av, bv);
        acc = _mm256_add_epi32(acc, _mm256_madd_epi16(p, ones));
    }
    int sum = hsum8(acc);
    for (; j < n; ++j) sum += int(a[j]) * int(b[j]);
    return sum;
}

inline void dot8Rows(const uint8_t* a, const int8_t* w, int rows, int n, int32_t* out) {
    const __m256i ones = _mm256_set1_epi16(1);
    int r = 0;
    for (; r + 4 <= rows; r += 4) {
        const int8_t* w0 = w + size_t(r) * n;
        const int8_t* w1 = w0 + n;
        const int8_t* w2 = w1 + n;
        const int8_t* w3 = w2 + n;
        __m256i a0 = _mm256_setzero_si256();
        __m256i a1 = _mm256_setzero_si256();
        __m256i a2 = _mm256_setzero_si256();
        __m256i a3 = _mm256_setzero_si256();
        int j = 0;
        for (; j + 32 <= n; j += 32) {
            __m256i av = _mm256_loadu_si256(reinterpret_cast<const __m256i*>(a + j));
            a0 = _mm256_add_epi32(a0, _mm256_madd_epi16(
                _mm256_maddubs_epi16(av,
                    _mm256_loadu_si256(reinterpret_cast<const __m256i*>(w0 + j))), ones));
            a1 = _mm256_add_epi32(a1, _mm256_madd_epi16(
                _mm256_maddubs_epi16(av,
                    _mm256_loadu_si256(reinterpret_cast<const __m256i*>(w1 + j))), ones));
            a2 = _mm256_add_epi32(a2, _mm256_madd_epi16(
                _mm256_maddubs_epi16(av,
                    _mm256_loadu_si256(reinterpret_cast<const __m256i*>(w2 + j))), ones));
            a3 = _mm256_add_epi32(a3, _mm256_madd_epi16(
                _mm256_maddubs_epi16(av,
                    _mm256_loadu_si256(reinterpret_cast<const __m256i*>(w3 + j))), ones));
        }
        int s0 = hsum8(a0), s1 = hsum8(a1), s2 = hsum8(a2), s3 = hsum8(a3);
        for (; j < n; ++j) {
            const int av = a[j];
            s0 += av * w0[j];
            s1 += av * w1[j];
            s2 += av * w2[j];
            s3 += av * w3[j];
        }
        out[r] = s0;
        out[r + 1] = s1;
        out[r + 2] = s2;
        out[r + 3] = s3;
    }
    for (; r < rows; ++r) out[r] = dot8(a, w + size_t(r) * n, n);
}
#else
inline void addRow(int16_t* acc, const int16_t* row, int n, int sign) {
    for (int j = 0; j < n; ++j) acc[j] = int16_t(int(acc[j]) + sign * int(row[j]));
}
inline int dot16(const int16_t* a, const int16_t* b, int n) {
    int sum = 0;
    for (int j = 0; j < n; ++j) sum += int(a[j]) * int(b[j]);
    return sum;
}
inline void dot16Rows(const int16_t* a, const int16_t* w, int rows, int n, int32_t* out) {
    for (int r = 0; r < rows; ++r) out[r] = dot16(a, w + size_t(r) * n, n);
}
inline int dot8(const uint8_t* a, const int8_t* b, int n) {
    int sum = 0;
    for (int j = 0; j < n; ++j) sum += int(a[j]) * int(b[j]);
    return sum;
}
inline void dot8Rows(const uint8_t* a, const int8_t* w, int rows, int n, int32_t* out) {
    for (int r = 0; r < rows; ++r) out[r] = dot8(a, w + size_t(r) * n, n);
}
#endif

inline void addRowDispatch(int16_t* acc, const int16_t* row, int n, int sign) {
#ifdef QL_NNUE_RUNTIME_AVX512
    if (gUseAVX512) {
        avx512::addRow(acc, row, n, sign);
        return;
    }
#endif
    addRow(acc, row, n, sign);
}

void computeFresh(const Position& pos, Color perspective, int16_t* acc) {
    const Weights& w = gWeights;
    const int H = w.hidden;
    for (int j = 0; j < H; ++j) acc[j] = w.b0[j];
    const Square ownKing = pos.kingSq[perspective];
    if (ownKing == SQ_NONE) return;
    const Geometry g = makeGeometry(pos, perspective);
    for (int sq = 0; sq < 64; ++sq) {
        const Piece pc = pos.board[sq];
        if (pc == NO_PIECE) continue;
        const int idx = featureIndex(pc, sq, perspective, g);
        if (idx < 0) continue;
        addRowDispatch(acc, w.w0.data() + size_t(idx) * H, H, +1);
    }
}

void rebuild(Position& pos) {
    if (!gEnabled) return;
    for (int c = 0; c < 2; ++c)
        computeFresh(pos, Color(c), pos.nnueAcc[c]);
    pos.nnueStamp = gStamp;
}

void applyFeature(Color perspective, const Geometry& g, int16_t* acc,
                  Piece pc, int sq, int sign) {
    const int idx = featureIndex(pc, sq, perspective, g);
    if (idx < 0) return;
    const int H = gWeights.hidden;
    addRowDispatch(acc, gWeights.w0.data() + size_t(idx) * H, H, sign);
}

int activationFromFeature(int acc, int featureScale, int featureShift) {
    const int v = std::clamp(acc, 0, featureScale);
    return std::clamp((v * ACT_SCALE + (featureScale >> 1)) >> featureShift, 0, ACT_SCALE);
}

int activationFromDot(int dot, int scale) {
    const int v = std::clamp(dot, 0, ACT_SCALE * scale);
    return std::clamp((v + scale / 2) / scale, 0, ACT_SCALE);
}

int activationFromFeature7(int acc, int featureScale, int featureShift) {
    const int v = std::clamp(acc, 0, featureScale);
    return std::clamp((v * 127 + (featureScale >> 1)) >> featureShift, 0, 127);
}

inline void activateFeature(const int16_t* acc, int16_t* out, int n,
                            int featureScale, int featureShift) {
    int j = 0;
#if QL_NNUE_AVX2
    if (featureScale <= 128) {
        const __m256i zero = _mm256_setzero_si256();
        const __m256i vmax = _mm256_set1_epi16(short(featureScale));
        const __m256i c255 = _mm256_set1_epi16(255);
        const __m256i half = _mm256_set1_epi16(short(featureScale >> 1));
        const __m256i amax = _mm256_set1_epi16(short(ACT_SCALE));
        for (; j + 16 <= n; j += 16) {
            __m256i v = _mm256_loadu_si256(reinterpret_cast<const __m256i*>(acc + j));
            v = _mm256_max_epi16(v, zero);
            v = _mm256_min_epi16(v, vmax);
            v = _mm256_mullo_epi16(v, c255);
            v = _mm256_add_epi16(v, half);
            v = _mm256_srli_epi16(v, featureShift);
            v = _mm256_min_epi16(v, amax);
            _mm256_storeu_si256(reinterpret_cast<__m256i*>(out + j), v);
        }
    } else {
        const __m256i zero = _mm256_setzero_si256();
        const __m256i vmax = _mm256_set1_epi32(featureScale);
        const __m256i c255 = _mm256_set1_epi32(255);
        const __m256i half = _mm256_set1_epi32(featureScale >> 1);
        const __m256i amax = _mm256_set1_epi32(ACT_SCALE);
        for (; j + 16 <= n; j += 16) {
            __m256i v16 = _mm256_loadu_si256(reinterpret_cast<const __m256i*>(acc + j));
            __m256i lo = _mm256_cvtepi16_epi32(_mm256_castsi256_si128(v16));
            __m256i hi = _mm256_cvtepi16_epi32(_mm256_extracti128_si256(v16, 1));
            lo = _mm256_max_epi32(lo, zero);
            lo = _mm256_min_epi32(lo, vmax);
            lo = _mm256_mullo_epi32(lo, c255);
            lo = _mm256_add_epi32(lo, half);
            lo = _mm256_srli_epi32(lo, featureShift);
            lo = _mm256_min_epi32(lo, amax);
            hi = _mm256_max_epi32(hi, zero);
            hi = _mm256_min_epi32(hi, vmax);
            hi = _mm256_mullo_epi32(hi, c255);
            hi = _mm256_add_epi32(hi, half);
            hi = _mm256_srli_epi32(hi, featureShift);
            hi = _mm256_min_epi32(hi, amax);
            __m256i packed = _mm256_packs_epi32(lo, hi);
            packed = _mm256_permute4x64_epi64(packed, 0xD8);
            _mm256_storeu_si256(reinterpret_cast<__m256i*>(out + j), packed);
        }
    }
#endif
    for (; j < n; ++j)
        out[j] = int16_t(activationFromFeature(acc[j], featureScale, featureShift));
}

inline void activateDot(const int32_t* dots, const int32_t* bias, int16_t* out, int n, int scale) {
    int i = 0;
#if QL_NNUE_AVX2
    const int high = ACT_SCALE * scale;
    const __m256i zero = _mm256_setzero_si256();
    const __m256i vmax = _mm256_set1_epi32(high);
    const __m256i amax = _mm256_set1_epi32(ACT_SCALE);
    const __m256 inv = _mm256_set1_ps(1.0f / float(scale));
    const __m256 half = _mm256_set1_ps(0.5f);
    for (; i + 8 <= n; i += 8) {
        __m256i d = _mm256_loadu_si256(reinterpret_cast<const __m256i*>(dots + i));
        __m256i b = _mm256_loadu_si256(reinterpret_cast<const __m256i*>(bias + i));
        d = _mm256_add_epi32(d, b);
        d = _mm256_max_epi32(d, zero);
        d = _mm256_min_epi32(d, vmax);
        __m256 f = _mm256_mul_ps(_mm256_cvtepi32_ps(d), inv);
        f = _mm256_add_ps(f, half);
        __m256i q = _mm256_cvttps_epi32(f);
        q = _mm256_min_epi32(q, amax);
        __m128i lo = _mm256_castsi256_si128(q);
        __m128i hi = _mm256_extracti128_si256(q, 1);
        _mm_storeu_si128(reinterpret_cast<__m128i*>(out + i), _mm_packus_epi32(lo, hi));
    }
#endif
    for (; i < n; ++i) out[i] = int16_t(activationFromDot(dots[i] + bias[i], scale));
}

inline void activateFeature8(const int16_t* acc, uint8_t* out, int n,
                             int featureScale, int featureShift) {
    int j = 0;
#if QL_NNUE_AVX2
    if (featureScale <= 256) {
        const __m256i zero = _mm256_setzero_si256();
        const __m256i vmax = _mm256_set1_epi16(short(featureScale));
        const __m256i c127 = _mm256_set1_epi16(127);
        const __m256i half = _mm256_set1_epi16(short(featureScale >> 1));
        const __m256i amax = _mm256_set1_epi16(127);
        for (; j + 16 <= n; j += 16) {
            __m256i v = _mm256_loadu_si256(reinterpret_cast<const __m256i*>(acc + j));
            v = _mm256_max_epi16(v, zero);
            v = _mm256_min_epi16(v, vmax);
            v = _mm256_mullo_epi16(v, c127);
            v = _mm256_add_epi16(v, half);
            v = _mm256_srli_epi16(v, featureShift);
            v = _mm256_min_epi16(v, amax);
            __m256i p = _mm256_packus_epi16(v, v);
            __m128i lo = _mm256_castsi256_si128(p);
            __m128i hi = _mm256_extracti128_si256(p, 1);
            _mm_storeu_si128(reinterpret_cast<__m128i*>(out + j), _mm_unpacklo_epi64(lo, hi));
        }
    } else {
        const __m256i zero = _mm256_setzero_si256();
        const __m256i vmax = _mm256_set1_epi32(featureScale);
        const __m256i c127 = _mm256_set1_epi32(127);
        const __m256i half = _mm256_set1_epi32(featureScale >> 1);
        const __m256i amax = _mm256_set1_epi32(127);
        for (; j + 16 <= n; j += 16) {
            __m256i v16 = _mm256_loadu_si256(reinterpret_cast<const __m256i*>(acc + j));
            __m256i lo = _mm256_cvtepi16_epi32(_mm256_castsi256_si128(v16));
            __m256i hi = _mm256_cvtepi16_epi32(_mm256_extracti128_si256(v16, 1));
            lo = _mm256_max_epi32(lo, zero);
            lo = _mm256_min_epi32(lo, vmax);
            lo = _mm256_mullo_epi32(lo, c127);
            lo = _mm256_add_epi32(lo, half);
            lo = _mm256_srli_epi32(lo, featureShift);
            lo = _mm256_min_epi32(lo, amax);
            hi = _mm256_max_epi32(hi, zero);
            hi = _mm256_min_epi32(hi, vmax);
            hi = _mm256_mullo_epi32(hi, c127);
            hi = _mm256_add_epi32(hi, half);
            hi = _mm256_srli_epi32(hi, featureShift);
            hi = _mm256_min_epi32(hi, amax);
            __m256i p16 = _mm256_packs_epi32(lo, hi);
            p16 = _mm256_permute4x64_epi64(p16, 0xD8);
            __m256i p = _mm256_packus_epi16(p16, p16);
            __m128i l = _mm256_castsi256_si128(p);
            __m128i h = _mm256_extracti128_si256(p, 1);
            _mm_storeu_si128(reinterpret_cast<__m128i*>(out + j), _mm_unpacklo_epi64(l, h));
        }
    }
#endif
    for (; j < n; ++j)
        out[j] = uint8_t(activationFromFeature7(acc[j], featureScale, featureShift));
}

inline void activateDot8(const int32_t* dots, const float* bias, const float* invRow,
                         int16_t* out, int n) {
    int i = 0;
#if QL_NNUE_AVX2
    const __m256 zero = _mm256_setzero_ps();
    const __m256 one = _mm256_set1_ps(1.0f);
    const __m256 c255 = _mm256_set1_ps(float(ACT_SCALE));
    const __m256 half = _mm256_set1_ps(0.5f);
    for (; i + 8 <= n; i += 8) {
        __m256 d = _mm256_cvtepi32_ps(_mm256_loadu_si256(reinterpret_cast<const __m256i*>(dots + i)));
        __m256 f = _mm256_mul_ps(d, _mm256_loadu_ps(invRow + i));
        f = _mm256_add_ps(f, _mm256_loadu_ps(bias + i));
        f = _mm256_max_ps(f, zero);
        f = _mm256_min_ps(f, one);
        f = _mm256_mul_ps(f, c255);
        f = _mm256_add_ps(f, half);
        f = _mm256_min_ps(f, c255);
        __m256i q = _mm256_cvttps_epi32(f);
        __m128i lo = _mm256_castsi256_si128(q);
        __m128i hi = _mm256_extracti128_si256(q, 1);
        _mm_storeu_si128(reinterpret_cast<__m128i*>(out + i), _mm_packus_epi32(lo, hi));
    }
#endif
    for (; i < n; ++i) {
        const float pre = std::clamp(float(dots[i]) * invRow[i] + bias[i], 0.0f, 1.0f);
        out[i] = int16_t(pre * float(ACT_SCALE) + 0.5f);
    }
}

inline void activateFeature8Dispatch(const int16_t* acc, uint8_t* out, int n,
                                     int featureScale, int featureShift) {
#ifdef QL_NNUE_RUNTIME_AVX512
    if (gUseAVX512) {
        avx512::activateFeature8(acc, out, n, featureScale, featureShift);
        return;
    }
#endif
    activateFeature8(acc, out, n, featureScale, featureShift);
}

inline void dot8RowsDispatch(const uint8_t* a, const int8_t* w, int rows, int n, int32_t* out) {
#ifdef QL_NNUE_RUNTIME_AVX512
    if (gUseAVX512) {
        avx512::dot8Rows(a, w, rows, n, out);
        return;
    }
#endif
    dot8Rows(a, w, rows, n, out);
}

inline void activateDot8Dispatch(const int32_t* dots, const float* bias, const float* invRow,
                                 int16_t* out, int n) {
#ifdef QL_NNUE_RUNTIME_AVX512
    if (gUseAVX512) {
        avx512::activateDot8(dots, bias, invRow, out, n);
        return;
    }
#endif
    activateDot8(dots, bias, invRow, out, n);
}

inline void dot16RowsDispatch(const int16_t* a, const int16_t* w, int rows, int n, int32_t* out) {
#ifdef QL_NNUE_RUNTIME_AVX512
    if (gUseAVX512) {
        avx512::dot16Rows(a, w, rows, n, out);
        return;
    }
#endif
    dot16Rows(a, w, rows, n, out);
}

inline void activateDotDispatch(const int32_t* dots, const int32_t* bias, int16_t* out,
                                int n, int scale) {
#ifdef QL_NNUE_RUNTIME_AVX512
    if (gUseAVX512) {
        avx512::activateDot(dots, bias, out, n, scale);
        return;
    }
#endif
    activateDot(dots, bias, out, n, scale);
}

inline int dot16Dispatch(const int16_t* a, const int16_t* b, int n) {
#ifdef QL_NNUE_RUNTIME_AVX512
    if (gUseAVX512) return avx512::dot16(a, b, n);
#endif
    return dot16(a, b, n);
}

} // namespace

bool load(const std::string& path) {
    std::ifstream in(path, std::ios::binary);
    if (!in) return false;
    char magic[8] = {};
    uint32_t version = 0, numFeatures = 0, hidden = 0, head1 = 0, head2 = 0, buckets = 0;
    float scale = 0.0f;
    uint32_t reserved = 0;
    in.read(magic, sizeof(magic));
    in.read(reinterpret_cast<char*>(&version), sizeof(version));
    in.read(reinterpret_cast<char*>(&numFeatures), sizeof(numFeatures));
    in.read(reinterpret_cast<char*>(&hidden), sizeof(hidden));
    in.read(reinterpret_cast<char*>(&head1), sizeof(head1));
    in.read(reinterpret_cast<char*>(&head2), sizeof(head2));
    in.read(reinterpret_cast<char*>(&buckets), sizeof(buckets));
    in.read(reinterpret_cast<char*>(&scale), sizeof(scale));
    in.read(reinterpret_cast<char*>(&reserved), sizeof(reserved));
    if (!in || std::memcmp(magic, MAGIC, sizeof(MAGIC)) != 0 || version != 1) return false;
    if (int(numFeatures) != NUM_FEATURES || int(hidden) <= 0 || int(hidden) > MAX_HIDDEN ||
        head1 == 0 || int(head1) > MAX_HEAD || head2 == 0 || int(head2) > MAX_HEAD ||
        buckets == 0 || int(buckets) > MAX_BUCKETS)
        return false;

    const size_t H = size_t(hidden), H1 = size_t(head1), H2 = size_t(head2), BK = size_t(buckets);
    FloatWeights f;
    if (!readFloatVector(in, f.w0, size_t(numFeatures) * H) ||
        !readFloatVector(in, f.b0, H) ||
        !readFloatVector(in, f.w1, H1 * H) ||
        !readFloatVector(in, f.b1, H1) ||
        !readFloatVector(in, f.w2, H2 * H1) ||
        !readFloatVector(in, f.b2, H2) ||
        !readFloatVector(in, f.wo, BK * H2) ||
        !readFloatVector(in, f.bo, BK))
        return false;

    Weights w;
    w.numFeatures = int(numFeatures);
    w.hidden = int(hidden);
    w.head1 = int(head1);
    w.head2 = int(head2);
    w.buckets = int(buckets);
    w.scale = scale;

    double maxW0 = 0.0, maxB0 = 0.0;
    for (float x : f.w0) maxW0 = std::max(maxW0, std::abs(double(x)));
    for (float x : f.b0) maxB0 = std::max(maxB0, std::abs(double(x)));
    const double bound = 32.0 * maxW0 + maxB0;
    int F = 1;
    while (F < 4096 && double(F * 2) * bound <= 30000.0) F <<= 1;
    if (double(F) * bound > 30000.0) F = 1;
    w.featureScale = F;
    w.featureShift = featureShiftFor(F);

    w.w0.resize(f.w0.size());
    for (size_t i = 0; i < f.w0.size(); ++i) w.w0[i] = quantizeInt16(f.w0[i], F);
    w.b0.resize(f.b0.size());
    for (size_t i = 0; i < f.b0.size(); ++i) w.b0[i] = quantizeInt16(f.b0[i], F);

    w.head2Scale = chooseHeadScale(f.w2, int(H1));
    w.outScale = chooseHeadScale(f.wo, int(H2));

    // First head layer: per-row scaled int8 weights, 0..127 activations.
    w.w1.resize(H1 * H);
    w.b1 = f.b1;
    w.w1Inv.resize(H1);
    for (size_t i = 0; i < H1; ++i) {
        const float* row = f.w1.data() + i * H;
        float maxAbs = 0.0f;
        for (size_t j = 0; j < H; ++j) maxAbs = std::max(maxAbs, std::abs(row[j]));
        if (maxAbs > 0.0f) {
            const float s = 127.0f / maxAbs;
            for (size_t j = 0; j < H; ++j) {
                const long q = std::lrint(double(row[j]) * double(s));
                w.w1[i * H + j] = int8_t(std::clamp<long>(q, -127L, 127L));
            }
            w.w1Inv[i] = 1.0f / (127.0f * s);
        } else {
            for (size_t j = 0; j < H; ++j) w.w1[i * H + j] = 0;
            w.w1Inv[i] = 0.0f;
        }
    }

    w.w2.resize(f.w2.size());
    for (size_t i = 0; i < f.w2.size(); ++i)
        w.w2[i] = quantizeInt16(f.w2[i], w.head2Scale);
    w.b2.resize(f.b2.size());
    for (size_t i = 0; i < f.b2.size(); ++i)
        w.b2[i] = int32_t(std::llrint(double(f.b2[i]) * ACT_SCALE * w.head2Scale));

    w.wo.resize(f.wo.size());
    for (size_t i = 0; i < f.wo.size(); ++i)
        w.wo[i] = quantizeInt16(f.wo[i], w.outScale);
    w.bo.resize(f.bo.size());
    for (size_t i = 0; i < f.bo.size(); ++i)
        w.bo[i] = int32_t(std::llrint(double(f.bo[i]) * ACT_SCALE * w.outScale));

#ifdef QL_NNUE_RUNTIME_AVX512
    gUseAVX512 = detectAVX512();
#endif
    gWeights = std::move(w);
    gEnabled = true;
    ++gStamp;
    if (gStamp == 0) gStamp = 1;
    return true;
}

void unload() {
    gEnabled = false;
    gWeights = Weights{};
    ++gStamp;
    if (gStamp == 0) gStamp = 1;
}

bool enabled() {
    return gEnabled;
}

const char* isaName() {
#ifdef QL_NNUE_RUNTIME_AVX512
    return gUseAVX512 ? "AVX-512" : "AVX2";
#else
    return QL_NNUE_AVX2 ? "AVX2" : "scalar";
#endif
}

void ensure(Position& pos) {
    if (!gEnabled) return;
    if (pos.nnueStamp != gStamp) rebuild(pos);
}

float verifyAccumulators(const Position& pos) {
    if (!gEnabled) return -1.0f;
    Position& mp = const_cast<Position&>(pos);
    ensure(mp);
    const int H = gWeights.hidden;
    std::vector<int16_t> fresh(size_t(H), 0);
    int maxDiff = 0;
    for (int c = 0; c < 2; ++c) {
        computeFresh(pos, Color(c), fresh.data());
        for (int j = 0; j < H; ++j)
            maxDiff = std::max(maxDiff, std::abs(int(fresh[size_t(j)]) - int(pos.nnueAcc[c][j])));
    }
    return float(maxDiff);
}

void afterMakeMove(Position& pos, Move move, Piece movedBefore, Piece placedAfter,
                   Piece captured, Square capturedSquare) {
    if (!gEnabled || pos.nnueStamp != gStamp) return;
    if (typeOf(movedBefore) == KING) {
        rebuild(pos);
        return;
    }
    for (int c = 0; c < 2; ++c) {
        const Color perspective = Color(c);
        const Geometry g = makeGeometry(pos, perspective);
        int16_t* acc = pos.nnueAcc[c];
        applyFeature(perspective, g, acc, movedBefore, move.from(), -1);
        applyFeature(perspective, g, acc, placedAfter, move.to(), +1);
        if (captured != NO_PIECE && capturedSquare != SQ_NONE)
            applyFeature(perspective, g, acc, captured, int(capturedSquare), -1);
    }
}

void afterUnmakeMove(Position& pos, Move move, Piece placedBefore, Piece movedAfter,
                     Piece captured, Square capturedSquare) {
    if (!gEnabled || pos.nnueStamp != gStamp) return;
    if (typeOf(movedAfter) == KING) {
        rebuild(pos);
        return;
    }
    for (int c = 0; c < 2; ++c) {
        const Color perspective = Color(c);
        const Geometry g = makeGeometry(pos, perspective);
        int16_t* acc = pos.nnueAcc[c];
        applyFeature(perspective, g, acc, placedBefore, move.to(), -1);
        applyFeature(perspective, g, acc, movedAfter, move.from(), +1);
        if (captured != NO_PIECE && capturedSquare != SQ_NONE)
            applyFeature(perspective, g, acc, captured, int(capturedSquare), +1);
    }
}

int evaluate(const Position& pos) {
    if (!gEnabled) return 0;
    Position& mp = const_cast<Position&>(pos);
    ensure(mp);
    if (mp.nnueStamp != gStamp) return 0;
    const Weights& w = gWeights;
    const int H = w.hidden, H1 = w.head1, H2 = w.head2;
    alignas(32) std::array<uint8_t, MAX_HIDDEN> a0;
    alignas(32) std::array<int16_t, MAX_HEAD> a1;
    alignas(32) std::array<int16_t, MAX_HEAD> a2;
    alignas(32) std::array<int32_t, MAX_HEAD> t1;
    alignas(32) std::array<int32_t, MAX_HEAD> t2;

    activateFeature8Dispatch(mp.nnueAcc[mp.sideToMove], a0.data(), H,
                             w.featureScale, w.featureShift);
    dot8RowsDispatch(a0.data(), w.w1.data(), H1, H, t1.data());
    activateDot8Dispatch(t1.data(), w.b1.data(), w.w1Inv.data(), a1.data(), H1);
    dot16RowsDispatch(a1.data(), w.w2.data(), H2, H1, t2.data());
    activateDotDispatch(t2.data(), w.b2.data(), a2.data(), H2, w.head2Scale);

    int bucket = (bb::popcount(mp.occupied) - 1) / 4;
    bucket = std::clamp(bucket, 0, w.buckets - 1);
    const int dot = dot16Dispatch(a2.data(), w.wo.data() + size_t(bucket) * H2, H2) + w.bo[bucket];
    const double out = double(dot) / (double(ACT_SCALE) * double(w.outScale));
    const long v = std::lrint(out * double(w.scale));
    return int(std::clamp<long>(v, -30000, 30000));
}

} // namespace nnue
} // namespace ql

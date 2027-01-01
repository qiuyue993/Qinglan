#include "nnue_avx512.h"

#include <immintrin.h>

namespace ql {
namespace nnue {
namespace avx512 {
namespace {

inline int hsum512(__m512i v) {
    __m256i lo = _mm512_castsi512_si256(v);
    __m256i hi = _mm512_extracti64x4_epi64(v, 1);
    __m256i s = _mm256_add_epi32(lo, hi);
    __m128i a = _mm256_castsi256_si128(s);
    __m128i b = _mm256_extracti128_si256(s, 1);
    a = _mm_add_epi32(a, b);
    a = _mm_hadd_epi32(a, a);
    a = _mm_hadd_epi32(a, a);
    return _mm_cvtsi128_si32(a);
}

inline int activationFromDot(int dot, int scale) {
    const int v = dot < 0 ? 0 : (dot > 255 * scale ? 255 * scale : dot);
    return v > 0 ? (v + scale / 2) / scale : 0;
}

} // namespace

void addRow(int16_t* acc, const int16_t* row, int n, int sign) {
    int j = 0;
    if (sign > 0) {
        for (; j + 32 <= n; j += 32) {
            __m512i a = _mm512_loadu_si512(acc + j);
            __m512i b = _mm512_loadu_si512(row + j);
            _mm512_storeu_si512(acc + j, _mm512_add_epi16(a, b));
        }
    } else {
        for (; j + 32 <= n; j += 32) {
            __m512i a = _mm512_loadu_si512(acc + j);
            __m512i b = _mm512_loadu_si512(row + j);
            _mm512_storeu_si512(acc + j, _mm512_sub_epi16(a, b));
        }
    }
    for (; j < n; ++j) acc[j] = int16_t(int(acc[j]) + sign * int(row[j]));
}

void activateFeature8(const int16_t* acc, uint8_t* out, int n,
                      int featureScale, int featureShift) {
    int j = 0;
    if (featureScale <= 256) {
        const __m512i zero = _mm512_setzero_si512();
        const __m512i vmax = _mm512_set1_epi16(short(featureScale));
        const __m512i c127 = _mm512_set1_epi16(127);
        const __m512i half = _mm512_set1_epi16(short(featureScale >> 1));
        const __m512i amax = _mm512_set1_epi16(127);
        for (; j + 32 <= n; j += 32) {
            __m512i v = _mm512_loadu_si512(acc + j);
            v = _mm512_max_epi16(v, zero);
            v = _mm512_min_epi16(v, vmax);
            v = _mm512_mullo_epi16(v, c127);
            v = _mm512_add_epi16(v, half);
            v = _mm512_srli_epi16(v, featureShift);
            v = _mm512_min_epi16(v, amax);
            _mm256_storeu_si256(reinterpret_cast<__m256i*>(out + j),
                                _mm512_cvtepi16_epi8(v));
        }
    } else {
        const __m512i zero = _mm512_setzero_si512();
        const __m512i vmax = _mm512_set1_epi32(featureScale);
        const __m512i c127 = _mm512_set1_epi32(127);
        const __m512i half = _mm512_set1_epi32(featureScale >> 1);
        const __m512i amax = _mm512_set1_epi32(127);
        for (; j + 16 <= n; j += 16) {
            __m512i v = _mm512_cvtepi16_epi32(
                _mm256_loadu_si256(reinterpret_cast<const __m256i*>(acc + j)));
            v = _mm512_max_epi32(v, zero);
            v = _mm512_min_epi32(v, vmax);
            v = _mm512_mullo_epi32(v, c127);
            v = _mm512_add_epi32(v, half);
            v = _mm512_srli_epi32(v, featureShift);
            v = _mm512_min_epi32(v, amax);
            __m256i o16 = _mm512_cvtepi32_epi16(v);
            __m256i p = _mm256_packus_epi16(o16, o16);
            __m128i lo = _mm256_castsi256_si128(p);
            __m128i hi = _mm256_extracti128_si256(p, 1);
            _mm_storeu_si128(reinterpret_cast<__m128i*>(out + j),
                             _mm_unpacklo_epi64(lo, hi));
        }
    }
    for (; j < n; ++j) {
        int v = acc[j] < 0 ? 0 : (acc[j] > featureScale ? featureScale : acc[j]);
        int q = (v * 127 + (featureScale >> 1)) >> featureShift;
        out[j] = uint8_t(q > 127 ? 127 : (q < 0 ? 0 : q));
    }
}

void dot8Rows(const uint8_t* a, const int8_t* w, int rows, int n, int32_t* out) {
    const __m512i ones = _mm512_set1_epi16(1);
    int r = 0;
    for (; r + 4 <= rows; r += 4) {
        const int8_t* w0 = w + size_t(r) * n;
        const int8_t* w1 = w0 + n;
        const int8_t* w2 = w1 + n;
        const int8_t* w3 = w2 + n;
        __m512i a0 = _mm512_setzero_si512();
        __m512i a1 = _mm512_setzero_si512();
        __m512i a2 = _mm512_setzero_si512();
        __m512i a3 = _mm512_setzero_si512();
        int j = 0;
        for (; j + 64 <= n; j += 64) {
            __m512i av = _mm512_loadu_si512(a + j);
            a0 = _mm512_add_epi32(a0, _mm512_madd_epi16(
                _mm512_maddubs_epi16(av, _mm512_loadu_si512(w0 + j)), ones));
            a1 = _mm512_add_epi32(a1, _mm512_madd_epi16(
                _mm512_maddubs_epi16(av, _mm512_loadu_si512(w1 + j)), ones));
            a2 = _mm512_add_epi32(a2, _mm512_madd_epi16(
                _mm512_maddubs_epi16(av, _mm512_loadu_si512(w2 + j)), ones));
            a3 = _mm512_add_epi32(a3, _mm512_madd_epi16(
                _mm512_maddubs_epi16(av, _mm512_loadu_si512(w3 + j)), ones));
        }
        int s0 = hsum512(a0), s1 = hsum512(a1), s2 = hsum512(a2), s3 = hsum512(a3);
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
    for (; r < rows; ++r) {
        const int8_t* row = w + size_t(r) * n;
        __m512i acc = _mm512_setzero_si512();
        int j = 0;
        for (; j + 64 <= n; j += 64) {
            __m512i av = _mm512_loadu_si512(a + j);
            acc = _mm512_add_epi32(acc, _mm512_madd_epi16(
                _mm512_maddubs_epi16(av, _mm512_loadu_si512(row + j)), ones));
        }
        int s = hsum512(acc);
        for (; j < n; ++j) s += int(a[j]) * int(row[j]);
        out[r] = s;
    }
}

void activateDot8(const int32_t* dots, const float* bias, const float* invRow,
                  int16_t* out, int n) {
    int i = 0;
    const __m512 zero = _mm512_setzero_ps();
    const __m512 one = _mm512_set1_ps(1.0f);
    const __m512 c255 = _mm512_set1_ps(255.0f);
    const __m512 half = _mm512_set1_ps(0.5f);
    for (; i + 16 <= n; i += 16) {
        __m512 d = _mm512_cvtepi32_ps(_mm512_loadu_si512(dots + i));
        __m512 f = _mm512_mul_ps(d, _mm512_loadu_ps(invRow + i));
        f = _mm512_add_ps(f, _mm512_loadu_ps(bias + i));
        f = _mm512_max_ps(f, zero);
        f = _mm512_min_ps(f, one);
        f = _mm512_mul_ps(f, c255);
        f = _mm512_add_ps(f, half);
        f = _mm512_min_ps(f, c255);
        __m512i q = _mm512_cvttps_epi32(f);
        _mm256_storeu_si256(reinterpret_cast<__m256i*>(out + i),
                            _mm512_cvtepi32_epi16(q));
    }
    for (; i < n; ++i) {
        float pre = float(dots[i]) * invRow[i] + bias[i];
        pre = pre < 0.0f ? 0.0f : (pre > 1.0f ? 1.0f : pre);
        out[i] = int16_t(pre * 255.0f + 0.5f);
    }
}

int dot16(const int16_t* a, const int16_t* b, int n) {
    __m512i acc = _mm512_setzero_si512();
    int j = 0;
    for (; j + 32 <= n; j += 32) {
        __m512i av = _mm512_loadu_si512(a + j);
        __m512i bv = _mm512_loadu_si512(b + j);
        acc = _mm512_add_epi32(acc, _mm512_madd_epi16(av, bv));
    }
    int sum = hsum512(acc);
    for (; j < n; ++j) sum += int(a[j]) * int(b[j]);
    return sum;
}

void dot16Rows(const int16_t* a, const int16_t* w, int rows, int n, int32_t* out) {
    int r = 0;
    for (; r + 4 <= rows; r += 4) {
        const int16_t* w0 = w + size_t(r) * n;
        const int16_t* w1 = w0 + n;
        const int16_t* w2 = w1 + n;
        const int16_t* w3 = w2 + n;
        __m512i a0 = _mm512_setzero_si512();
        __m512i a1 = _mm512_setzero_si512();
        __m512i a2 = _mm512_setzero_si512();
        __m512i a3 = _mm512_setzero_si512();
        int j = 0;
        for (; j + 32 <= n; j += 32) {
            __m512i av = _mm512_loadu_si512(a + j);
            a0 = _mm512_add_epi32(a0, _mm512_madd_epi16(av, _mm512_loadu_si512(w0 + j)));
            a1 = _mm512_add_epi32(a1, _mm512_madd_epi16(av, _mm512_loadu_si512(w1 + j)));
            a2 = _mm512_add_epi32(a2, _mm512_madd_epi16(av, _mm512_loadu_si512(w2 + j)));
            a3 = _mm512_add_epi32(a3, _mm512_madd_epi16(av, _mm512_loadu_si512(w3 + j)));
        }
        int s0 = hsum512(a0), s1 = hsum512(a1), s2 = hsum512(a2), s3 = hsum512(a3);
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

void activateDot(const int32_t* dots, const int32_t* bias, int16_t* out, int n, int scale) {
    int i = 0;
    const int high = 255 * scale;
    const __m512i zero = _mm512_setzero_si512();
    const __m512i vmax = _mm512_set1_epi32(high);
    const __m512i amax = _mm512_set1_epi32(255);
    const __m512 inv = _mm512_set1_ps(1.0f / float(scale));
    const __m512 half = _mm512_set1_ps(0.5f);
    for (; i + 16 <= n; i += 16) {
        __m512i d = _mm512_add_epi32(_mm512_loadu_si512(dots + i),
                                     _mm512_loadu_si512(bias + i));
        d = _mm512_max_epi32(d, zero);
        d = _mm512_min_epi32(d, vmax);
        __m512 f = _mm512_mul_ps(_mm512_cvtepi32_ps(d), inv);
        f = _mm512_add_ps(f, half);
        __m512i q = _mm512_cvttps_epi32(f);
        q = _mm512_min_epi32(q, amax);
        _mm256_storeu_si256(reinterpret_cast<__m256i*>(out + i),
                            _mm512_cvtepi32_epi16(q));
    }
    for (; i < n; ++i) out[i] = int16_t(activationFromDot(dots[i] + bias[i], scale));
}

} // namespace avx512
} // namespace nnue
} // namespace ql

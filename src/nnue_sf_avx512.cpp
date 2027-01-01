// AVX-512 kernels for the experimental SFNNv1 evaluator.
// Compiled with /arch:AVX512; only called after runtime AVX-512F+BW detection.
#include "nnue_sf_avx512.h"

#include <immintrin.h>

namespace ql {
namespace nnue_sf {
namespace avx512 {

namespace {
constexpr int SF_HIDDEN = 256;
}

void addRow(int16_t* acc, const int16_t* row, bool add) {
    if (add) {
        for (int j = 0; j < SF_HIDDEN; j += 32) {
            __m512i a = _mm512_loadu_si512(reinterpret_cast<const void*>(acc + j));
            const __m512i b = _mm512_loadu_si512(reinterpret_cast<const void*>(row + j));
            _mm512_storeu_si512(reinterpret_cast<void*>(acc + j), _mm512_add_epi16(a, b));
        }
    } else {
        for (int j = 0; j < SF_HIDDEN; j += 32) {
            __m512i a = _mm512_loadu_si512(reinterpret_cast<const void*>(acc + j));
            const __m512i b = _mm512_loadu_si512(reinterpret_cast<const void*>(row + j));
            _mm512_storeu_si512(reinterpret_cast<void*>(acc + j), _mm512_sub_epi16(a, b));
        }
    }
}

void buildInput(const int16_t* stmAcc, const int16_t* oppAcc, uint8_t* out) {
    const __m512i zero = _mm512_setzero_si512();
    const __m512i upper = _mm512_set1_epi16(127);
    for (int j = 0; j < SF_HIDDEN; j += 32) {
        __m512i v = _mm512_loadu_si512(reinterpret_cast<const void*>(stmAcc + j));
        v = _mm512_min_epi16(_mm512_max_epi16(v, zero), upper);
        _mm256_storeu_si256(reinterpret_cast<__m256i*>(out + j),
                            _mm512_cvtepi16_epi8(v));

        __m512i w = _mm512_loadu_si512(reinterpret_cast<const void*>(oppAcc + j));
        w = _mm512_min_epi16(_mm512_max_epi16(w, zero), upper);
        _mm256_storeu_si256(reinterpret_cast<__m256i*>(out + SF_HIDDEN + j),
                            _mm512_cvtepi16_epi8(w));
    }
}

int dot512(const uint8_t* inputs, const int8_t* weights) {
    __m512i sum = _mm512_setzero_si512();
    const __m512i ones = _mm512_set1_epi16(1);
    for (int i = 0; i < 512; i += 64) {
        const __m512i x = _mm512_loadu_si512(reinterpret_cast<const void*>(inputs + i));
        const __m512i w = _mm512_loadu_si512(reinterpret_cast<const void*>(weights + i));
        const __m512i products = _mm512_maddubs_epi16(x, w);
        sum = _mm512_add_epi32(sum, _mm512_madd_epi16(products, ones));
    }
    // 16 int32 lanes -> one scalar. Keep the reduction in AVX/SSE2 space.
    const __m256i lo256 = _mm512_castsi512_si256(sum);
    const __m256i hi256 = _mm512_extracti64x4_epi64(sum, 1);
    const __m256i s256 = _mm256_add_epi32(lo256, hi256);
    __m128i s = _mm_add_epi32(_mm256_castsi256_si128(s256),
                              _mm256_extracti128_si256(s256, 1));
    s = _mm_add_epi32(s, _mm_shuffle_epi32(s, _MM_SHUFFLE(1, 0, 3, 2)));
    s = _mm_add_epi32(s, _mm_shuffle_epi32(s, _MM_SHUFFLE(2, 3, 0, 1)));
    return _mm_cvtsi128_si32(s);
}

} // namespace avx512
} // namespace nnue_sf
} // namespace ql

// AVX-512 kernels for the quantized NNUE. This translation unit is compiled
// with AVX-512 enabled and is only called after a runtime CPU/OS check.
#pragma once

#include <cstdint>

namespace ql {
namespace nnue {
namespace avx512 {

void addRow(int16_t* acc, const int16_t* row, int n, int sign);
void activateFeature8(const int16_t* acc, uint8_t* out, int n,
                      int featureScale, int featureShift);
void dot8Rows(const uint8_t* a, const int8_t* w, int rows, int n, int32_t* out);
void activateDot8(const int32_t* dots, const float* bias, const float* invRow,
                  int16_t* out, int n);
void dot16Rows(const int16_t* a, const int16_t* w, int rows, int n, int32_t* out);
void activateDot(const int32_t* dots, const int32_t* bias, int16_t* out, int n, int scale);
int dot16(const int16_t* a, const int16_t* b, int n);

} // namespace avx512
} // namespace nnue
} // namespace ql

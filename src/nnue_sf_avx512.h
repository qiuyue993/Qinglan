// AVX-512 (F+BW) kernels for the SFNNv1 evaluator. This translation unit is
// compiled with AVX-512 code generation; callers must check CPU support first.
#pragma once

#include <cstdint>

namespace ql {
namespace nnue_sf {
namespace avx512 {

void addRow(int16_t* acc, const int16_t* row, bool add);
void buildInput(const int16_t* stmAcc, const int16_t* oppAcc, uint8_t* out);
int dot512(const uint8_t* inputs, const int8_t* weights);

} // namespace avx512
} // namespace nnue_sf
} // namespace ql

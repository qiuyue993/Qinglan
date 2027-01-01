// Qinglan chess engine - output serialization between UCI and search threads
#pragma once

#include <mutex>

namespace ql {
inline std::mutex& ioMutex() {
    static std::mutex m;
    return m;
}
} // namespace ql

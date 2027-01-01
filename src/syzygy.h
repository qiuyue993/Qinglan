// Qinglan chess engine - optional Syzygy tablebase probing (via Fathom)
#pragma once

#include "position.h"
#include <string>

namespace ql {

// Load Syzygy tables from a directory (or a ';' separated list of directories).
// An empty path (or "<empty>") releases the tables.
void syzygyInit(const std::string& path);
bool syzygyEnabled();
int syzygyMaxPieces();

// Return the DTZ-optimal root move (if tables cover this position).
bool syzygyRootMove(const Position& pos, Move& out);

// Exact WDL value for search nodes near the root. Only probes with a zero
// halfmove clock so the fifty-move rule cannot make the result too optimistic.
bool syzygyProbeWdl(const Position& pos, int& value);

} // namespace ql

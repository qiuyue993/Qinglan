// NNUE evaluation (experimental HalfKAv2_hm-style network).
#pragma once

#include "position.h"
#include <string>

namespace ql {
namespace nnue {

bool load(const std::string& path);
void unload();
bool enabled();
const char* isaName();

// Rebuild a position's incremental accumulators after a network is loaded.
void ensure(Position& pos);

// Returns a centipawn evaluation from the side to move's point of view.
int evaluate(const Position& pos);

// Development helper: maximum absolute accumulator mismatch against a full
// rebuild. Returns -1 if NNUE is disabled or accumulators are not initialized.
float verifyAccumulators(const Position& pos);

// Incremental accumulator hooks called by Position::makeMove/unmakeMove.
void afterMakeMove(Position& pos, Move move, Piece movedBefore, Piece placedAfter,
                   Piece captured, Square capturedSquare);
void afterUnmakeMove(Position& pos, Move move, Piece placedBefore, Piece movedAfter,
                     Piece captured, Square capturedSquare);

} // namespace nnue
} // namespace ql

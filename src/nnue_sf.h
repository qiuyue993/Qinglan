// Experimental evaluator for Stockfish 12/13-era SFNNv1 networks
// (HalfKP(Friend), 41024 inputs, 256x2 accumulators, 32 -> 32 -> 1).
//
// This module is intentionally separate from nnue.cpp (the Qinglan
// QLNNUE1 format) and only handles networks using the old SFNNv1 file format.
// The network weights used for experiments are CC0; this implementation is
// original to Qinglan.
#pragma once

#include "position.h"

#include <string>

namespace ql {
namespace nnue_sf {

bool load(const std::string& path);
void unload();
bool enabled();
const char* name();
const char* isaName();

// Raw SF13 NNUE::evaluate() output in Stockfish internal Value units,
// from the side to move's point of view. Exposed for parity testing.
int evaluateRaw(const Position& pos);

// Engine-facing centipawn evaluation (side-to-move POV), with Stockfish 13's
// material/50-move scaling and tempo applied and converted to Qinglan's
// pawn=100 scale.
int evaluate(const Position& pos);

// Rebuild the incremental accumulators if needed.
void ensure(Position& pos);

// Development helper: maximum absolute accumulator mismatch against a full
// rebuild. Returns -1 if no network is loaded or the accumulators are stale.
float verifyAccumulators(const Position& pos);

// Accumulator hooks called from Position::makeMove / unmakeMove.
void afterMakeMove(Position& pos, Move move, Piece movedBefore, Piece placedAfter,
                   Piece captured, Square capturedSquare);
void afterUnmakeMove(Position& pos, Move move, Piece placedBefore, Piece movedAfter,
                     Piece captured, Square capturedSquare);

} // namespace nnue_sf
} // namespace ql

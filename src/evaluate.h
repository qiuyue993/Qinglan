// Qinglan chess engine - static evaluation
#pragma once

#include "position.h"

namespace ql {

// Static evaluation in centipawns from the side to move's point of view.
int evaluate(const Position& pos);

} // namespace ql

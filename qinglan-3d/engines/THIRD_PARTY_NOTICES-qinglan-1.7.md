# Third-party notices

Qinglan is written from scratch as an original C++ chess engine. It uses or
bundles a small amount of third-party material, listed here with attribution.

## PeSTO evaluation tables

The material values and the twelve piece-square tables (pawn, knight, bishop,
rook, queen, king; middlegame and endgame) in `src/evaluate.cpp` come from
**PeSTO's Evaluation Function** by Ronald Friederich, as published on the
Chess Programming Wiki:

- <https://www.chessprogramming.org/PeSTO%27s_Evaluation_Function>
- Values are from Rofchade/PeSTO, tuned with Texel's tuning method.
- License of the Chess Programming Wiki content: CC BY-SA 3.0
  (<https://creativecommons.org/licenses/by-sa/3.0/>).

Only the PST/material baseline is from PeSTO. The additional evaluation terms
in `src/evaluate.cpp` (pawn structure, passed pawns, mobility, bishop pair,
rook files, knight outposts, king shelter/attacker safety, pawn threats,
drawish-material handling) are original to Qinglan.

## Fathom / Syzygy probing

`third_party/fathom/` contains the Fathom library (Jon Dart's fork of the
original Fathom by basil00 and Ronald de Man) with its `tbprobe.h`,
`tbprobe.c` (compiled as `tbprobe.cpp`), `tbchess.c`, `tbconfig.h` and
`stdendian.h`.

- Repository: <https://github.com/jdart1/Fathom>
- License: MIT (see `third_party/fathom/LICENSE`).

Fathom is used only for reading Syzygy tablebase files. The moving, search and
evaluation code is Qinglan's own.

## Syzygy tablebases

The `syzygy/` directory contains 3-4 piece Syzygy endgame tables (`.rtbw` and
`.rtbz`). They were downloaded from the Lichess tablebase mirror:

- <https://tablebase.lichess.ovh/tables/standard/>
- More information about Syzygy tablebases: <https://syzygy-tables.info/>

## Test material (not part of the engine binary)

- WAC (Win At Chess) test suite: `tests/suites/wacnew.epd`, obtained from the
  Arasan repository <https://github.com/jdart1/arasan-chess>.
- `tests/openings/8moves_v3.pgn` comes from the Stockfish books repository
  <https://github.com/official-stockfish/books> (used for match openings only).
- Stockfish and cutechess-cli are used only as external sparring / match
  tools, are not linked into Qinglan, and are not redistributed as part of the
  engine package.

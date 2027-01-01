# Third-party notices

Qinglan is an independent C++ chess engine implementation. Its board
representation, move generation, UCI layer, NNUE loader, transposition table
and Syzygy integration are Qinglan's own code. The search architecture and many
search parameters are **inspired by Stockfish 13**; the implementation was
written for Qinglan, and no Stockfish source code is included in this
repository. The default NNUE network is a CC0-published Stockfish network (see
below).

## Stockfish 13: search design inspiration and NNUE network

- Qinglan's search core follows the Stockfish 13 design (history heuristics,
  staged move picking, LMR, singular extensions, ProbCut, qsearch, etc.).
  Stockfish 13 itself is distributed under GPLv3; it is not vendored here and
  Qinglan is not a copy of its source tree.
- Qinglan 2.0/2.1 uses the official Stockfish 13 default network
  `nn-62ef826d1a6d.nnue` (SFNNv1, HalfKP 256x2-32-32). It comes from the
  official Stockfish networks repository:
  <https://github.com/official-stockfish/networks>. All networks in that
  repository were uploaded under the **CC0** license. The file is not trained
  by the Qinglan project; SHA-256:
  `62EF826D1A6D11B9E814188025AA02A60815C037292E0EF9BBB9BF4F724E5E63`.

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

The bundled `syzygy/` directory contains **35 tablebase pairs (70 files,
about 4.1 MB): the 3-4 piece tables plus selected 5-piece endings**. They were
downloaded from the Lichess tablebase mirror:

- <https://tablebase.lichess.ovh/tables/standard/>
- More information about Syzygy tablebases: <https://syzygy-tables.info/>

The complete 3-4-5 set is about 938 MB and is not included; use
`tools/download_syzygy.py` or point `SyzygyPath` at a full local set. The
fair matches reported in `SEARCH_COMPLETE_TEST.md` gave both engines the same
bundled 35-table subset.

## Test material (not part of the engine binary)

- WAC (Win At Chess) test suite: `tests/suites/wacnew.epd`, obtained from the
  Arasan repository <https://github.com/jdart1/arasan-chess>.
- `tests/openings/8moves_v3.pgn` comes from the Stockfish books repository
  <https://github.com/official-stockfish/books> (used for match openings only).
- Stockfish and cutechess-cli are used only as external sparring / match
  tools, are not linked into Qinglan, and are not redistributed as part of the
  engine package.

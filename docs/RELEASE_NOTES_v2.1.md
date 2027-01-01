# Qinglan 2.1

Qinglan 2.1 is a search-completeness update over 2.0. It keeps 2.0's
SF13-inspired search core and SFNNv1 evaluation and adds:

- static-eval-only TT stores (main-search TT misses and qsearch stand-pats);
- SF13's reverse-move SEE reduction term in LMR;
- an exact discovered-check test in the check extension;
- deferred main-search quiet scoring/sorting in the MovePicker.

Highlights:

- Fixed depth 10 vs E1 (same network, 100 games): E1's edge narrowed from
  +41.9 ± 47.4 Elo (2.0) to +10.4 ± 46.9 Elo (2.1); error bars still overlap.
- Timed 2+0.02 vs 2.0 baseline (4 threads, Hash 256, both with the bundled
  35-table Syzygy subset, 100 games): 2.1 scored 24-14-62, +34.9 ± 42.0 Elo,
  with 0 timeouts/illegal moves.
- WAC depth 18 (300 positions, fresh-each, 1 thread, Hash 64): 281/300
  (93.7%); 2.0 was 274/300, 1.7 depth 12 was 266/300.
- Fair 20-game matches (1 thread, Hash 256, same bundled 35-table subset, no
  books): 2.1 beat Clarity 3.0.0 19-0-1 (1+1), Xiphos 0.6 14-0-6 (1+1),
  Vajolet2 3.2 8-1-11 (2+1), Bitfox 3.0.0 7-0-13 (2+1); versus full
  Stockfish 13 it scored 0-6-14 at 2+1 (-107.5 ± 78.2). These are short
  samples, not an official CCRL rating; see SEARCH_COMPLETE_TEST.md.
- `bench 10`: 325,027 nodes (2.0: 306,995; +5.9%).

Testing: core_test, gives_check_test (132,299 legal moves, 0 failures), UCI
smoke and layout checks passed; Windows x64 release binary built with MSVC
2022 AVX2.

Attribution: search design inspired by Stockfish 13 (no Stockfish source code
included); default NNUE network is the official Stockfish 13 network
`nn-62ef826d1a6d.nnue` (CC0, not self-trained). Full third-party notices are in
THIRD_PARTY_NOTICES.md; engine code is MIT.

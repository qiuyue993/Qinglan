# Qinglan 2.0 search rewrite (W1 → W1b) — SF13-inspired modern search core

Status: 2027-01-01. **Version name: Qinglan 2.0** (UCI `id name Qinglan 2.0`;
CMake `VERSION 2.0.0`). W1/W1b are the internal development labels used during
the rewrite; W1b is the search core that became 2.0. Branch `search-rewrite`
(worktree `qinglan-search-modern`). Not merged into `master`; the frozen
baseline worktree `qinglan-nnue-oss` (`nnue-oss-eval`) was not touched.
Version-bump commit: `f15d12f` ("Version 2.0: name the search rewrite and
bump engine version").

## TL;DR

- The search core in `src/search.cpp` was structurally rewritten around the
  Stockfish 13 search skeleton, keeping Qinglan's board, move generation,
  NNUE/SFNNv1 evaluation, TT, Syzygy and UCI layers. New helper files:
  `src/search_movepick.h` (staged move picker) and `src/gives_check.h`
  (pre-move check detector).
- All evaluation-unit constants were converted to Qinglan's centipawn scale
  (pawn = 100) using SF13's pawn = 208; history/depth/move-count constants keep
  their SF13 values.
- Correctness: `gives_check_test` checked 132,299 legal moves against
  make/inCheck/unmake with 0 mismatches (including castling, en passant,
  promotions and discovered checks); `core_test` passed; UCI smoke, MultiPV,
  `go infinite`/`stop`, ponderhit, `searchmoves`, forced mate, timed search and
  bench all passed.
- `bench 10` (SFNNv1, 1 thread, Hash 64): **306,995 nodes** vs E1's 717,740
  (**-57.2%**). NPS in the final run was ~757k–1.0M depending on machine load.
- **Fixed-depth 10, 100 games vs E1**:
  - First port W1: E1 34 – W1 15 – 51 draws; E1 **+66.8 ± 47.9 Elo**
    (LOS 99.7%). W1 was clearly worse at equal depth.
  - After the audit fixes, W1b: E1 30 – W1b 18 – 52 draws; E1 **+41.9 ± 47.4
    Elo** (LOS 95.8%). W1b improved over W1 by roughly 25 Elo, but equal-depth
    search accuracy is still lower than E1.
- **Timed `2+0.02` (4 threads, Hash 256, full 3-4-5 Syzygy, adjudication),
  100 games seed 20270101**: W1b **73 wins, 4 losses, 23 draws**; E1
  perspective **-294.6 ± 72.9 Elo** (W1b +294.6, LOS 100%).
- **Confirmation, 100 games seed 20270102**: W1b **79 wins, 1 loss, 20 draws**
  (2 of the E1 losses were time forfeits by E1 as White); E1 perspective
  **-363.2 ± 79.8 Elo** (W1b +363.2).
- **Combined 200 timed games**: W1b **152 wins, 5 losses, 43 draws** (86.75%),
  roughly **+326 Elo** for W1b (naive 95% interval about +264 to +412; treat the
  interval as indicative, not a formal paired SPRT).
- **Longer-TC robustness check `5+0.05`, 50 games seed 20270103**: W1b
  **38 wins, 0 losses, 12 draws**; E1 perspective **-346.1 ± 105.4 Elo**.
  0 timeouts, 0 illegal moves, 0 crashes. Mean completed depth W1b 13.02 vs
  E1 10.13 at similar time usage (W1b 6.52 s vs E1 6.59 s per side per game).
- **External reference, Stockfish 19 limited to Elo 3000, `2+0.02`, 100
  games (seed 20270101)**: Qinglan 2.0 (W1b search core) **63 wins, 16 losses,
  21 draws** (73.5%), **+177.2 ± 67.2 Elo**, LOS 100%. Under the same
  conditions the old SFNNv1 build was 30–35–35 (47.5%, -17.4 ± 55.3 Elo).
  Qinglan 2.0 had 0 timeouts/illegal moves/crashes; mean depth 12.51 vs
  SF3000's 10.77, using slightly less clock share (84.5% vs 93.9%).
  (SF's `UCI_Elo=3000` is a simulated limiting level, not a rating; see the
  protocol and caveats in the external-reference section below.)
- Anomalies in the timed matches: W1b had **0 timeouts, 0 illegal moves, 0
  crashes** in both 100-game matches. E1 had 2 time losses in the confirmation
  match (both as White) and none in the first match. Excluding those two games
  does not change the conclusion (W1b still won the vast majority). Time usage
  was nearly identical (mean used about 2.5 s per side per game; W1b slightly
  less). Mean completed depths excluding TB/mate annotations:
  W1b **11.82 / 11.49** vs E1 **9.25 / 8.93** (first / confirmation match), i.e.
  W1b reached roughly **2.6 plies deeper** at the same clock time.
- Interpretation: this rewrite is a **large timed-game win at the target
  `2+0.02` protocol**, driven by a much more efficient search tree (fewer nodes
  at equal depth, more completed depth at equal time), **not** by higher
  equal-depth accuracy and not by spending more time. At fixed depth it is
  still weaker than E1. Do not merge it into master as a "strict improvement"
  without accepting/reviewing that tradeoff and the remaining gaps listed
  below.

## Branches and artifacts

- Search worktree: `D:\Users\Administrator\Documents\deepseek-harness\default-workspace\qinglan-search-modern`
- Branch: `search-rewrite` (from `search-modern` / E1). Code commit
  `e1bc5da` ("Rewrite search core with SF13-style search skeleton"); report
  and audit notes are in the following documentation commit. Source changes:
  - `src/search.cpp` — rewritten search v3 (~1,490 lines)
  - `src/search.h` — SF13-style `WorkerHistory` layout; existing API kept
  - `src/search_movepick.h` — new staged move picker (Main, QSearch,
    QSearchChecks, ProbCut)
  - `src/gives_check.h` — new pre-move check detection
  - `tests/gives_check_test.cpp` + `gives_check_test` CMake target
  - `SEARCH_REWRITE_NOTES.md` — SF13 port specification, cp scaling table,
    Qinglan pitfalls, and audit findings
  - this file
- Binaries:
  - W1 (first port, pre-fix): `E:\qinglan-nnue\search\bin\qinglan_w1_rewrite.exe`
    SHA-256 `209FBBB50E3173CCE81CB39E03EAD73F91F211C6C893AE5B4EB1EBC4517D1C04`
  - **W1b (candidate after fixes)**: `E:\qinglan-nnue\search\bin\qinglan_w1b_rewrite.exe`
    SHA-256 `05A266EA8CDEAF85632DF45FDBE6265804340A45EE77FB7E6A3868021ECDB0DC`
  - **Qinglan 2.0** (same search code as W1b; only the UCI name and CMake
    version changed): `E:\qinglan-nnue\search\bin\qinglan_2.0.exe`
    SHA-256 `BCC77054EA9907D10D1249FA87503CF58E24AA0B59F05A818CB8A9C9EB0055E1`.
    UCI id `Qinglan 2.0`; `core_test`, `gives_check_test` and `uci_smoke.py`
    passed; `bench 10` = **306,995 nodes** (same bench moves/scores as W1b).
    All match evidence in this report was produced with the W1b binary; the
    version-bump binary differs only in its identity string/version metadata.
  - E1 reference candidate: `E:\qinglan-nnue\search\bin\qinglan_e1_improving.exe`
    SHA-256 `FA0267045C2B6E0F72518E98A7D13AB8733FF380544D3DD6FEFC817B806E7544`
  - Frozen baseline: `E:\qinglan-nnue\search\baseline\qinglan_sfnnv1_base.exe`
    SHA-256 `876A3301D9D1A86D28DFA7A5A5D6741D37CA866E6EDA79FAD13BA3CB8532BA52`
- Logs/PGNs are in `E:\qinglan-nnue\search\matches\`:
  - `depth10_w1_rewrite_vs_e1_100.log/.pgn`
  - `depth10_w1b_rewrite_vs_e1_100.log/.pgn`
  - `timed2p002_w1b_rewrite_vs_e1_100.log/.pgn`
  - `timed2p002_w1b_confirm_vs_e1_100_s20270102.log/.pgn`
  - `timed5p005_w1b_vs_e1_50_s20270103.log/.pgn` (longer-TC check, see below)
  - `timed2p002_qinglan20_vs_sf3000_100.log/.pgn` (external SF3000 reference)

## What was rewritten

`src/search.cpp` was replaced with an SF13-shaped search core:

- **Histories** (`WorkerHistory`): butterfly `mainHistory[color][from][to]`
  (D = 13365), `captureHistory[piece][to][capturedType]` (D = 10692),
  6-ply `continuationHistory[inCheck][capture][piece][to] -> [piece2][to2]`
  (D = 29952), `lowPlyHistory[4][from][to]` (D = 10692) aged at the start of
  each search, `counterMoves[piece][to]`, and a sentinel continuation block
  filled with -1. Update sites follow SF13: `update_all_stats`,
  `update_quiet_stats`, continuation updates for plies -1/-2/-4/-6, TT-cutoff
  quiet bonuses/penalties, static-eval-difference bonus, LMR continuation
  update, fail-low prior-move bonus and low-ply updates.
- **Staged move picker** (`search_movepick.h`): TT move -> good
  captures/promotions -> killers/countermove refutations -> quiet moves ->
  bad captures (main search); evasion ordering when in check; capture-only
  qsearch; capture+quiet-check qsearch at the first ply; ProbCut SEE filter.
  Capture ordering uses SF13's MG piece values in Qinglan cp
  (P 61, N 375, B 397, R 613, Q 1220) plus capture history; the soft good/bad
  SEE split uses `-69 * score / 1024`. Quiet ordering uses
  `main + 2*cont0 + cont1 + cont3 + cont5 + lowPlyBonus`.
- **Main search step order**: draw/mate-distance pruning, TT probe/cutoff with
  history updates, Syzygy WDL probe, static eval (with TT eval and bound
  refinement), improving from raw static evals (sentinel semantics preserved),
  reverse futility pruning, null move with dynamic R and verification search,
  ProbCut, IIR, staged move loop with shallow-depth pruning
  (capture-history, countermove, parent futility, SEE), singular extension,
  check extension, last-capture extension, SF13 LMR adjustment list,
  statScore, PVS re-search, root move bookkeeping, mate/stalemate handling and
  TT save.
- **Root / iterative deepening**: root moves drive a single `search<PV>`
  loop (TT move = previous PV move), aspiration windows starting at depth 4,
  stable sorts on the SF13 ranges, MultiPV via the same root loop, root score
  invariant (first searched move always gets its score, other moves only when
  they raise alpha), root TT-save rule for `pvIdx > 0`, and root move PVs
  initialised with the move.
- **Qsearch**: SF13-shaped stand-pat, TT depth 0 / -1 (checks / no checks),
  futility and SEE pruning, countermove pruning, in-check evasion search, and
  quiet checks generated at the first qsearch ply (`qdepth == 0`). Capture
  chains are otherwise searched without SF13's `DEPTH_QS_RECAPTURES`
  recapture-only cutoff (deliberate simplification).
- **Threads/time**: kept Qinglan's SearchManager/UCI/timing model (same
  soft/hard time limits as E1) and its independent per-worker histories and
  shared TT. The reduction table is recalculated with
  `21.3 + 2*log(active_workers)` like SF13. `selDepth`, `ttHitAverage`,
  `nmpMinPly/nmpColor`, `failedHighCnt` and `bestMoveChanges` are per worker.
- **Scaling**: all eval-unit constants converted with `x * 100 / 208`
  (`futility_margin`, NMP terms, ProbCut margins, SEE pruning thresholds,
  parent futility, LMR capture margins, SE margin, `VALUE_KNOWN_WIN` 4808,
  `PawnValueMg` 126 -> 60, etc.). EG victim values for qsearch/LMR are
  `{100, 411, 440, 663, 1289}`; raw MG values `{126, 781, 825, 1276, 2538}` are
  used for the last-capture non-pawn-material test against
  `2 * RookValueMg = 2552`. TB values stay raw ±30000 with boundary 29872.

## Audit findings fixed between W1 and W1b

`SEARCH_REWRITE_NOTES.md` (written in parallel with the first port) checked the
WIP against SF13 and found the following concrete issues. All were fixed in
W1b:

1. **NMP `+159` sign**: SF13 requires
   `staticEval >= beta - 24*depth - 34*improving + 162*ttPv + 159`; W1 wrote the
   159 inside the subtracted group (about 153 cp too strict). Fixed.
2. **Sentinel `Stack::staticEval`**: SF13 zero-fills the sentinel frames, so
   their static eval is 0, not `VALUE_NONE`. W1 made `improving` effectively
   true at the root and at ply 1. Fixed default/reset to 0; real in-check
   nodes still set `VALUE_NONE`.
3. **`isAdvancedPawnPush`**: SF13 uses `relativeRank > RANK_5` (rank 5 = >4),
   W1 used >5, wrongly applying qsearch futility to 6th-rank pawn moves and en
   passant. Fixed to >4.
4. **Qsearch depth / quiet checks**: W1 had no qsearch depth argument, no
   quiet checks, and merged checks/no-checks TT depths. W1b adds `qdepth`
   (TT depth 0 at the first ply / in check, -1 deeper), SF13-style quiet
   checks at the first qsearch ply, and a `QSearchChecks` picker mode.
5. **`see_ge` semantics for non-normal moves**: SF13 treats EP, promotions
   and castling as SEE 0 (`0 >= threshold`), so qsearch never prunes them by
   negative SEE and check extension sees them as SEE >= 0. W1 called Qinglan
   `see()` directly. W1b adds `seeGe()` with the SF13 shortcut for qsearch,
   shallow pruning and check extension.
6. **Wrong piece-value table for qsearch/LMR**: W1 used Qinglan's SEE table
   (100/320/330/500/900) for qsearch futility and LMR victim values; SF13 uses
   EG values (100/411/440/663/1289). Fixed; capture ordering now uses MG cp
   values, and the material test uses raw MG units.
7. **Capture-history index for EP / quiet promotions**: SF13 indexes capture
   history by `type_of(piece_on(to))` (NO_PIECE_TYPE for EP and quiet
   promotions) for move ordering and stats, but uses `captured_piece()` (PAWN
   for EP) in the LMR condition. W1 used one helper (PAWN for EP) everywhere.
   W1b has separate `captureHistoryType` and `capturedPieceType` helpers.
8. **Null-move eval fallback**: added SF13's
   `-(ss-1)->staticEval + 2*Tempo` for non-check nodes entered by a null move,
   in both search and qsearch (not at the root).
9. **Static-eval-difference history**: use raw `ss->staticEval` (not the
   TT-refined `eval`) and convert the summed cp difference to SF units once.
10. **Root / aspiration details**: initialise `RootMove.pv` with its move;
    aspiration delta 8 cp and `delta += delta/4 + 2`; tie-break stable root
    sorting by `previousScore`; use `VALUE_MATE_BOUND` (31872) for mate output
    and mate-stop thresholds.
11. **Reduction table**: recalc with the active worker count
    (`21.3 + 2*log(threads)`) per search; W1 always used the 1-thread table.
12. **Qsearch TT / stand-pat details** kept safe; eval-only TT stores are not
    implemented. W1b also stores the qsearch TT flag as SF13's `pvHit`.

The fixed-depth result improved from E1 +66.8 ± 47.9 (W1) to E1 +41.9 ± 47.4
(W1b), i.e. roughly 25 Elo better for the rewrite, but the equal-depth deficit
did not disappear.

A reference sanity check with a Stockfish 13 build on the same network at
startpos depth 10 gave a similar shape: SF13 chose
`e2e4 c7c5 g1f3 e7e6 d2d4 c5d4 f3d4 g8f6` (score 38); W1b chose
`e2e4 c7c5 g1f3 e7e6 f1e2 b8c6 e1g1 a7a6 d2d4 c5d4 f3d4` (score 32) and reached
the same first four plies. This is a sanity check, not parity: SF13 reported
10,144 nodes vs W1b's 27,261 (node counting and qsearch scope differ; the
rewrite is still less node-efficient than SF13).

## Validation

Run from the worktree (final source state; `build\Release\qinglan.exe` is the
same source as the frozen W1b binary):

- `core_test.exe`: **ALL CORE TESTS PASSED** (perft, incremental state, SEE).
- `gives_check_test.exe`: **132,299 legal moves tested, 0 failures** —
  fast `givesCheck()` equals `makeMove(); inCheck(); unmakeMove()` across
  startpos, Kiwipete, perft positions, en passant, castling, promotion and
  random walks.
- `python tests\uci_smoke.py --engine build\Release\qinglan.exe`:
  **UCI SMOKE: PASSED** — perft, depth search/PV legality, movetime, node
  limit, infinite/stop, ponderhit, MultiPV 3, searchmoves, checkmate/stalemate
  `bestmove 0000`, short forced mate, illegal move handling, Threads=4 timed
  search, bench, ucinewgame.
- `bench 10` (SFNNv1, 1 thread, Hash 64): **306,995 nodes**, bench moves
  identical across W1/W1b for most positions; total time ~0.3–0.4 s.
- Bench 10 comparison: E1 **717,740 nodes**; W1b **306,995 nodes** (**-57.2%**).
- Reference comparison on the 12 bench FENs at depth 10 against the Stockfish
  13 reference build using the same network (single thread, Hash 64; log:
  `E:\qinglan-nnue\search\logs\compare_sf13ref_w1b_depth10.txt`): W1b and
  SF13 chose the **same best move on 10 of 12 positions**. Scores were in the
  same neighbourhood on most positions but differed on several
  tactical/endgame positions (e.g. bench 3: SF13 -627 vs W1b -409; bench 4:
  817 vs 1042; bench 5: 250 vs 155; bench 10: 101 vs 34; bench 11:
  -5947 vs -282). This supports "same search family", not exact parity; the
  remaining gaps (SEE, TT, eager picker, qsearch scope, TB handling) are
  still visible.

## Match results

### Fixed depth 10 (screening)

A = E1, B = rewrite; 1 thread each, Hash 64, `go depth 10`, 100 games,
`8moves_v3` random openings, seed 20270101, maxmoves 300, no adjudication.

| Match | E1 wins | Rewrite wins | Draws | E1 Elo (cutechess) | DrawRatio |
|---|---:|---:|---:|---:|---:|
| E1 vs W1 (first port) | 34 | 15 | 51 | **+66.8 ± 47.9** (LOS 99.7%) | 51.0% |
| E1 vs W1b (after fixes) | 30 | 18 | 52 | **+41.9 ± 47.4** (LOS 95.8%) | 52.0% |

Both fixed-depth matches: 0 timeouts, 0 illegal moves, 0 crashes. W1b is
still about 42 Elo behind E1 at equal nominal depth, i.e. the rewrite's
pruning is more aggressive and gives up equal-depth accuracy.

### Timed `2+0.02` (acceptance protocol)

A = E1, B = W1b; both 4 threads, Hash 256, full 3-4-5 Syzygy, `2+0.02`,
100 games per seed, 2 concurrent games, `8moves_v3` random openings,
maxmoves 220, resign score 900 count 4, draw score 12 count 8 movenumber 30.

| Seed | E1 wins | W1b wins | Draws | E1 perspective | W1b perspective |
|---|---:|---:|---:|---:|---:|
| 20270101 | 4 | 73 | 23 | **-294.6 ± 72.9** | +294.6 |
| 20270102 | 1 | 79 | 20 | **-363.2 ± 79.8** | +363.2 |
| **Combined** | **5** | **152** | **43** | — | **~+326 Elo** (score 86.75%) |

Notes:

- Seed 20270102 had **2 E1 time forfeits** (E1 as White, games 25 and 73).
  Seed 20270101 had none. W1b had **0 time forfeits in all 200 games**;
  0 illegal moves and 0 crashes in all 200.
- Adjudication counts: seed 20270101 had 38 White adjudication wins, 32 Black
  adjudication wins, 8 adjudication draws, 14 threefold, 5 White mates,
  2 Black mates, 1 insufficient-material draw; seed 20270102 had 40 White
  adjudication wins, 36 Black adjudication wins, 7 adjudication draws,
  11 threefold, 2 White mates, 2 White time forfeits, 1 stalemate draw,
  1 insufficient-material draw.
- Mean time used per side per game (from PGN comments): seed 20270101
  E1 2.564 s vs W1b 2.527 s; seed 20270102 E1 2.525 s vs W1b 2.466 s. Usage
  ratio ~84–85% for E1 and ~83% for W1b. W1b did not out-spend E1.
- Mean completed depth (excluding comments with mate/TB annotations where
  TB positions report special depths): seed 20270101 E1 9.25 vs W1b 11.82;
  seed 20270102 E1 8.93 vs W1b 11.49. W1b searched roughly **2.6 plies
  deeper** at the same clock time.
- Combined 200 games: W1b 152-5-43 (86.75%, about +326 Elo; naive 95% interval
  about +264 to +412 Elo). The two seeds are intentionally independent random
  opening orders.

### Longer-TC robustness check (`5+0.05`)

A = E1, B = W1b; 4 threads, Hash 256, 3-4-5 TB, `5+0.05`, 50 games, seed
20270103, same openings/adjudication.

| Match | E1 wins | W1b wins | Draws | E1 perspective | DrawRatio |
|---|---:|---:|---:|---:|---:|
| E1 vs W1b, 5+0.05 | 0 | 38 | 12 | **-346.1 ± 105.4** | 24.0% |

- 0 timeouts, 0 illegal moves, 0 crashes; 40 adjudications, 10 natural
  results (19 White adjudication wins, 17 Black adjudication wins,
  4 adjudication draws, 7 threefold repetitions, 1 White mate, 1 Black mate,
  1 insufficient-material draw).
- Mean time used per side per game: E1 6.585 s, W1b 6.524 s (~86% / ~85% of
  available); mean completed depth (excluding TB/mate annotations):
  E1 10.13, W1b 13.02. The advantage persists and the depth gap grows at the
  longer time control.

### Adjudication and final-position audit

All 250 timed games (200 at `2+0.02` plus 50 at `5+0.05`) were checked for
whether the large win rate could be an adjudication/score-inflation artifact:

- Record: W1b 190 wins, 55 draws, 5 losses. 177 of W1b's 190 wins were
  adjudicated; W1b's 5 losses were all adjudicated and all had a material
  deficit of 1–10 pawns for W1b.
- At the adjudication points in W1b's 177 adjudicated wins, W1b's mean material
  advantage was **+7 pawns** (range 0 to +21; only 3 games had equal material,
  all with mating attacks). Both engines' final reported scores agreed on the
  winner in these positions, and the material advantage matches those scores.
- Natural finishes across the 250 games: W1b 13 wins, 36 draws, **0 losses**
  (2 of the 13 natural wins were the E1 time forfeits).
- External check: Stockfish 19 at depth 16 was run on 30 final positions from
  W1b's adjudicated wins (all 22 positions with material advantage <= 2, plus
  8 sampled larger advantages). **Stockfish 19 judged all 30 clearly winning
  for W1b** (mate scores or at least +6.9 pawns; the low-material cases were
  mating/tactical wins rather than material wins).
- Conclusion: the timed result is not produced by adjudication of unclear
  positions or by W1b reporting inflated scores that E1 never agreed with.
  The two E1 time forfeits in seed 20270102 are real and are reported
  separately; W1b had none.

### External reference match: Stockfish 19 limited to Elo 3000 (`2+0.02`)

Protocol, copied from the earlier SFNNv1-vs-SF3000 reference so the results are
directly comparable (same seed 20270101, same `8moves_v3` opening file, same
adjudication and maxmoves):

- A = **Qinglan 2.0** (`qinglan_2.0.exe`; search code identical to W1b):
  `Threads=4`, `Hash=256`, `NNUEFile=nn-62ef826d1a6d.nnue`, full 3-4-5
  Syzygy.
- B = **Stockfish 19 limited**: `UCI_LimitStrength=true`, `UCI_Elo=3000`,
  `Threads=1`, `Hash=32`, no Syzygy.
- `2+0.02`, 100 games, 2 concurrent games, `maxmoves 220`, resign score 900
  count 4, draw score 12 count 8 movenumber 30.

| Build (same conditions) | Qinglan wins | SF3000 wins | Draws | Qinglan score | Qinglan Elo | DrawRatio |
|---|---:|---:|---:|---:|---:|---:|
| Old SFNNv1 build | 30 | 35 | 35 | 47.5% | -17.4 ± 55.3 | 35.0% |
| **Qinglan 2.0 (W1b)** | **63** | **16** | **21** | **73.5%** | **+177.2 ± 67.2** (LOS 100%) | 21.0% |

- Anomalies: **0 timeouts, 0 illegal moves, 0 crashes** (both builds' prior
  matches had none either). 77 adjudications; natural results were 13
  Qinglan wins and 10 draws, with no natural Qinglan loss.
- Adjudication audit: Qinglan's 50 adjudicated wins had a mean material
  advantage of **+7.8 pawns** (min 0, max +21; the single equal-material case
  was a mating attack); its 16 adjudicated losses had a mean deficit of
  **-6.2 pawns**. Both sides' final scores agreed on the winner. So the result
  is not an adjudication-score artifact.
- Time and depth (from PGN comments, excluding TB/mate annotations):
  Qinglan 2.0 mean used 2.805 s per side per game (84.5% of available clock),
  SF3000 3.086 s (93.9%); mean completed depth Qinglan 2.0 **12.51** vs
  SF3000 **10.77**. For the old SFNNv1 build the corresponding depths were
  9.94 vs 10.53 at 87.1% / 92.8% clock usage. The improvement over the old
  build is therefore a depth/efficiency gain, not extra time.
- **Caveats**: Stockfish's `UCI_Elo=3000` is its internal simulated strength
  level, not a CCRL/Ordo rating; the resource settings are intentionally
  asymmetric (Qinglan gets 4 threads/256 MB/full TB, SF gets 1 thread/32 MB/no
  TB) exactly as in the earlier reference. This shows a large gain against the
  **same external benchmark**, not that Qinglan 2.0 is stronger than a
  full-strength Stockfish 19 or Stockfish 13. The earlier SF13-reference
  bench comparison (10/12 same best moves but more nodes for Qinglan) is a
  reminder of how far the engine still is from the reference implementation.

## Deliberate simplifications / remaining gaps vs SF13

These are known and should be considered before merging or running further
experiments:

- **Qsearch recapture limit**: SF13 stops generating non-recapture captures
  below `DEPTH_QS_RECAPTURES`; W1b searches full capture chains at all
  qsearch plies. Missing quiet checks are implemented, but the recapture
  restriction is not.
- **LMR escape-a-capture term**: the
  `else if (type_of(move) == NORMAL && !pos.see_ge(reverse_move(move)))`
  reduction is omitted because Qinglan's `see()` cannot be called on the
  reversed move safely; a dedicated origin-square SEE would be needed.
- **No eval-only TT stores**: SF13 stores static eval on TT misses
  (value = VALUE_NONE, BOUND_NONE) and at qsearch stand-pats; W1b only stores
  complete node results. This mainly costs TT efficiency.
- **Repetition / upcoming repetitions**: `isDrawNode` keeps Qinglan's old
  any-previous-occurrence rule and scans across null moves; SF13's
  distance-based repetition rule, `has_game_cycle` upcoming-repetition alpha
  adjustment and r50c TT mate correction are not ported. Same base behaviour
  as E1, so not a relative regression, but not SF13-equivalent.
- **Check-extension discovered test**: SF13 tests `blockersForKing[~us] &
  from`; W1b approximates discovered check with `!givesDirectCheck(move)`
  (combined with `seeGe`). Rare direct+discovered cases differ.
- **SMP breadcrumbs** (`th.marked()` → `r++`), SF13's `searchAgainCounter` /
  `increaseDepth` / depth reduction on repeated aspiration fail-highs, and
  SF13's falling-eval time management are not ported. Qinglan's E1 time
  manager is retained; helpers remain independent full searches (like SF13's
  per-thread histories, but without breadcrumbs).
- **MovePicker scoring is eager** (all quiet/capture scoring and sorting at
  construction) rather than SF13's deferred stage building; quiet-history
  updates during a node's move loop therefore do not reorder the remaining
  moves. This is a likely contributor to the node-count gap vs SF13.
- **SEE implementation** is Qinglan's (pin-unaware, `PieceValueSEE` ratios);
  `seeGe` applies SF13's non-normal shortcut on top.
- **TB interior nodes**: policy remains Qinglan's early exact-WDL return
  (±30000) rather than SF13's bound-aware TB values; root TB still reduces to
  one move (no tbRank MultiPV). Fixed-depth and timed matches both used the
  full 3-4-5 table.
- **Root score reset**: for single-PV, W1b resets root move scores to -INF at
  the start of each iteration (safer for stopped/partial iterations than
  SF13's reliance on stale scores); comparison uses `(score, previousScore)`
  tie-break.

## Recommendation

- Treat W1b as a **timed-game candidate** on branch `search-rewrite`. It is a
  genuine structural change with a very large confirmed advantage at the
  target `2+0.02` protocol (200 games, both seeds, no W1b timeouts), and it
  validates the "modern skeleton + aggressiveness" direction.
- Do **not** claim a general +326 Elo improvement: at equal fixed depth W1b is
  about 42 Elo worse than E1, and the timed win comes from search efficiency /
  depth. Report it as "+326 Elo at 2+0.02, 200 games; fixed-depth 10 deficit
  ~42 Elo".
- Before merging into master, review the remaining gaps above (especially TT
  eval stores, recapture limit, reverse-move LMR, eager picker) and run the
  longer-TC check plus another independent seed. Keep E1 and the frozen
  baseline untouched for comparison; do not merge into `master` or
  `nnue-oss-eval` without explicit decision.

## Reproduce

```powershell
# correctness
.\build\Release\core_test.exe
.\build\Release\gives_check_test.exe
python tests\uci_smoke.py --engine build\Release\qinglan.exe

# bench
"setoption name NNUEFile value E:\qinglan-nnue\oss\nets\nn-62ef826d1a6d.nnue
setoption name Threads value 1
setoption name Hash value 64
bench 10
quit" | .\build\Release\qinglan.exe

# fixed depth 10 (see tools\duel.py; exact command in the run logs)
# 4. timed 2+0.02: see the *_job.txt files next to the match logs
```

Match commands were run through `tools\duel.py` with the same flags recorded in
the `*_job.txt` files in `E:\qinglan-nnue\search\matches\`.

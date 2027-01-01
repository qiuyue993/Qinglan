# Qinglan 2.1 search-completeness work (B1) — narrowing the equal-depth gap

Status: 2027-01-01. Branch `search-complete` (worktree
`qinglan-search-complete`), based on `search-rewrite` commit `3612d21`
(Qinglan 2.0). Internal candidate label **B1**, promoted to **Qinglan 2.1**
(CMake `VERSION 2.1.0`, UCI `id name Qinglan 2.1`).

This branch is the release branch for 2.1. The `search-rewrite` branch, the 2.0
release binary (`E:\qinglan-nnue\search\bin\qinglan_2.0.exe`) and the GUI's
2.0 engine copy are preserved unchanged. The GUI now offers **2.1 (default),
2.0 and 1.7** as selectable engines; the 2.1 executable is distributed as
`qinglan_2.1.exe`. Nothing is merged into `master`.

## TL;DR

- Starting point: Qinglan 2.0 was about **42 Elo behind E1 at equal fixed
  depth 10**, while winning the timed `2+0.02` match through search efficiency.
  The 2.0 report listed five deliberate gaps versus SF13.
- B1 closes four of them and tries the fifth:
  1. static-eval-only TT stores (main search on a TT miss, and qsearch
     stand-pats) instead of storing only complete node results;
  2. SF13's reverse-move SEE term in LMR (the "escape a capture" reduction);
  3. an exact discovered-check test in the check extension instead of the
     `!givesDirectCheck` approximation;
  4. deferred scoring/sorting of main-search quiet moves in the MovePicker
     (SF13's `QUIET_INIT` behaviour);
  5. a qsearch recapture limit, tried together with the r50c TT mate
     correction — **not adopted** (match result was worse than B1).
- **Fixed-depth 10, 100 games vs E1 (seed 20270101)**:
  - baseline 2.0: E1 30 – candidate 18 – 52 draws; E1 **+41.9 ± 47.4 Elo**
    (LOS 95.8%);
  - B1: E1 25 – B1 22 – 53 draws; E1 **+10.4 ± 46.9 Elo** (LOS 66.9%).
  - The gap narrows by about **31.5 Elo**. It is a positive direction, but both
    intervals are about ±47 Elo and overlap: 100 games do **not** prove that B1
    has caught E1 at equal depth. They support "the gap is much smaller".
- **Timed regression `2+0.02`, B1 vs baseline 2.0, 100 games**: B1 **24 wins,
  14 losses, 62 draws**; **+34.9 ± 42.0 Elo for B1** (cutechess reports
  -34.9 ± 42.0 from the baseline's perspective, LOS 5.2% for the baseline;
  LOS 94.8% for B1). 0 timeouts, 0 illegal moves, 0 crashes/disconnects.
  Mean completed depth 13.05 (B1) vs 13.19 (baseline), mean time used 0.049 s
  per move for both. No timed-strength regression was observed; a small gain is
  plausible but not statistically established.
- Correctness: `core_test` passed, `gives_check_test` checked 132,299 legal
  moves with 0 failures, and `tests\uci_smoke.py` passed. `bench 10`: **325,027
  nodes** for B1 vs **306,995** for baseline 2.0 (**+5.9%**).
- **WAC (300 positions, fresh-each, single thread, Hash 64)**: at depth 18
  Qinglan 2.1 solves **281/300 (93.7%)** in 128.4 s; 2.0 at the same depth
  solves 274/300 (91.3%) in 97.2 s. At depths 10/12, 2.1 gets 215/235 vs
  2.0's 204/224; classical 1.7 remains higher at those shallow depths
  (246/266). See the WAC section below for the full table.
- B1 has been promoted to **Qinglan 2.1**: the 2.1 executable is
  `build-release-2.1\Release\qinglan.exe` (installed as
  `E:\qinglan-nnue\search\bin\qinglan_2.1.exe` and
  `qinglan-3d\engines\qinglan_2.1.exe`), and the 3D GUI defaults to 2.1 while
  retaining 2.0 and 1.7.

## 2.1 release artifacts and GUI integration

- Version: `CMakeLists.txt` `project(Qinglan VERSION 2.1.0)`, UCI
  `id name Qinglan 2.1`. The release binary was built in
  `build-release-2.1` and has SHA-256
  `CD1EAEC5B47781F454287B3E37114C0EA38212E8EF41AF8857D828E05D95366A`.
  Apart from the version string it is the measured B1 source; it reproduces
  `bench 10 = 325,027`, passes `core_test`, `gives_check_test` and
  `tests\uci_smoke.py`.
- Distribution: the same 2.1 executable is copied to
  `E:\qinglan-nnue\search\bin\qinglan_2.1.exe` and
  `D:\Users\Administrator\Desktop\qinglan-3d\engines\qinglan_2.1.exe`.
  `qinglan_2.0.exe` (SHA-256
  `BCC77054EA9907D10D1249FA87503CF58E24AA0B59F05A818CB8A9C9EB0055E1`), the
  `search-rewrite` branch and the old 1.7 files are unchanged.
- 3D GUI: adds a **2.1** slot (`/engine/status` reports
  `engines: ["2.1","2.0","1.7"]`, `defaultEngine: "2.1"`), keeps 2.0 and 1.7
  selectable, and routes evaluation, move search, hints and history labels to
  the selected version. Engine setup docs and notices are in
  `qinglan-3d\engines\README.md`.
- Verification: live bridge requests for 2.1, 2.0 and 1.7 all returned real
  moves; 2.1 and 2.0 loaded the SFNNv1 network, 1.7 stayed on HCE; a missing
  2.1 network produced a clear error without killing the bridge, and switching
  to 1.7 then worked. The full GUI E2E run passed **184 checks, 0 failed**
  (log: `qinglan-3d\tests\output\e2e-tri-engine.log`), including the default
  2.1 flow, switching 2.1 -> 2.0 -> 1.7 -> 2.1, a complete game against 2.1
  (61 human moves, 121 plies, checkmate), PGN export and saved preferences.
  1366x768, 1440x900 and 1920x1080 layouts were checked with three engine
  buttons; no panel or horizontal overflow.

## Changes in B1

All changes are in `src/`; there are no evaluation, NNUE, search-architecture
or UCI changes beyond the items below.

### 1. Static-eval-only TT stores

- `search.cpp`: on a main-search TT miss, after the static evaluation is
  computed, store it as `(value = VALUE_NONE, bound = BOUND_NONE,
  depth = DEPTH_NONE, eval = rawEval)` (SF13 Step 6). A later visit can reuse
  the cached evaluation without pretending a completed search result exists.
- `search.cpp`: qsearch stand-pat entries (stored when a beta cutoff happens
  without an existing TT hit) now use `DEPTH_NONE` instead of the qsearch depth,
  so they cache the eval without enabling qsearch cutoffs on their own.
- `tt.h`: `scoreToTT` / `scoreFromTT` pass `VALUE_NONE` through unchanged, so
  the sentinel is never converted to a mate score. `DEPTH_NONE = -126` is
  defined in `search.cpp`.
- TT probes, cutoffs and replacement rules are otherwise the existing
  Qinglan ones.

### 2. Reverse-move SEE term in LMR

- `position.h` / `position.cpp`: added `Position::seeWithColor(Move, Color)`.
  `Position::see(Move)` now delegates to it with `sideToMove`, so existing
  behaviour is unchanged. The new entry point is needed because, after
  `makeMove()`, the side to move is the opponent while SF13's reverse-move test
  asks about the side that just moved.
- `search.cpp`: in the quiet LMR branch, when `cutNode` is false and the move
  is not castling or promotion, compute SEE for the reversed move
  `Move(to, from)` for `us`. If it is below 0, reduce by
  `2 + ttPv - (movedType == PAWN)` (i.e. subtract from `r`). The `cutNode`
  branch's existing `r += 2` is unchanged.
- SEE itself remains Qinglan's pin-unaware implementation.

### 3. Exact discovered-check extension

- `search.cpp`: added `isDiscoveredCheckBlocker(p, move, us)`. It removes the
  moving piece's origin square from both the occupancy and **from the set of
  own sliders**, then tests whether an own bishop/queen attacks the enemy king
  on a diagonal, or an own rook/queen on a file/rank. Removing the moving piece
  from the slider set matters: a sliding piece cannot discover a check by
  itself.
- The check-extension condition for a checking move is now
  `givesCheck && (isDiscoveredCheckBlocker(...) || seeGe(move, 0))`, replacing
  `!givesDirectCheck(move) || seeGe(move, 0)`.
- Development note: the first candidate build omitted the `& ~fromBB` on the
  slider set, so direct slider checks could be misclassified as discovered
  checks. It was fixed before any reported match; the aborted first batch (an
  earlier, buggy build with `bench 10 = 285,986`, later overwritten) is not
  used as evidence anywhere in this report.

### 4. Deferred main-search quiet scoring

- `search_movepick.h`: main-search, not-in-check quiet moves are inserted in
  the MovePicker with score 0 and sorted into the quiet stage; their history
  score is computed and the quiet block is re-sorted only when `next()` actually
  reaches the quiet stage (SF13's `QUIET_INIT`). Captures, evasions, qsearch and
  ProbCut tactical moves are still scored in the constructor.
- If move-count pruning sets `skipQuiets` before the quiet stage is reached,
  the quiet block is skipped without scoring it. Killers/countermoves are still
  tagged as refutations at construction time, and bad captures after the quiet
  block are still returned.
- The history tables are referenced through the stored pointers, so the deferred
  scores see the history updates made while earlier moves in the same node were
  searched. The MovePicker now stores the node's position, history config and
  config by value/pointer for this purpose (`entries_[MAX_MOVES]` replaces the
  old `moves_`/`stages_` arrays).

### 5. Not adopted: qsearch recapture limit + r50c TT mate correction

These were implemented on a separate build (B1r) and match-tested only
**together**; both are removed from the current source:

- qsearch recapture limit: below `qdepth <= -5`, only captures to the previous
  move's destination are generated (SF13's `DEPTH_QS_RECAPTURES`);
- SF13's r50c correction when reading a stored mate score from the TT.

B1r result is in the table below. Since adding them made the fixed-depth score
worse (within noise) and the change is not isolated, neither is part of B1.
`build-exp4` (B1 + r50c only) was compiled and has the same `bench 10` as B1,
but was **not** match-tested. `build-exp3` is B1r.

## Results

All matches used the same NNUE file (`nn-62ef826d1a6d.nnue`), openings
`tests/openings/8moves_v3.pgn`, seed 20270101, and the cutechess-cli bundled
under `qinglan-chess/tools/vendor`. Logs are in
`E:\qinglan-nnue\search\matches\`; PGNs are in the build directories named
below.

### Fixed depth 10 vs E1

A = E1 (`qinglan_e1_improving.exe`), B = candidate; both `Threads=1`,
`Hash=64`, `depth=10`, `tc=inf`, no Syzygy, 100 games, `-repeat`, 4 concurrent
games, maxmoves 300, **no adjudication**. Logs `depth10_w2*_vs_e1_100.log`.

| Candidate | E1 wins | Candidate wins | Draws | E1 Elo | E1 LOS | PGN |
|---|---:|---:|---:|---:|---:|---|
| baseline 2.0 (control) | 30 | 18 | 52 | **+41.9 ± 47.4** | 95.8% | `build\depth10_w2base_check_vs_e1_100.pgn` |
| **B1** (`build-exp`) | 25 | 22 | 53 | **+10.4 ± 46.9** | 66.9% | `build-exp\depth10_w2_b1b_vs_e1_100.pgn` |
| B1 re-run (`build-exp2`, same source) | 25 | 22 | 53 | +10.4 | 66.9% | `build-exp2\depth10_w2_b1s_vs_e1_100.pgn` |
| B1r (`build-exp3`, B1 + recapture + r50c) | 26 | 21 | 53 | **+17.4 ± 46.9** | 76.7% | `build-exp3\depth10_w2_b1r_vs_e1_100.pgn` |

Interpretation:

- Baseline 2.0 reproduced the earlier control (30–18–52, E1 +41.9 ± 47.4; the
  2.0 report had the same numbers), which confirms that the environment and
  control were stable.
- B1's point estimate is E1 **+10.4**, about **31.5 Elo** better for the
  candidate than baseline. Fixed-depth strength therefore moved clearly in the
  right direction, but the 100-game error bars (±47 each) overlap heavily; this
  is not proof of parity or of a statistically significant single-batch gain.
- B1r is worse than B1 (E1 +17.4 vs +10.4) and searches fewer nodes
  (`bench 10 = 320,332`), so the recapture restriction is not kept.
- B1b and B1s are **the same source rebuilt into two build directories**; the
  identical 25–22–53 score is a reproducibility check, not an independent
  second sample, and does not isolate the contribution of deferred quiet
  scoring. Earlier notes describing B1s as a different variant or as proof that
  the picker change "had no effect" were wrong: the picker change is present in
  both binaries. The five changes were not individually match-tested.

### Timed regression: B1 vs baseline 2.0

A = baseline 2.0 (`build\Release\qinglan.exe`, from `search-rewrite`
`3612d21`), B = B1 (`build-final\Release\qinglan.exe`). Both `Threads=4`,
`Hash=256`, the bundled 35-table Syzygy subset (`qinglan-search-complete\syzygy`:
3-4 pieces plus selected 5-piece endings, 4.1 MB; **not** the full 938 MB
3-4-5 set), `tc=2+0.02`,
100 games, 2 concurrent games, maxmoves 220, resign score 900 count 4, draw
score 12 count 8 movenumber 30, `-repeat`, seed 20270101. Log
`timed2p002_w2base_vs_b1_100.log`; PGN
`build-final\timed2p002_w2base_vs_b1_100.pgn`.

| Match | Baseline wins | B1 wins | Draws | Elo (baseline perspective) | Baseline LOS | B1 Elo | B1 LOS |
|---|---:|---:|---:|---:|---:|---:|---:|
| 2+0.02, 100 games | 14 | **24** | 62 | -34.9 ± 42.0 | 5.2% | **+34.9 ± 42.0** | 94.8% |

- Termination counts: 34 threefold repetitions, 27 adjudication draws, 23
  White adjudication wins, 15 Black adjudication wins, 1 insufficient-material
  draw. **0 timeouts, 0 illegal moves, 0 crashes/disconnects.**
- Mean time used per move (PGN comments, excluding opening book): baseline
  0.049 s, B1 0.049 s. Mean completed depth (comments with depth <= 1 or
  mate/TB scores excluded): baseline **13.19**, B1 **13.05**.
- The point estimate favours B1, and no timed regression is visible. The
  interval still includes zero, so the honest statement is "no regression
  observed; possibly a small gain of the order of +35 Elo at this TC/seed".
  This matches the fixed-depth direction. It does not establish that B1 is
  stronger at every time control; only this 100-game `2+0.02` sample was run.
- B1 is slightly deeper in nodes at fixed depth (+5.9% on `bench 10`) and
  reaches a nearly identical mean timed depth, so the equal-depth accuracy gain
  did not come with a meaningful timed-depth loss in this sample.

### WAC tactical suite (fresh-each, single thread, Hash 64)

Protocol: Arasan `wacnew.epd` (300 positions, best-move match), `Threads=1`,
`Hash=64`, SFNNv1 network for 2.1/2.0, automatic bundled Syzygy subset
(35 tables; 3-4 pieces plus selected 5-piece endings), and
`ucinewgame` before every position (`--fresh-each`). Logs:
`tests\results\wac21_d{10,12,18}_fresh.txt`,
`tests\results\wac20_d{10,12,18}_fresh.txt`; the classical 1.7 reference uses
the pre-existing `wac17_d{10,12}_fresh_final.txt` (same fresh-each protocol,
but pure HCE, no network; 1.7 at depth 18 was not run).

| Engine (eval) | depth 10 | depth 12 | depth 18 |
|---|---:|---:|---:|
| 1.7 (classical HCE) | 246/300 (82.0%), 12.9 s | 266/300 (88.7%), 28.7 s | not run |
| 2.0 (NNUE) | 204/300 (68.0%), 6.5 s | 224/300 (74.7%), 11.9 s | 274/300 (91.3%), 97.2 s, 101.3M info-nodes |
| **2.1 (NNUE)** | **215/300 (71.7%)**, 7.0 s | **235/300 (78.3%)**, 13.7 s | **281/300 (93.7%)**, 128.4 s, 144.7M info-nodes |

- At the requested depth 18, Qinglan 2.1 solves **281/300 (93.7%)** in
  128.4 s, 19 misses; 2.0 at the same depth solves 274/300 (91.3%) in 97.2 s.
  So 2.1 gains **7 positions (+2.4 percentage points)** at equal depth, while
  spending about 32% more wall time (144.7M vs 101.3M info-nodes).
- 2.1 also beats 2.0 at the shallow reference depths: +11 positions at depth
  10 (215 vs 204) and +11 at depth 12 (235 vs 224). Both NNUE builds are
  clearly below the classical 1.7 at depths 10/12 (246/266); WAC shallow
  tactics are sensitive to the modern pruning/NNUE tradeoff, so this is not a
  general-strength ranking. At depth 18, 2.1 reaches 93.7%.
- Misses at depth 18: WAC.002, 030, 043, 089, 131, 142, 145, 150, 153, 163,
  176, 196, 229, 230, 241, 245, 248, 291, 293. All 300 searches completed;
  no hangs/timeouts. WAC uses fixed-depth best-move accuracy, not game Elo.

### Fair matches against CCRL-rated engines (2.1 release validation)

These matches were run after the WAC tests to place 2.1 against CCRL-listed
engines. All of them used **the same bundled 35-table Syzygy subset** on both
sides (not the full 3-4-5 set), `Threads=1`, `Hash=256`, the `8moves_v3`
opening suite, no engine books, 20 games per opponent (`-repeat`, seed
20270101), 2 concurrent games, maxmoves 220, resign score 900 count 4, draw
score 12 count 8 movenumber 30 (with a 100 ms time margin). Clarity and Xiphos
were played at `1+1`; Vajolet2, Bitfox and SF13 at `2+1`. The SF13 opponent is
the official SF13 source built with MSVC AVX2 (`USE_AVX2`, nps ~1.5M), using
the same SF13 default network, no strength limit and default settings.
No timeouts, illegal moves or crashes occurred in any of these matches.

| Opponent | CCRL reference | TC | Result (Qinglan perspective) | Qinglan Elo |
|---|---|---:|---|---:|
| Clarity 3.0.0 | 40/15 ≈3102; Blitz ≈3133 | 1+1 | 19 wins, 0 losses, 1 draw | huge (unbounded) |
| Xiphos 0.6 | 40/15 ≈3301; Blitz ≈3355 | 1+1 | 14 wins, 0 losses, 6 draws | +301.3 ± 161.0 |
| Vajolet2 3.2 | Blitz ≈3398 | 2+1 | 8 wins, 1 loss, 11 draws | +127.0 ± 103.2 |
| Bitfox 3.0.0 | Blitz ≈3500 | 2+1 | 7 wins, 0 losses, 13 draws | +127.0 ± 84.9 |
| **Stockfish 13 full** | Blitz ≈3662 | 2+1 | **0 wins, 6 losses, 14 draws** | **-107.5 ± 78.2** |

- Total across the five 20-game fair matches: **48 wins, 7 losses, 45 draws**
  (100 games). Opponents' average time per move and mean completed depth were
  normal throughout, e.g. Clarity 0.941 s / depth 19.07, Xiphos 0.993 s /
  20.30, Vajolet 1.010 s / 19.04, Bitfox 1.009 s / 20.74, SF13 0.905 s / 23.43.
  Qinglan averaged 0.87-0.89 s per move with mean depths 18.5-21.5.
- Clarity 3.0.0 V3 does not honour `go movetime`; an initial fixed-1 s run
  made it search only depth 5-6 and was discarded. The 1+1 clock run above is
  the valid one. Vajolet's OwnBook/Ponder were disabled for fairness.
- The SF13 full match is the important upper bound: Qinglan drew all 10 games
  as White and lost 6 of 10 as Black; SF13 searched about 3 plies deeper on
  average. These are 20-game samples (error bars ±78-161 Elo), not official
  CCRL ratings; the Blitz references are approximate and the opening-book /
  hardware conditions differ from CCRL's. Still, the combined picture places
  2.1 around 3500-3550 Blitz-level in these fast conditions, roughly 100 Elo
  below full SF13.
- PGNs: `tests/results/` in the GitHub snapshot (files named
  `tc1p1_qinglan21_vs_clarity300_20.pgn`, `tc1p1_qinglan21_vs_xiphos06_20.pgn`,
  `tc2p1_qinglan21_vs_vajolet32_20.pgn`, `tc2p1_qinglan21_vs_bitfox300_20.pgn`,
  `tc2p1_qinglan21_vs_sf13full_20.pgn`).

## Correctness and bench

Run on the final source (`build-final`):

- `build-final\Release\core_test.exe`: `ALL CORE TESTS PASSED`.
- `build-final\Release\gives_check_test.exe`: `tested 132299 legal moves,
  failures 0`, `GIVES CHECK TEST PASSED`.
- `python tests\uci_smoke.py --engine build-final\Release\qinglan.exe`:
  `UCI SMOKE: PASSED` (includes `go infinite`/`stop`, ponderhit, MultiPV,
  searchmoves, mate/stalemate, illegal moves, Threads=4 timed search, bench,
  ucinewgame).
- `bench 10` (SFNNv1, 1 thread, Hash 64): baseline **306,995** nodes, B1
  **325,027** nodes (+5.9%). B1 `build-final` and B1 `build-exp` have different
  SHA-256 hashes (the build directory path is embedded in the PE), but both
  reproduce `bench 10 = 325,027`; the B1 results were obtained with the
  `build-exp` binary before the final rebuild and verified again on
  `build-final`.

## Still open / not done

These remain different from SF13 (or are untested):

- **Recapture limit** in qsearch: deliberately not adopted (B1r was worse);
  full capture chains are still searched at all qsearch plies.
- **r50c TT mate correction**: only tested bundled with the recapture limit in
  B1r; not isolated, not adopted.
- **Repetition**: `isDrawNode` still uses Qinglan's any-previous-occurrence
  rule and scans across null moves; SF13's distance-based repetition,
  `has_game_cycle` upcoming-repetition alpha adjustment and the associated root
  handling are not ported.
- **SMP breadcrumbs** (`th.marked()` -> `r++`), SF13's `searchAgainCounter` /
  `increaseDepth` / aspiration-fail depth handling, and falling-eval time
  management are not ported. The E1 time manager is retained.
- **SEE** remains pin-unaware; only the reverse-move caller and the
  discovered-check helper were added.
- **TB interior nodes** still use Qinglan's early exact-WDL return instead of
  SF13's bound-aware TB values; root TB still reduces to one move (no tbRank
  MultiPV).
- **Root score reset** for single-PV remains the Qinglan behaviour (reset to
  -INF at the start of each iteration) rather than SF13's stale-score reuse.
- Only one 100-game fixed-depth seed, one 100-game timed seed and one r50c/recapture
  variant were run. No longer-TC check, no second seed, and no per-change
  isolation were done for B1.
- B1's promotion to 2.1 does **not** replace or modify `qinglan_2.0.exe` or the
  `search-rewrite` branch; the 2.0 build remains available as the previous
  engine version.

## Reproduce

```powershell
# build the 2.1 release (the measured B1 binary was build-final; the release
# build differs only by the UCI/CMake version string and still benches 325,027)
cmake -S . -B build-release-2.1 -G "Visual Studio 17 2022" -A x64
cmake --build build-release-2.1 --config Release --target qinglan core_test gives_check_test --parallel 4

# correctness
.\build-release-2.1\Release\core_test.exe
.\build-release-2.1\Release\gives_check_test.exe
python tests\uci_smoke.py --engine build-release-2.1\Release\qinglan.exe

# bench 10
"uci
setoption name NNUEFile value E:\qinglan-nnue\oss\nets\nn-62ef826d1a6d.nnue
setoption name Threads value 1
setoption name Hash value 64
isready
bench 10
quit" | .\build-release-2.1\Release\qinglan.exe
```

The exact cutechess-cli command lines are preserved in the `*_job.txt` files
next to the logs / in the build directories. In short:

```powershell
# fixed depth 10 vs E1 (B1; see build-exp\depth10_w2_b1b_vs_e1_100_job.txt)
python tools\duel.py E:\qinglan-nnue\search\bin\qinglan_e1_improving.exe `
  build-exp\Release\qinglan.exe --a-name SFNNv1-E1-Improving --b-name SFNNv1-W2-B1 `
  --depth 10 --threads-a 1 --threads-b 1 --hash-a 64 --hash-b 64 `
  --opt-a "NNUEFile=E:\qinglan-nnue\oss\nets\nn-62ef826d1a6d.nnue" `
  --opt-b "NNUEFile=E:\qinglan-nnue\oss\nets\nn-62ef826d1a6d.nnue" `
  --games 100 --concurrency 4 --seed 20270101 --maxmoves 300 --no-adjudicate `
  --openings tests\openings\8moves_v3.pgn --pgnout build-exp\depth10_w2_b1b_vs_e1_100.pgn

# timed regression (see build-final\timed2p002_w2base_vs_b1_100_job.txt)
python tools\duel.py build\Release\qinglan.exe build-final\Release\qinglan.exe `
  --a-name SFNNv1-W2Base --b-name SFNNv1-W2-B1 --tc 2+0.02 `
  --threads-a 4 --threads-b 4 --hash-a 256 --hash-b 256 `
  --opt-a "NNUEFile=E:\qinglan-nnue\oss\nets\nn-62ef826d1a6d.nnue" `
  --opt-b "NNUEFile=E:\qinglan-nnue\oss\nets\nn-62ef826d1a6d.nnue" `
  --opt-a "SyzygyPath=$PWD\syzygy" --opt-b "SyzygyPath=$PWD\syzygy" `
  --games 100 --concurrency 2 --seed 20270101 --maxmoves 220 `
  --resign-score 900 --resign-count 4 --draw-score 12 --draw-count 8 `
  --draw-movenumber 30 --openings tests\openings\8moves_v3.pgn
```

## Recommendation

- B1 is the released search for Qinglan 2.1. Its fixed-depth point estimate
  moved from about -42 Elo to about -10 Elo versus E1, and the timed regression
  did not show a loss; the data are consistent with a real equal-depth
  improvement, but are not precise enough to call it parity.
- The next validation step, if desired, is a second independent seed (and
  ideally a direct B1-vs-2.0 fixed-depth match) to confirm the ~30 Elo
  fixed-depth shift and whether the +5.9% node cost is acceptable in more
  samples. Do not describe B1 as "equal to E1" or as "+35 Elo" without those
  error bars.
- The remaining gaps listed above are the next places to look if more
  equal-depth accuracy is wanted; the recapture limit as implemented here is
  not one of them.

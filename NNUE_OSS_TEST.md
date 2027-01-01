# Open-source NNUE experiment: SFNNv1 on Qinglan

Date: 2026-12-31
Branch: `nnue-oss-eval` (worktree `qinglan-nnue-oss`, based on `nnue-v3-dev`)
Initial integration commit: `fa0083a`; optimization follow-up is the current
branch HEAD.
Status: experimental only; not merged into master or any release.

## Result at a glance

- A Stockfish 12/13-era SFNNv1 network now loads into a separate Qinglan
  experimental branch and evaluates incrementally in the search.
- Raw-evaluation parity against a locally built Stockfish 13 reference:
  **458 / 458 positions exact** (0 mismatches), including WAC positions,
  castling, en-passant and promotion FENs and deterministic random positions.
- Incremental-accumulator self-test: **2773 checks passed**, max mismatch 0.
- Single-thread `bench 10` speed of the initial integration (five runs each on
  the same binary, machine shared with the running v4 data collector):

| Evaluator | median NPS | median time | nodes | relative to HCE |
|---|---:|---:|---:|---:|
| Qinglan HCE | 1,231,036 | 639.7 ms | 787,540 | 1.00x |
| SFNNv1 (this experiment) | 395,073 | 2,022.9 ms | 799,193 | 0.321x |
| Qinglan v3 H512 | 299,779 | 5,871.7 ms | 1,760,208 | 0.244x |

  So the external net is about **3.12x slower than HCE in NPS** and
  **1.32x faster than the v3 H512 network in NPS**. At the same depth 10 on
  the 12-position bench it takes about 2.9x longer than the v3 net because
  the v3 net searches many more nodes.
  The earlier review's provisional speed gate (NNUE NPS at least HCE/2) was
  **not met** at this initial point (32.1% of HCE). The optimization round
  below raises it to about 57-58% of same-session HCE.

- WAC depth-10 smoke test (same binary, 1 thread, Hash 64, same process
  settings):
  - HCE: **248/300** in 12.7 s, info-nodes 22,355,839.
  - SFNNv1: **251/300** in 44.4 s, info-nodes 24,495,388 (initial integration);
    after optimization **251/300** in 28.8 s with identical info-nodes.
  - This is a sanity check, not an Elo measurement. A stronger eval does not
    by itself transform Qinglan's search into Stockfish.

- Initial fixed-depth-10 match (same optimized binary, A = HCE, B = SFNNv1,
  100 games, no adjudication): **HCE 5 wins, 73 losses, 22 draws**; SFNNv1 is
  **+288.1 +/- 73.9 Elo**, LOS 0.0%, draw ratio 22.0%. Details below.
- Timed baseline (2027-01-01, `2+0.02`, 4 threads/Hash 256/3-4-5 TB, 50 games,
  project-standard adjudication): **HCE 3 wins, 44 losses, 3 draws**; SFNNv1 is
  **+401.9 +/- 202.4 Elo**, LOS 0.0%. Details below.
- External yardstick (2027-01-01, `2+0.02`, 100 games): Qinglan17-SFNNv1
  **30 wins, 35 losses, 35 draws** (47.5%) against Stockfish 19 with
  `UCI_LimitStrength=true`, `UCI_Elo=3000`; **-17.4 +/- 55.3 Elo** from
  Qinglan's point of view, LOS 26.8%. Details below.

## Speed optimization round

The branch now has a first low-risk optimization pass on top of `fa0083a`:

- Native **AVX-512F+BW** kernels (runtime CPUID/XCR0 dispatch, with AVX2/scalar
  fallbacks) for feature-row add/sub, accumulator 0..127 activation and the
  512-wide first head dot product. `nnue_sf_avx512.cpp` is compiled with
  `/arch:AVX512` and is only entered after the runtime check passes.
- Activation conversion is vectorized on AVX2 as well as AVX-512.
- The material count in the SF13 50-move/NNUE scale factor now uses bitboard
  `popcount`s instead of a 64-square scan for every evaluation.
- A plain king move rebuilds only the moving side's accumulator. The other
  perspective is unchanged unless the king captured a piece; that capture is
  removed/restored incrementally. Castling still rebuilds both accumulators
  because of the rook move.

A development bug found during this round: the first king-move shortcut
omitted the other perspective's captured-piece update. It showed up as changed
`bench 10` node counts (799,193 -> 997,550), not as a raw-parity failure.
After fixing it, the incremental test now includes a king-capture sequence and
the final bench node counts are back to exactly 799,193, matching the pre-opt
binary. Pre-opt and optimized static evals also match on all 300 WAC FENs.

Five interleaved runs of the pre-optimization and optimized binaries on the
same machine (single thread, Hash 64, `bench 10`, 12 positions, depth 10):

| Binary / evaluator | median NPS | median time | nodes |
|---|---:|---:|---:|
| pre-opt HCE | 1,295,578 | 607.9 ms | 787,540 |
| pre-opt SFNNv1 (AVX2) | 393,410 | 2,031.5 ms | 799,193 |
| optimized HCE | 1,202,440 | 655.0 ms | 787,540 |
| optimized SFNNv1 (AVX-512) | **685,906** | **1,165.2 ms** | 799,193 |

- SFNNv1 median NPS improved **1.74x** (393k -> 686k; per-round 1.65-1.77x)
  with identical node counts.
- HCE timings moved by roughly 7% between the two binaries' runs because the
  data collector and other work share the CPU. Using per-round SFNNv1/HCE
  ratios, the ratio improved from about **0.32 to 0.58**, so the optimized
  integration clears the provisional NPS >= HCE/2 gate on this machine.
- `bench` node counts are unchanged, so the speedup did not change the search
  tree. WAC depth-10 time dropped from 44.4 s to 28.8 s with the same 251/300
  and identical 24,495,388 info-nodes.

## Network chosen

- File: `nn-62ef826d1a6d.nnue` (Stockfish 13 default network).
- Download:
  `https://raw.githubusercontent.com/official-stockfish/networks/master/nn-62ef826d1a6d.nnue`
- Size: 21,022,697 bytes.
- SHA-256: `62EF826D1A6D11B9E814188025AA02A60815C037292E0EF9BBB9BF4F724E5E63`
  (the first 12 hex digits are the filename suffix; verified).
- Local path: `E:\qinglan-nnue\oss\nets\nn-62ef826d1a6d.nnue`.
- License: **CC0** according to the official `official-stockfish/networks`
  README: "All networks in this repository were uploaded by the authors
  under the CC0 license". The networks repository's LICENSE (CC0 1.0
  Universal) and README are saved beside the net under `E:\qinglan-nnue\oss\nets\`.
  The Stockfish 13 source/binary used only as a validation reference is
  GPL-3.0 and lives outside the Qinglan repository under
  `E:\qinglan-nnue\oss\Stockfish-sf13`; no Stockfish code was copied into the
  Qinglan branch.

### Architecture (from the file description)

`Features=HalfKP(Friend)[41024->256x2], Network=AffineTransform[1<-32](ClippedReLU[32](AffineTransform[32<-32](ClippedReLU[32](AffineTransform[32<-512](InputSlice[512(0:512)])))))`

- HalfKP(Friend): 64 oriented king squares x 641 piece-square slots
  (1..640 used), 41,024 input features per perspective.
- Two 256-wide accumulators sharing one stored 41024 x 256 int16 weight
  matrix; both are clamped to 0..127 and concatenated (512 values) for the
  head layers.
- Head: 512 -> 32 (CReLU) -> 32 (CReLU) -> 1, no output buckets, no PSQT head.
- 10,519,905 parameters including biases (counting the stored feature
  matrix once).
- Compare: Qinglan v3 H512 has 22528 features, H=512, 11,618,056 parameters.
  SFNNv1 is roughly 90% of that count; its width (256 x 2 accumulators) is the
  same idea as the planned H256 dual-view network, though its feature set and
  parameter count are different. The planned H256 dual-view net is ~5.8M
  parameters; this net is about 1.8x that size.

Note: this is **not** the same feature indexing as Qinglan's 22528-feature
HalfKAv2_hm-style network. The new module implements the old SFNNv1 feature
indexing and accumulators directly; it does not attempt to convert the net to
the QLNNUE1 format.

## Integration

New files on branch `nnue-oss-eval`:

- `src/nnue_sf.h`, `src/nnue_sf.cpp`: independent SFNNv1 loader, HalfKP
  feature extraction, incremental accumulators, AVX2/scalar forward pass and
  the engine-facing cp evaluation.
- `src/nnue_sf_avx512.h`, `src/nnue_sf_avx512.cpp`: AVX-512F+BW kernels for
  feature rows, activation conversion and the 512-wide head dot product.
- `tests/nnue_sf_probe.cpp`: prints raw STM/white values and accumulator
  mismatch for FENs on stdin; used for parity.
- `tests/nnue_sf_inc_test.cpp`: make/unmake accumulator self-test covering
  king moves, castling, en-passant, captures and promotions.

Modified files:

- `src/position.h`, `src/position.cpp`: separate 2 x 256 int16 accumulators
  and stamp, plus make/unmake hooks. The v3 accumulator fields stay untouched.
- `src/evaluate.cpp`: choose the SFNNv1 evaluator when it is enabled.
- `src/main.cpp`: `NNUEFile` tries the original QLNNUE1 loader first and then
  the SFNNv1 loader. Both are unloaded before a new load. A successful load is
  logged as `NNUE loaded: ... [SF SFNNv1 HalfKP 256x2-32-32, AVX-512]` (or
  `AVX2`/`scalar`); an invalid file falls back to HCE.
- `CMakeLists.txt`: adds `nnue_sf.cpp` to the engine and test targets and adds
  the two experimental test executables; the MSVC build compiles the AVX-512
  kernel TU with `/arch:AVX512`.

Evaluation path in the engine:

- The forward pass follows the scalar reference arithmetic exactly: feature
  weights and biases are int16, accumulator values clamp to 0..127, hidden
  affine outputs are shifted right by 6 and clamped to 0..127, and the final
  affine output is divided by 16.
- Engine-facing centipawns follow Stockfish 13's `adjusted_NNUE`,
  50-move damping and `cp = internal * 100 / PawnValueEg` conversion
  (`PawnValueEg=208`), using `mat = non_pawn_material + 2*126*pawns` and
  `Tempo=28`. Stockfish 13's classical-evaluation fallback for large PSQ
  imbalance is intentionally **not** copied: this experiment evaluates the
  network only.
- AVX-512 F+BW code is used when the CPU and OS support is detected at
  runtime; otherwise AVX2 code is used for the dot products and feature rows,
  with scalar fallbacks.
- Accumulator updates: non-king moves subtract/add the moved and captured
  pieces for both perspectives; a plain king move rebuilds the moving side's
  accumulator (kings are not HalfKP features) and updates the other side for a
  king capture; castling rebuilds both.

### Build and use

```powershell
cd D:\Users\Administrator\Documents\deepseek-harness\default-workspace\qinglan-nnue-oss
cmake -S . -B build -G "Visual Studio 17 2022" -A x64
cmake --build build --config Release --target qinglan
# binary: build\Release\qinglan.exe (a convenience copy is build\qinglan_sfnnue_exp.exe)
```

UCI:

```text
setoption name NNUEFile value E:\qinglan-nnue\oss\nets\nn-62ef826d1a6d.nnue
isready
```

The engine will print an `info string NNUE loaded: ... [SF SFNNv1 ...]` line.
If no `NNUEFile` is set, or loading fails, the engine uses HCE as before.
The UCI name/author remain Qinglan 1.7; this is an evaluation backend
experiment, not a release.

### Tests

```powershell
# incremental make/unmake test
.\build\Release\nnue_sf_inc_test.exe E:\qinglan-nnue\oss\nets\nn-62ef826d1a6d.nnue

# raw parity against the patched Stockfish 13 reference build
python E:\qinglan-nnue\oss\verify_sfnnue.py
```

Outputs/artifacts outside git:

- `E:\qinglan-nnue\oss\parity_sfnnue.txt` (458 positions; 0 mismatches).
- `E:\qinglan-nnue\oss\speed_bench.csv` (initial integration `bench 10` runs).
- `E:\qinglan-nnue\oss\speed_bench_opt.csv` (five interleaved pre-opt/optimized
  `bench 10` runs).
- `E:\qinglan-nnue\oss\wac_sfnnv1_d10_log.txt` (initial),
  `E:\qinglan-nnue\oss\wac_sfnnv1_d10_opt_log.txt` (optimized),
  `E:\qinglan-nnue\oss\wac_hce_d10_log.txt`.
- `E:\qinglan-nnue\oss\Stockfish-sf13\` (GPL-3.0 reference source and binary;
  not part of Qinglan).

### Caveats

- NPS was measured while the 100M v4 collection pipeline was running on the
  same machine (8 logical CPUs, ~7.7 GB RAM), so absolute numbers vary. The
  same-binary ratios are the meaningful part; archived idle HCE 1.7 `bench 10`
  numbers were around 1.65-1.67M NPS.
- The SFNNv1 reference used for parity was built from tag `sf_13` with MSVC
  and scalar NNUE paths; our AVX2 and AVX-512 code produce identical raw
  values on all 458 positions. The reference source was only patched to print
  the raw internal integer alongside its normal `eval` output.
- The engine output scale is converted to Qinglan's pawn=100 centipawn scale
  using Stockfish 13's own conversion. Search thresholds are still Qinglan's
  HCE-tuned values; no retuning was done. This is the main reason a strong
  network may not produce proportionally strong play yet.
- A fixed-depth-10 match and a timed `2+0.02` baseline are now recorded below.
  WAC alone remains only a depth-10 tactical smoke test.
- Branch is experimental; keep the reference engine and net outside the
  repository or review licensing before distribution. The net itself is CC0;
  the Stockfish reference code is GPL-3.0.

## Fixed-depth-10 match (2026-12-31)

Conditions:

- Same optimized binary (`build/Release/qinglan.exe`) for both players.
  A = Qinglan 1.7 HCE (no net); B = SFNNv1 with
  `NNUEFile=E:\qinglan-nnue\oss\nets\nn-62ef826d1a6d.nnue`.
- Fixed depth 10 (no time control), 100 games, 1 thread each, Hash 64 each,
  no Syzygy, 4 concurrent games, opening book `8moves_v3.pgn` (random order,
  color-reversed), seed 20261231, no resign/draw adjudication, `maxmoves 300`.
- A's evaluation path: HCE. B's evaluation path: NNUE only (SF13 adjusted
  NNUE scaling, no SF classical fallback).

Result:

| Side | Wins - Losses - Draws | Score |
|---|---|---:|
| Qinglan17-HCE (total) | 5 - 73 - 22 | 16.0% |
| Qinglan17-HCE as White | 2 - 31 - 17 | 21.0% |
| Qinglan17-HCE as Black | 3 - 42 - 5 | 11.0% |

- Cutechess summary: `Elo difference: -288.1 +/- 73.9, LOS: 0.0%, DrawRatio: 22.0%`
  from HCE's point of view, i.e. **SFNNv1 +288 Elo at fixed depth 10 in this
  sample**.
- All 78 decisive games were checkmates (44 White mates, 34 Black mates).
  Draws: 20 by fifty-move rule and 2 by threefold repetition.
- No time losses, illegal moves, crashes, forfeits or early adjudications were
  reported. The only warnings were the opening-book repetition notice and a
  cutechess PGN-output path warning: the PGN file was not written, but the
  complete game-result log is available at
  `E:\qinglan-nnue\oss\matches\depth10_sfnnv1_vs_hce_100.log`.
- This is a fixed-depth result, so it does not include SFNNv1's ~1.75x per-node
  speed cost. A timed baseline was subsequently run; see below.

## Timed baseline (2+0.02, 50 games, 2027-01-01)

Conditions:

- Same optimized binary for both players. A = Qinglan 1.7 HCE (no net);
  B = SFNNv1 with `NNUEFile=E:\qinglan-nnue\oss\nets\nn-62ef826d1a6d.nnue`.
- `2+0.02` time control, 50 games, 4 threads each, Hash 256 each, both with the
  full 3-4-5 Syzygy directory `qinglan-chess/tools/vendor/syzygy/3-4-5`,
  opening book `8moves_v3.pgn` (random, color-reversed), 2 concurrent games,
  seed 20261231, `maxmoves 220`, `resign score=900 movecount=4`,
  `draw score=12 movecount=8 movenumber=30`.
- The v4 data collector was still running in the background during this match.

Result:

| Side | Wins - Losses - Draws | Score |
|---|---|---:|
| Qinglan17-HCE (total) | 3 - 44 - 3 | 9.0% |
| Qinglan17-HCE as White | 1 - 22 - 2 | 8.0% |
| Qinglan17-HCE as Black | 2 - 22 - 1 | 10.0% |

- Cutechess summary: `Elo difference: -401.9 +/- 202.4, LOS: 0.0%, DrawRatio: 6.0%`
  from HCE's point of view, i.e. **SFNNv1 +401.9 Elo in this 50-game timed
  sample**.
- Termination: 46 wins by score adjudication, 1 game by White mate, 3 draws by
  threefold repetition; no time losses, illegal moves, crashes or forfeits.
- Only 50 games and 46 were ended by adjudication, so the error bar is wide
  (±202.4 Elo); treat this as a strong directional signal, not a stable Elo.
- Full log and PGN:
  `E:\qinglan-nnue\oss\matches\timed2p002_sfnnv1_vs_hce_50.log` and
  `E:\qinglan-nnue\oss\matches\timed2p002_sfnnv1_vs_hce_50.pgn`.

## Match vs Stockfish 19 limited to Elo 3000 (2+0.02, 100 games, 2027-01-01)

Conditions:

- A = Qinglan 1.7 with SFNNv1 (`NNUEFile=E:\qinglan-nnue\oss\nets\nn-62ef826d1a6d.nnue`),
  4 threads, Hash 256, full 3-4-5 Syzygy.
- B = Stockfish 19 (`stockfish-windows-x86-64-universal.exe`),
  `UCI_LimitStrength=true`, `UCI_Elo=3000`, 1 thread, Hash 32, no Syzygy path
  passed. `UCI_Elo=3000` is Stockfish's own simulated-strength setting (range
  1320-3190), not a CCRL rating.
- Both: `2+0.02`, 100 games, opening book `8moves_v3.pgn` (random,
  color-reversed), 2 concurrent games, seed 20270101, `maxmoves 220`,
  `resign score=900 movecount=4`, `draw score=12 movecount=8 movenumber=30`.
  The v4 data collector was still running in the background.

Result (from Qinglan's point of view):

| Side | Wins - Losses - Draws | Score |
|---|---|---:|
| Qinglan17-SFNNv1 (total) | 30 - 35 - 35 | 47.5% |
| Qinglan17-SFNNv1 as White | 15 - 18 - 17 | 47.0% |
| Qinglan17-SFNNv1 as Black | 15 - 17 - 18 | 48.0% |

- Cutechess summary: `Elo difference: -17.4 +/- 55.3, LOS: 26.8 %, DrawRatio:
  35.0 %`; the two engines are statistically level in this 100-game sample.
- Termination: 72 by adjudication (26 White wins, 27 Black wins, 19 draws),
  12 checkmates (6 White, 6 Black), 11 threefold repetition, 2 fifty-move rule,
  2 insufficient material, 1 stalemate. 0 time losses, 0 illegal moves,
  0 crashes/forfeits. Only warning: opening-book repetition notice.
- Caveats: the opponent is the simulated `UCI_Elo=3000` setting, not a
  measured 3000 rating; Qinglan also had more resources (4 threads/Hash 256/TB)
  than Stockfish (1 thread/Hash 32/no TB). 72 of 100 games were adjudicated and
  the error bar is +/-55.3 Elo. This is a meaningful external yardstick, not a
  claim that Qinglan is at a particular real Elo.
- Log and PGN:
  `E:\qinglan-nnue\oss\matches\timed2p002_sfnnv1_vs_sf3000_100.log` and
  `E:\qinglan-nnue\oss\matches\timed2p002_sfnnv1_vs_sf3000_100.pgn`.

## Further speed levers (not implemented yet)

- Grouping 4-8 output neurons of the 512 -> 32 head (and pre-transposed
  weights) to reuse each 512-byte input vector, or AVX-512 VNNI if the compiler
  and CPU allow it.
- Prefetching / huge-page allocation for the 21 MB feature-weight matrix.
- Using Stockfish's official small CC0 network (`nn-37f18f62d772.nnue`,
  ~3.09M params, H128, 22528 features) would likely be a different speed /
  quality point; it needs its own loader and has not been implemented.
- Four threads increase absolute NPS for both HCE and NNUE; they do not remove
  the NNUE per-node overhead. Actual useful speed should still be judged by
  fixed-depth and timed games after this backend change.
- Search-side candidates (eval caching, fewer evals, retuning margins for the
  new evaluation scale) need separate A/B tests; none were changed here.

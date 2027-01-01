# CCRL submission notes

Status: **not submitted yet** (2027-01-01). This file collects the facts and a
draft announcement for a future CCRL request; it is not an official CCRL page.

## Engine facts

- Name/version: **Qinglan 2.1**
- Author: Qinglan Project (add your real name here before submitting)
- Protocol: UCI
- Source: this GitHub repository
- License: MIT for the engine code; third-party notices in
  `THIRD_PARTY_NOTICES.md`.
- Platform: Windows x64 tested (MSVC 2022, AVX2 build). Source is C++17/CMake.
- Options: `Hash`, `Threads`, `MultiPV`, `Move Overhead`, `Ponder`,
  `SyzygyPath`, `NNUEFile`.
- Books: none (no engine book). Ponder defaults to off.
- Tablebases: Syzygy WDL/DTZ; bundled 35-table subset (3-4 plus selected 5-piece
  endings, 4.1 MB); full 3-4-5 is optional via `SyzygyPath`.

## Originality and component provenance

- Board, move generation, UCI, transposition table, history tables, NNUE
  loader/inference and Syzygy integration are Qinglan's own implementation.
- The search architecture is **inspired by Stockfish 13** (history heuristics,
  staged move picking, LMR, singular extensions, ProbCut, etc.); no Stockfish
  source code is vendored in this repository.
- NNUE: official Stockfish 13 default network `nn-62ef826d1a6d.nnue` from
  <https://github.com/official-stockfish/networks>, published under **CC0**.
  It is **not self-trained** by Qinglan:
  SHA-256 `62EF826D1A6D11B9E814188025AA02A60815C037292E0EF9BBB9BF4F724E5E63`.
  The project understands that some testers prefer an original/self-trained
  NNUE; a future version may train its own network.
- Fathom (Syzygy probing) is MIT; PeSTO PSTs are CC BY-SA 3.0; see
  `THIRD_PARTY_NOTICES.md`.

## Strength data (short samples, not a CCRL rating)

Fair conditions: both engines 1 thread, Hash 256, same bundled 35-table Syzygy
subset, no engine books, 20 games per opponent (`-repeat`, seed 20270101,
2 concurrent games, maxmoves 220, resign 900/4, draw 12/8/30, 100 ms margin).
Clarity/Xiphos were `1+1`; Vajolet/Bitfox/SF13 were `2+1`.

| Opponent | CCRL reference (approx.) | Result (Qinglan) | Qinglan Elo |
|---|---|---:|---:|
| Clarity 3.0.0 | 40/15 ~3102; Blitz ~3133 | 19-0-1 | huge/unbounded |
| Xiphos 0.6 | 40/15 ~3301; Blitz ~3355 | 14-0-6 | +301.3 ± 161.0 |
| Vajolet2 3.2 | Blitz ~3398 | 8-1-11 | +127.0 ± 103.2 |
| Bitfox 3.0.0 | Blitz ~3500 | 7-0-13 | +127.0 ± 84.9 |
| Stockfish 13 full | Blitz ~3662 | 0-6-14 | -107.5 ± 78.2 |

Total 100 games: **48 wins, 7 losses, 45 draws**. Full PGNs/logs are in
`tests/results/`. Other checks: `bench 10 = 325,027` nodes; WAC depth 18 =
281/300 (fresh-each, 1 thread, Hash 64); fixed-depth 10 vs the developer's E1
reference is about -10 Elo for 2.1 (100 games; error ±47). All are small
samples; no games were lost to time or illegal moves in the fair matches.

## Draft announcement

```text
New engine: Qinglan 2.1 (UCI, Windows x64, C++17)

Author: <name>
Download: <GitHub release link>  (Qinglan-2.1-win64.zip)
Source: <GitHub repo link>
License: MIT (engine code); NNUE network CC0; third-party notices in repo.

Strength estimate: around 3500 CCRL Blitz level in my own 20-game matches
(Vajolet2 3.2 8-1-11, Bitfox 3.0.0 7-0-13, full SF13 0-6-14 at 2+1;
all with 1 thread, Hash 256, same 3-4/5-man tablebase subset, no books).
These are short samples, not an official rating.

NNUE: uses the official Stockfish 13 default network nn-62ef826d1a6d.nnue
(CC0, SHA-256 ...), not self-trained. Search architecture is SF13-inspired;
board/movegen/search/UCI/NNUE loader/Syzygy integration are Qinglan's own;
no Stockfish source code is included. I understand if this is not eligible
for originality reasons; a self-trained NNUE is planned for a future version.

Tests: core_test, gives_check_test (132,299 moves, 0 failures), UCI smoke,
WAC depth 18 = 281/300, bench 10 = 325,027 nodes.
No engine book; Syzygy WDL/DTZ supported; options Hash, Threads, MultiPV,
Move Overhead, Ponder, SyzygyPath, NNUEFile.

Could it be considered for CCRL Blitz (2+1) and/or 40/15 single-CPU testing?
```

## Practical notes

- CCRL has no formal registration form; publish a public release/announcement
  on TalkChess or the CCRL discussion board and let testers pick it up.
- Be explicit about the CC0 Stockfish network. Do not claim it is self-trained.
- A future version with an original NNUE would make the originality story much
  stronger.

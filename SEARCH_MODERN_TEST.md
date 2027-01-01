# Search modernization on SFNNv1 (2027-01-01)

Branch: `search-modern` (worktree `qinglan-search-modern`), started from
`nnue-oss-eval` commit `bff81ea` (Qinglan 1.7 + Stockfish 13 SFNNv1 evaluator).

Evaluation for all experiments below is the fixed CC0 Stockfish 13 network
`nn-62ef826d1a6d.nnue` (`E:\qinglan-nnue\oss\nets\nn-62ef826d1a6d.nnue`).
The old HCE-tuned search is the baseline; every change is tested with the
same evaluator on both sides.

## Frozen baseline and artifacts

- Baseline binary: `E:\qinglan-nnue\search\baseline\qinglan_sfnnv1_base.exe`
  SHA-256 `876A3301D9D1A86D28DFA7A5A5D6741D37CA866E6EDA79FAD13BA3CB8532BA52`.
- Baseline `bench 10` with SFNNv1 (1 thread, Hash 64): **799,193 nodes**;
  best moves/scores identical to the fresh build.
- Final candidate binary rebuilt from candidate branch `search-modern`
  (`6d69273`): `E:\qinglan-nnue\search\bin\qinglan_search_candidate.exe`,
  SHA-256 `CB9F43500F0A798E078C4535F81C6374BD60A6D5DA1E77CB7F31F8070FFA040F`.
  `core_test` passed; `bench 10` = **717,740 nodes**, same bench moves/scores
  as E1. Match evidence above used the frozen E1 binary (SHA-256 `FA0267...`).
- Logs/artifacts: `E:\qinglan-nnue\search\logs\` and
  `E:\qinglan-nnue\search\matches\`.
- Match summaries can be reproduced with
  `python E:\qinglan-nnue\search\summarize_match.py <log> --pgn <pgn>`.

## Test protocol

- Fixed-depth screen: depth 10, 100 games, 1 thread / Hash 64 each, no TB,
  no adjudication, 4 concurrent games, `8moves_v3` random openings,
  seed 20270101, `maxmoves 300`.
- Timed screen: `2+0.02`, 100 games, 4 threads / Hash 256 each, full 3-4-5
  Syzygy, 2 concurrent games, `8moves_v3` random openings, seed 20270101,
  `maxmoves 220`, `resign score=900 movecount=4`,
  `draw score=12 movecount=8 movenumber=30`.
- Fixed-depth and timed results are both reported; **timed play is the
  acceptance direction**, because node savings do not count at fixed depth.
  A 100-game timed match still has roughly +/-45-50 Elo error bars, so
  results in the tens of Elo are directional unless confirmed over more games.

## Experiments

### E1 — `improving` flag in RFP / futility / LMR

Commit: `9bdd535` (`Experiment: improving flag in RFP, futility and LMR`).
Binary: `E:\qinglan-nnue\search\bin\qinglan_e1_improving.exe`
SHA-256 `FA0267045C2B6E0F72518E98A7D13AB8733FF380544D3DD6FEFC817B806E7544`.

Changes (all relative to the same SFNNv1 baseline):
- Compute `improving` by comparing the current static eval with the same
  side's eval two plies earlier (`stack[ply-2].staticEval`; fall back to
  four plies if that node was in check, default true when unknown).
- RFP margin: `88 * depth + (improving ? 0 : 24)` (more conservative when not
  improving).
- Move-loop futility: `eval + 100 + 85 * depth - (improving ? 24 : 0) <= alpha`
  (slightly more aggressive when improving).
- LMR: add one extra ply of reduction for quiet moves when not improving and
  `r > 0`.

Bench: **717,740 nodes** vs baseline 799,193 (**-10.2%**). Best moves on
bench 0/best-11 changed, as expected from a pruning change.

Fixed-depth-10 (100 games, A=baseline, B=Improving):
- B (Improving) **24 wins, 19 losses, 57 draws** → candidate **52.5%**.
- From candidate's point of view: **+17.4 +/- 44.8 Elo**; base LOS 22.3%
  (candidate LOS 77.7%). Directionally positive, not significant.
- 0 time losses, 0 illegal moves, 0 crashes; no adjudication in this match.
- Log/PGN: `E:\qinglan-nnue\search\matches\depth10_improving_vs_base_100.log/.pgn`.

Timed `2+0.02` (100 games, A=baseline, B=Improving):
- B (Improving) **28 wins, 21 losses, 51 draws** → candidate **53.5%**.
- Candidate **+24.4 +/- 47.9 Elo**; base LOS 15.9% (candidate LOS 84.1%),
  DrawRatio 51.0%. Directionally positive, not yet significant.
- Termination: 45 wins by adjudication (28 White, 17 Black), 13 draws by
  adjudication, 37 threefold repetitions, 4 checkmates, 1 insufficient
  material. 0 time losses, 0 illegal moves, 0 crashes.
- Candidate had 10% lower bench nodes; at ultra-fast time control this is a
  plausible contributor. Keep as candidate; a larger confirmation match is
  still needed before calling it a proven gain.
- Log/PGN: `E:\qinglan-nnue\search\matches\timed2p002_improving_vs_base_100.log/.pgn`.

Confirmation timed `2+0.02` (200 games, A=baseline, B=Improving, seed
20270102, same protocol):
- B (Improving) **53 wins, 53 losses, 94 draws** → candidate **50.0%**.
- Candidate **0.0 +/- 35.1 Elo** (95% CI reported by cutechess), LOS 50.0%,
  DrawRatio 47.0%. The first 100-game +24.4 did not replicate.
- 127 adjudications (59 White wins, 43 Black wins, 24 draws, 1 maximal-length
  draw); 64 threefold repetitions, 4 White mates, 4 insufficient-material
  draws, 1 fifty-move draw; 0 time losses, 0 illegal moves, 0 crashes.
- Combined with the first 100-game seed: **E1 81 wins, baseline 74 wins, 145
  draws (300 games)**, E1 score 51.17%, **+8.1 Elo** (one-sigma about 14.4;
  95% CI about +/-28.3), LOS about 71%. This is a small positive point
  estimate, not a statistically confirmed gain.
- Log/PGN:
  `E:\qinglan-nnue\search\matches\timed2p002_e1_confirm_vs_base_200_s20270102.log/.pgn`.

### E2 — SF13-style PV-only internal iterative reduction (IIR)

Commit: `Experiment: SF13-style PV-only internal iterative reduction`.
Binary: `E:\qinglan-nnue\search\bin\qinglan_e2_improving_iir.exe`.
Built on top of E1.

Change: after null-move search and before futility/LMP, a PV node with
`ply > 0`, not in check, `depth >= 6`, and no TT move reduces its local depth
by 2. This is SF13's depth-reduction form of IIR, not the rejected 1.6
experiment that reduced non-PV/non-cut nodes before static eval.

Bench: **717,512 nodes** vs E1 717,740 (-0.03%, essentially neutral).
Same bench best moves/scores as E1.

Timed `2+0.02` A/B (A=E1, B=E2; 100 games, same timed protocol and seed
20270101):
- B (E2/IIR) **20 wins, 17 losses, 63 draws** → candidate **51.5%**.
- Candidate **+10.4 +/- 41.5 Elo**; E1 LOS 31.1% (E2 LOS 68.9%),
  DrawRatio 63.0%. Not significant.
- 55 adjudications (20 White wins, 17 Black wins, 18 draws); 41 threefold
  repetitions, 2 fifty-move draws, 2 insufficient-material draws, 0 mates.
  0 time losses, 0 illegal moves, 0 crashes.
- Decision: **reverted** in commit `300a59d`. The bench delta was negligible
  and the game evidence is too weak to justify carrying the change; keep it
  as a possible later retest, not as part of the candidate stack.
- Log/PGN: `E:\qinglan-nnue\search\matches\timed2p002_e2_iir_vs_e1_100.log/.pgn`.

### E3 — minimal SF13-style singular extension

Binary: `E:\qinglan-nnue\search\bin\qinglan_e3_singular.exe`
SHA-256 `3D70194CDC0047FE71F8F9F1B055FD07E04A52DE2D9C411C25AEAA7580941453`.
Built on top of E1 (IIR reverted).

Changes:
- Add `excludedMove` to `search()`; excluded nodes skip TT probe/TB/cutoffs/
  stores, RFP, razoring and NMP.
- With a quiet TT move, lower/exact TT bound, `depth >= 8` and
  `ttDepth >= depth - 3`, verify the move by searching alternatives with it
  excluded at singular depth `(depth-1)/2`, window
  `[ttScore - 2*depth - 1, ttScore - 2*depth]`. If alternatives fail low,
  extend the TT move by one ply.
- If the excluded node has no alternatives at all, return a fail-low so the
  only legal move is extended (fixes the old 1.5 branch's `VALUE_INFINITE`
  bug).
- Verification runs before the main MovePicker is constructed, preserving the
  per-ply picker buffers.

Bench: **1,004,200 nodes** vs E1 717,740 (**+39.9%**); time 1180.8 ms vs
824.6 ms in the same idle session. This is much more expensive than the old
1.5 test (+15.2%); if fixed/timed results do not clearly justify it, tighten
the trigger (depth threshold, PV-only, or stricter bound) or drop it.

Fixed-depth-10 screen (A=E1, B=E3) completed with the same protocol:
- B (E3/Singular) **26 wins, 16 losses, 58 draws** → candidate **55.0%**.
- From candidate's point of view: **+34.9 +/- 44.2 Elo**; E1 LOS 6.1%
  (candidate LOS 93.9%), DrawRatio 58.0%. Directionally positive and larger
  than E1's fixed-depth signal, though still not significant at 100 games.
- 42 wins by checkmate (28 White, 14 Black); 43 threefold repetitions, 9
  fifty-move draws, 5 insufficient-material draws, 1 stalemate; 0 time losses,
  0 illegal moves, 0 crashes; no adjudication.
- Log/PGN: `E:\qinglan-nnue\search\matches\depth10_e3_singular_vs_e1_100.log/.pgn`.

Timed `2+0.02` A/B (A=E1, B=E3) started with the same timed protocol and seed
20270101; the +40% node cost makes this the key test: the fixed-depth gain must
survive at real time control.

- Result: **25 wins, 25 losses, 50 draws for E1 vs E3** → exact tie,
  **candidate +0.0 +/- 48.4 Elo**, DrawRatio 50.0%. The fixed-depth gain was
  fully cancelled by the node/time cost at `2+0.02`.
- Termination: 60 adjudications (25 White wins, 24 Black wins, 11 draws),
  36 threefold repetitions, 3 insufficient-material draws, 1 Black mate;
  0 time losses, 0 illegal moves, 0 crashes.
- Decision: E3 at `depth >= 8` is **not kept** as a candidate; its +40% node
  cost is too high for zero measured timed gain. Test a cheaper trigger
  (depth >= 9) below.
- Log/PGN: `E:\qinglan-nnue\search\matches\timed2p002_e3_singular_vs_e1_100.log/.pgn`.

### E3b — singular extension with depth threshold 9

Same E3 code with the verification trigger changed from `depth >= 8` to
`depth >= 9`. Built as worktree binary at the time of testing and frozen as
`E:\qinglan-nnue\search\bin\qinglan_e3b_singular_d9.exe`.

Bench: **835,559 nodes** vs E1 717,740 (**+16.4%**); time 1019.2 ms vs 824.6 ms.
This keeps most of the bench score/bestmove changes of E3 at roughly half the
node overhead. Still a cost increase, so it must win on timed play.

Fixed-depth-10 screen (A=E1, B=E3b) started with the same protocol and seed
20270101; completed:
- B (E3b/SingularD9) **23 wins, 17 losses, 60 draws** → candidate **53.0%**.
- Candidate **+20.9 +/- 43.2 Elo**; E1 LOS 17.1% (candidate LOS 82.9%),
  DrawRatio 60.0%. Positive direction but not significant.
- 40 checkmates (29 White, 11 Black); 43 threefold, 9 insufficient-material,
  7 fifty-move, 1 stalemate draws; 0 time losses, 0 illegal moves, 0 crashes.
- Log/PGN: `E:\qinglan-nnue\search\matches\depth10_e3b_singular_d9_vs_e1_100.log/.pgn`.
- Decision: not advanced to a timed acceptance match in this round. The fixed
  gain is not significant and the +16.4% node cost is still a real risk at
  `2+0.02`; keep E3b as an optional slower-time-control experiment, not part
  of the candidate stack.

### E4 — pruning threshold probes on top of E1

- E4a: RFP base margin `88 -> 100` (still `+24` when not improving). Bench
  **723,273 nodes** vs E1 717,740 (+0.8%) — no useful node reduction, so not
  pursued further.
- E4b: more aggressive null-move reduction, base `R = 4 + depth/4 + ...`
  instead of `3 + depth/4 + ...` (closer to SF13's formula). Bench
  **626,063 nodes** vs E1 717,740 (**-12.8%**); time 712.5 ms vs 824.6 ms.
  Binary: `E:\qinglan-nnue\search\bin\qinglan_e4b_nmp_r4.exe`
  SHA-256 `D3FB74A478AF4E158B763326BB94A00781C6A43D405A3110AF363BB64BE963B5`.
  Fixed-depth-10 screen (A=E1, B=E4b) completed:
  - B (E4b) **9 wins, 20 losses, 71 draws** → candidate **44.5%**.
  - From candidate's point of view: **-38.4 +/- 36.4 Elo** (E1 LOS 97.9%),
    DrawRatio 71.0%. Clearly costs playing quality at equal nominal depth.
  - 39 threefold, 17 fifty-move, 15 insufficient-material draws; 18 White
    mates, 11 Black mates; 0 time losses, 0 illegal moves, 0 crashes.
  - Log/PGN:
    `E:\qinglan-nnue\search\matches\depth10_e4b_nmp_r4_vs_e1_100.log/.pgn`.
  - Timed `2+0.02` A/B (A=E1, B=E4b; same timed protocol, seed 20270101):
    - B (E4b) **25 wins, 23 losses, 52 draws** → candidate **51.0%**.
    - E1 perspective: `-6.9 +/- 47.4 Elo`, LOS 38.6%; from E4b's perspective
      this is **+6.9 +/- 47.4 Elo**, LOS 61.4%, DrawRatio 52.0%.
      Statistically flat.
    - 46 adjudicated wins (23 White, 23 Black), 10 adjudicated draws, 1
      maximal-length draw; 39 threefold repetitions, 2 insufficient-material
      draws, 2 White mates; 0 time losses, 0 illegal moves, 0 crashes.
    - Log/PGN:
      `E:\qinglan-nnue\search\matches\timed2p002_e4b_nmp_r4_vs_e1_100.log/.pgn`.
  - Decision: **not kept**. The 12.8% node saving did not produce a credible
    timed gain, and fixed-depth quality dropped clearly (-38 Elo).

### E5 — ProbCut

Branch: `search-probcut` (commit `4a8196f`). Binary:
`E:\qinglan-nnue\search\bin\qinglan_e5_probcut.exe`
SHA-256 `AE9A80F613B005C8B8AE0F8E97056E98A30DE49686ED9A08A9CEB2D1C2F16FBD`.

Implementation: SF13-shaped ProbCut at non-PV, non-check nodes with
`depth >= 6`, raised beta `beta + 100 - 20*improving`, SEE gate
`see >= probCutBeta - eval`, qsearch pre-check followed by a reduced search
at `depth - 4`, at most `2 + 2*cutNode` moves, TT fail-low gate and no
ProbCut on the TT move.

- Margin/threshold sweep on bench: m150/depth5 810,171 (+12.9% vs E1);
  m100/depth5 752,829 (+4.9%); m80/depth6 761,421 (+6.1%);
  **m100/depth6 739,249 (+3.0%)**, time 819.5 ms vs 824.6 ms. Chose
  m100/depth6 for the game screen.
- Fixed-depth 10, 100 games (A=E1, B=E5): B **18 wins, 22 losses, 60 draws**
  → candidate **48.0%**; candidate **-13.9 +/- 43.2 Elo** (E1 LOS 73.6%).
  45 threefold, 10 fifty-move, 4 insufficient-material, 1 stalemate draws;
  25 White mates, 15 Black mates; 0 time losses, 0 illegal moves, 0 crashes.
- Decision: **not advanced to timed play** (negative fixed-depth direction plus
  a +3% node cost); drop this ProbCut implementation for now. It may need a
  different threshold/placement under NNUE, but this version did not pay.
- Log/PGN:
  `E:\qinglan-nnue\search\matches\depth10_e5_probcut_vs_e1_100.log/.pgn`.

### E6 — stronger depth-scaled `improving`

Branch: `search-improving2` (from E1). Binary:
`E:\qinglan-nnue\search\bin\qinglan_e6_improving_v2.exe`
SHA-256 `4FCE86DDF27191920FE5465FBD74CF66BD183BEF55A4680AAAEB71DD90DBA5AF`.

Same `improving` flag and LMR term as E1, but amplifies the static-eval
trend effect in RFP and futility:
- RFP margin `88 * (depth - improving) + (improving ? 0 : 24)` instead of
  `88 * depth + (improving ? 0 : 24)`;
- futility `100 + 85 * (depth - improving)` instead of
  `100 + 85 * depth - (improving ? 24 : 0)`.

Bench: **688,392 nodes** vs E1 717,740 (-4.1%); time 808.0 ms vs 824.6 ms.
Bench 0 score changed 39→31 and best-11 score -444→-269, so the search tree
does change.

Fixed-depth-10 screen (A=E1, B=E6) completed:
- B (E6) **14 wins, 20 losses, 66 draws** → candidate **47.0%**.
- Candidate **-20.9 +/- 39.8 Elo** (E1 LOS 84.8%), DrawRatio 66.0%.
  Stronger trend-based pruning lost fixed-depth quality and only saved 4.1%
  bench nodes; not advanced to timed play.
- 53 threefold, 6 fifty-move, 6 insufficient-material, 1 stalemate draws;
  20 White mates, 14 Black mates; 0 time losses, 0 illegal moves, 0 crashes.
- Log/PGN:
  `E:\qinglan-nnue\search\matches\depth10_e6_improving2_vs_e1_100.log/.pgn`.

### E7 — more aggressive time management

Branch: `search-tm` (from E1). Binary:
`E:\qinglan-nnue\search\bin\qinglan_e7_tm_aggressive.exe`.

`computeTimeLimits()` changes for sudden death (`movestogo == 0`):
- default assumed moves-to-go `34 -> 28`;
- soft cap `30% -> 35%` of remaining; hard factor `1.6 -> 1.7` and cap
  `40% -> 45%`; sustain share `remain/20 -> remain/16`.

This reserves the same 40 ms move overhead but aims to spend more of the
available `2+0.02` clock (the E1 confirmation PGN used about 85% of total
available time on average). Match safety (timeouts) will be checked.

Timed `2+0.02` A/B (A=E1, B=E7) started with the same timed protocol and seed
20270101; completed:
- B (E7) **23 wins, 26 losses, 51 draws** → candidate **48.5%**.
- E7 perspective: **-10.4 +/- 47.9 Elo** (E1 LOS 66.6%), DrawRatio 51.0%.
  Not a gain; the extra time did not convert into Elo.
- Time usage from PGN: E7 used a mean 2.84 s of 3.12 s available per side
  (90.4%), E1 used 2.70 s (85.8%). No E7 timeouts, but **E1 lost one game on
  time** (game 89, E1 as White), so this match had one anomaly and is noisier
  than the clean E1 evidence. No illegal moves or crashes.
- Termination: 26 White adjudication wins, 22 Black adjudication wins, 13
  adjudication draws, 37 threefold repetitions, 1 insufficient mating
  material, 1 White time forfeit.
- Decision: **not kept**. The existing time management is left unchanged;
  spending ~5% more of the clock did not improve results, and any more
  aggressive policy would need dedicated timeout testing.
- Log/PGN:
  `E:\qinglan-nnue\search\matches\timed2p002_e7_tm_vs_e1_100.log/.pgn`.

## Next candidates

- E1 is a small positive candidate only: 300 timed games give +8 elo with a
  wide error bar, so do **not** describe it as a proven improvement or merge
  it without more games.
- IIR was reverted (too little evidence, no node benefit).
- E3 singular extension at depth >= 8 was tactically positive at fixed depth
  but timed-neutral after its +40% node cost. E3b (depth >= 9) cut the cost to
  +16.4% but its fixed-depth gain was smaller and not significant, so it is
  not part of the candidate stack either.
- E4b (more aggressive NMP) was a clear node/time saver (-12.8%) but lost
  quality at fixed depth and was only flat at timed play; drop it.
- E5 ProbCut (m100, depth≥6) added 3% bench nodes and lost fixed-depth
  quality; not advanced.
- E6 stronger improving was tested; it kept E1's small positive base and
  amplified only the trend margins, lost fixed-depth quality, and is dropped.
- E7 more aggressive time management spent more clock but scored slightly
  worse; it is dropped.
- Do not stack unconfirmed features; preserve the clean E1-only branch and
  keep the experiment branches separate.

## Overall outcome (2027-01-01 morning)

- The only candidate with a positive point estimate in both fixed-depth and
  timed play is **E1 (`improving`)**: -10.2% bench nodes, +17.4 fixed-depth
  Elo (100 games, not significant), and +8.1 Elo over 300 timed games
  (95% CI about +/-28.3, LOS ~71%). Call it a small positive candidate, not a
  proven gain; do not merge it into master on this evidence alone.
- E2 (IIR), E3/E3b (singular extension), E4a (RFP 100), E4b (NMP R=4),
  E5 (ProbCut), E6 (stronger improving) and E7 (aggressive time management)
  were all neutral or negative at timed/fixed-depth play, too expensive, or
  not advanced; none is part of the candidate branch.
- The old HCE verdicts mostly held up under SFNNv1: structurally attractive
  search additions did not automatically convert to timed Elo, and node
  savings alone were not enough (NMP R=4 saved 12.8% but lost fixed-depth
  quality). More games (or SPRT) are needed before treating E1's small edge
  as real.
- Branch layout:
  - `search-modern` — final candidate branch: E1 only + this report.
  - `search-singular` — E3/E3b singular-extension experiments.
  - `search-nmp-r4` — E4b aggressive-NMP experiment.
  - `search-probcut` — E5 ProbCut experiment.
  - `search-improving2` — E6 stronger improving margins.
  - `search-tm` — E7 aggressive time management.
- Repository checks on the final candidate: `core_test` = **ALL CORE TESTS
  PASSED**; `bench 10` reproduced 717,740 nodes. `master` was not modified.

## Search rewrite follow-up (later on 2027-01-01)

- A structural rewrite of `src/search.cpp` was carried out on branch
  `search-rewrite`: SF13-shaped history tables, staged move picker, SF13
  search step order (RFP/NMP verification/ProbCut/IIR/singular extension/
  check and last-capture extensions/LMR), root/aspiration/MultiPV loop and
  qsearch with quiet checks at the first ply, with all eval-unit constants
  converted from SF13's pawn=208 to Qinglan's pawn=100 scale. Full design,
  audit fixes, match data and known gaps are in
  [SEARCH_REWRITE_TEST.md](SEARCH_REWRITE_TEST.md).
- First port W1 at fixed depth 10 (100 games): E1 34 - W1 15 - 51 draws,
  E1 **+66.8 +/- 47.9 Elo**. After the audit fixes W1b still lost at fixed
  depth: E1 30 - W1b 18 - 52 draws, E1 **+41.9 +/- 47.4 Elo**.
- Timed `2+0.02` W1b vs E1: seed 20270101 **W1b 73-4-23** (E1 perspective
  -294.6 +/- 72.9 Elo); confirmation seed 20270102 **W1b 79-1-20**
  (E1 perspective -363.2 +/- 79.8 Elo; 2 E1 time forfeits). Combined 200
  games: **W1b 152 wins, 5 losses, 43 draws (86.75%, roughly +326 Elo)**.
  W1b had 0 timeouts/illegal moves/crashes in all 200 games; mean completed
  depth was about 11.8/11.5 for W1b vs 9.25/8.93 for E1 at nearly identical
  time usage.
- Longer `5+0.05` check (50 games, seed 20270103): **W1b 38-0-12**, E1
  perspective -346.1 +/- 105.4 Elo; 0 timeouts/illegal/crashes; mean depth
  W1b 13.02 vs E1 10.13.
- External SF3000 reference (100 games, `2+0.02`, SF19 `UCI_Elo=3000`,
  1 thread/Hash 32/no TB; Qinglan 4 threads/Hash 256/TB): **Qinglan 2.0
  63-16-21** (73.5%, +177.2 +/- 67.2 Elo), versus the old SFNNv1 build's
  30-35-35 (47.5%, -17.4 +/- 55.3) under the same conditions. 0 anomalies.
- Bench 10: W1b **306,995 nodes** vs E1 717,740 (-57.2%).
- Interpretation: a large timed-game gain at the target protocol, but still
  about 42 Elo weaker at equal fixed depth; the win comes from search
  efficiency/deeper search, not equal-depth accuracy or extra time. W1b is a
  timed candidate on `search-rewrite`; E1 remains on `search-modern`; neither
  is merged into master.

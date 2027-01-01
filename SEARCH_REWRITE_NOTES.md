# SEARCH_REWRITE_NOTES — SF13 → Qinglan modern-search port spec

> Final status note: this specification was written while the first port (W1)
> was in progress. Appendix B lists the W1 findings; they were addressed in
> W1b, with the remaining deliberate simplifications documented in
> `SEARCH_REWRITE_TEST.md`. WIP line numbers in Appendix B are historical.

Reference sources (read directly, not from memory):

- SF13: `E:\qinglan-nnue\oss\Stockfish-sf13\src\{search.cpp,search.h,movepick.cpp,movepick.h,types.h,thread.cpp,thread.h,tt.cpp,tt.h,position.cpp,position.h,movegen.cpp}`
- Qinglan base files: `qinglan-search-modern/src/{types.h,tt.h,position.h,position.cpp,syzygy.cpp,syzygy.h,evaluate.cpp,nnue_sf.cpp,search.h,main.cpp}`
- Qinglan `src/search.cpp` was being rewritten while these notes were written. SF13 line numbers are stable. Qinglan `search.cpp` line refs in §5/Appendix are against the WIP snapshot stated there; stable-file refs (`position.*`, `tt.h`, `types.h`, `syzygy.cpp`, `main.cpp`) are base-tree line numbers.

Scale factor: **k = 100/208 = 0.48076923…** (SF13 eval units → Qinglan cp). "SF-u" below = SF13 internal eval unit (PawnValueEg = 208); "cp" = Qinglan centipawn (pawn = 100).

Headline checks against the guesses in the task (source wins):

| Guess | Verdict |
|---|---|
| `futility_margin(d, improving) = 234 * (d - improving)` | **Confirmed**, search.cpp:65-68. |
| `stat_bonus(d) = d > 14 ? 66 : 6*d*d + 231*d - 206` | **Confirmed exactly**, search.cpp:82-85. It is not a typo for `66*d`: for every `d >= 15` the bonus is the small constant **66**, so depth-14 (`bonus1 = stat_bonus(15) = 66`) suddenly uses tiny bonuses. This was a known SF oddity (a later SF patch "Capping stat bonus at 2000" describes the old formula as rising to ~4100 at depth 14 then "the strange, small value" for depth ≥ 15). I cross-checked this formula against the upstream `official-stockfish/Stockfish` `sf_13` branch; identical. It is in **history units** → do not scale it. |
| `reduction`, `Reductions[]`, `futility_move_count`, NMP/ProbCut/SE/extension/LMR constants | All confirmed, exact forms in §1. |
| `CounterMovePruneThreshold = 0`, `DEPTH_QS_*` | Confirmed: search.h:33, types.h:219-227. |

---

## 1. Exact SF13 formulas and behaviour

### 1.1 Helper functions / small constants

| Item | Exact SF13 | Ref |
|---|---|---|
| `TtHitAverageWindow`, `Resolution` | `4096`, `1024` | search.cpp:62-63 |
| `futility_margin(d, improving)` | `Value(234 * (d - improving))` | 65-68 |
| `Reductions[]` | `int((21.3 + 2*log(Threads.size())) * log(i + 0.25*log(i)))`, `i=1..MAX_MOVES-1`; `Reductions[0]` effectively 0 (never read) | 195-196 |
| `reduction(i, d, mn)` | `r = Reductions[d]*Reductions[mn]; return (r + 503)/1024 + (!i && r > 915);` | 73-76 |
| `futility_move_count(improving, depth)` | `(3 + depth*depth) / (2 - improving)` (denominator 1 if improving else 2) | 78-80 |
| `stat_bonus(d)` | `d > 14 ? 66 : 6*d*d + 231*d - 206` | 82-85 |
| `value_draw(thread)` | `VALUE_DRAW + (2*(nodes & 1) - 1)` (±1) | 87-90 |
| `CounterMovePruneThreshold` | `0` | search.h:33 |
| `DEPTH_QS_CHECKS/NO_CHECKS/RECAPTURES` | `0 / -1 / -5` | types.h:219-227 |
| `DEPTH_NONE` | `-6` (stored in TT for eval-only/stand-pat entries) | types.h:224 |
| `MOVE_NONE`, `MOVE_NULL` | `0`, `65`; `is_ok(m)` ⇔ `from_sq(m) != to_sq(m)` catches both | types.h:123-124, 476-478 |

`Reductions[]` for a 1-thread search (`i = 1..24`): `0,17,25,31,36,40,43,46,48,50,52,54,56,57,59,60,61,62,64,65,66,67,67,68`.
For 4 threads SF13 recomputes with `+2*log(4)` (Search::init is called from ThreadPool::set, thread.cpp:147): `0,19,29,35,41,45,48,52,54,57,59,61,63,65,66,68,69,71,72,73,74,75,76,77`.
`stat_bonus(d)`, `d=0..16`: `-206, 31, 280, 541, 814, 1099, 1396, 1705, 2026, 2359, 2704, 3061, 3430, 3811, 4204, 66, 66`. (d=0/-206 is never reached; smallest real use is d=1→31.) Maximum bonus actually used is **4204** (d=14), which is below every table's D limit.

### 1.2 History tables, ranges, update rules

From movepick.h:34-53, 83-108 and thread.h:70-74 / thread.cpp:56-71:

| Table | Type / range D | SF13 dims | Qinglan equivalent dims | Notes |
|---|---|---|---|---|
| `ButterflyHistory mainHistory` | `int16_t`, **D=13365** | `[COLOR_NB=2][4096]` indexed `[color][from_to(move)]` | `[2][64][64]` | indexed by **side to move colour**, not moved piece. |
| `LowPlyHistory lowPlyHistory` | `int16_t`, **D=10692** | `[MAX_LPH=4][4096]` | `[4][64][64]` | `[ply][from_to]`; aged each `go`; cleared by `ucinewgame`. |
| `CapturePieceToHistory captureHistory` | `int16_t`, **D=10692** | `[16][64][8]` | `[12][64][7]` (or `[13][64][7]` incl. NO_PIECE) | `[movedPiece][to][captured piece *type*]`; third index uses `type_of(piece_on(to))`, so **NO_PIECE_TYPE** for EP and quiet promotions. |
| `PieceToHistory` | `int16_t`, **D=29952** | `[16][64]` | `[12][64]` | one block of continuation history. |
| `ContinuationHistory` | `Stats<PieceToHistory,NOT_USED,16,64>` | `[16][64]` tables each `[16][64]` | `[12][64]` of `[12][64]` | `Thread::continuationHistory[2][2]`: `[inCheck][captureOrPromotion]` of `[movedPiece][to] -> [nextPiece][nextTo]`. |
| `CounterMoveHistory counterMoves` | `Move` | `[16][64]` | `[13][64]` (12 pieces + NO_PIECE row) | `[piece_on(prevSq)][prevSq]`. |

SF13 memory per thread: main 16 KB, lowPly 32 KB, capture 16 KB, cont `4*16*64*16*64*2 = 8 MiB`, counter 8 KB. Qinglan with 12 pieces: cont = `4*12*64*12*64*2 = 4.5 MiB` per worker. The old Qinglan `WorkerHistory` (main indexed by piece, single 12*64*12*64 cont table, D=16384 for everything) must not be reused: thresholds below (4506, 26237, 22661, −89/−116/−112/−100, 5337, 4341, 16384, 14382) are calibrated to these D values.

**`StatsEntry::operator<<(int bonus)`** (movepick.h:45-52):
`entry += bonus - entry * abs(bonus) / D;` — integer arithmetic, then assert `|entry| <= D`; range `[-D,D]`. Nothing is clamped in release builds; `bonus` is assumed `|bonus| <= D`. In the port use an int temporary (Qinglan WIP does) and keep the exact expression order; `entry*abs(bonus)/D` truncates toward zero for negative `entry`.

**Update sites (exact):**
- `update_continuation_histories(ss, pc, to, bonus)` (1761-1771): for `i ∈ {1,2,4,6}`: `if (ss->inCheck && i > 2) break; if (is_ok((ss-i)->currentMove)) (*(ss-i)->continuationHistory)[pc][to] << bonus;`. `pc,to` are the *current* move; `(ss-i)->continuationHistory` is the block selected for the move at ply `ss-i`.
- `update_quiet_stats(pos, ss, move, bonus, depth)` (1776-1804):
  1. killers: if `killers[0] != move` → `killers[1]=killers[0]; killers[0]=move;`
  2. `mainHistory[us][from_to(move)] << bonus`
  3. `update_continuation_histories(ss, moved_piece, to, bonus)`
  4. if moved piece ≠ PAWN: `mainHistory[us][from_to(reverse_move(move))] << -bonus`
  5. if `is_ok((ss-1)->currentMove)` → `counterMoves[piece_on(prevSq)][prevSq] = move`
  6. if `depth > 11 && ss->ply < MAX_LPH` → `lowPlyHistory[ss->ply][from_to(move)] << stat_bonus(depth-7)`
- `update_all_stats(pos, ss, bestMove, bestValue, beta, prevSq, quiets, quietCount, captures, captureCount, depth)` (1712-1755):
  - `bonus1 = stat_bonus(depth+1)`; `bonus2 = bestValue > beta + PawnValueMg ? bonus1 : min(bonus1, stat_bonus(depth))`.
  - If best move is **not** capture/promotion: `update_quiet_stats(..., bestMove, bonus2, depth)`; for every quiet searched: `mainHistory[us][from_to(q)] << -bonus2` and `update_continuation_histories(ss, moved_piece(q), to(q), -bonus2)`.
  - Else: `captureHistory[moved_piece(best)][to(best)][type_of(piece_on(to(best)))] << bonus1`. (A quiet promotion goes down this branch; its captured-type index is NO_PIECE_TYPE.)
  - Extra penalty: `if (((ss-1)->moveCount == 1 + (ss-1)->ttHit || ((ss-1)->currentMove == (ss-1)->killers[0])) && !pos.captured_piece()) update_continuation_histories(ss-1, pos.piece_on(prevSq), prevSq, -bonus1);`
  - For every non-best capture searched: `captureHistory[moved_piece][to][type_of(piece_on(to))] << -bonus1` (recomputed from the current board; EP → NO_PIECE_TYPE).
- Other sites: TT-cutoff quiet bonuses/penalties (Step 4), static-eval-difference bonus (Step 6), LMR full-depth continuation update (Step 16), fail-low prior-move bonus (Step 19), lowPly `<< stat_bonus(depth-5)` at Step 4 (all detailed in §1.3).
- `Thread::clear()` (thread.cpp:56-71): fill all four tables 0, then fill the sentinel `continuationHistory[0][0][NO_PIECE][0]` with `CounterMovePruneThreshold - 1 = -1`.
- **LowPly ageing** at the start of each `Thread::search()` (327-328): rows 2,3 copied to rows 0,1; rows 2,3 zeroed. Old Qinglan never aged lowPly.

### 1.3 `search()` — exact step order (the audit spine)

Signature: `search<NT>(pos, ss, alpha, beta, depth, cutNode)` (568). `PvNode = (NT==PV)`, `rootNode = PvNode && ss->ply == 0`, `maxNextDepth = rootNode ? depth : depth+1` (571-573). Asserts: `alpha<beta`, `PvNode || alpha==beta-1`, `0<depth<MAX_PLY`, `!(PvNode && cutNode)`.

**Pre-step / Step 1** (575-626): rule50≥3 && alpha<VALUE_DRAW && !rootNode && `has_game_cycle(ply)` → alpha=value_draw; return if ≥beta. `depth<=0` → qsearch. Then `ss->inCheck`, `priorCapture = pos.captured_piece()` (captured by the move leading here), `us`, counters zeroed, `bestValue=-INF`, `maxValue=INF`. Main-thread time check. PvNode updates selDepth.

**Step 2** (non-root only, 628-635): `Threads.stop || pos.is_draw(ply) || ply>=MAX_PLY` → `(ply>=MAX_PLY && !inCheck) ? evaluate(pos) : value_draw`.
**Step 3** (637-647): `alpha = max(mated_in(ply), alpha)` (`-VALUE_MATE+ply`); `beta = min(mate_in(ply+1), beta)` (`VALUE_MATE-ply-1`); if alpha>=beta return alpha.
Then (651-663): `(ss+1)->ply=ply+1; (ss+1)->ttPv=false; (ss+1)->excludedMove=bestMove=MOVE_NONE; (ss+2)->killers[0..1]=MOVE_NONE; if (!rootNode) (ss+2)->statScore=0; prevSq = to_sq((ss-1)->currentMove)`.

**Step 4 TT** (665-724): `excludedMove = ss->excludedMove`; `posKey = excludedMove ? pos.key() ^ make_key(excludedMove) : pos.key()`; probe; `ttValue = hit ? value_from_tt(tte->value(), ply, rule50) : VALUE_NONE`; `ttMove = rootNode ? rootMoves[pvIdx].pv[0] : (hit ? tte->move() : MOVE_NONE)`. If `!excludedMove`: `ss->ttPv = PvNode || (ttHit && tte->is_pv())`; `formerPv = ss->ttPv && !PvNode`.
- lowPly: `if (ss->ttPv && depth > 12 && ss->ply-1 < MAX_LPH && !priorCapture && is_ok((ss-1)->currentMove)) lowPlyHistory[ss->ply-1][from_to((ss-1)->currentMove)] << stat_bonus(depth-5)` (678-684).
- `ttHitAverage = ((Window-1)*ttHitAverage)/Window + Resolution*ttHit` (686-688).
- Early cutoff (690-724): `!PvNode && ttHit && tte->depth() >= depth && ttValue != VALUE_NONE && (ttValue >= beta ? BOUND_LOWER : BOUND_UPPER)`:
  - if ttMove: `ttValue >= beta`: if quiet ttMove → `update_quiet_stats(pos, ss, ttMove, stat_bonus(depth), depth)`; and if `(ss-1)->moveCount <= 2 && !priorCapture` → `update_continuation_histories(ss-1, piece_on(prevSq), prevSq, -stat_bonus(depth+1))`. Else if quiet ttMove: `penalty=-stat_bonus(depth)`; `mainHistory[us][from_to(ttMove)] << penalty`; `update_continuation_histories(ss, moved_piece(ttMove), to_sq(ttMove), penalty)`.
  - `if (pos.rule50_count() < 90) return ttValue;`

**Step 5 TB** (726-776, non-root, `TB::Cardinality`): probe when `pieces <= Cardinality && (pieces < Cardinality || depth >= ProbeDepth) && rule50==0 && !can_castle(ANY)`. `wdl` mapping: `wdl < -drawScore → VALUE_MATED_IN_MAX_PLY + ply + 1`; `wdl > drawScore → VALUE_MATE_IN_MAX_PLY - ply - 1`; else `VALUE_DRAW + 2*wdl*drawScore` (`drawScore = UseRule50 ? 1 : 0`). Bound: loss→UPPER, win→LOWER, draw→EXACT. Cutoff when EXACT or (LOWER && value>=beta) or (UPPER && value<=alpha): `tte->save(posKey, value_to_tt(value,ply), ss->ttPv, b, min(MAX_PLY-1, depth+6), MOVE_NONE, VALUE_NONE); return value;`. On a PV node without cutoff: LOWER → `bestValue=value; alpha=max(alpha,value)`; UPPER → `maxValue=value`.

**Step 6 static eval** (780-830):
- in check → `staticEval=eval=VALUE_NONE; improving=false; goto moves_loop;` (Steps 7-10 skipped, Step 11+ run).
- TT hit → `staticEval=eval=tte->eval(); if eval==VALUE_NONE eval=evaluate(pos); if eval==VALUE_DRAW eval=value_draw;` then `if (ttValue != VALUE_NONE && (bound & (ttValue > eval ? LOWER : UPPER))) eval=ttValue;` (note `ss->staticEval` stays the raw/new eval).
- miss → if `(ss-1)->currentMove != MOVE_NULL` → `staticEval=eval=evaluate(pos)`; else `staticEval=eval=-(ss-1)->staticEval + 2*Tempo`. Then `tte->save(posKey, VALUE_NONE, ss->ttPv, BOUND_NONE, DEPTH_NONE, MOVE_NONE, eval)` (eval-only store).
- Static-eval-difference history: `if (is_ok((ss-1)->currentMove) && !(ss-1)->inCheck && !priorCapture) { int bonus = clamp(-depth*4*int((ss-1)->staticEval + ss->staticEval - 2*Tempo), -1000, 1000); mainHistory[~us][from_to((ss-1)->currentMove)] << bonus; }` (817-822). `~us` is the parent's side to move.
- `improving = (ss-2)->staticEval == VALUE_NONE ? (ss->staticEval > (ss-4)->staticEval || (ss-4)->staticEval == VALUE_NONE) : (ss->staticEval > (ss-2)->staticEval)` (828-830). Sentinels at `ss-1..ss-7` are zeroed, so their `staticEval` is **0**, not VALUE_NONE.

**Step 7 futility/RFP** (832-837): `!PvNode && depth < 9 && eval - futility_margin(depth, improving) >= beta && eval < VALUE_KNOWN_WIN` → return eval.

**Step 8 NMP** (839-887):
```
!PvNode && (ss-1)->currentMove != MOVE_NULL && (ss-1)->statScore < 22661
&& eval >= beta && eval >= ss->staticEval
&& ss->staticEval >= beta - 24*depth - 34*improving + 162*ss->ttPv + 159
&& !excludedMove && pos.non_pawn_material(us)
&& (ss->ply >= nmpMinPly || us != nmpColor)
```
Then `R = (1062 + 68*depth)/256 + min(int(eval - beta)/190, 3)`; `ss->currentMove=MOVE_NULL; ss->continuationHistory = &sentinel; do_null_move; nullValue = -search<NonPV>(ss+1, -beta, -beta+1, depth-R, !cutNode); undo_null_move`.
If `nullValue >= beta`: `if (nullValue >= VALUE_TB_WIN_IN_MAX_PLY) nullValue = beta;` then `if (nmpMinPly || (abs(beta) < VALUE_KNOWN_WIN && depth < 14)) return nullValue;` else verification: `nmpMinPly = ss->ply + 3*(depth-R)/4; nmpColor=us; v = search<NonPV>(pos, ss, beta-1, beta, depth-R, false); nmpMinPly=0; if (v>=beta) return nullValue;`.

**Step 9 ProbCut** (889-962): `probCutBeta = beta + 209 - 44*improving`.
```
!PvNode && depth > 4 && abs(beta) < VALUE_TB_WIN_IN_MAX_PLY
&& !(ttHit && tte->depth() >= depth-3 && ttValue != VALUE_NONE && ttValue < probCutBeta)
```
- shortcut: `ttHit && tte->depth() >= depth-3 && ttValue != VALUE_NONE && ttValue >= probCutBeta && ttMove && pos.capture_or_promotion(ttMove)` → return `probCutBeta`.
- `MovePicker(pos, ttMove, probCutBeta - ss->staticEval, &captureHistory)` (capture stage only); loop while `probCutCount < 2 + 2*cutNode`; skip `excludedMove`, require `pos.legal`, assert capture/promotion; `captureOrPromotion=true`; `probCutCount++`; set `ss->currentMove`, `ss->continuationHistory = contHistory[inCheck][true][moved][to]`; `ss->ttPv=false` for the duration; do_move; `value = -qsearch<NonPV>(ss+1, -probCutBeta, -probCutBeta+1)`; if `value>=probCutBeta` → `value = -search<NonPV>(ss+1, -probCutBeta, -probCutBeta+1, depth-4, !cutNode)`; undo; if `value >= probCutBeta`: if `!(ttHit && tte->depth() >= depth-3 && ttValue != VALUE_NONE)` save `(posKey, value_to_tt(value), ttPv(saved), BOUND_LOWER, depth-3, move, ss->staticEval)`; `return value`. Restore `ss->ttPv`.

**Step 10 IIR** (964-968): `PvNode && depth >= 6 && !ttMove → depth -= 2` (reached only for non-check nodes; in-check jumped over 7-10).
Then `moves_loop:` build `contHist = {(ss-1),(ss-2),nullptr,(ss-4),nullptr,(ss-6)}`, `countermove = counterMoves[piece_on(prevSq)][prevSq]`, `MovePicker(pos, ttMove, depth, &mainHistory,&lowPlyHistory,&captureHistory,contHist,countermove,ss->killers,ss->ply)`. `value=bestValue; singularQuietLMR=moveCountPruning=false; ttCapture = ttMove && capture_or_promotion(ttMove);`

**Step 11 loop** (995-1025): skip `excludedMove`; root filter `count(rootMoves[pvIdx..pvLast), move)`; non-root `pos.legal(move)`; `ss->moveCount = ++moveCount` (before pruning); PvNode children pv=nullptr; `extension=0; captureOrPromotion; movedPiece; givesCheck = pos.gives_check(move)`; `likelyFailLow = PvNode && ttMove && (bound & UPPER) && ttValue < alpha + 200 + 100*depth && tte->depth() >= depth`; `newDepth = depth-1`.

**Step 12 shallow pruning** (1039-1085), guarded by `!rootNode && pos.non_pawn_material(us) && bestValue > VALUE_TB_LOSS_IN_MAX_PLY`:
- `moveCountPruning = moveCount >= futility_move_count(improving, depth)`; `lmrDepth = max(newDepth - reduction(improving, depth, moveCount), 0)`.
- if captureOrPromotion or givesCheck:
  - `if (!givesCheck && lmrDepth < 1 && captureHistory[movedPiece][to][type_of(piece_on(to))] < 0) continue;`
  - `if (!pos.see_ge(move, Value(-218)*depth)) continue;`
- else (quiet, not checking):
  - `if (lmrDepth < 4 + ((ss-1)->statScore > 0 || (ss-1)->moveCount == 1) && (*contHist[0])[movedPiece][to] < 0 && (*contHist[1])[movedPiece][to] < 0) continue;`
  - `if (lmrDepth < 7 && !ss->inCheck && ss->staticEval + 174 + 157*lmrDepth <= alpha && (*contHist[0])[..] + (*contHist[1])[..] + (*contHist[3])[..] + (*contHist[5])[..]/3 < 26237) continue;`
  - `if (!pos.see_ge(move, Value(-(30 - min(lmrDepth,18))*lmrDepth*lmrDepth))) continue;`

**Step 13 extensions** (1087-1147), an if / else-if chain:
- **Singular** iff `depth >= 7 && move == ttMove && !rootNode && !excludedMove && abs(ttValue) < VALUE_KNOWN_WIN && (tte->bound() & BOUND_LOWER) && tte->depth() >= depth-3`:
  - `singularBeta = ttValue - ((formerPv + 4)*depth)/2`; `singularDepth = (depth - 1 + 3*formerPv)/2`; `ss->excludedMove = move`; `value = search<NonPV>(pos, ss, singularBeta-1, singularBeta, singularDepth, cutNode)`; clear excludedMove.
  - `value < singularBeta` → `extension=1; singularQuietLMR = !ttCapture`.
  - else if `singularBeta >= beta` → **return singularBeta** (multi-cut).
  - else if `ttValue >= beta` → re-search with excludedMove at `(beta-1, beta, (depth+3)/2, cutNode)`; if `value >= beta` → **return beta**.
- else if `givesCheck && (pos.is_discovered_check_on_king(~us, move) || pos.see_ge(move))` → `extension=1`. (`is_discovered_check_on_king(c,m)` = `blockersForKing[c] & from_sq(m)`; i.e. the moved piece was a blocker on the enemy king's line. `see_ge(...)` threshold 0.)
- else if `PieceValue[EG][pos.captured_piece()] > PawnValueEg && pos.non_pawn_material() <= 2*RookValueMg` → `extension=1` (last-move capture was non-pawn and total remaining non-pawn material ≤ 2 rooks; note this uses the piece captured by the move leading here).
- `newDepth += extension`.

**Step 14** (1152-1160): prefetch; `ss->currentMove=move`; `ss->continuationHistory = contHistory[inCheck][captureOrPromotion][movedPiece][to]`; `pos.do_move(move, st, givesCheck)`.

**Step 15 LMR** (1162-1267):
Condition: `depth >= 3 && moveCount > 1 + 2*rootNode && ( !captureOrPromotion || moveCountPruning || ss->staticEval + PieceValue[EG][pos.captured_piece()] <= alpha || cutNode || (!PvNode && !formerPv && captureHistory[movedPiece][to][type_of(pos.captured_piece())] < 4506) || ttHitAverage < 432*Res*Win/1024 )`.
(`pos.captured_piece()` here is the piece captured by *this* move, because do_move already ran.)
Start `r = reduction(improving, depth, moveCount)`; then in order:
1. `ttHitAverage > 537*Res*Win/1024` → `r--`
2. `th.marked()` (another thread has this node) → `r++` (SMP breadcrumbs; optional)
3. `ss->ttPv && !likelyFailLow` → `r -= 2`
4. `(rootNode || !PvNode) && rootDepth > 10 && bestMoveChanges <= 2` → `r++`
5. `moveCountPruning && !formerPv` → `r++`
6. `(ss-1)->moveCount > 13` → `r--`
7. `singularQuietLMR` → `r--`
8. capture/promotion branch: `if (!givesCheck && ss->staticEval + PieceValue[EG][captured] + 210*depth <= alpha) r++`
9. quiet branch:
   - `if (ttCapture) r++`
   - `r += rootNode ? failedHighCnt*failedHighCnt*moveCount/512 : 0`
   - `if (cutNode) r += 2; else if (type_of(move)==NORMAL && !pos.see_ge(reverse_move(move))) r -= 2 + ss->ttPv - (type_of(movedPiece)==PAWN);`
   - `ss->statScore = mainHistory[us][from_to(move)] + (*contHist[0])[moved][to] + (*contHist[1])[..] + (*contHist[3])[..] - 5337`
   - `if (ss->statScore >= -89 && (ss-1)->statScore < -116) r--; else if ((ss-1)->statScore >= -112 && ss->statScore < -100) r++;`
   - if `ss->inCheck`: `r -= (mainHistory[us][from_to(move)] + (*contHist[0])[moved][to] - 4341)/16384`; else `r -= ss->statScore/14382`.
`d = clamp(newDepth - r, 1, newDepth)`; `value = -search<NonPV>(pos, ss+1, -(alpha+1), -alpha, d, true)`; `doFullDepthSearch = value > alpha && d != newDepth`; `didLMR=true`.
Else (no LMR): `doFullDepthSearch = !PvNode || moveCount > 1; didLMR=false;`
Note `rootNode` so first 3 root moves are never reduced (`moveCount > 1+2*rootNode`).

**Step 16 full-depth** (1269-1282): `if (doFullDepthSearch)`: `value = -search<NonPV>(ss+1, -(alpha+1), -alpha, newDepth, !cutNode)`; `if (didLMR && !captureOrPromotion) { bonus = value > alpha ? stat_bonus(newDepth) : -stat_bonus(newDepth); update_continuation_histories(ss, movedPiece, to, bonus); }`.

**PVS re-search** (1284-1294): `if (PvNode && (moveCount == 1 || (value > alpha && (rootNode || value < beta)))) { (ss+1)->pv=pv; (ss+1)->pv[0]=MOVE_NONE; value = -search<PV>(pos, ss+1, -beta, -alpha, min(maxNextDepth, newDepth), false); }`.
Undo move (1297). **Step 18** (1299-1367): if stop → `return VALUE_ZERO` (no TT/PV/root update). rootNode: find rm; `if (moveCount == 1 || value > alpha) { rm.score=value; rm.selDepth=selDepth; rm.pv={move}+childpv; if (moveCount>1) ++bestMoveChanges; } else rm.score = -VALUE_INFINITE;`. Then `if (value > bestValue) { bestValue=value; if (value > alpha) { bestMove=move; if (PvNode && !rootNode) update_pv(ss->pv, move, (ss+1)->pv); if (PvNode && value < beta) alpha=value; else { ss->statScore=0; break; } } }`. Moves != bestMove are pushed to `capturesSearched` (≤32) or `quietsSearched` (≤64).

**Step 19** (1378-1420): `!moveCount` → `bestValue = excludedMove ? alpha : (ss->inCheck ? mated_in(ply) : VALUE_DRAW)`; else if `bestMove` → `update_all_stats(...)`; else if `(depth >= 3 || PvNode) && !priorCapture` → `update_continuation_histories(ss-1, piece_on(prevSq), prevSq, stat_bonus(depth))`. `if (PvNode) bestValue = min(bestValue, maxValue);` Then:
`if (bestValue <= alpha) ss->ttPv = ss->ttPv || ((ss-1)->ttPv && depth > 3); else if (depth > 3) ss->ttPv = ss->ttPv && (ss+1)->ttPv;`
Save: `if (!excludedMove && !(rootNode && pvIdx)) tte->save(posKey, value_to_tt(bestValue, ply), ss->ttPv, bestValue >= beta ? LOWER : (PvNode && bestMove ? EXACT : UPPER), depth, bestMove, ss->staticEval);` Return bestValue.

### 1.4 `qsearch()` (1424-1653)

- PvNode: `oldAlpha=alpha; (ss+1)->pv=pv; ss->pv[0]=NONE`. `(ss+1)->ply=ply+1; bestMove=NONE; ss->inCheck=checkers; moveCount=0`.
- `pos.is_draw(ply) || ply>=MAX_PLY` → `(ply>=MAX_PLY && !inCheck) ? evaluate : VALUE_DRAW`.
- `ttDepth = ss->inCheck || depth >= DEPTH_QS_CHECKS ? DEPTH_QS_CHECKS(0) : DEPTH_QS_NO_CHECKS(-1)`; probe; `ttMove = hit ? tte->move() : NONE`; `pvHit = hit && tte->is_pv()`.
- non-PV cutoff: `ttHit && tte->depth() >= ttDepth && ttValue != VALUE_NONE && (ttValue >= beta ? LOWER : UPPER)` → return ttValue.
- in check: `staticEval=VALUE_NONE; bestValue=futilityBase=-VALUE_INFINITE`.
- else: TT hit → `staticEval=bestValue=tte->eval(); if ==VALUE_NONE → evaluate;` refine with ttValue using bound (as Step 6); miss → `nextMove != MOVE_NULL ? evaluate : -(ss-1)->staticEval + 2*Tempo`. If `bestValue >= beta`: `if (!ttHit) tte->save(posKey, value_to_tt(bestValue,ply), false, BOUND_LOWER, DEPTH_NONE, MOVE_NONE, ss->staticEval); return bestValue;`. `if (PvNode && bestValue > alpha) alpha=bestValue; futilityBase = bestValue + 155`.
- MovePicker qsearch: `(ttMove, depth, &mainHistory, &captureHistory, contHist, to_sq((ss-1)->currentMove))`; returns `QSEARCH_TT` (ttMove only if `pos.checkers() || depth > DEPTH_QS_RECAPTURES || to_sq(ttm)==recaptureSquare` and pseudo-legal), then `QCAPTURE` (all captures + Q promo + checking N promo; if `depth > DEPTH_QS_RECAPTURES` or `to==recaptureSquare`), then only if `depth == DEPTH_QS_CHECKS` → `QCHECK` (quiet checks). In check: all evasions (`EVASION`).
- loop: `givesCheck`, `captureOrPromotion`, `moveCount++`. Futility: `bestValue > VALUE_TB_LOSS_IN_MAX_PLY && !givesCheck && futilityBase > -VALUE_KNOWN_WIN && !pos.advanced_pawn_push(move)` → `if (moveCount > 2) continue; futilityValue = futilityBase + PieceValue[EG][piece_on(to)]; if (futilityValue <= alpha) { bestValue=max(bestValue,futilityValue); continue; } if (futilityBase <= alpha && !pos.see_ge(move, VALUE_ZERO+1)) { bestValue=max(bestValue,futilityBase); continue; }`. Then `if (bestValue > VALUE_TB_LOSS_IN_MAX_PLY && !pos.see_ge(move)) continue;`. Legality filter (moveCount-- on illegal). Set `ss->currentMove`, `ss->continuationHistory`. Countermove pruning: `!captureOrPromotion && bestValue > VALUE_TB_LOSS_IN_MAX_PLY && (*contHist[0])[moved][to] < 0 && (*contHist[1])[..] < 0 → continue`. Make; `value = -qsearch<NT>(ss+1, -beta, -alpha, depth-1)`; undo; update best/alpha/PV (`update_pv` if PvNode, even fail-high); break on fail-high.
- If in check and `bestValue == -VALUE_INFINITE` → return `mated_in(ply)` (no TT save).
- Save: `(posKey, value_to_tt(bestValue, ply), pvHit, bestValue >= beta ? LOWER : (PvNode && bestValue > oldAlpha ? EXACT : UPPER), ttDepth, bestMove, ss->staticEval)`; return.

Note `advanced_pawn_push(m) = type_of(moved_piece(m)) == PAWN && relative_rank(sideToMove, to) > RANK_5` (position.h:312-315); RANK_5 is 4, so **relative rank 5,6,7** (i.e. 6th/7th/8th ranks; this includes all promotions and en passant to the 6th rank). `see_ge(m, threshold)` for non-NORMAL moves returns `VALUE_ZERO >= threshold` (1064-1066), so EP and all promotions are "SEE ≥ 0" for threshold 0 and "SEE ≥ v" false for positive thresholds.

### 1.5 TT value conversion

`value_to_tt(v, ply) = v >= VALUE_TB_WIN_IN_MAX_PLY ? v + ply : (v <= VALUE_TB_LOSS_IN_MAX_PLY ? v - ply : v)` (1660-1666).
`value_from_tt(v, ply, r50c)` (1675-1697): `v==VALUE_NONE → VALUE_NONE`; `v >= VALUE_TB_WIN_IN_MAX_PLY`: if `v >= VALUE_MATE_IN_MAX_PLY && VALUE_MATE - v > 99 - r50c` → `VALUE_MATE_IN_MAX_PLY - 1`, else `v - ply`; `v <= VALUE_TB_LOSS_IN_MAX_PLY`: if `v <= VALUE_MATED_IN_MAX_PLY && VALUE_MATE + v > 99 - r50c` → `VALUE_MATED_IN_MAX_PLY + 1`, else `v + ply`; else `v`.
SF13 TT save (tt.cpp:34-54): preserve move when `m || key differs`; overwrite when `b==BOUND_EXACT || key differs || d - DEPTH_OFFSET > depth8 - 4` (equivalent to keeping only when oldDepth ≥ d+4); `depth8 = d - DEPTH_OFFSET`, gen|pv|bound packed; value16/eval16 int16. `probe` (tt.cpp:118-144) refreshes generation on hit and picks victim by `depth8 - 8*age`.

---

## 2. cp scaling table

Rule: **only expressions that are in SF13 eval units get × 100/208.** Depth, ply, move counts, history values/ranges/thresholds, `stat_bonus`, `Reductions`, `ttHitAverage`, `failedHighCnt`, `bestMoveChanges`, `MAX_LPH`, `MAX_PLY` stay exactly as SF13. Prefer computing scaling on the *sum* (e.g. `scale(218*depth)`, `scale(24*depth + 34*improving + 159)`) with one integer truncation; table below lists exact values and a round-to-nearest integer for constants used alone.

### 2.1 Eval-unit constants in search.cpp / movepick.cpp

| SF13 value | Expr / use (SF13 ref) | Exact cp | Suggested cp |
|---|---|---|---|
| 234 | `futility_margin = 234*(d-improving)` (65-68) | 112.5 per unit | `225*(d-improving)/2` exact, or 112/113 |
| 209 | ProbCut `beta+209-44*improving` (889) | 100.48 | 100 |
| 44 | ProbCut improving term (889) | 21.15 | 21 |
| 24 | NMP `-24*depth` (845) | 11.54 /depth | scale(24*depth) |
| 34 | NMP `-34*improving` (845) | 16.35 | 16 |
| 159 | NMP `+159` (845) | 76.44 | 76 |
| 162 | NMP `+162*ttPv` (845) | 77.88 | 78 |
| 190 | NMP `min((eval-beta)/190, 3)` (853) | 91.35 | 91 |
| 218 | capture SEE prune `see_ge(m, -218*depth)` (1060) | 104.81 /depth | scale(218*depth) |
| 174 | parent futility `staticEval + 174 + 157*lmrDepth` (1074) | 83.65 | 84 |
| 157 | parent futility per lmrDepth (1074) | 75.48 | 75 |
| 30 | quiet SEE prune `-(30 - min(lmrDepth,18))*lmrDepth²` (1082) | 14.42 (multiplies polynomial) | scale of whole product |
| 4 (in `(formerPv+4)*depth/2`) | singularBeta margin (1103) | 2*depth or 2.5*depth SF-u → 0.96 or 1.20 cp/depth | scale((formerPv+4)*depth/2) |
| 210 | LMR capture `+210*depth` (1208) | 100.96 /depth | scale(210*depth) |
| 155 | qsearch `futilityBase + 155` (1527) | 74.52 | 74 or 75 |
| 17 | aspiration `delta = 17` (407) | 8.17 | 8 (or keep 17 as a tuning choice) |
| 5 | aspiration `delta += delta/4 + 5` (468) | 2.40 | 2 |
| 200 | `likelyFailLow` `alpha + 200 + 100*depth` (1033) | 96.15 | 96 |
| 100 | `likelyFailLow` per depth (1033) | 48.08 | 48 |
| 126 (`PawnValueMg`) | `update_all_stats`: `bestValue > beta + PawnValueMg` (1723) | 60.58 | 60 or 61 |
| 208 (`PawnValueEg`) | last-capture `> PawnValueEg`; last-capture material threshold; unit itself | 100 | 100 |
| 28 (`Tempo`) | `2*Tempo` in NMP/null eval fallback (811, 1511) | 13.46, so `2*Tempo`=26.92 | Tempo=13 or 14; `2*Tempo`=27 |
| 10000 (`VALUE_KNOWN_WIN`) | Step 7, 8, 9 (`abs(beta)`), 13 (`abs(ttValue)`), qsearch | 4807.69 | **4808** (4800 is fine) |
| 2552 (`2*RookValueMg`) | last-capture `non_pawn_material() <= 2*RookValueMg` (1143) | 1226.92 | compare raw Mg sum ≤ 2552 (see §2.3) |
| 113, 147 | dynamic contempt `(113 - ct/2)*prev/(abs(prev)+147)` (412) | 54.33, 70.67 | not needed if contempt omitted |

Notes:
- `VALUE_KNOWN_WIN` only needs to lie safely between "largest plausible eval" and the TB/mate ranges. Qinglan's SF NNUE eval is clamped to about ±15148 cp (`nnue_sf.cpp:415-418` converts ±31508 SF-u to cp), so 4808 cp is the faithful value. Keeping 10000 cp would make RFP/qsearch/NMP/SE guards less conservative (allow returning ~100-pawn evals unproven).
- `futility_move_count`, `reduction`, `Reductions`, `stat_bonus`, `TtHitAverage*`, `CounterMovePruneThreshold`, all history thresholds (0, 4506, 26237, 22661, 5337, −89/−116/−112/−100, 4341, 16384, 14382, and movepick's `-3000*depth` and `1<<28`), `MAX_LPH`, `MAX_PLY`, all `depth`/`ply`/`moveCount`/`failedHighCnt`/`rootDepth`/`bestMoveChanges` terms, and `-69*value/1024` (dimensionless) are **not** eval units.

### 2.2 Piece/material values (SF13 types.h:187-192, 210-215)

| Piece | Mg SF-u | Mg cp | Eg SF-u | Eg cp |
|---|---|---|---|---|
| Pawn | 126 | 60.58 | 208 | 100.00 |
| Knight | 781 | 375.48 | 854 | 410.58 |
| Bishop | 825 | 396.63 | 915 | 439.90 |
| Rook | 1276 | 613.46 | 1380 | 663.46 |
| Queen | 2538 | 1220.19 | 2682 | 1289.42 |

Where each table is used in SF13 search/movepick (and how to port):
- `PieceValue[EG][x]` in **qsearch futility** (`futilityBase + victim`, 1565) and **LMR** (`staticEval + victim <= alpha`, 1168; `+ victim + 210*depth <= alpha`, 1208): victim is `pos.captured_piece()` (LMR, after make) or `piece_on(to)` (qsearch). Use **EG cp**: `{P:100, N:411, B:440, R:663, Q:1289, K:0, NO_PIECE_TYPE:0}`. **Do not use Qinglan `PieceValueSEE` (100/320/330/500/900) here**: it underestimates N/B/R/Q relative to the NNUE cp scale (e.g. queen 900 vs 1289) and changes delta-pruning/LMR thresholds materially.
- Last-capture extension (1142): `PieceValue[EG][captured] > PawnValueEg` is simply "the previous move captured a non-pawn"; any table with non-pawn > 100 gives the same boolean.
- Last-capture non-pawn-material test (1143): SF13 `non_pawn_material()` is the sum over both colours of Mg values (`position.cpp:368`): `781*N + 825*B + 1276*R + 2538*Q <= 2*1276 = 2552`. Compare in raw SF-u to avoid rounding. (Qinglan has no cached non-pawn material; compute from `byType` once per node/move as needed, or cache it. Using Qinglan SEE values with threshold `2*500=1000` happens to give the same truth value for every multiset of N/B/R/Q because the 1/3.2/3.3/5/9 table puts alone-Q and 2R at the boundary just as SF13's Mg table does — but that is a coincidence; raw Mg is safer and self-documenting.)
- `PawnValueMg` in `update_all_stats` bonus2: 126 SF-u → **60.58 cp** → use 60 or 61 (WIP uses `evalUnits(126)` = 60).
- `PieceValue[MG][victim]*6` in `MovePicker::score<CAPTURES>` (movepick.cpp:103): in cp the victim term is `6 * Mg_cp`: P 363.5, N 2252.9, B 2379.8, R 3680.8, Q 7321.2. Capture history (±10692) is in history units and unscaled. The soft SEE split threshold is `-69 * cur->value / 1024`; if `cur->value` is computed from ql SEE values + history, the threshold in cp is `-69*value/1024`, which for a pawn victim is −40 cp instead of SF13's −24.5 cp and for a queen victim −607 cp instead of −891 cp. That changes good/bad capture classification. Either compute the ordering value in SF-u (`6*Mg_SF + capHist`, as SF13) and convert the threshold to cp (`-69*value*100/(1024*208)`), or accept the approximation. (Qinglan WIP uses `PieceValueSEE` and does not convert.)

### 2.3 Score bounds and sentinels: SF13 → Qinglan

SF13 `MAX_PLY=246`, Qinglan `MAX_PLY=128` (types.h:13). Therefore **the names do not line up**:

| Meaning | SF13 | Qinglan (types.h:113-122) |
|---|---|---|
| `VALUE_MATE` / `VALUE_INFINITE` / `VALUE_NONE` | 32000 / 32001 / 32002 | 32000 / **32500** / 32002 |
| `VALUE_MATE_IN_MAX_PLY` = MATE − MAX_PLY | **31754** | **`VALUE_MATE_BOUND` = 31872** |
| `VALUE_TB_WIN_IN_MAX_PLY` = MATE − 2·MAX_PLY | **31508** | **`VALUE_MATE_IN_MAX_PLY` = 31744** (ql's name is SF's TB name) |
| `VALUE_TB_LOSS_IN_MAX_PLY` | −31508 | −31744 |
| `MATE - 2*MAX_PLY` for mate detection in `printInfo`/mate-stop | n/a | ql currently uses 31744 for both; use 31872 for mates |

- Qinglan `scoreToTT/scoreFromTT` (tt.h:51-60) adjust only `|v| >= 31744`; mate scores produced by `mated_in(ply) = -32000+ply` / `mate_in` are at `|v| >= 31873` for any reachable node (`MAX_PLY=128`), so they are adjusted correctly. The `r50c` mate correction from SF13 (1660-1697) is optional but should use threshold `VALUE_MATE_BOUND` (31872) and return `VALUE_MATE_BOUND - 1` / `-(VALUE_MATE_BOUND - 1)`.
- With `MAX_PLY=128`, SF13's "near-mate/TB" ranges are: **mate** `|v| ∈ [31873, 32000]`; unused gap 31871-31872; **TB (if encoded SF13-style)** `[31744, 31870]`; normal eval well below. `VALUE_MATE_BOUND` (31872) is the correct mate threshold; `VALUE_MATE - 2*MAX_PLY` (31744) is the TB threshold.
- `VALUE_KNOWN_WIN` = 10000 SF-u → **4808 cp** (equal to `VALUE_KNOWN_WIN*100/208`); WIP's 4800 is within 2 cp.

**Recommended TB scheme (minimal-risk, matches Qinglan's existing TT):** keep `syzygyProbeWdl` returning raw `±VALUE_TB_WIN` (±30000) / 0, keep `scoreToTT` untouched (it only touches mate scores), implement local helpers:
```
constexpr int MATE_BOUND = VALUE_MATE_BOUND;              // 31872 (SF13 VALUE_MATE_IN_MAX_PLY)
constexpr int TB_BOUND   = VALUE_TB_WIN - MAX_PLY;        // 29872, or any T with max_eval < T <= 30000
valueToTT(v, ply)   = v >= MATE_BOUND ? v + ply : v <= -MATE_BOUND ? v - ply : v;
valueFromTT(v, ply, r50) : VALUE_NONE passes through; mate correction with MATE_BOUND; else v unchanged;
```
Then **every SF13 guard that used `VALUE_TB_WIN_IN_MAX_PLY`/`VALUE_TB_LOSS_IN_MAX_PLY` must use the raw-TB boundary** (`±TB_BOUND`, e.g. 29872): qsearch/search `bestValue > VALUE_TB_LOSS_IN_MAX_PLY`, NMP `if (nullValue >= VALUE_TB_WIN_IN_MAX_PLY) nullValue = beta`, ProbCut `abs(beta) < VALUE_TB_WIN_IN_MAX_PLY`. Using SF13's literal 31508/31744 with raw ±30000 would make NMP fail to clamp TB wins and ProbCut/SEE guards treat TB scores as normal (e.g. `abs(beta) < 31744` is true for beta=30000). With boundary 29872 all raw TB values are outside: `30000 >= 29872` (clamped/excluded), `-30000 > -29872` false (pruning disabled after a TB loss). A normal eval cannot reach 29872 cp.
If instead you encode TB wins SF13-style (`VALUE_MATE_BOUND - ply - 1`, loss `-VALUE_MATE_BOUND + ply + 1`, range [31744,31870]) and store them in TT, use `31744` as the TB threshold and keep `scoreToTT`'s 31744 threshold; but then root TB scores print as huge cp (or need `tbScore`/RootInTB display) and every TB guard must use 31744. Keep one scheme consistently.

`VALUE_NONE`: SF13 stores eval-only entries as `value=VALUE_NONE, bound=BOUND_NONE, depth=DEPTH_NONE`. Qinglan `scoreToTT/scoreFromTT` would corrupt VALUE_NONE (`32002 + ply` or `- ply`), so if you port those eval-only saves either (a) route probe/store through local `valueToTT/valueFromTT` that pass `VALUE_NONE` through (then `scoreFromTT` is not used), or (b) skip eval-only saves (loses eval caching), or (c) add `if (score == VALUE_NONE) return score;` to `tt.h` helpers. Do not call `scoreToTT(VALUE_NONE, ply)`.

### 2.4 Mixed-unit expressions to be careful with

1. **Static-eval-difference history bonus** (search.cpp:820): `bonus = clamp(-depth*4*int((ss-1)->staticEval + ss->staticEval - 2*Tempo), -1000, 1000)`. The eval difference is SF-u; the clamp ±1000 is **history units**. Converting the difference to cp and multiplying by `depth*4` gives roughly half the SF13 bonus and saturates the clamp less often. Convert the cp difference back to SF-u (×208/100 ≈ 2.08) before multiplying, e.g. `diffSf = toSfUnits(prevStatic) + toSfUnits(curStatic) - 2*28`, or use `factor ≈ 8` instead of 4. The correct values are: use the **raw** static eval (`ss->staticEval`), not the TT-refined `eval`, and do not run when `(ss-1)->inCheck` or `priorCapture`.
2. **Capture ordering** `6*PieceValue[MG][victim] + captureHistory` and threshold `-69*value/1024` (§2.2).
3. **`see_ge(move, v)` with non-normal moves** (§4.1): threshold in SF-u vs SEE in ql `PieceValueSEE` cp. Convert `v` to cp, and treat EP/promotions per SF13's `0 >= v` shortcut rather than calling Qinglan `see()`.
4. **`see_ge(VALUE_ZERO + 1)`** (qsearch futility, 1573): 1 SF-u ≈ 0.48 cp → effectively "SEE > 0". In cp use `see(m) > 0` for NORMAL moves; for non-normal SF13 returns `0 >= 1` = false (they are excluded from that branch by advanced_pawn_push anyway).
5. **`update_all_stats` bonus2** uses `PawnValueMg` (SF-u) → 60.58 cp.
6. **`Tempo`**: Qinglan's NNUE `evaluate()` already adds SF13's Tempo (28 SF-u → 13.46 cp) and converts to cp (`nnue_sf.cpp:398-419`); classical eval adds +12 cp (`evaluate.cpp:426`). So the search-level `Tempo` for the null-move eval fallback should be ~13 cp (`2*Tempo` = 27 cp) for consistency; using 28 cp would double-count. (WIP still has `SF_TEMPO=28` only for `toSfUnits` diff reconstruction, which is correct; the null eval fallback is missing entirely — see Appendix.)
7. **`-69 * cur->value / 1024`** itself is dimensionless, but `cur->value` mixes piece values (SF-u) and history units; see §2.2.
8. **`statScore = main + cont0 + cont1 + cont3 - 5337`** and all its thresholds are history units; never scale. `Reductions[]`, `futility_move_count`, `stat_bonus` similarly.

---

## 3. Root / iterative deepening / MultiPV semantics (SF13)

### 3.1 `Thread::search()` ID loop (search.cpp:292-561)

- `Stack stack[MAX_PLY+10], *ss = stack+7`; `std::memset(ss-7, 0, 10*sizeof(Stack))`; `(ss-i)->continuationHistory = &continuationHistory[0][0][NO_PIECE][0]` for i=1..7; `ss->pv = pv`. 7 preceding slots exist because `update_continuation_histories(ss-1,...)` reaches `ss-7`; `ss+2` is used for killers/statScore/pv.
- `ttHitAverage = Window*Resolution/2`; lowPly ageing (rows 2,3→0,1; zero 2,3).
- `multiPV = min(Options["MultiPV"], rootMoves.size())`; skill can raise it to ≥4 (not relevant). `ct` / contempt only if implementing contempt.
- per iteration: `if (mainThread) totBestMoveChanges /= 2;` `for (rm) rm.previousScore = rm.score;` `pvFirst = pvLast = 0`; `if (!increaseDepth) searchAgainCounter++;`.
- MultiPV loop `for (pvIdx=0; pvIdx<multiPV && !stop; ++pvIdx)`:
  - `if (pvIdx == pvLast) { pvFirst = pvLast; for (pvLast++; pvLast < rootMoves.size(); pvLast++) if (rootMoves[pvLast].tbRank != rootMoves[pvFirst].tbRank) break; }` — TB-rank groups; Qinglan has no `tbRank` (its root TB handling reduces to one move), so `pvLast = rootMoves.size()` is the faithful simplification.
  - `selDepth = 0`;
  - if `rootDepth >= 4`: `prev = rootMoves[pvIdx].previousScore; delta = 17; alpha = max(prev-delta,-INF); beta = min(prev+delta, INF)`; dynamic contempt update (optional).
  - `failedHighCnt = 0`; inner `while (true)`: `adjustedDepth = max(1, rootDepth - failedHighCnt - searchAgainCounter)`; `bestValue = search<PV>(rootPos, ss, alpha, beta, adjustedDepth, false)`; `stable_sort(rootMoves.begin()+pvIdx, rootMoves.begin()+pvLast)`; `if (Threads.stop) break;`; fail-low: `beta=(alpha+beta)/2; alpha=max(bestValue-delta,-INF); failedHighCnt=0;`; fail-high: `beta=min(bestValue+delta,INF); ++failedHighCnt;`; else break; `delta += delta/4 + 5`.
  - after window: `stable_sort(rootMoves.begin()+pvFirst, rootMoves.begin()+pvIdx+1)`; print `UCI::pv(rootPos, rootDepth, alpha, beta)` if main && (stop || last line || elapsed>3000ms).
- after MultiPV loop: `if (!stop) completedDepth = rootDepth;` track lastBestMove/depth; `Limits.mate` stop check (`bestValue >= VALUE_MATE_IN_MAX_PLY && VALUE_MATE - bestValue <= 2*Limits.mate`); skill; time management (fallingEval, timeReduction, increaseDepth, `totalTime`; single-move cap 500ms; may set stop / stopOnPonderhit); `iterValue[iterIdx]=bestValue; iterIdx=(iterIdx+1)&3`.

### 3.2 `search<PV>` at the root (search.cpp:628-647, 672-673, 1006-1008, 1308-1335, 1345-1356, 1385-1416)

- Root is `ss->ply == 0`; Steps 2-3 (stop/draw/mate-distance pruning) are skipped; Step 4 `ttMove = rootMoves[pvIdx].pv[0]` (never from TT; rootMoves[pvIdx].pv must be non-empty — SF13's `RootMove` ctor does `pv(1, m)`).
- Root move loop is **MovePicker order** (ttMove first, then good captures/refutations/quiets/bad captures) filtered by `std::count(rootMoves.begin()+pvIdx, rootMoves.begin()+pvLast, move)`; only root moves in `[pvIdx,pvLast)` are searched. `moveCount` is incremented for every picker move before filtering? No: filter/continue happens before `ss->moveCount = ++moveCount` (1006-1014), so `moveCount` counts searched root moves only (plus excluded? no).
- TT save skipped for `rootNode && pvIdx != 0` (1412).
- Root move score/PV update (1308-1335): `if (moveCount == 1 || value > alpha) { rm.score=value; rm.selDepth=selDepth; rm.pv={move}+child pv; if (moveCount>1) ++bestMoveChanges; } else rm.score = -VALUE_INFINITE;` — the first move searched always gets its score (even fail-low); other moves get a real score only when they beat alpha; everything else becomes −INF. This is what makes the stable sort meaningful.
- `bestValue`/`alpha`: at root the PV re-search condition is `moveCount == 1 || (value > alpha && (rootNode || value < beta))`, and PV re-search depth is `min(maxNextDepth, newDepth)` with `maxNextDepth = rootNode ? depth : depth+1` (root PV child is allowed to search up to root `depth`). If `value >= beta` at root the move loop breaks after setting rm.score (fail-soft return of the high value).
- `rm.pv` is taken from `(ss+1)->pv`, which is filled only by PV searches; non-PV fail-low moves keep their old `rm.pv` (or the initial `{move}`); `RootMove::extract_ponder_from_tt` is the fallback.
- `RootMove::operator<` (search.h:65-68): descending `score`, tie-break descending `previousScore`. `stable_sort` is used because all non-PV moves are −INF; the tie-break keeps previous order, and the PV move/new best is pushed to the front. `RootMoves` is sorted at the start of each PV line; root move order is otherwise picker-driven.
- On stop inside a move, `search` returns `VALUE_ZERO` before any rm/TT/PV update; the caller sorts anyway, then breaks; `completedDepth` is not advanced.

### 3.3 What a faithful simplified port must preserve / traps if keeping a Qinglan-style root/tick framework

Must preserve:
1. `rootMoves[pvIdx].pv[0]` is the forced root TT move and is searched first; initialize every `RootMove.pv = {move}`.
2. Root score invariant: first move gets score unconditionally; other moves only when `value > alpha`, else −INF; never record a stopped/in-progress move's 0 as a score.
3. Root PV re-search is gated by `moveCount==1 || (value>alpha && (rootNode || value<beta))`; PV child depth is `min(rootNode?depth:depth+1, newDepth)`.
4. Stable sorts with the exact ranges `[pvIdx,pvLast)` (after each aspiration search) and `[pvFirst,pvIdx+1)` (after each line). With no TB ranking use `pvFirst=0, pvLast=rootMoves.size()`. Do not sort `[0,pvIdx+1)` after a failed search before checking stop; SF13 sorts `[pvIdx,pvLast)` first and breaks on stop.
5. Aspiration: `rootDepth>=4`, `delta=17` SF-u (≈8 cp), fail-low/high update formulas, `delta += delta/4+5`, `failedHighCnt` reset on fail-low and used in the root LMR penalty. Root alpha/beta start at ±INF for depth <4 and for each pvIdx line reset only when rootDepth≥4.
6. MultiPV: full root search per line with window around `rootMoves[pvIdx].previousScore`; only lines 0..pvIdx are excluded from later line searches (range [pvIdx,pvLast)); previously found lines keep their scores. A simpler "one external root move per line, full window, depth-1" (old Qinglan `runMultiPVIteration`) is sound for scores but is **not** SF13 MultiPV: no aspiration, no root LMR/fail-high counters, no root extensions/`maxNextDepth`, root TT save semantics differ, and root move ordering is by score instead of picker. If you rewrite `search()` SF13-style, route MultiPV through the single root loop instead of keeping the old separate path (otherwise `rootNode` logic is dead for MultiPV and you maintain two semantics).
7. Stop: `search` stops only at node entry (Step 2) and after unmake (Step 18); qsearch has no stop check in SF13, but Qinglan's tick-at-every-node is safer; if you keep tick in qsearch, treat a 0 return as abort and do not store/update. Root loop must check `stopped()` before using `s` for window logic (WIP does).
8. Time: SF13 does per-node `check_time` only on main thread, and ID-level time management with `searchAgainCounter`/`increaseDepth`. Qinglan's soft/hard-time + `tick()` model can replace it; just keep `rootDepth`, `failedHighCnt`, `bestMoveChanges`, `ttHitAverage`, `nmpMinPly/nmpColor` per worker and reset `failedHighCnt` per PV line.
9. `rootMoves` must be all legal root moves (plus `searchmoves` filter); root `MovePicker` needs the full legal list; `rootNode` skips draw/mate-distance pruning but still runs Step 11-19, including Step 12 pruning guard `!rootNode` (so no shallow pruning at root), SE `!rootNode` (no SE at root), LMR first-3-move exemption, and root check/last-capture extensions.
10. TB root: Qinglan's `syzygyRootMove` reduces `rootMoves` to one move (and MultiPV lines to one). SF13 instead ranks moves by `tbRank` and groups `pvLast` by rank; if you keep Qinglan's reduction, MultiPV>1 in TB positions is intentionally lost. Do not mix both.

---

## 4. Qinglan-specific pitfalls

### 4.1 `Position::see(m)` vs SF13 `see_ge(m, threshold)` (position.cpp:540-584)

- `see(m)` is a full SEE value, **not** a threshold test. `if (m.isCastle()) return 0;`. For EP it uses `PieceValueSEE[PAWN]` as first gain and removes the captured pawn from occupancy; for promotions it adds `PieceValueSEE[promo] - PieceValueSEE[PAWN]` to C[0] and uses the promoted piece as the new on-target value. It handles quiet moves (C[0]=0) and quiet promotions.
- It does **not** check or assume legality; it uses `board[from]` (if empty, `typeOf(NO_PIECE=12)` is PAWN → nonsense, though no crash). Only call it on legal generated moves (or validated TT moves).
- It ignores pins for attackers (unlike SF13 `see_ge`, which removes pinned non-king attackers, 1093-1096), uses `PieceValueSEE={100,320,330,500,900,20000}` rather than SF13's Mg values for swaps, and recomputes slider attacks from full occupancy each loop (correct x-rays, no blocker bug). Consequence: an exchange involving pinned attackers can differ from SF13; piece-value ratios differ (SF13 Mg: N 6.2, B 6.5, R 10.1, Q 20.1 pawn-units; ql: 3.2/3.3/5.0/9.0). Treat ql SEE as a good approximation, not bit-identical.
- **SF13 `see_ge` shortcut for non-NORMAL moves** (1064-1066): `return VALUE_ZERO >= threshold;` — i.e. for EP, all promotions, castling: `see_ge(m, 0)`/`see_ge(m, negative)` = **true**, `see_ge(m, positive)` = **false**. Correct translation helper:
  ```
  bool seeGe(const Position& p, Move m, int thresholdCp) {
      if (m.isPromotion() || m.isEnPassant() || m.isCastle())
          return 0 >= thresholdCp;
      return p.see(m) >= thresholdCp;
  }
  ```
  Consequences if you call `see(m) >= v` directly:
  - qsearch negative-SEE prune `!see_ge(move)` (threshold 0) → SF13 **never prunes** EP/promotions; ql `see(Q-promo)` is often −100 (promoted piece captured) and `see(Q-promo)` would be pruned. In SF13 qsearch's QCAPTURE stage searches queen promotions (and checking knight promotions) regardless; quiet underpromotions are not in QCAPTURE. (SF13 CAPTURES = captures + Q promo + checking N promo; QUIETS/underpromotions live in the main search — movegen.cpp:27-44, 259-261.)
  - check extension `see_ge(move)` (threshold 0): a checking promotion/EP is always extended in SF13 even if its SEE is negative; `see(m) >= 0` is not equivalent.
  - Step 12 capture SEE prune `-218*depth`: non-normal moves always pass in SF13. In practice ql promotion SEE is ≥ −100 and the depth-1 threshold is ≈ −104, so Step 12 rarely differs; still use the helper.
  - qsearch futility `see_ge(move, VALUE_ZERO+1)`: non-normal moves return false; they are excluded by `!advanced_pawn_push` anyway (once that test is right).
- `see_ge(reverse_move(m))` in the LMR "escape a capture" term: **Qinglan's `see()` cannot be called on the reverse move**, because `see()` assumes the moving side is `sideToMove`. After `makeMove(m)`, the moved piece belongs to `~sideToMove`; `see(Move(m.to(), m.from()))` computes attackers by the wrong colour and gives garbage. Either implement a dedicated SEE-for-opponent-capturing-the-moved-piece-on-origin helper, or approximate the origin-square safety test (e.g. check if the opponent attacks `from`), or omit the term (~2 Elo). Do not naively use `see(reverse)`.
- `see()` for EP/promotions is *more* informative than SF13's zero; don't use it where SF13's shortcut applies.

### 4.2 `generateMoves(list, tacticalOnly)` (position.cpp:218-367)

- Returns **legal** moves only: king safety, pins, check evasions (`allowed`), double check, castling attacks, and a full make/legal test for EP. So unlike SF13's pseudo-legal generators, a picker built on it needs no `pos.legal(move)` filter afterwards.
- `tacticalOnly=true`: king only captures; **no castling**; pawn captures + **all promotions (including quiet promotions and quiet underpromotions)**; **no quiet pawn pushes**; EP; knights/bishops/rooks/queens only onto enemy pieces. It does **not** generate quiet checks. `tacticalOnly=false`: all legal moves, including castling and quiet promotions.
- Differences vs SF13 generator split (important for picker staging): SF13 `CAPTURES` = captures + EP + queen promotion + checking-knight promotion (not other underpromotions, not quiet R/B/N promos); `QUIETS` = non-captures + underpromotions **including capture underpromotions** (all R/B/non-checking-N promos); `QUIET_CHECKS` = quiet checks incl. R/B/N quiet promo checks (no plain Q promo check because Q promos are in CAPTURES), excluding castling. So:
  - If adapting SF13's Main-stage picker: easiest is to generate all legal moves once and partition by "quiet" vs "tactical" yourself; all promotions are "good" (SF13's see_ge shortcut), captures judged by soft SEE. Underpromotions being in the capture stage is a harmless ordering difference.
  - Qsearch: `tacticalOnly=true` is a superset of SF13's QCAPTURE (it adds quiet R/B/N underpromotions and capture underpromotions, and lacks quiet checks). If you want SF13's qsearch, either filter promotions to Q/checking-N + captures, or accept extra underpromotion nodes; quiet checks are not available from `generateMoves` (you would need a check mask or generate-all + post-make check filter).
- **TT move validation**: `MovePicker` typically gets `ttMove` from `completeTTMove` (old search.cpp:379-396), which only checks piece type/promo/own-piece and reconstructs EP/double/capture flags; it does **not** verify that the move is pseudo-legal/legal in the current position. SF13 validates `pos.pseudo_legal(ttm)` in the MovePicker ctor and still filters `pos.legal(move)` in the loops. In Qinglan, validate the TT move by membership in the generated legal list (compare from/to/promo; return the canonical generated `Move` with its flags). Do not call `see`, `givesCheck` helpers or `makeMove` on an unvalidated TT move.
- `Move::isQuiet()` = `!isCapture() && !isPromotion()` (types.h:89). Castle is quiet (matches SF13 `capture_or_promotion` false); EP is a capture; quiet promotions are **not** quiet (matches `capture_or_promotion` true). Use `captureOrPromotion(m) = !m.isQuiet()`.
- `searchmoves` filter compares raw `Move` equality in `initRootMoves`; `parseMoveString` should produce flags matching generateMoves; compare from/to/promo if in doubt.
- **`typeOf(NO_PIECE)` trap**: `typeOf(Piece p) = int(p)%6` and `NO_PIECE=12` → `typeOf(NO_PIECE) == PAWN (0)`; `colorOf(NO_PIECE)` is 2 (invalid). For capture-history third index, use `capturedType = (board[to]==NO_PIECE) ? NO_PIECE_TYPE : typeOf(board[to])` (EP → NO_PIECE_TYPE, because SF13 uses `type_of(piece_on(to))` in Step 12 and `update_all_stats`). For `pos.captured_piece()` semantics (LMR/qsearch/last-capture) use `history.back().captured`: EP → PAWN, quiet → NO_PIECE, capture → actual piece. These two notions differ for EP! (SF13: `type_of(piece_on(to))` vs `type_of(captured_piece())`.)
- Qinglan's `Position::see` uses `PieceValueSEE`; keep it as the SEE/ordering table, but create a separate converted-EG table for eval-unit comparisons (§2.2).

### 4.3 `givesCheck`

- `pos.makeMove(m); pos.inCheck()` is exactly `gives_check(m)` semantics for a legal move (checkers recomputed for the new side to move; handles direct, discovered, EP discovered, promotion, and castling rook discovered checks). It is correct but only available *after* making the move.
- SF13 needs `givesCheck` **before** making for: Step 12 capture-history pruning (`!givesCheck`), Step 12 SEE pruning branch selection, LMR capture adjustment (`!givesCheck`), check extension, and qsearch's futility/SEE conditions. With make-first you must either move those tests after `makeMove` (and unmake when pruning) or implement a pre-move test. A correct pre-move test needs: direct checks by the moved piece (including promotion type/castling rook) **plus** discovered checks (moving piece was a blocker between a friendly slider and the enemy king, including the EP double-removal case). Qinglan's `givesDirectCheck` (position.cpp:586-609) is direct-only and returns false for castle; `quietGivesCheck` in old search.cpp is also direct-only (used only for ordering). The WIP rewrite's standalone `givesCheck(p,m)` (bitboard simulation, Appendix) appears correct for legal moves.
- Current Qinglan gives quiet checks a large ordering bonus in `buildQuietMoves`/qsearch (`+1200000`, `+500000`) and searches **no** quiet checks in qsearch. SF13 has no quiet-check ordering bonus in the main search, orders quiet evasions differently, and generates quiet checks only in qsearch's QCHECK stage (first qsearch ply, `depth == DEPTH_QS_CHECKS`). Removing the old bonus and omitting QCHECK is the simplest first port; adding QCHECK later needs explicit check generation since `tacticalOnly` excludes quiet checks.
- Check extension in SF13 is `givesCheck && (blockersForKing[~us] & from) || see_ge(move)` — not "not direct check". Qinglan lacks `blockersForKing`; a helper computing "from was a blocker on the enemy king's ray" is needed for exact parity. Approximations (`!givesDirectCheck`, or always extend checks) change which checks get extended when a direct check is also discovered / when SEE<0.

### 4.4 Transposition table (tt.h)

- Layout: 2-way entries, full 64-bit key + 64-bit data; data packs score int16 (clamped ±32500), eval int16, move16 (from|to<<6|promo<<12|castle<<15), depth int8, bound(2 bits), age(5 bits), pv(1 bit). `VALUE_NONE=32002` fits int16 but **`scoreToTT/scoreFromTT` do not special-case it** (see §2.3).
- `scoreToTT/scoreFromTT` adjust only `|v| >= VALUE_MATE_IN_MAX_PLY (31744)`; TB ±30000 are stored/read as-is. `VALUE_MATE=32000`, `VALUE_MATE_BOUND=31872`. See §2.3 for the recommended boundary scheme.
- `probe(key)` returns hit or a victim chosen by `depth - 8*age - (bound==0?1000:0)`; `store()` re-probes internally, keeps a substantially deeper entry when `depth + 3 < oldDepth && bound != BOUND_EXACT`, otherwise overwrites; for hit entries it preserves the old move if the new move is 0, and ORs PV flags. There is **no generation refresh on probe** (age only updates when a store touches the entry); `newSearch()` bumps gen mod 32. SF13's `TTEntry::save` is equivalent in the deeper-entry rule (`oldDepth >= d+4`) and additionally always adopts a nonzero new move even when keeping the old depth; and refreshes generation on probe. Minor differences; don't fight them.
- **Excluded-move key**: Qinglan TT is stateless w.r.t. position (`probe(key)`, `store(key,...)`, full key stored), so SF13's alternate key *is* available: use `posKey = pos.key ^ makeKey(excludedMove)` for probe and (if needed) store; skip the final save when `excludedMove` is set. Without the alternate key the SE sub-search would hit the parent's own TT entry (same key), which satisfies `depth >= singularDepth` and lower-bound `ttValue >= singularBeta` → immediate cutoff → SE never fires (or falsely multicuts). Do not skip the alternate key while keeping SE. (SF13's `make_key(seed) = seed*6364136223846793005 + 1442695040888963407`; any splitmix-style hash of the move bits works. Qinglan `Move::raw` is not unique across flag encodings but is unique for canonical moves; hash `raw` or `moveToTT`.)
- `ttHit`, `ttValue`, `tte->eval()`, `tte->depth()`, `tte->bound()` must only be consumed when `pr.hit`; on a miss Qinglan's `pr.data=0` would otherwise read as depth 0/BOUND_NONE. (`ttMove` at root comes from rootMoves, not TT.)
- **TT vs VALUE_NONE**: see §2.3; the SF13 eval-only stores (Step 6 miss, NMP static eval, qsearch stand-pat) are the only places a `VALUE_NONE` score is stored. WIP skips them and stores only real values; that is safe.
- TT save rules to preserve: no save when `excludedMove`; no save at root when `pvIdx != 0`; bound `LOWER if bestValue>=beta else (PvNode && bestMove ? EXACT : UPPER)`; save `depth` as used in this node (after IIR); save `ss->staticEval` as eval (VALUE_NONE for in-check nodes is fine). ProbCut saves with `depth-3`, bound LOWER, the probcut move, and only when no equal/deeper TT info exists. qsearch saves `ttDepth` 0 (checks) or −1 (no checks) and `pvHit` as the pv flag — not `PvNode`.
- `getEval` int16: `VALUE_NONE` (32002) round-trips through int16; use `== VALUE_NONE` checks. `packData` clamps to ±32500; values up to 32000+ply fit, but VALUE_NONE must not be passed through `scoreToTT` (adds ply).
- `store()` merges PV flags and old move; storing eval-only entries with `BOUND_NONE` must not clobber deeper entries — the `depth+3` rule handles this (DEPTH_NONE=-6 is kept only over old depth < −2), matching SF13. `store` when hit and `bound == BOUND_EXACT` overwrites deeper entries (SF13 same).
- `SearchManager::resetForSearch` already calls `tt_.newSearch()` each `go`; good.

### 4.5 Stack / continuation histories / null moves

- SF13's layout must be replicated: allocate `Stack stack[MAX_PLY+10]`, use `ss = stack+7`, zero-init `ss-7 .. ss+2` (10 entries), then set `(ss-i)->continuationHistory = &sentinel` for i=1..7. The 7 leading frames are needed because `update_continuation_histories(ss-1, ...)` can read `ss-7`; `ss+2` is used for killers, statScore, and next-ply writes. With Qinglan `MAX_PLY=128`, `Stack stack[128+10]`, `ss=stack+7`; the search recursion guard `if (ss->ply >= MAX_PLY) return ...` runs before any `ss+1`/`ss+2` write (qsearch must also guard). Qsearch references `(ss-1),(ss-2),(ss-4),(ss-6)->continuationHistory` and `(ss-1)->currentMove` (recapture square / null check), so sentinels must cover at least 6 plies.
- Sentinel continuation history table must be filled with **−1** (`CounterMovePruneThreshold - 1`), not 0: the countermove-pruning conditions test `< 0`; with zero-filled sentinel they never trigger near the root/null move. (`Thread::clear` / worker reset.)
- Sentinel `Stack` fields matter: SF13's `memset(...,0)` gives sentinel `staticEval = 0` and `currentMove = MOVE_NONE(0)`. **Do not default sentinel `staticEval` to VALUE_NONE**: `improving` reads `(ss-2)->staticEval == VALUE_NONE` / `(ss-4)->staticEval`; at root and ply 1 (and ply 3 after an in-check ply 1), SF13 compares against the sentinel's 0 (e.g. root: `improving = rootEval > 0`; ply 1: `improving = eval > 0`). With VALUE_NONE sentinels, `improving` becomes `true` unconditionally at those plies, changing LMR/NMP/RFP at the top of the tree. (Real in-check nodes legitimately have `staticEval = VALUE_NONE`.)
- Null move: SF13 sets `ss->currentMove = MOVE_NULL`, `ss->continuationHistory = &sentinel`, then `do_null_move`; the child reads `(ss-1)->currentMove != MOVE_NULL` for NMP (no consecutive nulls), `is_ok((ss-i)->currentMove)` for history updates, and `(ss-1)->currentMove != MOVE_NULL ? evaluate : -(ss-1)->staticEval + 2*Tempo` for static eval (both search Step 6 and qsearch). Qinglan has no `MOVE_NULL`; `Move::none()` (raw 0) is also the root/start sentinel. Distinguish null from "no previous move" carefully: `Move::none()` used for null works for `!(ss-1)->currentMove` checks at non-root nodes (root's children have a real parent move), and for `update_continuation_histories`/`update_quiet_stats`/`lowPly` guards, but it makes `prevWasNull` true wherever there is no valid parent move (root itself is skipped). Implement the static-eval null fallback (missing in WIP): at a non-check node with no TT hit and `(ss-1)` null → `ss->staticEval = eval = -(ss-1)->staticEval + 2*Tempo`; in qsearch likewise. Also guard `prevSq`/`piece_on(prevSq)` with a valid previous move (SF13 lets `to_sq(MOVE_NULL)` be a real square and looks up `piece_on` there; that is safe due to `is_ok` guards, but Qinglan should not read `board[-1]`; use `SQ_NONE` + piece checks).
- `(ss+2)->statScore = 0` at each non-root node; `ss->statScore` used by parent's NMP `(ss-1)->statScore < 22661`, countermove pruning `lmrDepth < 4 + (... || (ss-1)->statScore > 0 ...)`, LMR statScore comparisons and parent statScore; on fail-high `ss->statScore = 0`. Keep it per-node.
- `(ss+1)->ttPv=false`, `(ss+2)->killers=0` at node entry; root's own killers come from zeroed stack. `excludedMove` is reset on `(ss+1)`.
- `Thread` fields to replicate per worker: `ttHitAverage` (uint64), `nmpMinPly`, `nmpColor`, `rootDepth`, `completedDepth`, `selDepth`, `failedHighCnt`, `bestMoveChanges`, `pvIdx/pvLast`, histories/countermoves. Qinglan helpers are independent full searches, not SF13's shared-root SMP; skip `ThreadHolding`/breadcrumbs (`r++` when marked) or implement shared breadcrumbs separately. `Reductions[]` should use `21.3 + 2*log(number_of_workers)` to match SF13 when threads>1 (WIP uses the 1-thread table always; bench uses 1 thread, timed matches use 4).

### 4.6 Draw detection (`isDrawNode`, position.cpp:498-504)

Qinglan current `isDrawNode(p)` (old search.cpp:371-377): `halfmoveClock >= 4 && isRepetition()` → draw; `halfmoveClock >= 100 && (!inCheck() || hasLegalMove())` → draw. Called for `ply > 0` in search/qsearch.

SF13 (position.cpp:1163-1171, 871-888, 1195+):
- 50-move: `rule50 > 99 && (!checkers() || legal moves exist)` — same as Qinglan's second clause.
- Repetition: `st->repetition && st->repetition < ply`, where `st->repetition` is the ply distance to the previous occurrence (negative if that position was itself a repetition), computed only within `min(rule50, pliesFromNull)` and reset on null move. In words: a repetition at the current node is a draw if the earlier occurrence was **strictly after the root** (distance < ply), or if the position was already repeated (3-fold, including before root). A current node equal to the root position, where the root was not itself a repetition, is **not** a draw; a node equal to a pre-root position is not a draw until the 3-fold count is met.
- SF13 also has `has_game_cycle(ply)` ("upcoming repetition" via cuckoo tables) checked at the top of search when `rule50 >= 3 && alpha < VALUE_DRAW && !rootNode`; it adjusts alpha to a draw score if a repetition is coming. Qinglan has no cuckoo data; this block can be omitted (small Elo/strength effect: 3-fold blindness/avoidance near the root).
Qinglan `isRepetition()` scans all past states within `min(halfmoveClock, end)`:
1. It treats **any** previous occurrence as a draw. A node that returns to the root position (single earlier occurrence, root not repeated) or to a pre-root-only position gets VALUE_DRAW too early relative to SF13. In search this can mis-score moves leading back to the starting position.
2. It scans **across null moves**. `makeNullMove` pushes a state and increments halfmoveClock; keys across a null move can match in-tree positions, producing fictitious "repetitions" inside null-move subtrees. SF13's `pliesFromNull` prevents this. At minimum, stop the scan at the most recent `history[k].lastNull` state; ideally implement the SF13 distance/`repetition` rule using the history vector (StateInfo has `key`, `halfmove` and `lastNull`).
Keeping `isDrawNode` as-is is safe for 50-move but is not SF13-equivalent for repetition; worth fixing if endgame/position-repetition behaviour matters.

### 4.7 Syzygy (syzygy.cpp:39-73)

- `syzygyProbeWdl` returns exact WDL at nodes only when `castling == 0 && halfmoveClock == 0` and pieces ≤ largest; maps `TB_WIN → +VALUE_TB_WIN (30000)`, `TB_LOSS → −30000`, draw/blessed-loss/cursed-win → 0. No `SyzygyProbeDepth`/`Syzygy50MoveRule` options; no DTZ in-tree. `syzygyRootMove` (DTZ optimal move) reduces `rootMoves` to that single move in `initRootMoves`.
- Safe port: probe at non-root nodes of `search` **after** the TT cutoff and before static eval (as SF13 Step 5, or as old Qinglan at node entry with `ply>0 && depth>0`), and simply `return tbValue` (exact WDL at halfmove==0 is sound). Do not `return` TB scores from `qsearch` unless probing there too; old code checks `depth > 0` so qsearch never probes. Do not put raw TB scores through `scoreToTT`-with-mate-threshold; they are left as-is by existing `scoreToTT` (good). Do not run TB probe at the root (old code `ply > 0`; SF13 `!rootNode`).
- If you port SF13's Step 5 with bounds, remember: its `value` encoding (`VALUE_MATE_IN_MAX_PLY - ply - 1`, etc.) is **not** Qinglan's raw ±30000; if you use raw ±30000, set `maxValue` for UPPER bounds and `alpha` for LOWER as SF13 does with the raw value, and guard all pruning/TT comparisons with the raw-TB boundary (§2.3). With `abs(beta) < VALUE_TB_WIN_IN_MAX_PLY` use `29872` (or 30000-eps), not SF13's 31508/31744.
- Root TB scores are printed as `cp 30000` by old `printInfo` (30000 < 31744); SF13 uses `tbScore`/`RootInTB` to print TB values. Optional: add a `tb` flag or accept `cp 30000`.
- Bench disables Syzygy (`main.cpp:388-389`); tests with TB should use `tests/syzygy_test.py`.

### 4.8 Other Qinglan type/index traps

- `types.h` constants: `VALUE_INFINITE=32500`, `VALUE_NONE=32002`, `VALUE_MATE=32000`, `VALUE_MATE_BOUND=31872`, `VALUE_MATE_IN_MAX_PLY=31744` (max mate-in check in old printInfo), `VALUE_TB=31000` (unused), `VALUE_TB_WIN=30000`, `VALUE_TB_LOSS=-30000`. `mateInMoves` assumes scores in mate range (`> VALUE_MATE_IN_MAX_PLY` or lower).
- `PieceValueSEE[7] = {100,320,330,500,900,20000,0}` indexed by `PieceType` where PAWN=0..KING=5 and NO_PIECE_TYPE=6. `mv` king value 20000 is huge but used only inside SEE.
- `Move`: raw bits from(0-5), to(6-11), promo(12-14), flags(15-18); `FLAG_CAPTURE/EP/CASTLE/DOUBLE`; `operator bool` = raw != 0; `Move::none()` raw 0; `from()==to()` never for a real move (null sentinel can be `Move(1,1)`/raw 65 or a separate bool flag). `isPromotion()` = promo()!=0 with 0=none, 1..4=N..Q. TT move stores only from/to/promo/castle (`moveToTT`); capture/EP/double flags are reconstructed by `completeTTMove` from the current position, so validate TT moves against the legal move list before use.
- `CounterMoveHistory` old `[12][64]` cannot be indexed when `pieceOn(prevSq)==NO_PIECE`; allocate `[13][64]` (row 12 unused/NO_PIECE) or guard. `captureHistory` needs a `NO_PIECE_TYPE` third index (`[7]` in Qinglan numbering, not `[6]`): `NO_PIECE_TYPE=6`. `typeOf(NO_PIECE)=PAWN` trap as above; `colorOf(NO_PIECE)` invalid.
- `relativeRank(c,s)` is 0..7 (own back rank = 0); SF13 `RANK_5`=4; `advanced_pawn_push` is `> 4` (i.e. 6th/7th/8th ranks), not `> 5`.
- `Position::history.back().captured` = piece captured by the last move (EP → pawn; null/quiet → NO_PIECE); `.lastNull` marks a state pushed by `makeNullMove`; `halfmoveClock` increments on null moves in Qinglan (SF13 also increments rule50 on null, but resets pliesFromNull).
- `generateMoves` is const and allocates a `Position copy(*this)` for each EP candidate (expensive but rare). `findLegalMove(candidate,out)` compares from/to/promo only and returns canonical flags. `isLegalMove` is a full generate+scan; avoid per-node; for TT validation use the picker's generated list membership.
- Root history: `root_` (main.cpp:261-301) is built by making game moves, so `pos.history` contains pre-root states; repetition detection sees them (see §4.6). `Position` copies in SearchWorker copy the whole history vector; `sanitizePv` copies root each iteration (cost).
- `nnue_sf::evaluate` already returns cp and clamps to ±15148 cp; classical `evaluate()` adds +12 cp tempo (`evaluate.cpp:426`); `hasInsufficientMaterial` returns VALUE_DRAW at `evaluate.cpp:206`.
- `search.h` WIP already enlarged `WorkerHistory` to SF13-style dims (mainHistory `[2][64][64]`, `captureHistory[13][64][7]`, `continuationHistory` `[2][2][13][64]` of `[13][64]`, `lowPlyHistory[4][64][64]`, `counterMoves[13][64]`); `clearWorkerHistories` must refill the sentinel block with −1 after clearing.

---

## 5. Concrete port checklist / pitfalls (ordered by breakage risk)

1. **Root score invariant & sorting**: first-searched root move gets score even on fail-low; others only when `value>alpha`, else `-INF`; stable-sort ranges `[pvIdx,pvLast)` after each search, `[pvFirst,pvIdx+1)` after each line; check stop *after* sorting and break. A simplified root/picker that records every root move's raw score, or resets scores per aspiration attempt, changes PVS/root ordering and makes the stable sort meaningless.
2. **Never let a stop return be treated as a score**: `search` returns 0 on stop at Step 18; all parents must check `stopped()` before using child values and before rm/TT/PV updates. Root must not update window from a stopped 0.
3. **TT save/load symmetry**: `value_to_tt`/`value_from_tt` thresholds must match `MAX_PLY=128` and the TB scheme; no double application with `scoreToTT`; skip save when `excludedMove` or `rootNode && pvIdx>0`; save probcut at `depth-3` only when no equal/deeper info; qsearch saves `ttDepth` 0/−1 and `pvHit`; don't pass VALUE_NONE through scoreToTT.
4. **Excluded-move TT key must be implemented** (synthetic key) or SE silently never fires. Also SE passes `ss` (same frame), restores excludedMove, returns `singularBeta`/`beta` on multi-cut/verification cutoffs.
5. **Stack sizing and sentinels**: `stack[MAX_PLY+10]`, `ss=stack+7`, zero the 7 preceding frames; sentinel staticEval=**0** (not VALUE_NONE), currentMove=none, continuationHistory sentinel filled **−1**; `(ss+2)->killers/statScore` resets; `(ss+1)->ttPv/excludedMove` resets; qsearch reads `ss-6`.
6. **History indices/dimensions/D values**: Butterfly `[2][4096]` colour-indexed, D=13365; capture `[13][64][7]` D=10692 with NO_PIECE_TYPE for EP/quiet promo; continuation D=29952 block layout `[inCheck][capture][piece][to] -> [piece2][to2]`; lowPly D=10692 with ageing; counter `[13][64]`; use `<<` equation exactly. EP captured-type index and `captured_piece()` are different notions.
7. **`improving` and sentinel staticEval** (item 5) and static-eval-diff history with raw staticEval and SF-u diff (×2.08) — otherwise NMP/RFP/LMR at shallow plies changes.
8. **NMP condition**: don't flip the sign of `+159`; `+ 162*ttPv + 159` is on the RHS of `>=`; R uses `/190` SF-u; null eval fallback `-(ss-1)->staticEval + 2*Tempo`; verification search with nmpMinPly/nmpColor; per-node `currentMove` sentinel for null; `(ss-1)->statScore < 22661` is history units.
9. **Eval-unit conversions in material terms**: use EG-cp `{100,411,440,663,1289}` for LMR/qsearch victim values; `PawnValueMg→60.58`; `2*RookValueMg` test in raw Mg (`2552`); `VALUE_KNOWN_WIN→4808`; `Tempo≈13`; capture-ordering threshold is mixed units (§2.2/§2.4).
10. **SEE translation**: non-normal moves use SF13's `0 >= threshold` shortcut (EP/promotions always pass SEE≥0); reverse-move LMR test cannot use `Position::see`; LMR's escape-a-capture term also has a `cutNode` else-if relationship. Qinglan SEE ignores pins and uses different ratios; don't expect exact parity.
11. **`givesCheck` before make**: either implement a pre-move check test (direct + discovered + EP/castle/promo) or move the corresponding pruning/extension decisions after make and unmake on prune; current `givesDirectCheck`/`quietGivesCheck` are direct-only. Remove old quiet-check ordering bonus if matching SF13.
12. **qsearch depth semantics**: SF13 has a `depth` argument (default 0, `-1` per ply) driving: TT depth 0 vs −1, TT move validity (`depth > DEPTH_QS_RECAPTURES`), recapture-only captures at `depth <= -5`, quiet checks only at exactly `depth == 0`. Dropping it (unbounded capture search) is a large node-count/behaviour change; keep or consciously tune.
13. **qsearch details**: stand-pat saves at `DEPTH_NONE` only when `!ttHit`; futility uses `futilityBase + EG(victim)`, `moveCount > 2`, `!advanced_pawn_push` (relative rank >4, includes EP/promotions); `see_ge(move,1)` ≈ `see>0` for NORMAL only; negative-SEE prune for non-normal never fires in SF13; countermove prune with `<0` on contHist[0]/[1]; checkmate return without TT save; `pvHit` not `PvNode` as saved pv flag.
14. **Check extension placement & conditions**: in the `else if` chain after SE; `givesCheck && (discovered-blocker || see_ge(move))`; SE takes precedence and skip check/last-capture extension when SE condition entered; last-capture uses previous move's captured piece and total non-pawn material ≤ 2 rooks; extension added to `newDepth`, not `depth`.
15. **LMR adjustment list**: all of ttHitAverage (two thresholds), ttPv/likelyFailLow, root/non-PV rootDepth/bestMoveChanges, moveCountPruning/formerPv, opponent moveCount>13, singularQuietLMR, capture `!givesCheck && staticEval+EG(victim)+210*depth<=alpha`, quiet ttCapture, root failedHighCnt², cutNode +2, **escape-a-capture else-if** (needs reverse SEE or substitute), statScore computation/thresholds/inCheck vs statScore divisor, `d=clamp(newDepth-r,1,newDepth)`, full-depth re-search only if `value>alpha && d!=newDepth`, continuation update from full-depth search.
16. **IIR**: `PvNode && depth>=6 && !ttMove → depth-=2`, only on the non-in-check path (Steps 7-10 skipped when in check). Root ttMove is always the root move; IIR is effectively non-root PV.
17. **ProbCut**: exact conditions including TT short-circuits, `probCutBeta = beta+209-44*improving`, `depth>4`, `abs(beta)<TB bound`, picker threshold `probCutBeta-ss->staticEval`, `2+2*cutNode` moves, qsearch then depth-4 search, TT save rule, `ss->ttPv=false` during.
18. **Step 19/TT flags**: no-move excluded → `alpha`; in-check no-move → `mated_in(ply)`; `bestValue=min(bestValue,maxValue)` for PV; ttPv update rules; final bound `LOWER/EXACT/UPPER`; root `pvIdx>0` skip.
19. **Draw**: root excluded; repetition convention (SF13 distance/3-fold vs Qinglan any-previous; null-move scan limit); 50-move checkmate precedence; optional `has_game_cycle`/value_draw jitter.
20. **Syzygy**: probe at non-root depth>0 after TT cutoff; raw ±30000; guards with raw-TB boundary; root TB single-move vs tbRank grouping; don't break `abs(beta)`/`nullValue` guards.
21. **Root/TB/MultiPV**: TB root reduces to one move; MultiPV line windows use `rootMoves[pvIdx].previousScore`; root TT save skipped for pvIdx>0; `rm.pv[0]` initialized for every root move (else root ttMove missing on iteration 1).
22. **Stop/time**: tick at node entry; don't poll/time-check in a way that makes helper threads depend on main thread progress unsafely; reset `ttHitAverage`, `nmpMinPly`, `failedHighCnt`, `bestMoveChanges` per search/line; `completedDepth` only for completed iterations; bench relies on `lastBest_/lastScore_/lastDepth_` and silent search still printing nothing.
23. **Output**: mate threshold for `info`/mate-stop should be `VALUE_MATE_BOUND` (31872) so raw TB 30000 prints as cp and false-mate clamps don't print as mate; `info depth` for unupdated MultiPV lines should use previousScore (SF13 UCI::pv) if you print before all lines finish.
24. **Stack budget**: SF13-style local `Move pv[MAX_PLY+1]` + per-frame picker (if picker owns large arrays) can approach the 2 MB `/STACK` limit on Windows at `MAX_PLY=128`; measure with `bench`/deep tactical positions; consider hoisting per-ply scratch to the worker or raising `/STACK`.

---

## 6. Recommended first-port constants (cp-scale)

- `evalUnits(x) = x*100/208` (consider rounding to nearest for negative/odd values; WIP's truncation is within 1 cp), and compute sums before scaling:
  `futility_margin = evalUnits(234*(d - improving))` (112.5·(d−improving)); `futility_move_count`, `reduction`, `Reductions`, `stat_bonus` unchanged.
- NMP: `... >= beta - evalUnits(24*depth + 34*improving + 159) + evalUnits(162*ttPv)` (note **+159**), `R = (1062+68*depth)/256 + min((eval-beta)/91, 3)`.
- ProbCut: `beta + 100 - 21*improving`; `abs(beta) < TB_BOUND`.
- Pruning: capture SEE threshold `-evalUnits(218*depth)`; parent futility `+evalUnits(174) + evalUnits(157*lmrDepth)`; quiet SEE `-evalUnits((30-min(lmrDepth,18))*lmrDepth*lmrDepth)`; history thresholds unchanged.
- LMR: `evalUnits(210*depth)` in capture adjust; `staticEval + EG[captured] <= alpha`; thresholds 4506/0/5337/−89/−116/−112/−100/4341/16384/14382 unchanged; `EG = {P:100,N:411,B:440,R:663,Q:1289}`.
- Extensions: `singularBeta = ttValue - evalUnits((formerPv+4)*depth/2)`; `abs(ttValue) < 4808`; last-capture `EG[captured] > 100` and raw Mg material sum ≤ 2552.
- `VALUE_KNOWN_WIN = 4808`; `Tempo = 13` (classical eval has +12; SF NNUE adds 13.46 already); `PawnValueMg` threshold 60/61; `PawnValueEg` 100.
- qsearch: `futilityBase = bestValue + 74` (or 75); victim EG values; `see > 0` for the second futility test.
- TB/mate: keep raw ±30000 TB; `TB_BOUND = VALUE_TB_WIN - MAX_PLY = 29872`; mate threshold `VALUE_MATE_BOUND = 31872`; `valueToTT` adjusts only `|v| >= 31872`.
- Optional/deliberate simplifications for port #1 (document them, don't mistake for parity): no quiet checks in qsearch, no `has_game_cycle`/upcoming-repetition block, no SMP breadcrumbs (`th.marked()`), no `r50c` TT mate correction, no eval-only TT stores, no dynamic contempt/skill, no `searchAgainCounter`/`increaseDepth`, no reverse-move LMR term (or approximate), approximate check-extension discovered test, no exact `see_ge` pin handling.

---

## Appendix A — Audit probes against SF13 source (quick greps)

- `grep -n "234 \* (d - improving)\|d > 14 ? 66\|(!i && r > 915)\|432 \* TtHitAverageResolution\|537 \* TtHitAverageResolution\|22661\|26237\|4506\|5337\|4341\|14382\|16384" search.cpp`
- `grep -n "VALUE_TB_WIN_IN_MAX_PLY\|VALUE_MATE_IN_MAX_PLY\|VALUE_KNOWN_WIN\|PawnValueMg\|PawnValueEg\|RookValueMg\|Tempo" search.cpp movepick.cpp`
- `grep -n "see_ge\|reverse_move\|advanced_pawn_push\|captured_piece\|is_discovered_check_on_king" search.cpp movepick.cpp`

---

## Appendix B — Preliminary WIP snapshot findings (for the later audit)

Snapshot: I read the uncommitted v3 `src/search.cpp` at **1482 lines** around 09:20-09:25 (that revision's line numbers are used below). The lead kept editing while I wrote: at 09:28:49 the file was 1434 lines, SHA-256 `18A667AC…D47A43`, and `givesCheck()` had been moved out to the new `src/gives_check.h` (with `tests/gives_check_test.cpp` and a CMake target added); `src/search.h` SHA-256 `D50D3233…395560`; `src/search_movepick.h` SHA-256 `DCD25147…BCCE93`. I re-checked the top findings in the 1434-line revision at 09:30: findings 1, 2, 3, 4, 5, 6, 9 still present, at the "current" anchors given with each item. The lead was still editing; re-check line numbers before acting. These are the concrete divergences I spotted while reading the WIP against the spec above (most important first); everything not listed as a deviation looked consistent with §1-§4.

1. **NMP `+159` sign reversed** — WIP search.cpp:715 (current 1434-line revision: line 667):
   `ss->staticEval >= beta - evalUnits(24*depth + 34*improving + 159) + (ttPv ? evalUnits(162) : 0)`.
   SF13 (845) has `beta - 24*depth - 34*improving + 162*ttPv + 159`; the 159 is **added** to the RHS, WIP subtracts it (≈ −153 cp error). Should be `beta - evalUnits(24*depth + 34*improving) + evalUnits(159) + evalUnits(162)*(ttPv?1:0)`.
2. **`isAdvancedPawnPush` uses `> 5` instead of `> 4`** — WIP:167-170 (current 168-170). SF13 position.h:312-315 `relative_rank(sideToMove,to) > RANK_5` (`RANK_5=4`). WIP misses relative rank 5 (6th rank), so qsearch futility/delta pruning is applied to pawn captures/pushes to the 6th rank and (because EP lands on relative rank 5) to en passant; also the implicit SF13 "EP is advanced" assumption is violated. Fix to `> 4` (or `>= 5`).
3. **Sentinel `Stack::staticEval` defaults to `VALUE_NONE`** — WIP Stack:116-129 (`int staticEval = VALUE_NONE`; current line 121) and iterativeDeepening:1189-1195 resets every entry with `Stack()`. SF13 zero-fills the sentinel frames (`memset(ss-7,0,10*sizeof(Stack))`, 308), so sentinel `staticEval == 0`. WIP's `improving` (702-704) therefore evaluates to **true** at root (SF13: `rootEval > 0`) and at ply 1 (SF13: `eval > 0`), and to true in the ply-3/after-check fallback; this feeds NMP/RFP/LMR at the top of every tree. Fix: sentinel default `staticEval = 0` (real nodes overwrite it, in-check sets VALUE_NONE).
4. **qsearch has no depth parameter / no recapture restriction** — WIP qsearch:435-578 (no `depth`; recursion at 553; current signature line 387), MovePicker QSearch ignores depth (only `cfg.depth=-1`). SF13 qsearch (1427, 1470, 1538, 1610) passes `depth`, uses it for TT depth 0/−1, TT-move validity, `QCAPTURE` recapture-only cutoff at `depth <= DEPTH_QS_RECAPTURES (-5)`, and quiet checks only at `depth == 0`. WIP searches capture chains to ply 128 at every qsearch node; node count and leaf values differ substantially from SF13. Either add depth (and 0/−1 TT depth) or treat this as a deliberate design change.
5. **qsearch SEE/pruning of non-normal moves** — WIP qsearch:541 (current 493) `if (bestValue > ... && p.see(move) < 0) continue;` and Step 12:865 `if (p.see(move) < -evalUnits(218*depth)) continue;` and check extension:907 `p.see(move) >= 0`. SF13 `see_ge` returns `0 >= threshold` for EP/promotions/castling: qsearch never prunes quiet queen promotions (WIP's `see(Q-promo)` is typically −100 → pruned), and checking promotions/EP are always check-extended in SF13. Use the §4.1 `seeGe` helper (and note WIP qsearch also generates quiet underpromotions via `tacticalOnly`, which SF13's QCAPTURE does not).
6. **Mixed units in victim values and capture ordering** — WIP `capturedValueOf`:161-165 (current 162-166) and `captureOrderScore`/soft SEE threshold in search_movepick.h:116-130 use `PieceValueSEE` (100/320/330/500/900) where SF13 uses EG-cp `{100,411,440,663,1289}` in qsearch futility and LMR (search.cpp:1168,1208,1565), and Mg-cp×6 in capture ordering (movepick.cpp:103) with threshold `-69*value/1024`. Effects: delta-pruning/LMR victim thresholds are lower than SF13 for N/B/R/Q; soft good/bad SEE split differs (e.g. Q victim: −607 cp vs SF13 −891 cp; pawn: −40 vs −24.5). `totalNonPawnValue(p) <= 2*PieceValueSEE[ROOK]` (172-178, 909) happens to classify the same way as SF13's Mg sum ≤ 2552 for all N/B/R/Q multisets, but the raw-Mg test is the faithful one.
7. **LMR escape-a-capture term missing** — WIP LMR adjustments:931-959 omit SF13's `if (cutNode) r += 2; else if (type_of(move)==NORMAL && !pos.see_ge(reverse_move(move))) r -= 2 + ss->ttPv - (type_of(movedPiece)==PAWN);` (SF13 1221-1229). Note `Position::see(reverse)` cannot be used naively for this (§4.1); needs a dedicated origin-square SEE or an approximation.
8. **Null-move static-eval fallback missing** — WIP search Step 6:676-704 and qsearch:478-489 always call `evaluate()`; SF13 uses `(ss-1)->currentMove == MOVE_NULL ? -(ss-1)->staticEval + 2*Tempo : evaluate` (811, 1509-1511). WIP's null is encoded as `Move::none()` (`prevWasNull = !(ss-1)->currentMove`), so this is easy to add, but note root's sentinel also has `currentMove == none`; only non-root nodes reach the fallback.
9. **EP capture-history index differs** — WIP `capturedTypeOf`:155-159 (current 156-160) returns `PAWN` for EP; SF13's Step 12 (1056) and `update_all_stats` (1720) index capture history by `type_of(piece_on(to_sq(m)))` → **NO_PIECE_TYPE** for EP. LMR (1170) and the LMR capture condition use `type_of(pos.captured_piece())` → PAWN; WIP's single helper matches LMR but not Step 12/updateAllStats. Consider two helpers (`captureTypeOnTo`, `capturedPieceType`).
10. **Static-eval-diff history uses TT-refined `eval` and toSfUnits per term** — WIP:694-699 uses `eval` (may be TT-refined) instead of raw `ss->staticEval`; SF13 uses `(ss-1)->staticEval + ss->staticEval` (both raw). Also WIP's `diff = toSfUnits(prev)+toSfUnits(eval)-2*SF_TEMPO` rounds each term; SF13 truncates once after the sum. Minor.
11. **qsearch stand-pat TT depth** — WIP:492 saves stand-pat at `ttDepth` (−1); SF13 saves at `DEPTH_NONE` (−6) (1518-1519). WIP also does not save eval-only entries at all (Step 6 miss, NMP static eval, qsearch stand-pat); this avoids the `VALUE_NONE` TT issue but loses SF13's eval caching. WIP qsearch also updates `selDepth` (440), SF13 doesn't. Both minor; decide deliberately.
12. **`VALUE_KNOWN_WIN = 4800`** vs exact 4808 (WIP:54) — negligible, but note the faithful value.
13. **`Reductions[]` ignores worker count** — WIP:1477-1479 (current 1429-1431) uses the 1-thread formula; SF13 recomputes with `2*log(Threads.size())` when the thread count changes. At 4 threads SF13's reduction table is larger (see §1.1). Bench (1 thread) matches.
14. **Check-extension discovered test approximation** — WIP:907 uses `!p.givesDirectCheck(move)` as the discovered-check proxy; SF13 uses `blockersForKing[~us] & from`. For a move that gives both direct and discovered check, or a checking promotion en prise, WIP can skip an extension SF13 makes. Also WIP's pre-move `givesCheck(p,m)` (was search.cpp:188-235; now `src/gives_check.h`, with `tests/gives_check_test.cpp`) is a bitboard simulation that looks correct for legal moves (EP, promotions, castling, discovered checks); verify it against make+inCheck on random legal moves before trusting it in pruning.
15. **Repetition / null-move draw issues (base Position semantics)** — WIP `isDrawNode`:237-243 keeps old `Position::isRepetition()` (position.cpp:498-504): treats any pre-root/root occurrence as a draw (SF13 requires distance < ply or 3-fold) and scans across null moves (SF13 limits to `pliesFromNull`). Not a regression (old code had it) but not SF13-equivalent; fix by replaying SF13's distance rule from `history` if desired.
16. **Missing SF13 pieces that are acceptable first-port omissions** — no `has_game_cycle`/upcoming-repetition alpha adjustment (SF13 575-585); no `ThreadHolding`/breadcrumbs `r++`; no `value_draw` ±1 jitter; no TT `r50c` false-mate correction; no eval-only TT stores; root TB single-move instead of tbRank groups; root moves' initial `pv` empty (WIP initRootMoves:1115-1149; only depth-1 root ttMove is affected because `sanitizeRootPVs` fills them after the first completed iteration — still, initialize `rm.pv={m}` like SF13's `RootMove` ctor); `failedHighCnt_` is WIP's own; no `searchAgainCounter`/`increaseDepth`; root `delta` still 17 (SF-u) = 8.17 cp should use ~8 cp if scaling aspiration.
17. **WIP root loop details that differ from SF13** — WIP:1227-1229 resets all `rm.score=-INF` when `multiPV==1` (SF13 does not reset scores; it relies on the search setting explored moves and leaves stale scores for unvisited ones on an early cutoff; WIP's reset is safer for partial iterations but changes tie ordering); WIP sorts `[0,pvIdx+1)` instead of `[pvFirst,pvIdx+1)` (equivalent with no tbRank, and with TB root reduced to 1); WIP's comparator omits SF13's `previousScore` tie-break; WIP prints info once per completed iteration rather than per line/periodically; WIP's `finalScore`/`lastBest_` update only on completed iterations while `runSearch` overrides `lastBest_` with the current `rootMoves[0]` at the end (possible bestmove/score mismatch on timeout). These are choices to review for UCI/Elo parity, not correctness bugs.
18. **Stack budget** — WIP has `Stack stack_[MAX_PLY+16]` as worker member, but `Move pv[MAX_PLY+1]` and the `MovePicker` (`Entry entries[MAX_MOVES]` 3 KB + `moves_/stages_` 1.3 KB in the constructor frame) are per recursion frame; with `MAX_PLY=128` this may approach the 2 MB `/STACK` in pathological PV/capture lines; check with deep tactical benches or hoist picker scratch.

No source/test/build files were modified by this task; only this notes file was created.

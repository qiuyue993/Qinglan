# Qinglan Coach Review

*QINGLAN COACH · OFFLINE ANALYSIS*

You played White and lost after 7 full moves: your king was checkmated.

We found 2 key moments: 2 blunders. The turning point was 3.f3?? on move 3.

## Game overview
- **Result**: 0–1 · Your king was checkmated
- **Your side**: White
- **Length**: 7 full moves · 14 plies
- **Matched engine's first choice**: 3 of 7 (43%)
- **Key moments**: 2 (2 blunders)
- **Opening**: 1.e4 e5 2.h3 Nf6 3.f3 Nxe4 4.fxe4 Qh4+

## Key mistakes

Selected by evaluation loss and listed in move order; key positions were re-checked with a longer search.

### Move 3 · White 3.f3?? · Blunder

Qinglan preferred 3.Nc3, while you played 3.f3??. After re-checking, your evaluation went from -0.29 to -3.98: a loss of about 369 cp (roughly 3.69 pawns).

Your opponent's best reply is 3...Nxe4 (a capture).

- **Engine's first choice**: `3.Nc3`
- **Opponent's best reply**: 3...Nxe4 (a capture)
- **Engine's main line**: `Nc3 d5 exd5 Nxd5 Bc4 Be6 Qf3 c6 Nge2 Bc5 Ne4 Be7`
- **Tags**: Opening


### Move 7 · White 7.Kg3?? · Blunder

Qinglan preferred 7.d4, while you played 7.Kg3??. Your evaluation fell from -4.25 into a forced mate for your opponent (M1).

Your opponent's best reply is 7...Qf4# (a check).

- **Engine's first choice**: `7.d4`
- **Opponent's best reply**: 7...Qf4# (a check)
- **Forced-mate line**: `Qf4#`
- **Tags**: Opening · Forced mate allowed

## What went well

You matched Qinglan's first choice on 3 of your 7 moves (43%). All of them came after the position was already clearly lost; next time, focus on the first-choice moves in the opening.

## Practice plan

- In the opening, sort out the centre and development before launching play; re-play 3.f3?? and 7.Kg3?? from this game.
- Before every move, scan for your opponent's checks, captures and sacrifices, especially on open lines near your king.
- Set up the key positions above and try them yourself before checking the engine's first choice and evaluation.

---

Analysis setup: Qinglan 2.1 (NNUE: nn-62ef826d1a6d.nnue), fully local; screening at fixed depth 14 (MultiPV 2); key positions re-checked at fixed depth 18; 4 threads, Hash 256 MB; tablebases: full 3-4-5. Multi-threaded fixed-depth analysis can still show tiny variations. All evaluations are from your point of view: positive is good for you, negative is bad. Bands: inaccuracy 60–149 cp, mistake 150–299 cp, blunder ≥300 cp; forced mates are flagged separately. This report was generated fully offline from local templates; nothing was sent over the network and no external language model was used.

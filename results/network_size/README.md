# Network size trial: 4x64 against 4x32 (2026-12-23 / 24)

Is a wider network worth its extra time? The 4x64 (4 blocks x 64 filters) was trained from scratch in the
same two steps as the 4x32. The tables here show how well the networks PREDICT; how strongly they play is
in the match below and in `../selfplay/trials.csv`.

| file | contents |
|---|---|
| `gomocup_training.csv` | step 1, every epoch: 20 epochs on 931,753 Gomocup positions (run1 and the 4x64) |
| `selfplay_training.csv` | step 2, every epoch: 8 epochs on self-play rounds 0-2, 213,711 positions + 20% Gomocup (epoch 0 = before) |
| `comparison.csv` | the finished networks, measured in the same way (below) |

## How comparison.csv was measured

- `selfplay_...`: the 269 held-out games of rounds 0-2 (never trained on), averaged over all 8 board
  orientations. gap = KL divergence from the search's visits to the network's move probabilities, lower is
  better. gap and top1 use the 8,495 positions without a forced move.
- `gomocup_...`: 16,000 random positions of the test split (never trained on). strong = the 2,226 moves by
  engines with Elo >= 2200.
- `sees_win`, `blocks_four`: the network's first choice, without search (382 and 2,554 positions).

## Main result

4x64 minus 4x32, both after 8 epochs on rounds 0-2, with the 95% range over the 269 games:

| | difference | 95% range |
|---|---|---|
| gap | -0.076 | -0.082 to -0.070 |
| top1 | +3.5 points | +3.0 to +4.1 |
| value error | -0.030 | -0.045 to -0.017 |
| right about the winner | +1.6 points | +0.7 to +2.4 |

No overfitting: on 270 games it trained on, the 4x64's gap is 0.630 (held-out games: 0.620).

## Match with equal time per move (2026-12-24)

The 4x64 beat the 4x32 (both 8 epochs on rounds 0-2) 112-81-7 = 57.8% +- 6.7%, about +54 Elo (+7 to +103).
400 against 750 simulations, 2.79 and 2.74 s per move with 8 games at once; the arena's 100 openings, each
with both colors. Balanced openings 59.0% +- 8.4%, Gomocup ones 55.6% +- 11.2%.

The 4x64 then became the best network, `models/selfplay/best_r002.pt`. Against best_r000 (4x32) with 400
simulations each, as in every round's arena: 146-48-6 = 74.5% +- 5.5%, about +186 Elo (+139 to +241).

## Good to know when using the numbers

- `selfplay_training.csv` measures only the orientation the games were played in. The 4x32 is much better in
  that one than in the other seven, so there the two sizes look equal (gap 0.528 and 0.525).
- Speed: the 4x64 needs 2.27 ms per position, the 4x32 1.04 ms (one thread, quiet laptop).
- `minutes` can't be compared everywhere. The 4x64's Gomocup epochs 5 and 6 were slowed down by weights below
  1e-38 (fixed in train.py), and the 4x32 and 8x32 self-play trainings ran while other programs were training too.
- Unused parts of the 4x64: 7 of 64 filters in one layer and 41 of 64 neurons in the value layer have
  weights of practically 0 (4x32: 31 of 64 value neurons).

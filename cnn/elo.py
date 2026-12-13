"""
Fit ONE Elo rating for every engine from all Gomocup games together.

Why: Gomocup computes Elo separately per league, so the numbers in ratings.txt are on different
scales (the same engine in the same year is rated 600-950 higher in Freestyle15_2 than in
Freestyle15_1). Engines that play in several leagues / years link the scales when we fit
everything at once.

Model (Bradley-Terry with a first-move bonus, the math behind Elo):
    P(Black scores) = 1 / (1 + 10^(-(elo_black - elo_white + black_bonus) / 400))
    score: win = 1, tie = 0.5, loss = 0. Games without a five (winner null) are skipped:
    we don't know why they stopped.
Fitted by maximum likelihood (Newton's method, i.e. logistic regression), with a small L2
penalty so an engine that never lost still gets a finite rating.
Only differences matter, so the ratings are shifted to an average of 1500.
Same engine name = same engine across years (names usually carry a version, e.g. RAPFI24, RAPFI25).

Run from the gomoku folder (venv active):
    python -m cnn.elo
reads data/records/gomocup.jsonl, writes data/records/elo.json.
"""
import argparse
import json
import math
from collections import Counter
from pathlib import Path

import numpy as np

ELO_PER_LOGIT = 400 / math.log(10)   # 1 unit of logistic "logit" = ~173.7 Elo
MEAN_ELO = 1500
SCORE = {"black": 1.0, "white": 0.0, "tie": 0.5}


def collect_results(records: list[dict]) -> list[tuple[str, str, float]]:
    """(black, white, Black's score) for every game with a result; games with winner null are skipped."""
    return [(r["black"], r["white"], SCORE[r["winner"]]) for r in records if r["winner"] in SCORE]


def fit_elo(results: list[tuple[str, str, float]], reg: float = 0.01,
            iterations: int = 50, tol: float = 1e-9) -> tuple[dict[str, float], float]:
    """
    Fit Elo ratings to results [(black, white, Black's score)].
    Return ({engine: Elo}, black_bonus in Elo). reg: L2 penalty on the ratings (in logit units).
    """
    engines = sorted({e for b, w, _ in results for e in (b, w)})
    index = {e: i for i, e in enumerate(engines)}
    n = len(engines)

    # one row per game: +1 for Black, -1 for White, and a last column of 1s for the first-move bonus
    x = np.zeros((len(results), n + 1))
    y = np.empty(len(results))
    for g, (b, w, s) in enumerate(results):
        x[g, index[b]] = 1.0
        x[g, index[w]] = -1.0
        x[g, n] = 1.0
        y[g] = s

    penalty = np.full(n + 1, reg)
    penalty[n] = 0.0   # don't shrink the first-move bonus
    theta = np.zeros(n + 1)
    for _ in range(iterations):
        p = 1.0 / (1.0 + np.exp(-(x @ theta)))
        gradient = x.T @ (y - p) - penalty * theta
        hessian = (x * (p * (1 - p))[:, None]).T @ x + np.diag(penalty)
        step = np.linalg.solve(hessian, gradient)
        theta += step
        if np.max(np.abs(step)) < tol:
            break

    ratings = theta[:n] * ELO_PER_LOGIT
    ratings += MEAN_ELO - ratings.mean()
    return {e: float(ratings[i]) for e, i in index.items()}, float(theta[n] * ELO_PER_LOGIT)


def expected_score(elo_a: float, elo_b: float) -> float:
    """Expected score of A against B (ignoring the first-move bonus)."""
    return 1.0 / (1.0 + 10 ** (-(elo_a - elo_b) / 400))


def main() -> None:
    parser = argparse.ArgumentParser(description="Fit one Elo for all engines in gomocup.jsonl")
    parser.add_argument("--records", type=Path, default=Path("data/records/gomocup.jsonl"))
    parser.add_argument("--out", type=Path, default=Path("data/records/elo.json"))
    args = parser.parse_args()

    records = [json.loads(line) for line in args.records.open(encoding="utf-8")]
    results = collect_results(records)
    ratings, black_bonus = fit_elo(results)

    games = Counter(e for b, w, _ in results for e in (b, w))
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps({
        "black_bonus": black_bonus,
        "engines": {e: {"elo": round(ratings[e], 1), "games": games[e]}
                    for e in sorted(ratings, key=ratings.get, reverse=True)},
    }, indent=2), encoding="utf-8")

    print(f"{len(results)} games, {len(ratings)} engines -> {args.out}")
    print(f"first-move bonus for Black: {black_bonus:+.0f} Elo")
    print(f"{'engine':20s} {'Elo':>6s} {'games':>6s}")
    for e in sorted(ratings, key=ratings.get, reverse=True):
        print(f"{e:20s} {ratings[e]:6.0f} {games[e]:6d}")


if __name__ == "__main__":
    main()

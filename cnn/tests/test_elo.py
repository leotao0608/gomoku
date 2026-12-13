"""
Tests for cnn/elo.py on made-up results where the right answer is known.
Run from the gomoku folder (venv active):
    python -m pytest cnn/tests
"""
import pytest

from cnn.elo import MEAN_ELO, collect_results, expected_score, fit_elo


def games(a, b, a_wins, b_wins, ties=0):
    """A vs. B, each pairing played half with A as Black and half with A as White (no color bias)."""
    out = []
    for i in range(a_wins):
        out.append((a, b, 1.0) if i % 2 == 0 else (b, a, 0.0))
    for i in range(b_wins):
        out.append((b, a, 1.0) if i % 2 == 0 else (a, b, 0.0))
    for i in range(ties):
        out.append((a, b, 0.5) if i % 2 == 0 else (b, a, 0.5))
    return out


def test_collect_results_skips_unknown():
    records = [{"black": "A", "white": "B", "winner": "black"},
               {"black": "A", "white": "B", "winner": "white"},
               {"black": "A", "white": "B", "winner": "tie"},
               {"black": "A", "white": "B", "winner": None}]
    assert collect_results(records) == [("A", "B", 1.0), ("A", "B", 0.0), ("A", "B", 0.5)]


def test_expected_score_table():
    assert expected_score(1500, 1500) == pytest.approx(0.5)
    assert expected_score(1700, 1500) == pytest.approx(0.76, abs=0.01)
    assert expected_score(1900, 1500) == pytest.approx(0.91, abs=0.01)


def test_76_percent_is_about_200_elo():
    ratings, _ = fit_elo(games("A", "B", 760, 240), reg=1e-6)
    assert ratings["A"] - ratings["B"] == pytest.approx(200, abs=5)


def test_equal_players_are_equal():
    ratings, _ = fit_elo(games("A", "B", 300, 300, ties=50), reg=1e-6)
    assert ratings["A"] == pytest.approx(ratings["B"], abs=1)


def test_ties_count_half():
    # 100 ties and nothing else = 50% score = equal ratings
    ratings, _ = fit_elo(games("A", "B", 0, 0, ties=100), reg=1e-6)
    assert ratings["A"] == pytest.approx(ratings["B"], abs=1)


def test_average_is_1500():
    ratings, _ = fit_elo(games("A", "B", 70, 30) + games("B", "C", 60, 40))
    assert sum(ratings.values()) / len(ratings) == pytest.approx(MEAN_ELO)


def test_chain_links_scales():
    # A beats B by ~200, B beats C by ~200, A and C never meet: A - C should be ~400.
    # This is how engines in several leagues link the leagues' scales.
    ratings, _ = fit_elo(games("A", "B", 760, 240) + games("B", "C", 760, 240), reg=1e-6)
    assert ratings["A"] - ratings["C"] == pytest.approx(400, abs=10)


def test_unbeaten_engine_stays_finite():
    ratings, _ = fit_elo(games("A", "B", 100, 0))
    assert ratings["A"] > ratings["B"]
    assert ratings["A"] - ratings["B"] < 3000


def test_black_bonus_is_found():
    # equal players, but Black scores 64% -> bonus of ~100 Elo, ratings stay equal
    results = []
    for i in range(1000):
        b, w = ("A", "B") if i % 2 == 0 else ("B", "A")
        results.append((b, w, 1.0 if i % 100 < 64 else 0.0))
    ratings, bonus = fit_elo(results, reg=1e-6)
    assert bonus == pytest.approx(100, abs=5)
    assert ratings["A"] == pytest.approx(ratings["B"], abs=5)

"""
Tests for cnn/arena.py and cnn/threes.py: hand-made positions, and matches between tiny networks.
Run from the gomoku folder (venv active):
    python -m pytest cnn/tests
"""
import json

import numpy as np
import pytest
import torch

from cnn import arena, config
from cnn.board import Board
from cnn.evaluate import mover_view
from cnn.export_model import SHAPE_KEYS
from cnn.model import GomokuNet
from cnn.self_play import best_model_path
from cnn.threes import as_board, find_positions, is_blunder, judge, kind_of, summary, winning_fours

N = 15


def board_of(mine, theirs) -> np.ndarray:
    b = np.zeros(N * N, dtype=np.uint8)
    for value, stones in ((1, mine), (2, theirs)):
        for r, c in stones:
            b[r * N + c] = value
    return b


def cells(points) -> set:
    return {divmod(int(p), N) for p in points}


def at(r, c) -> int:
    return r * N + c


THREE = [(7, 5), (7, 6), (7, 7)]                    # an open three on row 7
TWO = [(3, 9), (3, 10)]                             # an open two on row 3
FAR = [(0, 0), (14, 14), (0, 14)]                   # stones that do nothing


# ---------- open threes ----------

def test_winning_fours_of_an_open_three():
    assert cells(winning_fours(board_of(THREE, FAR), 1)) == {(7, 4), (7, 8)}
    assert cells(winning_fours(board_of(FAR, THREE), 2)) == {(7, 4), (7, 8)}
    assert len(winning_fours(board_of(THREE, [(7, 4)]), 1)) == 0       # one end closed: only single fours
    assert len(winning_fours(board_of(TWO, []), 1)) == 0


def test_two_fours_at_once_win_too():
    """Two closed threes that cross: the shared point makes two fours, each with its own five point."""
    row, column = [(7, 1), (7, 2), (7, 3)], [(8, 4), (9, 4), (10, 4)]
    b = board_of(row + column, [(7, 0), (11, 4)])
    assert (7, 4) in cells(winning_fours(b, 1))


def test_defending_against_an_open_three():
    b = board_of(TWO + [(0, 0)], THREE)
    assert kind_of(b) == "defend"
    safe = {(r, c) for r in range(N) for c in range(N) if b[at(r, c)] == 0 and not is_blunder(b, at(r, c))}
    assert safe == {(7, 4), (7, 8)}      # right next to it; after (7, 9), (7, 4) still makes an open four
    assert is_blunder(b, at(3, 11))                                    # my own open three: loses


def test_race_is_won_by_the_open_four():
    b = board_of(THREE, [(3, 5), (3, 6), (3, 7)])
    assert kind_of(b) == "race"
    position = {"kind": "race", "board": b, "last_move": at(3, 7)}
    assert judge(position, (7, 8)) == {"kind": "race", "blunder": False, "wins": True}
    assert judge(position, (3, 8)) == {"kind": "race", "blunder": False, "wins": False}   # defends
    assert judge(position, (12, 12)) == {"kind": "race", "blunder": True, "wins": False}
    assert summary([judge(position, (7, 8)), judge(position, (12, 12))]) == {
        "race": {"positions": 2, "blunders": 1, "wins_at_once": 1}}


def test_positions_that_are_no_test():
    assert kind_of(board_of(TWO, FAR)) is None                         # no open three
    assert kind_of(board_of(THREE + [(7, 8)], [(3, 5), (3, 6), (3, 7)])) is None   # I can make five
    assert kind_of(board_of(FAR, THREE)) is None                       # nothing of mine to be tempted by
    two_threes = THREE + [(11, 5), (11, 6), (11, 7)]
    assert kind_of(board_of(TWO, two_threes)) is None                  # can't stop both: lost anyway


def test_find_positions_takes_one_per_game():
    race, defend = board_of(THREE, [(3, 5), (3, 6), (3, 7)]), board_of(TWO + [(0, 0)], THREE)
    rows = {"boards": np.stack([race, race, defend, race, board_of(TWO, FAR)]),
            "game_index": np.array([1, 1, 1, 2, 3]), "last_move": np.zeros(5, dtype=np.int16)}
    assert [p["kind"] for p in find_positions(rows, per_kind=10)] == ["race", "race", "defend"]
    assert [p["kind"] for p in find_positions(rows, per_kind=1)] == ["race", "defend"]


def test_board_for_the_players_shows_the_same_position():
    position = {"kind": "race", "board": board_of(THREE, FAR), "last_move": at(14, 14)}
    b = as_board(position)
    assert np.array_equal(mover_view(b), position["board"]) and b.history == [(14, 14)]
    assert isinstance(b, Board) and not b.is_valid((7, 5)) and b.is_valid((7, 8))


# ---------- matches ----------

class HerePool:
    """Plays in this process instead of in worker processes."""
    imap = imap_unordered = staticmethod(map)


def tiny_model(path, seed):
    torch.manual_seed(seed)
    net = GomokuNet(filters=8, blocks=1)
    cfg = {**{k: getattr(config, k) for k in SHAPE_KEYS}, "FILTERS": 8, "BLOCKS": 1}
    torch.save({"name": "tiny", "model": net.state_dict(), "config": cfg}, path)
    return str(path)


@pytest.fixture
def models(tmp_path):
    arena._players.clear()
    return tiny_model(tmp_path / "a.pt", 0), tiny_model(tmp_path / "b.pt", 1)


OPENINGS = [{"kind": "gomocup", "moves": [[7, 7], [7, 8], [8, 7]]},
            {"kind": "balanced", "moves": [[7, 7], [6, 8], [8, 8], [6, 6], [9, 9]]}]


def play(a, b, path, openings=OPENINGS):
    lines = []
    return arena.run_match(a, b, openings, path, HerePool(), simulations=4, progress=lines.append), lines


def test_a_network_against_itself_scores_exactly_half(models, tmp_path):
    """No randomness: with the colors swapped it plays the same game again, from the other side."""
    r, _ = play(models[0], models[0], tmp_path / "games.jsonl")
    assert r["games"] == 4 and r["score"] == 0.5 and r["wins"] == r["losses"] and r["margin"] == 0


def test_score_is_from_the_first_players_side(models, tmp_path):
    ab, _ = play(models[0], models[1], tmp_path / "ab.jsonl")
    ba, _ = play(models[1], models[0], tmp_path / "ba.jsonl")
    assert (ab["wins"], ab["losses"], ab["draws"]) == (ba["losses"], ba["wins"], ba["draws"])
    assert ab["score"] == pytest.approx(1 - ba["score"])
    assert ab["by_kind"]["gomocup"]["games"] == ab["by_kind"]["balanced"]["games"] == 2


def test_match_resumes_and_a_new_network_plays_again(models, tmp_path):
    path = tmp_path / "games.jsonl"
    full, _ = play(models[0], models[1], path)
    lines = path.read_text().splitlines()
    path.write_text("\n".join(lines[:3]) + "\n")                       # stopped after 3 of 4 games
    again, _ = play(models[0], models[1], path)
    assert again == full and len(path.read_text().splitlines()) == 4   # only the missing one was played
    tiny_model(tmp_path / "a.pt", 2)                                   # same file name, other network
    arena._players.clear()
    play(models[0], models[1], path)
    assert len(path.read_text().splitlines()) == 8


def test_score_and_margin_by_hand():
    games = [{"opening": o, "a_black": k == 0, "a_score": s}
             for o, pair in enumerate([(1, 1), (1, 0), (0.5, 0), (1, 0)]) for k, s in enumerate(pair)]
    r = arena.score_of(games)
    assert (r["wins"], r["losses"], r["draws"], r["score"]) == (4, 3, 1, round(4.5 / 8, 4))
    assert r["wins_as_black"] == 3 and r["wins_as_white"] == 1
    means = np.array([1, 0.5, 0.25, 0.5])
    assert r["margin"] == pytest.approx(1.96 * means.std(ddof=1) / 2, abs=1e-4)


def test_openings_are_made_once(models, tmp_path, monkeypatch):
    monkeypatch.setattr(config, "SERVE_MODEL", models[0])
    monkeypatch.setattr(config, "RECORDS", tmp_path / "records.jsonl")
    records = [{"moves": [[7, 7], [7, 8 + i], [8, 7], [1, 1]], "opening_len": 3} for i in (0, 1, 1)]
    config.RECORDS.write_text("\n".join(json.dumps(r) for r in records))
    path = tmp_path / "openings.json"
    openings = arena.arena_openings(path, HerePool(), count=6)
    assert [o["kind"] for o in openings] == ["gomocup"] * 2 + ["balanced"] * 4
    assert len({json.dumps(o["moves"]) for o in openings}) == 6
    monkeypatch.setattr(config, "RECORDS", tmp_path / "missing.jsonl")
    assert arena.arena_openings(path, HerePool(), count=6) == openings  # read from the file


# ---------- the best network ----------

def test_accepted_networks_are_kept_and_found(tmp_path):
    best = tmp_path / "best"
    assert best_model_path(0, best) == best_model_path(3, best) == config.SERVE_MODEL
    for round_no in (0, 2):
        candidate = tmp_path / f"candidate{round_no}.pt"
        candidate.write_bytes(b"network %d" % round_no)
        assert arena.accept(candidate, round_no, best) == best / f"best_r{round_no:03d}.pt"
        arena.accept(candidate, round_no, best)                        # again: fine, it's the same network
    assert best_model_path(0, best) == config.SERVE_MODEL              # round 0 was played by run1
    assert [best_model_path(r, best).name for r in (1, 2, 3)] == ["best_r000.pt", "best_r000.pt", "best_r002.pt"]
    with pytest.raises(SystemExit, match="another network"):
        arena.accept(tmp_path / "candidate2.pt", 0, best)
    assert (best / "best_r000.pt").read_bytes() == b"network 0"

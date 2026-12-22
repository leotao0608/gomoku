"""
Tests for cnn/self_play.py, with a tiny random network and few simulations (a game takes ~0.3 s).
Run from the gomoku folder (venv active):
    python -m pytest cnn/tests
"""
import json
import multiprocessing as mp

import numpy as np
import pytest
import torch

from cnn import config
from cnn.board import BLACK, WHITE, Board
from cnn.export_model import SHAPE_KEYS
from cnn.model import GomokuNet
from cnn.self_play import (CENTER, KINDS, N, balanced_start, game_seed, load_round, play_game, position_moves,
                           random_stones, run_round, search_value, start_kind, start_position,
                           visit_distribution)

SIMS = 4
OPENINGS = [[(7, 7), (7, 8), (8, 7)], [(7, 7), (6, 8), (8, 8), (6, 6), (9, 9)]]   # 3 and 5 stones
FOUR = [(7, 3), (0, 0), (7, 4), (0, 2), (7, 5), (0, 4), (7, 6), (0, 6)]          # Black to move, four on row 7


def tiny_net() -> GomokuNet:
    torch.manual_seed(0)
    return GomokuNet(filters=8, blocks=1).eval()


@pytest.fixture
def model_file(tmp_path):
    """A tiny network saved like export_model.py does, for run_round (it loads the model from a file)."""
    path = tmp_path / "tiny.pt"
    cfg = {**{k: getattr(config, k) for k in SHAPE_KEYS}, "FILTERS": 8, "BLOCKS": 1}
    torch.save({"name": "tiny", "model": tiny_net().state_dict(), "config": cfg}, path)
    return path


def quiet_run(*args, **kwargs):
    return run_round(*args, simulations=SIMS, progress=lambda line: None, **kwargs)


def same_games(a: dict, b: dict) -> bool:
    return all(np.array_equal(a[k], b[k]) for k in a)


# ---------- one game ----------

def test_game_is_legal_and_replays_to_its_result():
    g = play_game(tiny_net(), OPENINGS[1], seed=3, simulations=SIMS)
    assert g["moves"][:5] == [r * N + c for r, c in OPENINGS[1]]
    board = Board()
    for cell in g["moves"]:
        board.play(divmod(cell, N))                 # raises on an illegal move
    last = divmod(g["moves"][-1], N)
    if g["winner"]:
        assert board.check_win(last)
        assert g["winner"] == (BLACK if len(g["moves"]) % 2 == 1 else WHITE)   # who played the last stone
    else:
        assert board.is_full()
    assert g["plies"] == list(range(5, len(g["moves"])))     # every move after the opening, none before


def test_each_position_has_the_search_as_its_target():
    g = play_game(tiny_net(), [CENTER], seed=1, simulations=SIMS)
    for ply, forced, cells, counts in zip(g["plies"], g["forced"], g["cells"], g["counts"]):
        assert counts.sum() == (1 if forced else SIMS)        # every simulation went through one root move
        assert np.all(counts > 0)                             # only moves the search tried are kept
        assert g["moves"][ply] in cells                       # the move played was one of them


def test_value_is_the_result_for_the_side_to_move():
    g = play_game(tiny_net(), [CENTER], seed=2, simulations=SIMS)
    assert g["winner"] in (BLACK, WHITE)
    for ply, value in zip(g["plies"], g["value"]):
        to_move = BLACK if ply % 2 == 0 else WHITE
        assert value == (1 if to_move == g["winner"] else -1)
    assert g["value"][-1] == 1                                # the last move won the game


def test_forced_move_is_a_one_move_target():
    g = play_game(tiny_net(), FOUR, seed=0, simulations=SIMS)
    assert g["forced"] == [True] and g["winner"] == BLACK     # Black makes five at once
    assert divmod(int(g["cells"][0][0]), N) in [(7, 2), (7, 7)] and g["counts"][0].tolist() == [1]


def test_same_seed_same_game():
    net = tiny_net()
    a, b = (play_game(net, [CENTER], seed=5, simulations=SIMS) for _ in range(2))
    assert a["moves"] == b["moves"] and a["value"] == b["value"]
    assert all(np.array_equal(x, y) for x, y in zip(a["counts"], b["counts"]))
    others = {tuple(play_game(net, [CENTER], seed=s, simulations=SIMS)["moves"]) for s in range(6, 10)}
    assert len(others) > 1


# ---------- start positions ----------

def test_start_kinds_and_openings_in_turn():
    kinds = [start_kind(g, early_every=4) for g in range(16)]
    assert kinds == (["reply"] + ["opening"] * 3 + ["balanced"] + ["opening"] * 3) * 2
    starts = [start_position(g, g, OPENINGS, None, early_every=4) for g in range(16) if kinds[g] == "opening"]
    assert starts == [OPENINGS[i % 2] for i in range(12)]    # 0, 1, 0, 1, ... no opening skipped
    assert len({game_seed(r, g) for r in range(3) for g in range(50)}) == 150


def test_reply_start_is_the_center_and_any_neighbour():
    starts = [start_position(0, seed, OPENINGS, None) for seed in range(200)]
    assert all(len(s) == 2 and s[0] == CENTER for s in starts)
    replies = {s[1] for s in starts}
    assert len(replies) == 8                                  # all 8 neighbours occur, nothing else
    assert all(max(abs(r - 7), abs(c - 7)) == 1 for r, c in replies)
    assert start_position(0, 9, OPENINGS, None) == start_position(0, 9, OPENINGS, None)


def test_random_stones_are_legal_and_close_together():
    for seed in range(200):
        moves = random_stones(5, np.random.default_rng(seed))
        assert len(set(moves)) == 5 and moves[0] == CENTER
        for i, (r, c) in enumerate(moves[1:], start=1):
            assert 0 <= r < N and 0 <= c < N
            assert min(max(abs(r - a), abs(c - b)) for a, b in moves[:i]) <= 2


def test_balanced_start_keeps_only_even_positions():
    net = tiny_net()
    values = [abs(search_value(net, random_stones(3, np.random.default_rng(s)), 10)) for s in range(20)]
    limit = float(np.median(values))                          # so about half of the random starts are refused
    for seed in range(10):
        moves = balanced_start(net, np.random.default_rng(seed), stones=(3, 5), max_q=limit, simulations=10)
        assert len(moves) in (3, 5)
        assert abs(search_value(net, moves, 10)) <= limit


def test_balanced_start_gives_the_most_even_one_when_none_is_even():
    net, seed = tiny_net(), 4
    moves = balanced_start(net, np.random.default_rng(seed), stones=(3,), max_q=-1.0, simulations=10, tries=6)
    rng, seen = np.random.default_rng(seed), []
    for _ in range(6):                                        # the same 6 candidates again
        rng.choice((3,))
        seen.append(random_stones(3, rng))
    assert abs(search_value(net, moves, 10)) == min(abs(search_value(net, m, 10)) for m in seen)


# ---------- files, resume, several processes ----------

def test_saved_round_rebuilds_every_position(model_file, tmp_path):
    out = tmp_path / "round_000"
    stats = quiet_run(model_file, out, 0, 5, OPENINGS, workers=1, save_every=2)
    assert sorted(p.name for p in out.glob("part_*.npz")) == ["part_0000.npz", "part_0001.npz", "part_0002.npz"]
    data = load_round(out)
    assert sorted(data["game"].tolist()) == [0, 1, 2, 3, 4]
    assert stats["games"] == 5 and stats["positions"] == len(data["pos_ply"])
    assert [KINDS[k] for k in data["start_kind"]] == ["reply", "opening", "opening", "opening", "balanced"]
    assert [stats[f"{kind}_starts"]["games"] for kind in KINDS] == [3, 1, 1]
    assert json.loads((out / "stats.json").read_text())["games"] == 5
    for i in range(len(data["pos_ply"])):
        board = Board()
        for m in position_moves(data, i):
            board.play(m)
        target = visit_distribution(data, i)
        assert target.sum() == pytest.approx(1.0)
        assert np.all(target[board.grid.flatten() != 0] == 0)          # no target on an occupied point
        g = data["pos_game"][i]
        next_move = data["moves"][data["move_start"][g] + data["pos_ply"][i]]
        assert target[next_move] > 0                                    # the move played was searched


def test_resume_plays_only_the_missing_games(model_file, tmp_path):
    out = tmp_path / "round_000"
    quiet_run(model_file, out, 0, 3, OPENINGS, workers=1, save_every=2)
    first = load_round(out)
    stats = quiet_run(model_file, out, 0, 5, OPENINGS, workers=1, save_every=2)
    assert stats["last_run"]["games"] == 2                              # games 3 and 4 only
    data = load_round(out)
    assert sorted(data["game"].tolist()) == [0, 1, 2, 3, 4]             # nothing twice, nothing lost
    assert np.array_equal(data["moves"][:len(first["moves"])], first["moves"])   # old files untouched
    fresh = tmp_path / "fresh"
    quiet_run(model_file, fresh, 0, 5, OPENINGS, workers=1, save_every=2)
    assert same_games(load_round(fresh), data)                          # resumed = played in one go


def test_resume_with_other_settings_is_refused(model_file, tmp_path):
    out = tmp_path / "round_000"
    quiet_run(model_file, out, 0, 1, OPENINGS, workers=1)
    with pytest.raises(SystemExit, match="other settings"):
        run_round(model_file, out, 0, 2, OPENINGS, workers=1, simulations=SIMS + 1, progress=lambda line: None)


def test_worker_processes_play_the_same_games(model_file, tmp_path):
    """Each game depends only on its number: 2 processes save the same games as 1 (in another order)."""
    quiet_run(model_file, tmp_path / "one", 0, 4, OPENINGS, workers=1, save_every=10)
    quiet_run(model_file, tmp_path / "two", 0, 4, OPENINGS, workers=2, save_every=10)
    one, two = load_round(tmp_path / "one"), load_round(tmp_path / "two")
    assert same_games(one, two)                     # save_part sorts each file's games by number


def test_a_dead_worker_ends_with_an_error_instead_of_waiting_forever(model_file, tmp_path, monkeypatch):
    """The first finished game kills one of the two workers in the middle of its game."""
    monkeypatch.setattr(config, "SELFPLAY_STALL_MINUTES", 0.1)
    killed = []

    def kill_a_worker(line):
        if line.startswith("game") and not killed:
            killed.append(mp.active_children()[0])
            killed[0].kill()

    out = tmp_path / "round_000"
    with pytest.raises(SystemExit, match="a worker process probably died"):
        run_round(model_file, out, 0, 60, OPENINGS, workers=2, simulations=SIMS, progress=kill_a_worker)
    saved = set(load_round(out)["game"].tolist())
    assert killed and 0 < len(saved) < 60                      # the finished games are saved ...
    quiet_run(model_file, out, 0, 60, OPENINGS, workers=2)
    assert sorted(load_round(out)["game"].tolist()) == list(range(60))      # ... and only the others played

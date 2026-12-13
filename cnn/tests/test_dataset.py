"""
Tests for cnn/dataset.py on a small hand-made game (no real data needed).
Run from the gomoku folder (venv active):
    python -m pytest cnn/tests
"""
import numpy as np
import pytest
import torch

from cnn import config
from cnn.dataset import (GomokuDataset, build_split, elo_weight, encode_planes, game_rows,
                         load_split, save_split, split_games, transform_board, transform_index,
                         transform_point)

N = 15


def idx(r, c):
    return r * N + c


# Black: row 7, columns 3..7 (wins with the last move). White: row 14, columns 0, 2, 4, 6.
MOVES = [[7, 3], [14, 0], [7, 4], [14, 2], [7, 5], [14, 4], [7, 6], [14, 6], [7, 7]]
ELO = {"BLACKBOT": 2200.0, "WHITEBOT": 1700.0}


def record(winner="black", opening_len=2, moves=MOVES):
    return {"black": "BLACKBOT", "white": "WHITEBOT", "moves": moves, "opening_len": opening_len,
            "winner": winner, "n_moves": len(moves)}


def rows_of(rec, game_index=0, seed=0):
    return game_rows(rec, game_index, ELO, np.random.default_rng(seed))


# ---------- split ----------

def test_split_is_disjoint_and_complete():
    s = split_games(1000, seed=1)
    train, val, test = set(s["train"]), set(s["val"]), set(s["test"])
    assert not (train & val) and not (train & test) and not (val & test)   # no leakage
    assert train | val | test == set(range(1000))
    assert len(val) == 50 and len(test) == 50


def test_split_is_reproducible():
    a, b = split_games(500, seed=7), split_games(500, seed=7)
    for name in ("train", "val", "test"):
        assert np.array_equal(a[name], b[name])


# ---------- weights ----------

def test_elo_weight():
    assert elo_weight(config.ELO_HIGH) == pytest.approx(1.0)
    assert elo_weight(3000) == pytest.approx(1.0)
    assert elo_weight((config.ELO_LOW + config.ELO_HIGH) / 2) == pytest.approx(0.5)
    assert elo_weight(0) == pytest.approx(config.MIN_WEIGHT)


# ---------- game_rows ----------

def test_one_row_per_move_after_the_opening():
    rows = rows_of(record())
    assert len(rows["policy"]) == len(MOVES) - 2
    assert list(rows["policy"]) == [idx(r, c) for r, c in MOVES[2:]]
    assert list(rows["moves_to_end"]) == [len(MOVES) - i for i in range(2, len(MOVES))]
    assert set(rows["game_index"]) == {0}


def test_board_is_from_the_movers_view():
    rows = rows_of(record())
    # row 0 = move 2, Black to move: Black's (7,3) is "mine" (1), White's (14,0) is the opponent's (2)
    b = rows["boards"][0]
    assert b[idx(7, 3)] == 1 and b[idx(14, 0)] == 2
    assert np.count_nonzero(b) == 2                     # the board BEFORE move 2
    # row 1 = move 3, White to move: now White's stone is "mine"
    b = rows["boards"][1]
    assert b[idx(14, 0)] == 1 and b[idx(7, 3)] == 2 and b[idx(7, 4)] == 2
    assert np.count_nonzero(b) == 3


def test_label_point_is_empty_and_last_move_is_right():
    rows = rows_of(record())
    for k in range(len(rows["policy"])):
        assert rows["boards"][k][rows["policy"][k]] == 0
    assert rows["last_move"][0] == idx(14, 0)
    assert rows["last_move"][1] == idx(7, 4)


def test_value_is_from_the_movers_view():
    rows = rows_of(record("black"))
    assert list(rows["value"]) == [1, -1, 1, -1, 1, -1, 1]   # Black moves first after a 2-move opening
    rows = rows_of(record("white"))
    assert list(rows["value"]) == [-1, 1, -1, 1, -1, 1, -1]
    rows = rows_of(record("tie"))
    assert not rows["value"].any()


def test_weights_and_loser_last_plies():
    rows = rows_of(record("black"))
    # movers: B W B W B W B (moves 2..8); White = loser, Elo 1700 -> 0.5
    # White's moves 5 and 7 are within the last 4 plies (moves_to_end 4 and 2) -> * 0.3
    expected = [1.0, 0.5, 1.0, 0.5 * config.LOSER_WEIGHT, 1.0, 0.5 * config.LOSER_WEIGHT, 1.0]
    assert rows["weight"] == pytest.approx(expected)
    assert list(rows["mover_elo"]) == [2200, 1700, 2200, 1700, 2200, 1700, 2200]


def test_unknown_engine_gets_the_lowest_weight():
    rec = record()
    rec["white"] = "NOBODY"
    rows = rows_of(rec)
    assert rows["weight"][1] == pytest.approx(config.MIN_WEIGHT)


def test_value_mask():
    assert rows_of(record("black"))["value_mask"].sum() == min(config.VALUE_POS_PER_GAME, 7)
    assert rows_of(record(None))["value_mask"].sum() == 0      # no result -> no value rows
    # a long game: still at most VALUE_POS_PER_GAME value rows
    long_moves = [[r, c] for r in range(0, 15, 2) for c in range(15)][:40]
    assert rows_of(record("tie", moves=long_moves))["value_mask"].sum() == config.VALUE_POS_PER_GAME


def test_opening_longer_than_game_gives_no_rows():
    rows = rows_of(record(opening_len=len(MOVES)))
    assert len(rows["policy"]) == 0


def test_build_and_save_roundtrip(tmp_path):
    records = [record("black"), record("white")]
    rows = build_split(records, np.array([0, 1]), ELO, np.random.default_rng(0))
    assert len(rows["policy"]) == 14
    assert list(np.unique(rows["game_index"])) == [0, 1]
    save_split(rows, tmp_path / "x.npz")
    loaded = load_split(tmp_path / "x.npz")
    for key in rows:
        assert np.array_equal(rows[key], loaded[key])
        assert rows[key].dtype == loaded[key].dtype


# ---------- symmetries ----------

def test_k0_is_identity():
    a = np.arange(N * N).reshape(N, N)
    assert np.array_equal(transform_board(a, 0), a)
    assert transform_point(3, 5, 0) == (3, 5)


@pytest.mark.parametrize("k", range(8))
def test_point_and_board_transform_agree(k):
    # put one stone anywhere, transform the board: it must land where transform_point says
    for r in range(N):
        for c in range(N):
            board = np.zeros((N, N))
            board[r, c] = 1
            moved = transform_board(board, k)
            assert np.argwhere(moved == 1).tolist() == [list(transform_point(r, c, k))]


def test_eight_different_symmetries():
    # a point not on any symmetry line has 8 different images
    images = {transform_point(1, 3, k) for k in range(8)}
    assert len(images) == 8


def test_center_never_moves():
    assert all(transform_point(7, 7, k) == (7, 7) for k in range(8))


def test_transform_index_keeps_minus_one():
    assert transform_index(-1, 5) == -1


# ---------- planes and the torch Dataset ----------

def test_encode_planes():
    board = np.zeros(N * N, dtype=np.uint8)
    board[idx(7, 7)] = 1
    board[idx(7, 8)] = 2
    x = encode_planes(board, idx(7, 8))
    assert x.shape == (config.PLANES, N, N) and x.dtype == np.float32
    assert x[0].sum() == 1 and x[0, 7, 7] == 1
    assert x[1].sum() == 1 and x[1, 7, 8] == 1
    assert x[2].sum() == 1 and x[2, 7, 8] == 1
    assert x[3].min() == 1


def test_symmetry_keeps_label_consistent():
    # after any symmetry, the label still points at an empty point, and the last-move plane
    # moves the same way as the label
    rows = rows_of(record())
    for i in range(len(rows["policy"])):
        x = encode_planes(rows["boards"][i], int(rows["last_move"][i]))
        for k in range(8):
            xk = transform_board(x, k)
            label = transform_index(int(rows["policy"][i]), k)
            r, c = divmod(label, N)
            assert xk[0, r, c] == 0 and xk[1, r, c] == 0
            lr, lc = divmod(transform_index(int(rows["last_move"][i]), k), N)
            assert xk[2, lr, lc] == 1


def test_dataset_items():
    rows = rows_of(record())
    for augment in (False, True):
        ds = GomokuDataset(rows, augment=augment)
        assert len(ds) == 7
        x, policy, value, value_mask, weight = ds[0]
        assert x.shape == (config.PLANES, N, N) and x.dtype == torch.float32
        assert policy.dtype == torch.long and 0 <= int(policy) < N * N
        r, c = divmod(int(policy), N)
        assert x[0, r, c] == 0 and x[1, r, c] == 0          # label on an empty point
        assert float(value) == 1.0 and float(weight) == pytest.approx(1.0)
    x, policy, *_ = GomokuDataset(rows, augment=False)[0]
    assert int(policy) == idx(7, 4)

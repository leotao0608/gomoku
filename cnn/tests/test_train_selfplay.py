"""
Tests for cnn/train_selfplay.py, with a tiny network and a few tiny self-play games.
Run from the gomoku folder (venv active):
    python -m pytest cnn/tests
"""
import json

import numpy as np
import pytest
import torch

from cnn import config
from cnn.board import BLACK, Board
from cnn.dataset import encode_planes, transform_board, transform_index
from cnn.evaluate import mover_view
from cnn.export_model import SHAPE_KEYS, load_exported
from cnn.model import GomokuNet
from cnn.self_play import CENTER, load_round, play_game, position_moves, save_part, visit_distribution
from cnn.train import policy_loss
from cnn.train_selfplay import (concat_rows, evaluate_selfplay, gomocup_rows, is_held_out, load_window,
                                make_batch, selfplay_rows, soft_policy_loss, train_candidate, unique_games)

N = 15
CELLS = N * N
SIMS = 4


def tiny_net() -> GomokuNet:
    torch.manual_seed(0)
    return GomokuNet(filters=8, blocks=1).eval()


@pytest.fixture(scope="module")
def selfplay_dir(tmp_path_factory):
    """round_000 with 6 games: numbers 0-4, and number 5, an exact copy of game 1."""
    folder = tmp_path_factory.mktemp("selfplay")
    net = tiny_net()
    games = [{**play_game(net, [CENTER], seed=1 if g == 5 else g, simulations=SIMS),
              "game": g, "kind": "opening"} for g in range(6)]
    (folder / "round_000").mkdir()
    save_part(folder / "round_000" / "part_0000.npz", games[3:])      # not in the order of their numbers
    save_part(folder / "round_000" / "part_0001.npz", games[:3])
    return folder


@pytest.fixture(scope="module")
def data(selfplay_dir):
    return load_round(selfplay_dir / "round_000")


@pytest.fixture
def model_file(tmp_path):
    path = tmp_path / "tiny.pt"
    cfg = {**{k: getattr(config, k) for k in SHAPE_KEYS}, "FILTERS": 8, "BLOCKS": 1}
    torch.save({"name": "tiny", "model": tiny_net().state_dict(), "config": cfg}, path)
    return path


def gomocup_split(count: int, seed: int = 0) -> dict:
    """Rows like dataset.py writes them: random stones, a random legal move."""
    rng = np.random.default_rng(seed)
    boards = np.zeros((count, CELLS), dtype=np.uint8)
    policy, last = np.zeros(count, dtype=np.int16), np.zeros(count, dtype=np.int16)
    for i in range(count):
        points = rng.choice(CELLS, size=9, replace=False)
        boards[i, points[:4]], boards[i, points[4:8]] = 1, 2
        last[i], policy[i] = points[7], points[8]
    return {"boards": boards, "last_move": last, "policy": policy,
            "value": rng.choice([-1, 1], size=count).astype(np.int8), "value_mask": rng.random(count) < 0.2,
            "weight": rng.uniform(0.1, 1, count).astype(np.float32),
            "mover_elo": np.full(count, 2300, dtype=np.float32)}


# ---------- rows ----------

def test_rows_match_the_replayed_games(data):
    order = list(range(len(data["game"])))
    rows = selfplay_rows(data, order, round_no=0, value_per_game=None)
    assert len(rows["value"]) == len(data["pos_ply"])
    for i in range(len(data["pos_ply"])):                     # order = file order, so row i = position i
        board = Board()
        for m in position_moves(data, i):
            board.play(m)
        assert np.array_equal(rows["boards"][i], mover_view(board).ravel())   # mine = the side to move
        r, c = board.history[-1]
        assert rows["last_move"][i] == r * N + c
        assert np.allclose(rows["visits"][i] / rows["visits"][i].sum(), visit_distribution(data, i))
        winner = data["winner"][data["pos_game"][i]]
        assert rows["value"][i] == (0 if winner == 0 else 1 if winner == board.current_player() else -1)
    assert rows["value_mask"].all()


def test_value_targets_only_for_a_few_positions_per_game(data):
    for g in range(len(data["game"])):
        rows = selfplay_rows(data, [g], round_no=0, value_per_game=8)
        assert rows["value_mask"].sum() == min(8, len(rows["value"]))
        again = selfplay_rows(data, [g], round_no=0, value_per_game=8)
        assert np.array_equal(rows["value_mask"], again["value_mask"])


def test_copies_are_used_once(data):
    numbers = [int(data["game"][g]) for g in unique_games(data)]
    assert numbers == [0, 1, 2, 3, 4]                         # by number, and 5 (= game 1) is gone


def test_held_out_games_stay_the_same():
    first = [is_held_out(0, g) for g in range(4000)]
    assert first == [is_held_out(0, g) for g in range(4000)]
    assert 0.035 < np.mean(first) < 0.065                     # about VAL_FRACTION = 5%
    assert first != [is_held_out(1, g) for g in range(4000)]


def test_window_splits_whole_games(selfplay_dir, data, monkeypatch):
    monkeypatch.setattr("cnn.train_selfplay.is_held_out", lambda round_no, game: game == 2)
    train, held_out = load_window(selfplay_dir, [0], progress=lambda line: None)
    lengths = {int(data["game"][g]): int((data["pos_game"] == g).sum()) for g in range(len(data["game"]))}
    assert len(held_out["value"]) == lengths[2]
    assert len(train["value"]) == lengths[0] + lengths[1] + lengths[3] + lengths[4]


def test_unfinished_round_is_refused(selfplay_dir):
    with pytest.raises(SystemExit, match="only 6 of 2000 games"):
        load_window(selfplay_dir, [0], min_games=2000, progress=lambda line: None)


# ---------- batches and loss ----------

def test_batch_equals_the_stage_1_code_in_every_symmetry(data):
    """x, last move and target all turn together, exactly like dataset.py's own functions."""
    rows = concat_rows([selfplay_rows(data, [0], 0), gomocup_rows(gomocup_split(20), np.arange(20))])
    index = np.arange(len(rows["value"]) - 24, len(rows["value"]))     # the last 4 self-play rows + Gomocup
    for k in range(8):
        x, target, value, mask, weight = make_batch(rows, index, np.full(len(index), k))
        for j, i in enumerate(index):
            planes = encode_planes(rows["boards"][i], int(rows["last_move"][i]))
            assert np.array_equal(x[j].numpy(), transform_board(planes, k))
            best = transform_index(int(rows["visits"][i].argmax()), k)
            assert target[j].argmax() == best
        assert torch.allclose(target.sum(1), torch.ones(len(index)))
        occupied = (x[:, 0] + x[:, 1]).flatten(1) > 0
        assert (target[occupied] == 0).all()                  # never a target on an occupied point


def test_each_row_gets_its_own_symmetry(data):
    rows = selfplay_rows(data, [0], 0)
    index, symmetry = np.zeros(8, dtype=np.int64) + 3, np.arange(8)
    mixed = make_batch(rows, index, symmetry)[1]
    for k in range(8):
        assert torch.equal(mixed[k], make_batch(rows, index[:1], symmetry[k:k + 1])[1][0])


def test_soft_loss_equals_stage_1_loss_for_played_moves():
    """Gomocup rows give exactly the loss of train.py, label smoothing included."""
    split = gomocup_split(16)
    x, target, _, _, weight = make_batch(gomocup_rows(split, np.arange(16)), np.arange(16), np.zeros(16, dtype=int))
    logits, _ = tiny_net()(x)
    expected = policy_loss(logits, torch.from_numpy(split["policy"].astype(np.int64)), weight, config.LABEL_SMOOTH)
    assert soft_policy_loss(logits, target, weight).item() == pytest.approx(expected.item(), rel=1e-5)


def test_soft_loss_by_hand_and_lowest_at_the_target():
    target = torch.zeros(1, CELLS)
    target[0, :3] = torch.tensor([0.6, 0.25, 0.15])
    even = soft_policy_loss(torch.zeros(1, CELLS), target, torch.ones(1))
    assert even.item() == pytest.approx(np.log(CELLS), rel=1e-5)       # all points equally likely
    perfect = torch.full((1, CELLS), -1e9)
    perfect[0, :3] = torch.log(target[0, :3])
    entropy = -(0.6 * np.log(0.6) + 0.25 * np.log(0.25) + 0.15 * np.log(0.15))
    assert soft_policy_loss(perfect, target, torch.ones(1)).item() == pytest.approx(entropy, rel=1e-5)


# ---------- training ----------

def test_training_learns_and_saves_a_playable_candidate(data, model_file, tmp_path):
    before = model_file.read_bytes()
    rows = selfplay_rows(data, unique_games(data), 0)
    log = train_candidate(model_file, rows, rows, gomocup_split(200), gomocup_split(50, seed=1), tmp_path / "out",
                          name="candidate_r000", epochs=6, lr=3e-3, batch=32, progress=lambda line: None)
    assert [e["epoch"] for e in log] == list(range(7))                 # 0 = before training
    assert min(e["held_out_gap"] for e in log) >= 0
    assert log[-1]["held_out_policy"] < log[0]["held_out_policy"] - 0.2   # it learns its own data
    model, meta = load_exported(tmp_path / "out" / "candidate.pt")
    best = min(log[1:], key=lambda e: e["held_out_loss"])
    assert meta["epoch"] == best["epoch"] and meta["name"] == "candidate_r000"
    assert evaluate_selfplay(model, rows)["loss"] == pytest.approx(best["held_out_loss"], abs=1e-4)
    assert play_game(model, [CENTER], seed=0, simulations=SIMS)["winner"] in (0, 1, 2)
    assert model_file.read_bytes() == before                           # the best network is untouched
    lines = (tmp_path / "out" / "train_log.jsonl").read_text().splitlines()
    assert [json.loads(line)["epoch"] for line in lines] == list(range(7))


def test_black_and_white_see_their_own_result(data):
    """In a decisive game the value target flips every ply, starting from who moves."""
    g = int(np.flatnonzero(data["winner"] != 0)[0])
    rows = selfplay_rows(data, [g], 0, value_per_game=None)
    white_first = 1 if data["winner"][g] != BLACK else -1              # position 0: one stone, White to move
    assert rows["value"].tolist() == [white_first * (-1) ** i for i in range(len(rows["value"]))]

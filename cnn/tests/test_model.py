"""
Tests for cnn/model.py and the losses in cnn/train.py.
Run from the gomoku folder (venv active):
    python -m pytest cnn/tests
"""
import math

import numpy as np
import pytest
import torch
import torch.nn.functional as F

from cnn import config
from cnn.dataset import encode_planes
from cnn.model import MASKED, GomokuNet, count_parameters
from cnn.train import evaluate, policy_loss, subset, value_loss

N = 15


def batch_with_stones(n=4):
    """n inputs; input i has my stone at (7, 7) and the opponent's at (7, 8 + i % 3)."""
    xs = []
    for i in range(n):
        board = np.zeros(N * N, dtype=np.uint8)
        board[7 * N + 7] = 1
        board[7 * N + 8 + i % 3] = 2
        xs.append(encode_planes(board, 7 * N + 8 + i % 3))
    return torch.from_numpy(np.stack(xs))


# ---------- model ----------

def test_output_shapes_and_value_range():
    torch.manual_seed(0)
    model = GomokuNet().eval()
    logits, value = model(batch_with_stones(5))
    assert logits.shape == (5, N * N)
    assert value.shape == (5,)
    assert (value >= -1).all() and (value <= 1).all()


def test_occupied_points_get_zero_probability():
    model = GomokuNet().eval()
    x = batch_with_stones(3)
    logits, _ = model(x)
    p = torch.softmax(logits, dim=1)
    assert torch.allclose(p.sum(1), torch.ones(3))
    assert (p[:, 7 * N + 7] == 0).all()                      # my stone
    for i in range(3):
        assert p[i, 7 * N + 8 + i] == 0                      # the opponent's stone
        assert (logits[i] > MASKED / 2).sum() == N * N - 2   # every other point is legal


def test_parameter_count_small_config():
    # 4 blocks x 32 filters: the policy dense layer (450 -> 225) is the biggest part
    n = count_parameters(GomokuNet(filters=32, blocks=4))
    assert 150_000 < n < 250_000


def test_bigger_config_builds():
    model = GomokuNet(filters=64, blocks=6).eval()
    logits, value = model(batch_with_stones(2))
    assert logits.shape == (2, N * N)


# ---------- losses ----------

def test_policy_loss_without_smoothing_is_cross_entropy():
    torch.manual_seed(0)
    logits = torch.randn(6, N * N)
    target = torch.randint(N * N, (6,))
    ones = torch.ones(6)
    assert policy_loss(logits, target, ones) == pytest.approx(float(F.cross_entropy(logits, target)), rel=1e-5)


def test_policy_loss_is_weighted_mean():
    logits = torch.zeros(2, N * N)
    logits[0, 0] = 10.0                                     # row 0 is confident and right
    target = torch.tensor([0, 0])
    nll = F.cross_entropy(logits, target, reduction="none")
    w = torch.tensor([1.0, 3.0])
    expected = float((nll[0] * 1 + nll[1] * 3) / 4)
    assert policy_loss(logits, target, w) == pytest.approx(expected, rel=1e-5)


def test_smoothing_ignores_occupied_points():
    # uniform over the legal points + smoothing must give exactly log(number of legal points),
    # and stay finite although occupied points have logit -1e9
    logits = torch.zeros(1, N * N)
    logits[0, :10] = MASKED                                 # 10 occupied points
    target = torch.tensor([50])
    loss = policy_loss(logits, target, torch.ones(1), smoothing=0.05)
    assert math.isfinite(float(loss))
    assert float(loss) == pytest.approx(math.log(N * N - 10), rel=1e-5)


def test_value_loss_uses_only_masked_rows():
    v = torch.tensor([0.5, -1.0, 0.0])
    z = torch.tensor([1.0, 1.0, -1.0])
    mask = torch.tensor([1.0, 0.0, 1.0])
    assert value_loss(v, z, mask) == pytest.approx((0.25 + 1.0) / 2)
    assert value_loss(v, z, torch.zeros(3)) == 0


# ---------- training works at all ----------

def fake_rows(n=64, seed=0):
    """n random positions; the label is a random empty point."""
    rng = np.random.default_rng(seed)
    boards = np.zeros((n, N * N), dtype=np.uint8)
    policy = np.zeros(n, dtype=np.int16)
    for i in range(n):
        cells = rng.choice(N * N, size=7, replace=False)
        boards[i, cells[:3]] = 1
        boards[i, cells[3:6]] = 2
        policy[i] = cells[6]
    return {
        "boards": boards, "last_move": np.full(n, -1, dtype=np.int16), "policy": policy,
        "value": rng.choice([-1, 1], size=n).astype(np.int8), "value_mask": np.ones(n, dtype=bool),
        "weight": np.ones(n, dtype=np.float32), "mover_elo": np.full(n, 2500, dtype=np.float32),
        "moves_to_end": np.ones(n, dtype=np.int16), "game_index": np.arange(n, dtype=np.int32),
    }


def test_loss_goes_down_when_overfitting_a_tiny_batch():
    torch.manual_seed(0)
    rows = fake_rows(32)
    x = torch.from_numpy(np.stack([encode_planes(rows["boards"][i], -1) for i in range(32)]))
    target = torch.from_numpy(rows["policy"].astype(np.int64))
    z = torch.from_numpy(rows["value"].astype(np.float32))
    mask, w = torch.ones(32), torch.ones(32)
    model = GomokuNet(filters=16, blocks=1)
    opt = torch.optim.Adam(model.parameters(), lr=1e-2)

    def loss_now():
        logits, v = model(x)
        return policy_loss(logits, target, w) + value_loss(v, z, mask)

    first = loss_now().item()
    for _ in range(60):
        loss = loss_now()
        opt.zero_grad()
        loss.backward()
        opt.step()
    assert loss_now().item() < first / 2


def test_evaluate_returns_sane_metrics():
    model = GomokuNet(filters=16, blocks=1)
    m = evaluate(model, fake_rows(40), batch=16)
    assert 0 <= m["top1"] <= m["top3"] <= 1
    assert 0 <= m["strong_top1"] <= m["strong_top3"] <= 1     # all fake rows are "strong"
    assert m["policy_loss"] > 0 and m["value_loss"] >= 0
    assert 0 <= m["value_sign"] <= 1


def test_subset_is_reproducible():
    rows = fake_rows(50)
    a, b = subset(rows, 10, seed=3), subset(rows, 10, seed=3)
    assert len(a["policy"]) == 10
    assert np.array_equal(a["game_index"], b["game_index"])
    assert subset(rows, None, seed=3) is rows

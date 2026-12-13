"""
Tests for cnn/mcts_nn.py. Most use a fake network with fixed outputs, so the expected search is known.
Run from the gomoku folder (venv active):
    python -m pytest cnn/tests
"""
import numpy as np
import pytest
import torch
from torch import nn

from cnn.board import Board
from cnn.mcts_nn import MCTS, NetMCTSPlayer, Node, copy_board, forced_move
from cnn.model import MASKED, GomokuNet

N = 15


class FakeNet(nn.Module):
    """Same outputs as GomokuNet: logits = `bias` (occupied points masked), value = `value` always."""

    def __init__(self, bias=None, value: float = 0.0) -> None:
        super().__init__()
        self.bias = torch.zeros(N * N) if bias is None else torch.as_tensor(bias, dtype=torch.float32)
        self.value = value

    def forward(self, x):
        occupied = (x[:, 0] + x[:, 1]).flatten(1) > 0
        logits = self.bias.expand(len(x), -1).masked_fill(occupied, MASKED)
        return logits, torch.full((len(x),), self.value)


def board_from(moves):
    b = Board()
    for m in moves:
        b.play(m)
    return b


def peaked(*cells, height=5.0):
    bias = torch.zeros(N * N)
    for r, c in cells:
        bias[r * N + c] = height
    return bias


QUIET = [(7, 7), (0, 0), (8, 8), (0, 14)]   # a few stones, no threats anywhere


# ---------- one node ----------

def test_expand_keeps_most_likely_children():
    m = MCTS(FakeNet(peaked((6, 6))), max_children=10)
    node = Node()
    v = m.expand(node, board_from(QUIET))
    assert v == 0.0 and node.expanded
    assert len(node.moves) == 10
    assert node.moves[0] == 6 * N + 6                       # the highest prior comes first
    assert node.priors.sum() == pytest.approx(1.0)
    assert 7 * N + 7 not in node.moves                      # occupied points are never children


def test_select_prefers_prior_then_value():
    m = MCTS(FakeNet(), c_puct=1.5, fpu_reduction=0.2)
    node = Node()
    node.moves = np.array([0, 1])
    node.priors = np.array([0.9, 0.1])
    node.child_n = np.zeros(2, dtype=np.int64)
    node.child_w = np.zeros(2)
    node.children = [None, None]
    node.n = 1
    assert m.select(node) == 0                              # nothing visited: the higher prior
    node.child_n[:] = [10, 1]
    node.child_w[:] = [-8.0, 1.0]                           # child 0 turned out bad (Q = -0.8), child 1 good
    node.n = 12
    assert m.select(node) == 1


# ---------- signs and counts ----------

def test_backup_flips_the_sign():
    # the network says +0.5 for the side to move everywhere
    m = MCTS(FakeNet(value=0.5), simulations=0)
    b = board_from(QUIET)
    root = m.search(b)
    m.simulate(root, b)                                     # goes into one child and evaluates it
    i = int(np.argmax(root.child_n))
    # +0.5 is for the OPPONENT (side to move in the child) -> -0.5 for the player choosing at the root
    assert root.child_w[i] == pytest.approx(-0.5)
    m.simulate(root, b)                                     # PUCT: a different child or a grandchild
    assert root.child_w.sum() == pytest.approx(-1.0) or root.child_w.sum() == pytest.approx(0.0)


def test_grandchild_value_comes_back_positive():
    # one child only (max_children=1): the 2nd simulation reaches a grandchild, whose +0.5 is for
    # the root player again (two flips)
    m = MCTS(FakeNet(value=0.5), simulations=2, max_children=1)
    root = m.search(board_from(QUIET))
    assert root.child_n[0] == 2
    assert root.child_w[0] == pytest.approx(-0.5 + 0.5)


def test_visits_add_up_and_board_is_unchanged():
    b = board_from(QUIET)
    before = (b.grid.copy(), list(b.moves()), b.current_player())
    root = MCTS(FakeNet(), simulations=50).search(b)
    assert root.child_n.sum() == 50
    assert root.n == 51                                     # + the expansion of the root
    assert np.array_equal(b.grid, before[0]) and b.moves() == before[1] and b.current_player() == before[2]


def test_copy_board_is_independent():
    b = board_from(QUIET)
    c = copy_board(b)
    c.play((3, 3))
    assert b.at(3, 3) == 0 and len(b.moves()) == 4


# ---------- forced moves and proven results ----------

FOUR = [(7, 3), (0, 0), (7, 4), (0, 2), (7, 5), (0, 4), (7, 6), (0, 6)]   # Black to move, four on row 7


def test_forced_win_and_block():
    assert forced_move(board_from(FOUR)) in [(7, 2), (7, 7)]
    block = [(7, 3), (7, 2), (7, 4), (0, 0), (7, 5), (0, 2), (7, 6)]     # White to move, must play (7, 7)
    assert forced_move(board_from(block)) == (7, 7)
    assert forced_move(board_from(QUIET)) is None


def test_proven_nodes_need_no_network():
    m = MCTS(FakeNet())
    node = Node()
    assert m.expand(node, board_from(FOUR)) == 1.0 and node.terminal == 1.0
    # White to move facing an open four (two five points): lost
    open_four = [(7, 3), (0, 0), (7, 4), (0, 2), (7, 5), (0, 4), (7, 6)]
    node = Node()
    assert m.expand(node, board_from(open_four)) == -1.0 and node.terminal == -1.0
    assert m.network_calls == 0


def test_single_block_is_the_only_child():
    block = [(7, 3), (7, 2), (7, 4), (0, 0), (7, 5), (0, 2), (7, 6)]
    m = MCTS(FakeNet(peaked((3, 3), height=20.0)))         # the network "wants" (3, 3); the block wins
    node = Node()
    m.expand(node, board_from(block))
    assert list(node.moves) == [7 * N + 7]


def test_finds_win_in_two_with_an_uninformed_network():
    # Black to move with an open three on row 7 (cols 5..7); (7, 4) or (7, 8) makes an open four,
    # after which White can't stop five. A uniform network gives no hint: the search must find it.
    # fpu_reduction=0: with uniform priors (1/219 each), FPU 0.2 would keep the search in the first
    # moves it tried (an unvisited move scores -0.2 + a tiny bonus); a real network has peaked priors.
    moves = [(7, 5), (0, 0), (7, 6), (0, 2), (7, 7), (0, 4)]
    m = MCTS(FakeNet(), simulations=800, max_children=N * N, fpu_reduction=0.0)
    root = m.search(board_from(moves))
    best = int(root.moves[np.argmax(root.child_n)])
    assert divmod(best, N) in [(7, 4), (7, 8), (7, 3), (7, 9)]
    q = root.child_w / np.maximum(root.child_n, 1)
    assert q[np.argmax(root.child_n)] == pytest.approx(1.0)   # proven: every visit came back as a win


# ---------- the player ----------

def test_player_is_deterministic_and_legal():
    torch.manual_seed(0)
    model = GomokuNet(filters=8, blocks=1)
    p = NetMCTSPlayer(model, simulations=30)
    b = board_from(QUIET)
    m1, m2 = p.choose(b), p.choose(b)
    assert m1 == m2 and b.is_valid(m1)
    assert p.last["simulations"] == 30 and not p.last["forced"]


def test_player_plays_forced_moves_without_search():
    p = NetMCTSPlayer(FakeNet(), simulations=1000)
    assert p.choose(board_from(FOUR)) in [(7, 2), (7, 7)]
    assert p.last["forced"]


def test_self_play_game_is_legal():
    from cnn.evaluate import play_game
    torch.manual_seed(0)
    p = NetMCTSPlayer(GomokuNet(filters=8, blocks=1), simulations=8)
    winner, moves = play_game(p, p, [(7, 7), (7, 8), (8, 7)])
    assert winner in ("black", "white", "tie")
    assert len(set(moves)) == len(moves)

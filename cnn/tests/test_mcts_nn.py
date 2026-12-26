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


# ---------- stopping early (the website) ----------

def test_stop_early_plays_the_same_moves_with_fewer_simulations():
    torch.manual_seed(0)
    model = GomokuNet(filters=8, blocks=1)
    full, early = NetMCTSPlayer(model, simulations=60), NetMCTSPlayer(model, simulations=60, stop_early=True)
    b, saved = board_from(QUIET), 0
    for _ in range(12):
        move = full.choose(b)
        assert early.choose(b) == move
        if full.last["forced"]:
            break
        assert full.last["simulations"] == 60               # off by default: all of them
        saved += 60 - early.last["simulations"]
        b.play(move)
    assert saved > 0


@pytest.mark.parametrize("visits, left, final", [
    ([30, 10, 5], 19, True),        # the second one can reach 29 at most
    ([30, 10, 5], 20, False),       # ... 30: a tie, so not certain
    ([10, 30, 5], 19, True),        # the order of the moves doesn't matter
    ([45], 0, False),               # only one move: nothing to choose, search on for a good estimate
])
def test_when_the_choice_is_final(visits, left, final):
    root = Node()
    root.child_n = np.array(visits)
    root.n = sum(visits) + 1
    assert MCTS.decided(root, left) is final


# ---------- self-play randomness (stage 4): root noise + temperature ----------

class NoRandom:
    """A random generator that must never be used: proves that 'off' means no randomness at all."""

    def dirichlet(self, *args, **kwargs):
        raise AssertionError("noise was used although it is off")

    def choice(self, *args, **kwargs):
        raise AssertionError("temperature was used although it is off")


def small_net():
    torch.manual_seed(0)
    return GomokuNet(filters=8, blocks=1)


def play_moves(player, start, count):
    """`count` moves of the player against itself from `start`; the list of moves played."""
    b = board_from(start)
    played = []
    for _ in range(count):
        m = player.choose(b)
        b.play(m)
        played.append(m)
    return played


def test_off_by_default_means_no_randomness():
    m = MCTS(FakeNet(peaked((6, 6))), simulations=20, rng=NoRandom())
    m.search(board_from(QUIET))                              # would raise if the noise were drawn
    p = NetMCTSPlayer(small_net(), simulations=20)
    p.rng = p.mcts.rng = NoRandom()
    play_moves(p, QUIET, 3)                                  # ... or a move were drawn by temperature


def test_off_plays_exactly_as_before():
    net = small_net()
    before = play_moves(NetMCTSPlayer(net, simulations=20), QUIET, 4)
    off = play_moves(NetMCTSPlayer(net, simulations=20, noise=0.0, temperature_moves=0, seed=123), QUIET, 4)
    assert off == before


def test_noise_mixes_into_the_root_priors_only():
    clean = MCTS(FakeNet(peaked((6, 6))), simulations=10).search(board_from(QUIET))
    noisy_mcts = MCTS(FakeNet(peaked((6, 6))), simulations=10, noise=0.25, rng=np.random.default_rng(0))
    noisy = noisy_mcts.search(board_from(QUIET))
    assert noisy.priors.sum() == pytest.approx(1.0)          # still a probability distribution
    assert not np.allclose(noisy.priors, clean.priors)
    assert np.all(noisy.priors >= 0.75 * clean.priors - 1e-12)   # 75% of the network's prior is kept
    child = next(c for c in noisy.children if c is not None and c.expanded)
    child_clean = MCTS(FakeNet(peaked((6, 6))), simulations=1)
    reference = Node()
    b = board_from(QUIET)
    b.play(divmod(int(noisy.moves[noisy.children.index(child)]), N))
    child_clean.expand(reference, b)
    assert np.allclose(child.priors, reference.priors)       # deeper nodes: the network's priors, no noise


def test_same_seed_same_game_other_seed_other_game():
    net = small_net()

    def game(seed):
        p = NetMCTSPlayer(net, simulations=20, noise=0.25, temperature_moves=10, seed=seed)
        return play_moves(p, QUIET, 6)

    assert game(7) == game(7)
    assert len({tuple(game(s)) for s in range(5)}) > 1       # different seeds: not all the same game


def test_temperature_draws_only_searched_moves_then_stops():
    net = small_net()
    for seed in range(5):
        p = NetMCTSPlayer(net, simulations=20, temperature_moves=len(QUIET) + 1, seed=seed)
        b = board_from(QUIET)
        m = p.choose(b)                                      # 4 stones < 5: drawn by visits
        drawn = dict(zip(p.last["visit_moves"].tolist(), p.last["visit_counts"].tolist()))
        assert drawn[m[0] * N + m[1]] > 0                    # never a move the search didn't visit
    b.play(m)
    after = NetMCTSPlayer(net, simulations=20, temperature_moves=len(QUIET) + 1, seed=0)
    greedy = NetMCTSPlayer(net, simulations=20)
    assert after.choose(b) == greedy.choose(b)               # 5 stones: back to the most visited move


def test_visit_distribution_is_kept_for_training():
    p = NetMCTSPlayer(FakeNet(peaked((6, 6))), simulations=30)
    p.choose(board_from(QUIET))
    assert p.last["visit_counts"].sum() == 30                # every simulation went through one root child
    assert len(p.last["visit_moves"]) == len(p.last["visit_counts"])
    p.choose(board_from(FOUR))                               # forced: the target is the forced move only
    assert p.last["forced"] and p.last["visit_counts"].tolist() == [1]
    assert divmod(int(p.last["visit_moves"][0]), N) == p.last["move"]

"""
Tests for cnn/evaluate.py (an untrained network is enough: these test the plumbing, not strength).
Run from the gomoku folder (venv active):
    python -m pytest cnn/tests
"""
import numpy as np
import pytest
import torch

from cnn.board import BLACK, WHITE, Board
from cnn.evaluate import (ENGINE, EnginePlayer, NetPlayer, RandomNearPlayer, five_points,
                          gomocup_openings, match, mover_view, play_game, position_hashes)
from cnn.model import GomokuNet

N = 15


def random_board(seed: int, n_moves: int = 30) -> Board:
    """Random moves in a 7x7 area, so fours (and five points) are common."""
    rng = np.random.default_rng(seed)
    b = Board()
    while len(b.moves()) < n_moves:
        m = (int(rng.integers(4, 11)), int(rng.integers(4, 11)))
        if b.is_valid(m):
            b.play(m)
    return b


@pytest.fixture(scope="module")
def model():
    torch.manual_seed(0)
    return GomokuNet(filters=8, blocks=1).eval()


# ---------- five_points ----------

@pytest.mark.parametrize("seed", range(20))
def test_five_points_agree_with_board_would_win(seed):
    b = random_board(seed)
    view = mover_view(b)
    me, them = b.current_player(), (WHITE if b.current_player() == BLACK else BLACK)
    mine, theirs = five_points(view[None], 1)[0], five_points(view[None], 2)[0]
    for r in range(N):
        for c in range(N):
            if b.is_valid((r, c)):
                assert mine[r * N + c] == b.would_win((r, c), me)
                assert theirs[r * N + c] == b.would_win((r, c), them)
            else:
                assert not mine[r * N + c] and not theirs[r * N + c]


def test_five_points_found_somewhere():
    # make sure the random boards above aren't all trivial
    total = sum(five_points(mover_view(random_board(s))[None], who)[0].sum() for s in range(20) for who in (1, 2))
    assert total > 0


# ---------- players ----------

def board_from(moves):
    b = Board()
    for m in moves:
        b.play(m)
    return b


def test_net_player_takes_a_win(model):
    # Black to move with four on row 7 (cols 3..6): must play (7, 2) or (7, 7)
    b = board_from([(7, 3), (0, 0), (7, 4), (0, 2), (7, 5), (0, 4), (7, 6), (0, 6)])
    assert NetPlayer(model).choose(b) in [(7, 2), (7, 7)]


def test_net_player_blocks(model):
    # White to move; Black has a four on row 7 (cols 3..6) blocked at (7, 2): White must play (7, 7)
    b = board_from([(7, 3), (7, 2), (7, 4), (0, 0), (7, 5), (0, 2), (7, 6)])
    assert NetPlayer(model).choose(b) == (7, 7)


def test_net_player_prefers_winning_over_blocking(model):
    # Black to move: both sides have a four; Black must win, not block
    b = board_from([(7, 3), (9, 3), (7, 4), (9, 4), (7, 5), (9, 5), (7, 6), (9, 6)])
    assert NetPlayer(model).choose(b) in [(7, 2), (7, 7)]


def test_net_player_move_is_legal(model):
    for s in range(5):
        b = random_board(100 + s, n_moves=20)
        assert b.is_valid(NetPlayer(model, tactics=False).choose(b))


def test_random_near_player():
    p = RandomNearPlayer(seed=1)
    assert p.choose(Board()) == (7, 7)
    b = board_from([(0, 0)])
    for _ in range(20):
        r, c = p.choose(b)
        assert b.is_valid((r, c)) and max(abs(r), abs(c)) == 1      # next to (0, 0), on the board


# ---------- games ----------

class Scripted:
    def __init__(self, moves):
        self.moves = list(moves)
        self.name = "scripted"

    def choose(self, board):
        return self.moves.pop(0)


def test_play_game_winner_and_moves():
    black = Scripted([(7, 5), (7, 6), (7, 7)])
    white = Scripted([(0, 0), (0, 2)])
    winner, moves = play_game(black, white, [(7, 3), (14, 14), (7, 4), (14, 12)])
    assert winner == "black"
    assert moves[-1] == (7, 7) and len(moves) == 9


def test_match_counts_add_up(model):
    openings = [[(7, 7)], [(7, 7), (7, 8)]]
    r = match(NetPlayer(model), RandomNearPlayer(seed=0), openings)
    assert r["games"] == 4
    assert r["wins"] + r["losses"] + r["ties"] == 4
    assert r["wins_as_black"] + r["wins_as_white"] == r["wins"]


def test_match_reports_progress_after_every_game(model):
    lines = []
    match(NetPlayer(model), RandomNearPlayer(seed=0), [[(7, 7)], [(7, 7), (7, 8)]], progress=lines.append)
    assert len(lines) == 4
    assert "game   1/4" in lines[0] and "as Black" in lines[0]
    assert "game   4/4" in lines[3] and "as White" in lines[3]


def test_gomocup_openings_are_unique():
    records = [{"moves": [[7, 7], [7, 8], [1, 1]], "opening_len": 2},
               {"moves": [[7, 7], [7, 8], [2, 2]], "opening_len": 2},
               {"moves": [[7, 7], [8, 8]], "opening_len": 2}]
    assert gomocup_openings(records) == [[(7, 7), (7, 8)], [(7, 7), (8, 8)]]


# ---------- hashing ----------

def test_position_hashes():
    boards = np.zeros((4, N * N), dtype=np.uint8)
    boards[:, 7 * N + 7] = 1
    boards[2, 0] = 2                                        # row 2: a different board
    rows = {"boards": boards, "last_move": np.array([5, 5, 5, 6], dtype=np.int16)}   # row 3: other last move
    h = position_hashes(rows, chunk=3)                      # also tests the chunking
    assert h[0] == h[1]
    assert len({int(h[0]), int(h[2]), int(h[3])}) == 3


# ---------- the C++ engine (only if it has been built) ----------

@pytest.mark.skipif(not ENGINE.exists(), reason="engine_cli.exe not built")
def test_engine_player_blocks_a_four():
    p = EnginePlayer("minimax:2")
    try:
        b = board_from([(7, 3), (7, 2), (7, 4), (0, 0), (7, 5), (0, 2), (7, 6)])
        assert p.choose(b) == (7, 7)
        assert b.is_valid(p.choose(board_from([(7, 7)])))
    finally:
        p.close()

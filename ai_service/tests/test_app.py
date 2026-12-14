"""
Tests for ai_service/app.py. FastAPI's TestClient sends HTTP requests straight to the app, without a real
server or network, so these run like normal function tests. They use the real model (models/run1.pt).
Run from the gomoku folder (venv active):
    python -m pytest ai_service/tests
"""
import pytest
from fastapi.testclient import TestClient

from ai_service.app import app
from cnn import config
from cnn.board import SIZE, Board
from cnn.export_model import load_exported
from cnn.mcts_nn import NetMCTSPlayer
from cnn.play import BookPlayer

# Black has four in a row on row 7 (columns 3-6), open at both ends; White's stones are far away
BLACK_FOUR = [(7, 3), (0, 0), (7, 4), (0, 2), (7, 5), (0, 4), (7, 6)]


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:      # `with` runs the startup (loads the model once for all tests here)
        yield c


def ask(client, moves, simulations=None):
    body = {"moves": [list(m) for m in moves]}
    if simulations is not None:
        body["simulations"] = simulations
    return client.post("/move", json=body)


def full_board_moves() -> list[tuple[int, int]]:
    """A legal game that fills the board with no five anywhere: colour of (r, c) = (c // 2 + r) % 2."""
    black = [(r, c) for r in range(SIZE) for c in range(SIZE) if (c // 2 + r) % 2 == 0]     # 113 points
    white = [(r, c) for r in range(SIZE) for c in range(SIZE) if (c // 2 + r) % 2 == 1]     # 112 points
    moves = [m for pair in zip(black, white) for m in pair] + black[len(white):]
    assert len(moves) == SIZE * SIZE
    return moves


# ---------- normal answers ----------

def test_health(client):
    r = client.get("/health")
    assert r.status_code == 200
    assert r.json()["ok"] is True and r.json()["model"] == "run1"


def test_empty_board_is_the_center_from_the_book(client):
    r = ask(client, [])
    assert r.status_code == 200
    assert r.json()["move"] == [7, 7] and r.json()["book"] is True


def test_second_move_is_a_diagonal_neighbour_from_the_book(client):
    r = ask(client, [(7, 7)]).json()
    assert r["book"] is True
    assert r["move"] in ([6, 6], [6, 8], [8, 6], [8, 8])


def test_searched_move_is_legal_and_reports_the_search(client):
    moves = [(7, 7), (7, 8), (8, 8), (6, 6), (8, 7)]
    r = ask(client, moves, simulations=50)
    assert r.status_code == 200
    body = r.json()
    row, col = body["move"]
    assert 0 <= row < SIZE and 0 <= col < SIZE and (row, col) not in moves
    assert body["book"] is False and body["forced"] is False
    assert body["simulations"] == 50 and 0 < body["visits"] <= 50
    assert -1 <= body["q"] <= 1 and body["model"] == "run1"


@pytest.mark.parametrize("moves", [
    [(7, 7), (7, 8), (8, 8), (6, 6), (8, 7)],
    [(7, 7), (8, 8), (7, 8), (6, 6), (7, 6), (7, 9)],
    [(7, 7), (6, 8), (8, 6), (6, 6), (6, 7), (8, 8), (5, 8)],
])
def test_same_move_as_play_py(client, moves):
    """The service must play exactly like play.py's player (both are deterministic): catches a swapped
    row/col, a wrong side to move, or a different model."""
    model, _ = load_exported(config.SERVE_MODEL)
    reference = BookPlayer(NetMCTSPlayer(model, simulations=100, threads=config.SERVE_THREADS))
    board = Board()
    for m in moves:
        board.play(m)
    assert ask(client, moves, simulations=100).json()["move"] == list(reference.choose(board))


def test_win_in_one_is_played(client):
    r = ask(client, BLACK_FOUR + [(14, 14)]).json()      # Black to move, five at (7, 2) or (7, 7)
    assert r["forced"] is True and r["move"] in ([7, 2], [7, 7])
    assert r["q"] == 1.0                                  # it just won


def test_book_and_forced_moves_still_give_an_estimate(client):
    # no search there, so the network is asked once about the position after the move
    book = ask(client, [(7, 7)]).json()
    block = ask(client, [(7, 3), (7, 2), (7, 4), (0, 0), (7, 5), (0, 2), (7, 6)]).json()
    for r in (book, block):
        assert r["q"] is not None and -1 <= r["q"] <= 1
    assert block["forced"] is True


def test_only_block_is_played(client):
    moves = [(7, 3), (7, 2), (7, 4), (0, 0), (7, 5), (0, 2), (7, 6)]  # (7, 2) is White's: one end left
    r = ask(client, moves).json()                                        # White to move
    assert r["forced"] is True and r["move"] == [7, 7]


def test_simulations_default_and_cap(client, monkeypatch):
    monkeypatch.setattr(config, "SERVE_SIMULATIONS", 30)
    monkeypatch.setattr(config, "MAX_SIMULATIONS", 60)
    moves = [(7, 7), (7, 8), (8, 8), (6, 6), (8, 7)]
    assert ask(client, moves).json()["simulations"] == 30                 # not given -> default
    assert ask(client, moves, simulations=10**6).json()["simulations"] == 60   # too many -> capped


def test_request_does_not_change_between_calls(client):
    """Stateless: the same request twice gives the same answer."""
    moves = [(7, 7), (7, 8), (8, 8)]
    assert ask(client, moves, simulations=50).json()["move"] == ask(client, moves, simulations=50).json()["move"]


# ---------- wrong moves -> 400 with a reason ----------

@pytest.mark.parametrize("moves, reason", [
    ([(15, 0)], "off the board"),
    ([(7, 7), (-1, 3)], "off the board"),
    ([(7, 7), (7, 7)], "already taken"),
    (BLACK_FOUR + [(14, 14), (7, 7)], "already over"),                  # the last move made five
    (BLACK_FOUR + [(14, 14), (7, 7), (13, 13)], "already over"),        # a move after a five
])
def test_bad_moves_are_rejected(client, moves, reason):
    r = ask(client, moves)
    assert r.status_code == 400
    assert reason in r.json()["detail"]


def test_full_board_is_rejected(client):
    r = ask(client, full_board_moves())
    assert r.status_code == 400 and "full" in r.json()["detail"]


# ---------- wrong JSON shape -> 422 (checked by FastAPI) ----------

@pytest.mark.parametrize("body", [
    {"moves": [[7, 7, 1]]},                  # three numbers
    {"moves": [[7]]},                        # one number
    {"moves": "H7"},                         # not a list
    {"moves": [[7.5, 7]]},                   # not whole numbers
    {"moves": [], "simulations": 0},         # at least 1 simulation
    {"moves": [[0, 0]] * (SIZE * SIZE + 1)},  # longer than any game
])
def test_wrong_json_shape(client, body):
    assert client.post("/move", json=body).status_code == 422


# ---------- when it's overloaded ----------

def test_busy_request_gives_up_without_searching(client, monkeypatch):
    """A request that can't get its turn within MAX_QUEUE_SECONDS answers 503 at once (load test, 7e)."""
    monkeypatch.setattr(config, "MAX_QUEUE_SECONDS", 0.1)
    ai = client.app.state.ai
    ai.lock.acquire()                       # pretend another search is running
    try:
        r = ask(client, [(7, 7), (6, 6), (8, 8)])
    finally:
        ai.lock.release()
    assert r.status_code == 503
    assert "busy" in r.json()["detail"]
    assert r.headers["retry-after"] == "2"
    assert ask(client, [(7, 7), (6, 6), (8, 8)]).status_code == 200     # free again: works normally

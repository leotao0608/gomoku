"""
Tests for ai_service/app.py. FastAPI's TestClient sends HTTP requests straight to the app, without a real
server or network, so these run like normal function tests. They use the real networks (cnn/config.py SERVE_MODELS).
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

NETWORKS = {"medium": "run1", "hard": "best_r004"}      # what each level plays with

# Black has four in a row on row 7 (columns 3-6), open at both ends; White's stones are far away
BLACK_FOUR = [(7, 3), (0, 0), (7, 4), (0, 2), (7, 5), (0, 4), (7, 6)]


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:      # `with` runs the startup (loads the networks once for all tests here)
        yield c


def ask(client, moves, simulations=None, level=None):
    body = {"moves": [list(m) for m in moves]}
    if level is not None:
        body["level"] = level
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
    assert r.json()["ok"] is True and r.json()["models"] == NETWORKS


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
    assert -1 <= body["q"] <= 1 and body["model"] == "run1"       # medium is the default


@pytest.mark.parametrize("moves", [
    [(7, 7), (7, 8), (8, 8), (6, 6), (8, 7)],
    [(7, 7), (8, 8), (7, 8), (6, 6), (7, 6), (7, 9)],
    [(7, 7), (6, 8), (8, 6), (6, 6), (6, 7), (8, 8), (5, 8)],
])
@pytest.mark.parametrize("level", ["medium", "hard"])
def test_same_move_as_play_py(client, moves, level):
    """The service must play exactly like play.py's player (both are deterministic): catches a swapped
    row/col, a wrong side to move, or the wrong network."""
    model, _ = load_exported(config.SERVE_MODELS[level])
    reference = BookPlayer(NetMCTSPlayer(model, simulations=100, threads=config.SERVE_THREADS, stop_early=True))
    all_simulations = BookPlayer(NetMCTSPlayer(model, simulations=100, threads=config.SERVE_THREADS))
    board = Board()
    for m in moves:
        board.play(m)
    body = ask(client, moves, simulations=100, level=level).json()
    assert body["move"] == list(reference.choose(board)) == list(all_simulations.choose(board))
    assert body["q"] == pytest.approx(reference.last["q"], abs=1e-3)    # two networks never agree this closely
    assert body["model"] == NETWORKS[level]


def test_unknown_level_is_refused(client):
    assert ask(client, [], level="easy").status_code == 422             # easy has no network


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


# ---------- /suggest: the best moves ----------

def suggest(client, moves, **options):
    return client.post("/suggest", json={"moves": [list(m) for m in moves], **options})


@pytest.mark.parametrize("moves", [
    [(7, 7), (7, 8), (8, 8), (6, 6), (8, 7)],
    [(7, 7), (6, 6), (7, 8)],
])
def test_suggests_three_moves_best_first(client, moves):
    r = suggest(client, moves, simulations=100)
    assert r.status_code == 200
    found = r.json()["suggestions"]
    points = [tuple(s["move"]) for s in found]
    assert len(set(points)) == 3 and not set(points) & set(moves)           # three different, empty points
    assert found[0]["move"] == ask(client, moves, simulations=100).json()["move"]   # what the AI would play
    rates = [s["q"] for s in found]
    assert rates == sorted(rates, reverse=True) and all(-1 <= q <= 1 for q in rates)


def test_suggested_values_are_close_to_a_full_search(client):
    """The second and third move get a real search too: compare with a separate search after each move."""
    moves = [(7, 7), (6, 6), (5, 8), (7, 8), (6, 5), (5, 7), (7, 5)]
    model, _ = load_exported(config.SERVE_MODELS["medium"])
    player = NetMCTSPlayer(model, simulations=400, threads=config.SERVE_THREADS)
    ask(client, moves, simulations=400)      # a normal move first: stopping early must not stay switched on
    for s in suggest(client, moves, simulations=400).json()["suggestions"]:
        board = Board()
        for m in moves + [tuple(s["move"])]:
            board.play(m)
        player.choose(board)
        assert player.last["forced"] is False
        assert s["q"] == pytest.approx(-player.last["q"], abs=0.12)          # 0.12 = 6 points of win rate


def test_suggest_uses_the_network_of_the_level(client):
    moves = [(7, 7), (7, 8), (8, 8), (6, 6), (8, 7)]
    for level, name in NETWORKS.items():
        assert suggest(client, moves, simulations=30, level=level).json()["model"] == name


def test_suggest_count(client):
    moves = [(7, 7), (7, 8), (8, 8), (6, 6), (8, 7)]
    assert len(suggest(client, moves, simulations=30, count=1).json()["suggestions"]) == 1
    assert len(suggest(client, moves, simulations=1, count=5).json()["suggestions"]) == 5   # hardly searched
    assert suggest(client, moves, count=0).status_code == 422
    assert suggest(client, moves, count=6).status_code == 422


@pytest.mark.parametrize("moves, only", [
    ([], [7, 7]),                                                                      # the book
    (BLACK_FOUR, None),                                                                # block one of two: lost
    ([(7, 3), (7, 2), (7, 4), (0, 0), (7, 5), (0, 2), (7, 6)], [7, 7]),                # the only block
])
def test_suggests_one_move_when_there_is_no_choice(client, moves, only):
    found = suggest(client, moves).json()["suggestions"]
    assert len(found) == 1
    if only:
        assert found[0]["move"] == only


def test_suggests_the_win(client):
    found = suggest(client, BLACK_FOUR + [(14, 14)]).json()["suggestions"]
    assert found[0]["move"] in ([7, 2], [7, 7]) and found[0]["q"] == 1.0


def test_suggest_on_the_last_empty_point(client):
    found = suggest(client, full_board_moves()[:-1]).json()["suggestions"]
    assert len(found) == 1 and found[0]["q"] == 0.0                          # a draw


def test_suggest_checks_the_moves_too(client):
    assert suggest(client, [(7, 7), (7, 7)]).status_code == 400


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
    ai = client.app.state.ais["medium"]
    ai.lock.acquire()                       # pretend another search is running
    try:
        r = ask(client, [(7, 7), (6, 6), (8, 8)])
    finally:
        ai.lock.release()
    assert r.status_code == 503
    assert "busy" in r.json()["detail"]
    assert r.headers["retry-after"] == "2"
    assert ask(client, [(7, 7), (6, 6), (8, 8)]).status_code == 200     # free again: works normally

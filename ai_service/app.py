"""
Stage 3: the AI (network + MCTS from stage 2) as a small web service. Only NestJS calls it; it is not
reachable from the internet.

    POST /move     {"moves": [[7, 7], [7, 8]], "level": "hard", "simulations": 800}  ->  the move for the side to move
    POST /suggest  {"moves": [[7, 7], [7, 8]], "count": 3}          ->  its best moves, best first (a hint)
    GET  /health   is the service up, and which networks it plays with

Each level has its own network (config.SERVE_MODELS). The number of simulations is a separate choice.

The service remembers nothing between requests (stateless): every request carries the whole game from
the first move, Black first, as [row, col] 0-based (the same as cnn/board.py). So a restart in the middle
of a game loses nothing. Answers:
    200  the move, plus how it was found (opening book, forced, or searched: visits and q)
    400  the moves are wrong: off the board, a point played twice, the game is already over, board full
    422  the JSON has the wrong shape (FastAPI checks this by itself, from MoveRequest below)
    503  busy: the request waited config.MAX_QUEUE_SECONDS for its turn and was dropped unsearched

Run from the gomoku folder (venv active):
    uvicorn ai_service.app:app --port 8000
then open http://127.0.0.1:8000/docs: FastAPI makes a page there to send test requests from the browser.
"""
import threading
import time
from contextlib import asynccontextmanager, contextmanager
from pathlib import Path
from typing import Literal

import numpy as np
from fastapi import FastAPI, HTTPException, Request
from pydantic import BaseModel, Field

from cnn import config
from cnn.board import SIZE, Board
from cnn.export_model import load_exported
from cnn.fast_cores import use_fast_cores
from cnn.mcts_nn import NetMCTSPlayer, Node, copy_board, forced_move
from cnn.play import BookPlayer


# ---------- what a request and an answer look like ----------
# FastAPI reads these classes to check every request (wrong shape -> 422) and to write the /docs page.

class MoveRequest(BaseModel):
    moves: list[tuple[int, int]] = Field(
        default_factory=list, max_length=SIZE * SIZE,
        description="every move so far, Black's first move first, as [row, col] 0-based",
        examples=[[[7, 7], [7, 8], [8, 8]]])
    level: Literal["medium", "hard"] = Field(default="medium", description="which network plays")
    simulations: int | None = Field(
        default=None, ge=1,
        description=f"search simulations (default {config.SERVE_SIMULATIONS}, at most {config.MAX_SIMULATIONS})")


class MoveResponse(BaseModel):
    move: tuple[int, int] = Field(description="[row, col] of the AI's move")
    book: bool = Field(description="taken from the opening book (the first two moves of a game)")
    forced: bool = Field(description="win now or the only block: found in code, no search")
    q: float | None = Field(description="the AI's expected result after this move, -1 (lost) .. +1 (won); "
                                       "from the search, or one network call for book and forced moves")
    visits: int | None = Field(description="how many simulations went through this move")
    simulations: int = Field(description="simulations allowed (after the cap); the search stops earlier when "
                                         "its choice can't change any more")
    seconds: float
    model: str


class SuggestRequest(MoveRequest):
    count: int = Field(default=3, ge=1, le=5, description="how many moves at most")


class Suggestion(BaseModel):
    move: tuple[int, int] = Field(description="[row, col]")
    q: float = Field(description="the expected result of playing it, -1 (lost) .. +1 (won)")


class SuggestResponse(BaseModel):
    suggestions: list[Suggestion] = Field(
        description="best first; only one if there is no real choice (book: the first two moves of a game; "
                    "forced: win now or the only block)")
    simulations: int
    seconds: float
    model: str


# ---------- the game so far ----------

def replay(moves: list[tuple[int, int]]) -> Board:
    """The board after `moves`. ValueError with a short reason if the list isn't a game still going on."""
    board = Board()
    for i, (r, c) in enumerate(moves, start=1):
        if not (0 <= r < SIZE and 0 <= c < SIZE):
            raise ValueError(f"move {i} [{r}, {c}] is off the board (rows and columns are 0-{SIZE - 1})")
        if not board.is_valid((r, c)):
            raise ValueError(f"move {i} [{r}, {c}] is on a point that is already taken")
        board.play((r, c))
        if board.check_win((r, c)):
            raise ValueError(f"the game is already over: move {i} made five in a row")
    if board.is_full():
        raise ValueError("the board is full: the game is over (a tie)")
    return board


# ---------- the AI ----------

class Busy(Exception):
    """Too many requests are waiting: this one waited MAX_QUEUE_SECONDS for its turn."""


class AI:
    """One network, loaded once per process, and the player that uses it."""

    def __init__(self, path: Path, lock: threading.Lock) -> None:
        self.name = path.stem                      # "run1", "best_r004": also stored with every game
        self.model, _ = load_exported(path)
        self.search = NetMCTSPlayer(self.model, simulations=config.SERVE_SIMULATIONS, threads=config.SERVE_THREADS)
        self.player = BookPlayer(self.search)      # the same player as play.py
        # FastAPI runs plain `def` endpoints in several threads at once, but one search must not run
        # while another one is using the same player: requests take turns (more players at once =
        # more worker processes, each with its own AIs). All levels share one lock, so that one process
        # never uses more than one CPU core.
        self.lock = lock

    @contextmanager
    def turn(self, simulations: int, stop_early: bool):
        """`with self.turn(400, ...):` = wait until no other search is running, then search with 400 simulations."""
        # Wait for our turn, but not forever: after MAX_QUEUE_SECONDS the caller (the backend) is about
        # to give up anyway, so don't search for nobody. Without this, an overloaded service spends its
        # time on requests nobody waits for any more, and then every request is late (load test, 7e).
        if not self.lock.acquire(timeout=config.MAX_QUEUE_SECONDS):
            raise Busy()
        try:
            self.search.mcts.simulations = simulations
            self.search.mcts.stop_early = stop_early
            yield
        finally:
            self.lock.release()

    def choose(self, board: Board, simulations: int) -> MoveResponse:
        # stop early: the same move with ~30% fewer simulations. Its q is a little less exact (~1 point of win rate)
        with self.turn(simulations, stop_early=True):
            t0 = time.perf_counter()
            move = self.player.choose(board)
            seconds = time.perf_counter() - t0
            info = dict(self.player.last)
            if info.get("q") is None:       # a book or forced move: no search, so no estimate yet
                info["q"] = self.estimate_after(board, move)
        return MoveResponse(move=move, book=bool(info.get("book")), forced=bool(info.get("forced")),
                            q=info.get("q"), visits=info.get("visits"), simulations=simulations,
                            seconds=round(seconds, 3), model=self.name)

    def suggest(self, board: Board, count: int, simulations: int) -> SuggestResponse:
        """
        The best `count` moves for the side to move. The first one is the move choose() would play.

        A normal search spends most simulations on its first choice and often fewer than 10 on the third
        one, whose q is then a wild guess. So the other moves are searched further, until each has at
        least a quarter of the simulations (3 moves: about 1.5x the time of a normal search).
        """
        # all simulations: here the values matter, because the moves are compared with each other
        with self.turn(simulations, stop_early=False):
            t0 = time.perf_counter()
            if len(board.history) < 2 or forced_move(board) is not None:    # no search, no real choice
                move = self.player.choose(board)
                found = [(move, self.estimate_after(board, move))]
            else:
                root = self.search.mcts.search(board)
                order = np.argsort(-root.child_n, kind="stable")[:count]    # most visits first, like choose()
                found = [self.look_further(board, root, int(i), max(simulations // 4, 1)) for i in order]
                best, others = found[0], sorted(found[1:], key=lambda f: -f[1])
                # The search has preferred `best` over the others after many more simulations. If one of them
                # still looks a little better, that's noise: show it as equally good.
                found = [best] + [(move, min(q, best[1])) for move, q in others]
            seconds = time.perf_counter() - t0
        return SuggestResponse(suggestions=[Suggestion(move=m, q=round(q, 4)) for m, q in found],
                               simulations=simulations, seconds=round(seconds, 3), model=self.name)

    def look_further(self, board: Board, root: Node, i: int, visits: int) -> tuple[tuple[int, int], float]:
        """
        Child i of the searched `root`, as (move, q): continue the search below it until it has `visits`
        simulations. q = what the opponent's best answer leaves the side to move, -1 .. +1. The backend
        judges the player's own move in the same way, so the two numbers can be compared.
        """
        move = divmod(int(root.moves[i]), SIZE)
        after = copy_board(board)
        after.play(move)
        node = root.children[i] or Node()                       # None: the search never went there
        if after.is_full():
            node.terminal = 0.0                                 # (it can't make five: that is a forced move)
        while node.terminal is None and node.n < visits:
            self.search.mcts.simulate(node, after)
        if node.terminal is not None:
            return move, -node.terminal
        answer = int(np.argmax(node.child_n))
        if node.child_n[answer] == 0:                           # visits = 1: only the network's opinion
            return move, -node.value
        return move, -float(node.child_w[answer] / node.child_n[answer])

    def estimate_after(self, board: Board, move: tuple[int, int]) -> float:
        """
        The AI's expected result after `move` (-1..+1) from ONE network call, no search (a few ms).
        For book and forced moves, so the win rate shown is about the position on the board now, not the
        one before. (Searched moves get q from the search instead, which is more accurate.)
        """
        after = copy_board(board)
        after.play(move)
        if after.check_win(move):
            return 1.0                      # the AI just made five
        if after.is_full():
            return 0.0                      # a draw
        _, value = self.search.mcts.evaluate(after)     # value for the side to move = the AI's opponent
        return round(-value, 4)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # this part runs once when the service starts, before the first request
    use_fast_cores()                # on a Windows laptop: twice as fast (does nothing on the server)
    lock = threading.Lock()
    app.state.ais = {level: AI(path, lock) for level, path in config.SERVE_MODELS.items()}
    yield


app = FastAPI(title="Gomoku AI service", lifespan=lifespan,
              description="The stage 2 AI (network + MCTS). Internal: only the game backend calls it.")


def answer(request: MoveRequest, search):
    """Check the request, then search(board, simulations). Shared by /move and /suggest."""
    try:
        board = replay(request.moves)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    simulations = min(request.simulations or config.SERVE_SIMULATIONS, config.MAX_SIMULATIONS)
    try:
        return search(board, simulations)
    except Busy:
        raise HTTPException(status_code=503, detail="busy: too many moves waiting, try again in a moment",
                            headers={"Retry-After": "2"})


@app.post("/move", response_model=MoveResponse)
def move(request: MoveRequest, http: Request) -> MoveResponse:
    """The AI's move for the side to move after `moves`."""
    return answer(request, http.app.state.ais[request.level].choose)


@app.post("/suggest", response_model=SuggestResponse)
def suggest(request: SuggestRequest, http: Request) -> SuggestResponse:
    """The best moves for the side to move after `moves`, best first."""
    ai = http.app.state.ais[request.level]
    return answer(request, lambda board, simulations: ai.suggest(board, request.count, simulations))


@app.get("/health")
def health(http: Request) -> dict:
    return {"ok": True, "models": {level: ai.name for level, ai in http.app.state.ais.items()},
            "default_simulations": config.SERVE_SIMULATIONS, "max_simulations": config.MAX_SIMULATIONS}

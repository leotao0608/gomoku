"""
Stage 4d: a tactics test for the weak spot seen in real games (2026-12-14): the opponent has an open
three, and instead of stopping it (or winning first) the AI builds an open three of its own and loses.

Positions come from Gomocup's val + test games (never trained on), one per game and kind. Nobody can
make five right now; "mine" = the side to move. Two kinds:
    race     both sides have an open three. Making the open four wins at once
    defend   only the opponent has one, and I can't make a four. Only a few moves stop it, and there is
             a tempting wrong one: building my own open three

Exact rules, no search needed:
    winning four   a move after which that side has 2+ five points (an open four, or two fours at once):
                   the other side can block only one, so it wins, unless the other side makes five first
    blunder        my move makes no four, and the opponent still has a winning four: it plays that, I
                   have no five to answer with, so the game is lost for certain
"""
import numpy as np

from cnn import config
from cnn.board import BLACK, EMPTY, Board
from cnn.evaluate import WINDOWS, N, five_points

CELLS = N * N


def four_points(board: np.ndarray, who: int) -> np.ndarray:
    """Empty points where `who` makes a four: in a 5-window with 3 of its stones and 2 empty points."""
    vals = board[WINDOWS]
    good = ((vals == who).sum(1) == 3) & ((vals == EMPTY).sum(1) == 2)
    cells = np.unique(WINDOWS[good])
    return cells[board[cells] == EMPTY]


def winning_fours(board: np.ndarray, who: int) -> np.ndarray:
    """Empty points after which `who` has at least 2 five points."""
    points = four_points(board, who)
    if len(points) == 0:
        return points
    after = np.repeat(board[None], len(points), axis=0)
    after[np.arange(len(points)), points] = who
    return points[five_points(after, who).sum(1) >= 2]


def played(board: np.ndarray, move: int, who: int = 1) -> np.ndarray:
    after = board.copy()
    after[move] = who
    return after


def is_blunder(board: np.ndarray, move: int) -> bool:
    """See the module docstring. board: 225 values, 1 = the side that plays `move`, 2 = the opponent."""
    after = played(board, move)
    return not five_points(after[None], 1).any() and len(winning_fours(after, 2)) > 0


def kind_of(board: np.ndarray) -> str | None:
    """"race", "defend" or None (not a test position)."""
    if len(winning_fours(board, 2)) == 0 or five_points(board[None], 1).any() or five_points(board[None], 2).any():
        return None
    if len(winning_fours(board, 1)) > 0:
        return "race"
    if len(four_points(board, 1)) > 0:
        return None                                 # a four first might change everything: not clear enough
    if all(is_blunder(board, m) for m in four_points(board, 2)):
        return None                                 # lost whatever I play (only these points can stop it)
    empty = np.flatnonzero(board == EMPTY)
    tempting = any(is_blunder(board, m) and len(winning_fours(played(board, m), 1)) > 0 for m in empty)
    return "defend" if tempting else None


def find_positions(rows: dict[str, np.ndarray], per_kind: int, seed: int = config.SEED) -> list[dict]:
    """Up to per_kind positions of each kind, in a fixed random order, one per game and kind."""
    found = {"race": [], "defend": []}
    used = set()
    for i in np.random.default_rng(seed).permutation(len(rows["boards"])):
        if all(len(v) >= per_kind for v in found.values()):
            break
        kind = kind_of(rows["boards"][i])
        game = int(rows["game_index"][i])
        if kind and len(found[kind]) < per_kind and (kind, game) not in used:
            used.add((kind, game))
            found[kind].append({"kind": kind, "board": rows["boards"][i], "last_move": int(rows["last_move"][i])})
    return found["race"] + found["defend"]


def as_board(position: dict) -> Board:
    """A Board for the players: the side to move is Black (the network only sees mine / opponent's)."""
    b = Board()
    b.grid[:] = position["board"].reshape(N, N)
    b.current = BLACK
    b.history = [divmod(position["last_move"], N)]
    return b


def judge(position: dict, move: tuple[int, int]) -> dict:
    cell = move[0] * N + move[1]
    return {"kind": position["kind"], "blunder": is_blunder(position["board"], cell),
            "wins": bool(cell in winning_fours(position["board"], 1))}


def summary(results: list[dict]) -> dict:
    out = {}
    for kind in ("race", "defend"):
        mine = [r for r in results if r["kind"] == kind]
        if mine:
            out[kind] = {"positions": len(mine), "blunders": sum(r["blunder"] for r in mine)}
            if kind == "race":
                out[kind]["wins_at_once"] = sum(r["wins"] for r in mine)
    return out

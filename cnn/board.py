"""
The Python version of search_algorithms/board.h / board.cpp.

Same rules (see rules.md): 15x15, Black moves first, five OR MORE in a row wins.
The converter uses it to replay Gomocup games, so it must agree with the C++ Board:
cnn/tests/test_board.py ports the Board cases from tests.cpp.

A move is a tuple (row, col), 0-based, (0, 0) = top-left.
"""
import numpy as np

SIZE = 15

# what can be on a point (C++: enum class Stone)
EMPTY = 0
BLACK = 1
WHITE = 2

UNDO = (-1, -1)

# the four line directions: vertical, diagonal down-right, horizontal, diagonal up-right
DIRECTIONS = ((1, 0), (1, 1), (0, 1), (-1, 1))


def other(color: int) -> int:
    """Return the opposite color: BLACK <-> WHITE."""
    return WHITE if color == BLACK else BLACK


class Board:
    """
    A 15x15 gomoku board.

    grid: SIZE x SIZE numpy array of EMPTY / BLACK / WHITE, indexed grid[row, col]
    current: whose turn it is (BLACK or WHITE)
    history: the moves played so far, in order
    """

    def __init__(self) -> None:
        """Create an empty board with Black to move."""
        self.grid = np.zeros((SIZE, SIZE), dtype=np.int8)
        self.current = BLACK
        self.history: list[tuple[int, int]] = []

    def play(self, move: tuple[int, int]) -> None:
        """
        Place a stone for the current player at move, add move to the history,
        then switch the turn to the other player.
        Raise ValueError if move is not valid (C++ uses assert for this).
        """
        if not self.is_valid(move):
            raise ValueError(f"invalid move {move}")
        r, c = move
        self.grid[r, c] = self.current
        self.history.append((r, c))
        self.current = other(self.current)

    def undo(self) -> None:
        """
        Take back the last move: clear its point, remove it from the history,
        and switch the turn back. Does nothing if no move has been played.
        """
        if not self.history:
            return
        r, c = self.history.pop()
        self.grid[r, c] = EMPTY
        self.current = other(self.current)

    def is_valid(self, move: tuple[int, int]) -> bool:
        """Return whether move is inside the board and its point is empty."""
        r, c = move
        return self._in_bounds(r, c) and self.grid[r, c] == EMPTY

    def check_win(self, last: tuple[int, int]) -> bool:
        """
        Return whether the stone at last is part of five or more in a row
        (horizontal, vertical or diagonal).
        Precondition: last is the most recent move played.
        """
        for dr, dc in DIRECTIONS:
            # count both directions, subtract the starting point, which is counted twice
            if self._count_direction(last, dr, dc) + self._count_direction(last, -dr, -dc) - 1 >= 5:
                return True
        return False

    def would_win(self, move: tuple[int, int], color: int) -> bool:
        """
        Return whether color would get five or more in a row by playing move.
        The board is not changed.
        Precondition: is_valid(move)
        """
        r0, c0 = move
        for dr, dc in DIRECTIONS:
            count = 1  # the stone color would place at move
            # walk both ways from move (move itself is empty, so start next to it)
            for sign in (-1, 1):
                r, c = r0 + sign * dr, c0 + sign * dc
                while self._in_bounds(r, c) and self.grid[r, c] == color:
                    count += 1
                    r += sign * dr
                    c += sign * dc
            if count >= 5:
                return True
        return False

    def is_full(self) -> bool:
        """Return whether every point on the board has a stone."""
        return len(self.history) == SIZE * SIZE

    def at(self, row: int, col: int) -> int:
        """Return the stone at (row, col). Precondition: (row, col) is on the board."""
        return int(self.grid[row, col])

    def current_player(self) -> int:
        """Return the player whose turn it is (BLACK or WHITE)."""
        return self.current

    def moves(self) -> list[tuple[int, int]]:
        """Return the moves played so far, in order (don't modify the list)."""
        return self.history

    def __str__(self) -> str:
        """
        The board as text, like the C++ print(): row numbers 0-14, column letters A-O,
        X = Black, O = White, . = empty. Use print(board).
        """
        symbols = {EMPTY: ".", BLACK: "X", WHITE: "O"}
        lines = ["   " + " ".join(chr(ord("A") + c) for c in range(SIZE))]
        for r in range(SIZE):
            lines.append(f"{r:2d} " + " ".join(symbols[int(v)] for v in self.grid[r]))
        return "\n".join(lines)

    def _count_direction(self, start: tuple[int, int], dr: int, dc: int) -> int:
        """
        Starting at start and stepping by (dr, dc) each time, count how many
        stones in a row have the same color as the stone at start.
        The stone at start itself is counted.
        """
        r, c = start
        color = self.grid[r, c]
        count = 0
        while self._in_bounds(r, c) and self.grid[r, c] == color:
            count += 1
            r += dr
            c += dc
        return count

    @staticmethod
    def _in_bounds(row: int, col: int) -> bool:
        """Return whether (row, col) is on the board: 0 <= row, col < SIZE."""
        return 0 <= row < SIZE and 0 <= col < SIZE

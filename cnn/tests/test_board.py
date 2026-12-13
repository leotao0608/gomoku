"""
Tests for cnn/board.py: the Board cases from search_algorithms/tests.cpp, ported to pytest,
so the Python and C++ boards follow the same rules.
Run from the gomoku folder (venv active):
    python -m pytest cnn/tests
"""
import pytest

from cnn.board import BLACK, EMPTY, SIZE, UNDO, WHITE, Board


def play_black(b: Board, black: list[tuple[int, int]], filler_row: int) -> tuple[int, int]:
    """
    Play the given Black moves in order. After every Black move except the last,
    White plays a filler move on filler_row at columns 0, 2, 4, ... (spaced out so
    White never gets five in a row).
    Return the last Black move, so it can be passed to check_win.
    Precondition: black is not empty, and no Black move is on a filler point.
    """
    for i, move in enumerate(black):
        b.play(move)
        if i + 1 < len(black):
            b.play((filler_row, i * 2))
    return black[-1]


# ---------- check_win: the four directions ----------

def test_horizontal_win():
    b = Board()
    last = play_black(b, [(7, 3), (7, 4), (7, 5), (7, 6), (7, 7)], 14)
    assert b.check_win(last)


def test_vertical_win():
    b = Board()
    last = play_black(b, [(3, 7), (4, 7), (5, 7), (6, 7), (7, 7)], 14)
    assert b.check_win(last)


def test_diagonal_down_right_win():
    b = Board()
    last = play_black(b, [(3, 3), (4, 4), (5, 5), (6, 6), (7, 7)], 14)
    assert b.check_win(last)


def test_diagonal_up_right_win():
    b = Board()
    last = play_black(b, [(7, 3), (6, 4), (5, 5), (4, 6), (3, 7)], 14)
    assert b.check_win(last)


# ---------- check_win: not a win ----------

def test_four_is_not_a_win():
    b = Board()
    last = play_black(b, [(7, 3), (7, 4), (7, 5), (7, 6)], 14)
    assert not b.check_win(last)


def test_gap_breaks_the_line():
    # X X X . X X  -> no five in a row
    b = Board()
    last = play_black(b, [(7, 0), (7, 1), (7, 2), (7, 4), (7, 5)], 14)
    assert not b.check_win(last)


def test_other_color_breaks_the_line():
    # X X O X X X -> no five in a row for Black
    b = Board()
    for move in [(7, 0), (7, 2), (7, 1), (14, 0), (7, 3), (14, 2), (7, 4), (14, 4), (7, 5)]:
        b.play(move)
    assert not b.check_win((7, 5))


# ---------- check_win: freestyle and the middle stone ----------

def test_six_in_a_row_wins():
    # freestyle rule: five OR MORE wins. Columns 0-2 and 4-5 first, then 3 makes six (0-5).
    b = Board()
    last = play_black(b, [(7, 0), (7, 1), (7, 2), (7, 4), (7, 5), (7, 3)], 14)
    assert b.check_win(last)


def test_last_stone_in_the_middle():
    # the winning stone fills the gap: both directions must be counted
    b = Board()
    last = play_black(b, [(7, 0), (7, 1), (7, 3), (7, 4), (7, 2)], 14)
    assert b.check_win(last)


def test_white_can_win():
    b = Board()
    # Black fillers on row 0, spaced out; White plays (7, 3..7)
    for black, white in zip([(0, 0), (0, 2), (0, 4), (0, 6), (0, 8)],
                            [(7, 3), (7, 4), (7, 5), (7, 6), (7, 7)]):
        b.play(black)
        b.play(white)
    assert b.check_win((7, 7))


# ---------- check_win: edges and corners ----------

def test_win_along_top_edge():
    b = Board()
    last = play_black(b, [(0, 10), (0, 11), (0, 12), (0, 13), (0, 14)], 14)
    assert b.check_win(last)


def test_win_along_right_edge():
    b = Board()
    last = play_black(b, [(10, 14), (11, 14), (12, 14), (13, 14), (14, 14)], 7)
    assert b.check_win(last)


def test_win_on_corner_diagonal():
    b = Board()
    last = play_black(b, [(4, 4), (3, 3), (2, 2), (1, 1), (0, 0)], 14)
    assert b.check_win(last)


def test_win_on_anti_corner_diagonal():
    # from the bottom-left corner going up-right
    b = Board()
    last = play_black(b, [(14, 0), (13, 1), (12, 2), (11, 3), (10, 4)], 0)
    assert b.check_win(last)


# ---------- play / undo / turns ----------

def test_new_board():
    b = Board()
    assert b.current_player() == BLACK
    assert b.moves() == []
    assert not b.is_full()
    for r in range(SIZE):
        for c in range(SIZE):
            assert b.at(r, c) == EMPTY


def test_play_places_stone_and_switches_turn():
    b = Board()
    b.play((7, 7))
    assert b.at(7, 7) == BLACK
    assert b.current_player() == WHITE
    b.play((7, 8))
    assert b.at(7, 8) == WHITE
    assert b.current_player() == BLACK
    assert b.moves() == [(7, 7), (7, 8)]


def test_undo():
    b = Board()
    b.play((7, 7))
    b.play((7, 8))
    b.undo()
    assert b.at(7, 8) == EMPTY
    assert b.at(7, 7) == BLACK   # the earlier move is untouched
    assert b.current_player() == WHITE
    assert len(b.moves()) == 1
    b.undo()
    assert b.at(7, 7) == EMPTY
    assert b.current_player() == BLACK
    assert b.moves() == []


def test_undo_on_empty_board_does_nothing():
    b = Board()
    b.undo()
    assert b.current_player() == BLACK
    assert b.moves() == []


def test_play_invalid_move_raises():
    # C++ asserts here; Python raises so a bad game record can be caught by the converter
    b = Board()
    b.play((7, 7))
    with pytest.raises(ValueError):
        b.play((7, 7))
    with pytest.raises(ValueError):
        b.play((15, 0))


def test_is_full():
    # fill the board in an order that never matters for is_full (wins aren't checked by play)
    b = Board()
    for r in range(SIZE):
        for c in range(SIZE):
            b.play((r, c))
    assert b.is_full()


# ---------- is_valid ----------

def test_is_valid():
    b = Board()
    assert b.is_valid((0, 0))
    assert b.is_valid((14, 14))
    assert not b.is_valid((-1, 0))
    assert not b.is_valid((0, -1))
    assert not b.is_valid((15, 0))
    assert not b.is_valid((0, 15))
    assert not b.is_valid(UNDO)
    b.play((7, 7))
    assert not b.is_valid((7, 7))   # occupied


# ---------- would_win ----------
# (uses play_black from above; White's fillers are on row 14)

def test_would_win_completes_five():
    # Black XXXX at (7, 3..6): (7, 7) and (7, 2) make five, (8, 7) doesn't
    b = Board()
    play_black(b, [(7, 3), (7, 4), (7, 5), (7, 6)], 14)
    assert b.would_win((7, 7), BLACK)
    assert b.would_win((7, 2), BLACK)
    assert not b.would_win((8, 7), BLACK)
    assert not b.would_win((7, 7), WHITE)   # they're Black's stones, not White's


@pytest.mark.parametrize("four", [
    [(3, 7), (4, 7), (5, 7), (6, 7)],     # vertical, (7, 7) completes it
    [(3, 3), (4, 4), (5, 5), (6, 6)],     # diagonal down-right
    [(11, 3), (10, 4), (9, 5), (8, 6)],   # diagonal up-right
])
def test_would_win_all_directions(four):
    # four with the gap at the end, in each direction
    b = Board()
    play_black(b, four, 14)
    assert b.would_win((7, 7), BLACK)


def test_would_win_fills_a_gap():
    # XX_XX: the middle point makes five
    b = Board()
    play_black(b, [(7, 3), (7, 4), (7, 6), (7, 7)], 14)
    assert b.would_win((7, 5), BLACK)


def test_would_win_three_is_not_enough():
    # XXX + one more = four, not five
    b = Board()
    play_black(b, [(7, 3), (7, 4), (7, 5)], 14)
    assert not b.would_win((7, 6), BLACK)


def test_would_win_does_not_change_board():
    b = Board()
    play_black(b, [(7, 3), (7, 4), (7, 5), (7, 6)], 14)
    moves_before = len(b.moves())
    turn_before = b.current_player()
    b.would_win((7, 7), BLACK)
    assert b.at(7, 7) == EMPTY
    assert len(b.moves()) == moves_before
    assert b.current_player() == turn_before


# ---------- printing ----------

def test_str_shows_stones():
    b = Board()
    b.play((0, 0))   # Black at A0
    b.play((1, 2))   # White at C1
    lines = str(b).splitlines()
    assert lines[0].split() == [chr(ord("A") + c) for c in range(SIZE)]
    assert lines[1].split()[:2] == ["0", "X"]
    assert lines[2].split()[:4] == ["1", ".", ".", "O"]

"""
Tests for cnn/play.py: the game loop is driven by scripted input, so no human is needed.
Run from the gomoku folder (venv active):
    python -m pytest cnn/tests
"""
import pytest

from cnn.board import BLACK, WHITE, Board
from cnn.play import BookPlayer, ask_color, format_move, parse_move, play


# ---------- moves as text ----------

@pytest.mark.parametrize("text, move", [("H7", (7, 7)), ("h7", (7, 7)), ("A0", (0, 0)), ("o14", (14, 14)),
                                        ("C10", (10, 2)), (" d3 ", (3, 3)), ("﻿H7", (7, 7))])
def test_parse_move(text, move):
    assert parse_move(text) == move


@pytest.mark.parametrize("text", ["", "H", "7H", "P1", "H15", "H-1", "H07", "HH", "H7x", "hello"])
def test_parse_move_rejects(text):
    assert parse_move(text) is None


def test_parse_words():
    assert parse_move("undo") == "undo" and parse_move("QUIT") == "quit"


def test_format_is_the_inverse_of_parse():
    for r in range(15):
        for c in range(15):
            assert parse_move(format_move((r, c))) == (r, c)


# ---------- scripted games ----------

class Scripted:
    """An 'AI' that plays the given moves in order."""
    name = "scripted"

    def __init__(self, moves):
        self.moves = list(moves)
        self.last = {}

    def choose(self, board):
        return self.moves.pop(0)


def run(lines, ai, human, opening=()):
    """Play with the given input lines; return (result, everything printed)."""
    it = iter(lines)
    out = []

    def read(prompt=""):
        try:
            return next(it)
        except StopIteration:
            raise EOFError

    result = play(ai, human, opening, read=read, write=lambda s="": out.append(str(s)))
    return result, "\n".join(out)


def test_human_wins_as_black():
    ai = Scripted([(0, 0), (0, 2), (0, 4), (0, 6)])
    result, text = run(["D7", "E7", "F7", "G7", "H7"], ai, BLACK)
    assert result == "black"
    assert "Black (X) wins" in text
    assert "White (O) played A0" in text


def test_ai_wins_as_black():
    # the human plays White, so the AI (Black) moves first
    ai = Scripted([(7, 3), (7, 4), (7, 5), (7, 6), (7, 7)])
    result, text = run(["A0", "C0", "E0", "G0"], ai, WHITE)
    assert result == "black"
    assert "Black (X) wins" in text and "well played" not in text


def test_bad_input_and_taken_point_ask_again():
    ai = Scripted([(0, 0), (0, 2), (0, 4), (0, 6)])
    result, text = run(["xyz", "D7", "A0", "E7", "F7", "G7", "H7"], ai, BLACK)
    assert result == "black"
    assert "Invalid input" in text
    assert "already taken" in text


def test_undo_takes_back_two_moves():
    # D7, (AI A0), undo -> empty board again, Black to move; then a normal win
    ai = Scripted([(0, 0), (0, 0), (0, 2), (0, 4), (0, 6)])
    result, text = run(["D7", "undo", "D7", "E7", "F7", "G7", "H7"], ai, BLACK)
    assert result == "black"


def test_undo_needs_two_moves_and_keeps_the_opening():
    ai = Scripted([(0, 0)])
    result, text = run(["undo"], ai, BLACK, opening=[(7, 7), (7, 8)])
    assert "Not enough moves played" in text
    assert result == "quit"                                  # input ended


def test_quit():
    assert run(["quit"], Scripted([]), BLACK)[0] == "quit"


def test_ask_color():
    answers = iter(["3", "x", "2"])
    assert ask_color(read=lambda prompt="": next(answers)) == WHITE


# ---------- the opening book ----------

def test_book_moves():
    class Never:
        name = "never"

        def choose(self, board):
            raise AssertionError("should not be asked")

    book = BookPlayer(Never())
    b = Board()
    assert book.choose(b) == (7, 7)
    b.play((7, 7))
    reply = book.choose(b)
    assert abs(reply[0] - 7) == 1 and abs(reply[1] - 7) == 1    # a diagonal neighbour
    b = Board()
    b.play((3, 3))
    assert book.choose(b) == (4, 4)                              # the neighbour closest to the center

"""
Play against the network + MCTS (stage 2) in the terminal. Same controls as the C++ game (main.cpp):
a move is a column letter + row number, e.g. H7 or c10; columns A-O, rows 0-14; X = Black, O = White;
"undo" takes back your last move and the AI's answer; "quit" ends the game.

Run from the gomoku folder (venv active):
    python -m cnn.play                                    asks for your color
    python -m cnn.play --color white --sims 800           stronger (slower) AI
    python -m cnn.play --opening random                   start from a random Gomocup opening

The AI's first moves come from a tiny book (center, then a point next to the first stone): the network
never saw the first moves of a game, because every Gomocup game starts from a given opening.
"""
import argparse
import json
import random
from pathlib import Path

from cnn import config
from cnn.board import BLACK, SIZE, WHITE, Board
from cnn.evaluate import gomocup_openings, load_model
from cnn.mcts_nn import NetMCTSPlayer

N = SIZE
COLOR_NAME = {BLACK: "Black (X)", WHITE: "White (O)"}


# ---------- moves as text ----------

def parse_move(text: str):
    """
    "H7" / "h10" -> (row, col); "undo" / "quit" -> that word; anything else -> None.
    Column letter A-O, then the row number 0-14 (like HumanPlayer::parse in player.cpp).
    """
    text = text.replace("﻿", "").strip().lower()   # ﻿: invisible mark some terminals add
    if text in ("undo", "quit"):
        return text
    if len(text) < 2 or not text[0].isalpha() or not text[1:].isdigit():
        return None
    col = ord(text[0]) - ord("a")
    row = int(text[1:])
    if not (0 <= col < N and 0 <= row < N) or (len(text) == 3 and text[1] == "0"):
        return None
    return row, col


def format_move(move: tuple[int, int]) -> str:
    """(7, 7) -> "H7"."""
    return f"{chr(ord('A') + move[1])}{move[0]}"


# ---------- the AI ----------

class BookPlayer:
    """The first move of the game at the center; the second next to the first stone; then `player`."""

    def __init__(self, player) -> None:
        self.player = player
        self.name = player.name
        self.last = {}

    def choose(self, board: Board) -> tuple[int, int]:
        moves = board.moves()
        if not moves:
            self.last = {"book": True}
            return N // 2, N // 2
        if len(moves) == 1:
            r, c = moves[0]
            # the diagonal neighbour closest to the center (a common, solid answer)
            options = [(r + dr, c + dc) for dr in (-1, 1) for dc in (-1, 1) if board.is_valid((r + dr, c + dc))]
            self.last = {"book": True}
            return min(options, key=lambda m: (m[0] - N // 2) ** 2 + (m[1] - N // 2) ** 2)
        move = self.player.choose(board)
        self.last = getattr(self.player, "last", {})
        return move


def describe(ai, move) -> str:
    """'White (O) played H8 (0.4 s, 312/400 visits, AI's win estimate 63%)'."""
    info = getattr(ai, "last", {}) or {}
    parts = []
    if info.get("book"):
        parts.append("opening book")
    elif info.get("forced"):
        parts.append("forced: win or block a five")
    elif "visits" in info:
        parts.append(f"{info['seconds']:.1f} s, {info['visits']}/{info['simulations']} visits, "
                     f"AI's win estimate {(info['q'] + 1) / 2:.0%}")
    return f"played {format_move(move)}" + (f" ({', '.join(parts)})" if parts else "")


# ---------- one game ----------

def play(ai, human_color: int, opening=(), read=input, write=print) -> str:
    """
    One game in the terminal. read() gets a line from the human, write() prints.
    Return "black", "white", "tie" or "quit".
    """
    board = Board()
    for m in opening:
        board.play(tuple(m))
    write("How to play:\n"
          "  Enter a move as column letter + row number, e.g. H7 or C10.\n"
          "  Columns: A-O (left to right). Rows: 0-14 (top to bottom).\n"
          "  Type 'undo' to take back your last move, 'quit' to stop.\n"
          "  Get five or more in a row (across, down or diagonal) to win.\n")
    if opening:
        write(f"Starting from an opening of {len(opening)} moves.")
    while True:
        write(str(board))
        mover = board.current_player()
        if mover == human_color:
            try:
                text = read(f"{COLOR_NAME[mover]}, your move: ")
            except EOFError:
                write("\nInput ended, quitting.")
                return "quit"
            move = parse_move(text)
            if move is None:
                write("Invalid input. Type a column letter and a row number, e.g. H7.")
                continue
            if move == "quit":
                return "quit"
            if move == "undo":
                # take back the AI's answer and your move: you are to move again in the same position
                if len(board.moves()) - len(opening) < 2:
                    write("Not enough moves played.")
                    continue
                board.undo()
                board.undo()
                continue
            if not board.is_valid(move):
                write("That point is already taken.")
                continue
        else:
            write(f"{COLOR_NAME[mover]} (AI) is thinking...")
            move = ai.choose(board)
            write(f"{COLOR_NAME[mover]} {describe(ai, move)}")
        board.play(move)
        if board.check_win(move):
            write(str(board))
            write(f"{COLOR_NAME[mover]} wins" + (" -- well played!" if mover == human_color else ""))
            return "black" if mover == BLACK else "white"
        if board.is_full():
            write(str(board))
            write("It's a tie")
            return "tie"


def ask_color(read=input) -> int:
    while True:
        answer = read("Play as 1 - Black (X, moves first) or 2 - White (O): ").strip()
        if answer in ("1", "2"):
            return BLACK if answer == "1" else WHITE


def main() -> None:
    parser = argparse.ArgumentParser(description="Play gomoku against the network + MCTS")
    parser.add_argument("--checkpoint", type=Path, default=Path("data/checkpoints/run1/best.pt"))
    parser.add_argument("--sims", type=int, default=config.SIMULATIONS, help="simulations per AI move")
    parser.add_argument("--color", choices=["black", "white"], default=None, help="your color")
    parser.add_argument("--opening", default=None, help="'random' or a number: start from a Gomocup opening")
    args = parser.parse_args()

    ai = BookPlayer(NetMCTSPlayer(load_model(args.checkpoint), simulations=args.sims))
    opening = []
    if args.opening is not None:
        records = [json.loads(line) for line in config.RECORDS.open(encoding="utf-8")]
        openings = gomocup_openings(records)
        index = random.randrange(len(openings)) if args.opening == "random" else int(args.opening) % len(openings)
        opening = openings[index]
        print(f"Gomocup opening {index} of {len(openings)}")

    try:
        while True:
            human = {"black": BLACK, "white": WHITE}.get(args.color) or ask_color()
            if play(ai, human, opening) == "quit":
                break
            if input("Play again? (y/n): ").strip().lower() != "y":
                break
    except (EOFError, KeyboardInterrupt):
        print("\nBye.")


if __name__ == "__main__":
    main()

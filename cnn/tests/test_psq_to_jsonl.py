"""
Tests for cnn/psq_to_jsonl.py, on small hand-written files (no real Gomocup data needed).
Run from the gomoku folder (venv active):
    python -m pytest cnn/tests
"""
import json
import zipfile

import pytest

from cnn.psq_to_jsonl import (BadGame, convert, engine_name, match_opening, parse_openings,
                              parse_psq, parse_ratings, replay)


def psq(moves_1based, black="BLACKBOT.zip", white="WHITEBOT.zip", header="Piskvorky 15x15, 11:11, 0"):
    """Build .psq text from 1-based (x, y) moves, each with time 100 ms."""
    lines = [header] + [f"{x},{y},100" for x, y in moves_1based] + [black, white, "-1", "1,Freestyle15_1"]
    return "\n".join(lines) + "\n"


# Black plays row 7 (1-based y = 8), columns 3..7; White plays row 14 (y = 15), columns 0, 2, 4, 6
BLACK_WINS = [(4, 8), (1, 15), (5, 8), (3, 15), (6, 8), (5, 15), (7, 8), (7, 15), (8, 8)]


# ---------- parse_psq ----------

def test_parse_psq_converts_coordinates():
    # 1-based x = column, y = row  ->  0-based (row, col)
    moves, times, black, white = parse_psq(psq([(1, 13), (3, 15)]))
    assert moves == [(12, 0), (14, 2)]
    assert times == [100, 100]
    assert (black, white) == ("BLACKBOT", "WHITEBOT")


def test_parse_psq_rejects_other_board_sizes():
    with pytest.raises(BadGame):
        parse_psq(psq([(1, 1)], header="Piskvorky 20x20, 11:11, 0"))


def test_parse_psq_rejects_missing_names():
    with pytest.raises(BadGame):
        parse_psq("Piskvorky 15x15, 11:11, 0\n1,1,0\n")


def test_engine_name():
    assert engine_name("RAPFI24.zip") == "RAPFI24"
    assert engine_name("0#RAPFI24") == "RAPFI24"
    assert engine_name("10#ALPHAGOMOKU.MK24 ") == "ALPHAGOMOKU.MK24"


# ---------- ratings and openings ----------

def test_parse_ratings():
    text = ("Rank Name                 Elo    +    - games score oppo. draws\n"
            "   1 0#RAPFI24           2187   94   77   264   97%  1547    4%\n"
            "   2 6#JAX24             1928   60   57   264   80%  1570    5%\n")
    assert parse_ratings(text) == {"RAPFI24": 2187, "JAX24": 1928}


def test_parse_openings_is_relative_to_center():
    # (0, 0) = 1-based (8, 8) = 0-based (7, 7); x is the column, y the row
    openings = parse_openings("0,0, 1,-2\n-7,5\n")
    assert openings == [[(7, 7), (5, 8)], [(12, 0)]]


def test_match_opening_takes_the_longest():
    openings = [[(7, 7)], [(7, 7), (7, 8)], [(0, 0)]]
    assert match_opening([(7, 7), (7, 8), (9, 9)], openings) == (1, 2)
    assert match_opening([(7, 7), (8, 8)], openings) == (0, 1)
    assert match_opening([(3, 3)], openings) == (None, 0)


# ---------- replay ----------

def test_replay_black_wins():
    moves, _, _, _ = parse_psq(psq(BLACK_WINS))
    assert replay(moves) == "black"


def test_replay_white_wins():
    # White: row 7, columns 3..7; Black: row 0, columns 0, 2, 4, 6, 8
    moves = []
    for i in range(5):
        moves.append((0, 2 * i))
        moves.append((7, 3 + i))
    assert replay(moves) == "white"


def test_replay_no_five_is_none():
    assert replay([(7, 7), (7, 8), (8, 8)]) is None


def test_replay_illegal_move():
    with pytest.raises(BadGame):
        replay([(7, 7), (7, 7)])
    with pytest.raises(BadGame):
        replay([(15, 0)])


def test_replay_moves_after_five():
    moves, _, _, _ = parse_psq(psq(BLACK_WINS + [(10, 10)]))
    with pytest.raises(BadGame):
        replay(moves)


# ---------- convert: a small fake results zip ----------

def make_zip(path, games):
    """games: {file name: psq text}, all in Freestyle15_1; Freestyle15_2 is empty."""
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("openings/openings_freestyle15.txt", "-4,0, -7,7\n")   # (7,3), (14,0) in 0-based
        z.writestr("Freestyle15_1/ratings.txt",
                   "Rank Name Elo + - games\n 1 0#BLACKBOT 2000 1 1 10\n 2 1#WHITEBOT 1500 1 1 10\n")
        z.writestr("Freestyle15_2/ratings.txt", "Rank Name Elo + - games\n")
        for name, text in games.items():
            z.writestr(f"Freestyle15_1/{name}", text)


def test_convert_end_to_end(tmp_path):
    zip_path = tmp_path / "gomocup2024results.zip"
    make_zip(zip_path, {
        "a.psq": psq(BLACK_WINS),
        "b.psq": psq(BLACK_WINS),                              # duplicate of a.psq
        "c.psq": psq([(4, 8), (4, 8)]),                         # illegal: same point twice
        "d.psq": psq([(1, 1)], header="Piskvorky 20x20, 0"),    # wrong board size
        "e.psq": psq([(4, 8), (1, 15), (9, 9)], black="UNKNOWN.zip"),   # no five, engine without Elo
    })
    out = tmp_path / "out.jsonl"
    stats = convert([zip_path], out)

    records = [json.loads(line) for line in out.read_text().splitlines()]
    assert [r["game_id"] for r in records] == ["2024/Freestyle15_1/a.psq", "2024/Freestyle15_1/e.psq"]
    assert stats["games read"] == 5
    assert stats["games written"] == 2
    assert stats["dropped: duplicate"] == 1

    a = records[0]
    assert a["year"] == 2024 and a["league"] == "Freestyle15_1"
    assert (a["black"], a["white"]) == ("BLACKBOT", "WHITEBOT")
    assert (a["black_elo"], a["white_elo"]) == (2000, 1500)
    assert a["winner"] == "black"
    assert a["opening_id"] == "2024:0" and a["opening_len"] == 2
    assert a["moves"][0] == [7, 3] and a["n_moves"] == 9
    assert len(a["think_ms"]) == a["n_moves"]

    e = records[1]
    assert e["winner"] is None
    assert e["black_elo"] is None

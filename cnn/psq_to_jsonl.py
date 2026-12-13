"""
Step 1 of stage 1: convert Gomocup freestyle 15x15 games (.psq inside the results zips)
into one JSON Lines file, one game per line.

Run from the gomoku folder (venv active):
    python -m cnn.psq_to_jsonl
    python -m cnn.psq_to_jsonl --zips data/gomocup2024results.zip --out data/records/test.jsonl

What a .psq file looks like (checked on the real files):
    Piskvorky 15x15, 11:11, 0      header: board size
    1,13,0                         one move per line: x, y, thinking time (ms); 1-based,
    ...                            x = column, y = row; Black moves first
    DEEPFIRE19.zip                 engine playing Black (checked against _result.txt win counts)
    RAPFI24.zip                    engine playing White
    -1                             info lines, not needed

Each output line has these fields:
    game_id         "2024/Freestyle15_1/0_0_10_2.psq"
    year, league    2024, "Freestyle15_1"
    black, white    engine names without ".zip"
    black_elo, white_elo   from <league>/ratings.txt of the same year; null if the engine is missing.
                    Elo scales differ between leagues and years, so don't compare them raw.
    opening_id      "2024:3" = line 3 (0-based) of that year's openings file
    opening_len     number of opening moves; those moves were not chosen by the engines
    moves           [[row, col], ...] 0-based
    think_ms        thinking time of each move, same order as moves
    winner          "black" / "white" / "tie" (full board) / null (no five: timeout, crash, ...)
    n_moves         len(moves)

Dropped: header not 15x15, illegal moves, moves after a five, duplicate move sequences.
"""
import argparse
import json
import re
import sys
import zipfile
from collections import Counter
from pathlib import Path
from typing import Iterator, Optional

from cnn.board import BLACK, SIZE, Board

LEAGUES = ("Freestyle15_1", "Freestyle15_2")
MOVE_LINE = re.compile(r"\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*$")
CENTER = SIZE // 2   # 7: the 0-based center point, = 1-based (8, 8)


class BadGame(Exception):
    """A .psq file that can't be used (wrong board size, broken format, illegal move, ...)."""


def parse_psq(text: str) -> tuple[list[tuple[int, int]], list[int], str, str]:
    """
    Parse one .psq file.
    Return (moves, think_ms, black, white): moves as 0-based (row, col), engine names without ".zip".
    Raise BadGame if the header isn't 15x15 or the engine names are missing.
    """
    lines = text.splitlines()
    if not lines or f"{SIZE}x{SIZE}" not in lines[0]:
        raise BadGame("not a 15x15 game")
    moves, times = [], []
    i = 1
    while i < len(lines):
        m = MOVE_LINE.match(lines[i])
        if not m:
            break
        x, y, ms = (int(v) for v in m.groups())
        moves.append((y - 1, x - 1))   # 1-based (x = column, y = row) -> 0-based (row, col)
        times.append(ms)
        i += 1
    if i + 1 >= len(lines):
        raise BadGame("engine names missing")
    black = engine_name(lines[i])
    white = engine_name(lines[i + 1])
    return moves, times, black, white


def engine_name(raw: str) -> str:
    """'RAPFI24.zip' -> 'RAPFI24'; '0#RAPFI24' -> 'RAPFI24' (ratings.txt adds a 'N#' prefix)."""
    name = raw.strip()
    name = re.sub(r"\.zip$", "", name, flags=re.IGNORECASE)
    return re.sub(r"^\d+#", "", name)


def parse_ratings(text: str) -> dict[str, int]:
    """Parse ratings.txt (Rank Name Elo ...) into {engine name: Elo}."""
    ratings = {}
    for line in text.splitlines()[1:]:
        parts = line.split()
        if len(parts) >= 3 and parts[2].lstrip("-").isdigit():
            ratings[engine_name(parts[1])] = int(parts[2])
    return ratings


def parse_openings(text: str) -> list[list[tuple[int, int]]]:
    """
    Parse an openings file: one opening per line, "x,y, x,y, ..." relative to the center
    (0, 0 = 1-based (8, 8)). Return each opening as 0-based (row, col) moves.
    """
    openings = []
    for line in text.splitlines():
        nums = [int(v) for v in re.findall(r"-?\d+", line)]
        if nums:
            openings.append([(y + CENTER, x + CENTER) for x, y in zip(nums[0::2], nums[1::2])])
    return openings


def match_opening(moves: list[tuple[int, int]],
                  openings: list[list[tuple[int, int]]]) -> tuple[Optional[int], int]:
    """
    Return (index, length) of the longest opening that the game starts with,
    or (None, 0) if none matches.
    """
    best_index, best_len = None, 0
    for index, opening in enumerate(openings):
        if len(opening) > best_len and moves[:len(opening)] == opening:
            best_index, best_len = index, len(opening)
    return best_index, best_len


def replay(moves: list[tuple[int, int]]) -> Optional[str]:
    """
    Replay the moves on a Board and return the winner: "black", "white",
    "tie" (full board, no five) or None (the game stopped without a five).
    Raise BadGame on an illegal move or a move played after a five.
    """
    board = Board()
    for i, move in enumerate(moves):
        mover = board.current_player()
        try:
            board.play(move)
        except ValueError:
            raise BadGame(f"illegal move {move} at ply {i}")
        if board.check_win(move):
            if i != len(moves) - 1:
                raise BadGame(f"moves after a five (ply {i})")
            return "black" if mover == BLACK else "white"
    return "tie" if board.is_full() else None


def find_openings_file(names: list[str]) -> str:
    """The freestyle 15x15 openings file: openings/openings_freestyle15.txt (2024, 2025)
    or openings_freestyle15_piskvork.txt (2026, at the top level)."""
    for name in names:
        lower = name.lower()
        if "freestyle15" in lower and "opening" in lower and lower.endswith(".txt"):
            return name
    raise BadGame("no freestyle15 openings file in the zip")


def year_of(zip_path: Path) -> int:
    """'data/gomocup2024results.zip' -> 2024."""
    m = re.search(r"(\d{4})", zip_path.name)
    if not m:
        raise ValueError(f"no year in {zip_path.name}")
    return int(m.group(1))


def convert_zip(zip_path: Path, stats: Counter) -> Iterator[dict]:
    """Yield one record per usable freestyle 15x15 game in zip_path; count everything in stats."""
    year = year_of(zip_path)
    with zipfile.ZipFile(zip_path) as z:
        names = z.namelist()
        openings = parse_openings(z.read(find_openings_file(names)).decode("utf-8", "replace"))
        for league in LEAGUES:
            ratings = parse_ratings(z.read(f"{league}/ratings.txt").decode("utf-8", "replace"))
            psq_names = sorted(n for n in names if n.startswith(league + "/") and n.endswith(".psq"))
            for name in psq_names:
                stats["games read"] += 1
                try:
                    moves, times, black, white = parse_psq(z.read(name).decode("utf-8", "replace"))
                    winner = replay(moves)
                except BadGame as e:
                    stats["dropped: " + str(e).split(" (")[0].split(" at ")[0]] += 1
                    continue
                opening_index, opening_len = match_opening(moves, openings)
                if opening_index is None:
                    stats["no opening matched"] += 1
                for engine in (black, white):
                    if engine not in ratings:
                        stats[f"no Elo: {year} {league} {engine} (games)"] += 1
                yield {
                    "game_id": f"{year}/{name}",
                    "year": year,
                    "league": league,
                    "black": black,
                    "white": white,
                    "black_elo": ratings.get(black),
                    "white_elo": ratings.get(white),
                    "opening_id": None if opening_index is None else f"{year}:{opening_index}",
                    "opening_len": opening_len,
                    "moves": [list(m) for m in moves],
                    "think_ms": times,
                    "winner": winner,
                    "n_moves": len(moves),
                }


def convert(zip_paths: list[Path], out_path: Path) -> Counter:
    """Convert all zips into out_path (JSON Lines), dropping duplicate move sequences."""
    stats = Counter()
    seen = set()
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with out_path.open("w", encoding="utf-8") as out:
        for zip_path in zip_paths:
            for record in convert_zip(zip_path, stats):
                key = tuple(map(tuple, record["moves"]))
                if key in seen:
                    stats["dropped: duplicate"] += 1
                    continue
                seen.add(key)
                out.write(json.dumps(record) + "\n")
                stats["games written"] += 1
                stats[f"winner: {record['winner']}"] += 1
                stats["positions after opening"] += record["n_moves"] - record["opening_len"]
    return stats


def main() -> None:
    parser = argparse.ArgumentParser(description="Gomocup .psq (in results zips) -> JSON Lines")
    parser.add_argument("--zips", nargs="*", type=Path,
                        default=sorted(Path("data").glob("gomocup*results.zip")))
    parser.add_argument("--out", type=Path, default=Path("data/records/gomocup.jsonl"))
    args = parser.parse_args()
    if not args.zips:
        sys.exit("no zips found; run from the gomoku folder or pass --zips")

    stats = convert(args.zips, args.out)

    print(f"wrote {stats['games written']} games to {args.out}")
    for key in sorted(stats):
        print(f"  {key}: {stats[key]}")
    decisive = stats["winner: black"] + stats["winner: white"]
    if decisive:
        print(f"  Black win rate (decisive games): {100 * stats['winner: black'] / decisive:.1f}%")


if __name__ == "__main__":
    main()

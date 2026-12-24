"""
Stage 4b: self-play. The best network plays itself, and every position is saved together with what
the search thought of it (see project_plan.md, stage 4). One run of this script = one round's data.

One game:
  1. the start position, one of three kinds:
       opening   (75%)    a Gomocup opening, taking the openings in turn
       reply     (12.5%)  Black in the center + White on a random neighbour. White's first move isn't
                          left to the network: it has never seen a board with one stone and plays almost
                          at random there (on the web, the opening book plays that move)
       balanced  (12.5%)  3 or 5 random stones near the center that the search rates as about even. In
                          the reply games Black is well ahead; if one side nearly always wins, the
                          results can't teach which moves are better
  2. the network + MCTS plays both sides, with root noise and, for the first SELFPLAY_TEMP_MOVES moves
     after the start position, moves drawn in proportion to the visits (both from mcts_nn.py, step 4a)
  3. after every move: how many stones were on the board (the position is rebuilt from the game's
     moves), the search's visit counts (= the policy target) and whether the move was forced
  4. at the end: the result from each position's side to move (+1 won, -1 lost, 0 draw) = value target
  The start position's stones were placed without a search: they have no target and aren't saved.

Several games at once: Python runs one thread of Python code at a time, so the search can't use
threads. SELFPLAY_WORKERS processes each load the network once (1 torch thread each) and play whole
games; the main process writes every SELFPLAY_SAVE_EVERY finished games to a new file.

Every game has a number (0, 1, 2, ...). Its start position and its random seed depend only on that
number, the round and the model, so a game is the same whichever process plays it, and can be
replayed alone.
Resuming: running the same command again plays only the games that aren't in the files yet. A round
must not mix models or settings: round.json remembers them and a resume with others is refused.

Files (data/selfplay/round_NNN/):
    round.json                        the model (+ its SHA-256) and settings of this round
    part_0000.npz, part_0001.npz, ... finished games, see save_part()
    stats.json                        totals, games per hour, Black / White / draws, ...

Run from the gomoku folder (venv active):
    python -m cnn.self_play --round 0 --games 40               a short timing run first
    python -m cnn.self_play --round 0                          run1 plays 2000 games -> round_000/
Stop with Ctrl+C: the finished games are saved first; the same command continues later.
"""
import argparse
import hashlib
import json
import multiprocessing as mp
import os
import signal
import time
from pathlib import Path

import numpy as np
import torch

from cnn import config
from cnn.board import BLACK, SIZE, WHITE, Board
from cnn.export_model import load_exported
from cnn.fast_cores import use_fast_cores
from cnn.mcts_nn import MCTS, NetMCTSPlayer

N = SIZE
CENTER = (N // 2, N // 2)
NEIGHBOURS = [(CENTER[0] + dr, CENTER[1] + dc) for dr in (-1, 0, 1) for dc in (-1, 0, 1) if (dr, dc) != (0, 0)]
KINDS = ("opening", "reply", "balanced")            # start kinds; the files store the index (0, 1, 2)
BALANCED_TRIES = 100                                # ~1 in 4 random starts is even, so this is never reached


# ---------- start positions ----------

def game_seed(round_no: int, game: int) -> int:
    return round_no * 1_000_000 + game


def start_kind(game: int, early_every: int = config.SELFPLAY_EARLY_EVERY) -> str:
    """Every early_every-th game is an early one: reply, balanced, reply, ... The others: opening."""
    if game % early_every != 0:
        return "opening"
    return "reply" if game // early_every % 2 == 0 else "balanced"


def random_stones(count: int, rng: np.random.Generator) -> list[tuple[int, int]]:
    """Black in the center, then each stone at most 2 points away from a random earlier one."""
    board = Board()
    board.play(CENTER)
    while len(board.history) < count:
        r, c = board.history[rng.integers(len(board.history))]
        move = (int(r + rng.integers(-2, 3)), int(c + rng.integers(-2, 3)))
        if board.is_valid(move):
            board.play(move)
    return list(board.history)


def search_value(model, moves: list[tuple[int, int]], simulations: int) -> float:
    """The search's value (-1..1) of a position for the side to move, without any noise."""
    board = Board()
    for m in moves:
        board.play(m)
    root = MCTS(model, simulations=simulations).search(board)
    if root.terminal is not None:
        return root.terminal
    i = int(np.argmax(root.child_n))
    return float(root.child_w[i] / root.child_n[i])


def balanced_start(model, rng: np.random.Generator, stones: tuple[int, ...] = config.SELFPLAY_BALANCED_STONES,
                   max_q: float = config.SELFPLAY_BALANCED_MAX_Q,
                   simulations: int = config.SELFPLAY_BALANCED_SIMULATIONS,
                   tries: int = BALANCED_TRIES) -> list[tuple[int, int]]:
    """Random stones until the search rates them as even; after `tries`, the most even ones seen."""
    best, best_q = None, np.inf
    for _ in range(tries):
        moves = random_stones(int(rng.choice(stones)), rng)
        q = abs(search_value(model, moves, simulations))
        if q < best_q:
            best, best_q = moves, q
        if q <= max_q:
            break
    return best


def start_position(game: int, seed: int, openings: list[list[tuple[int, int]]], model,
                   early_every: int = config.SELFPLAY_EARLY_EVERY) -> list[tuple[int, int]]:
    kind = start_kind(game, early_every)
    if kind == "opening":
        earlier_opening_games = game - game // early_every - 1
        return [tuple(m) for m in openings[earlier_opening_games % len(openings)]]
    rng = np.random.default_rng([seed, 1])          # not the player's generator, which is default_rng(seed)
    if kind == "reply":
        return [CENTER, NEIGHBOURS[rng.integers(len(NEIGHBOURS))]]
    return balanced_start(model, rng)


# ---------- one game ----------


def play_game(model, start: list[tuple[int, int]], seed: int, simulations: int = config.SELFPLAY_SIMULATIONS,
              noise: float = config.SELFPLAY_NOISE, alpha: float = config.SELFPLAY_ALPHA,
              temp_moves: int = config.SELFPLAY_TEMP_MOVES) -> dict:
    """One self-play game from `start`. Returns the game and one entry per searched position."""
    board = Board()
    for m in start:
        board.play(tuple(m))
    player = NetMCTSPlayer(model, simulations=simulations, threads=1, noise=noise, alpha=alpha,
                           temperature_moves=len(start) + temp_moves, seed=seed)
    plies, forced, cells, counts = [], [], [], []
    winner = 0                                      # BLACK / WHITE, 0 = draw (board full)
    while True:
        mover = board.current_player()
        move = player.choose(board)
        info = player.last
        visited = info["visit_counts"] > 0          # moves the search never tried carry no information
        plies.append(len(board.history))
        forced.append(bool(info["forced"]))
        cells.append(info["visit_moves"][visited].astype(np.int16))
        counts.append(info["visit_counts"][visited].astype(np.int32))
        board.play(move)
        if board.check_win(move):
            winner = mover
            break
        if board.is_full():
            break
    # the side to move at ply p is Black when p is even (Black plays the first stone)
    value = [0 if winner == 0 else (1 if (BLACK if p % 2 == 0 else WHITE) == winner else -1) for p in plies]
    return {
        "seed": seed, "start_len": len(start), "winner": winner,
        "moves": [r * N + c for r, c in board.history],
        "plies": plies, "forced": forced, "value": value, "cells": cells, "counts": counts,
    }


# ---------- files ----------

def best_model_path(round_no: int, best_dir: Path = config.SELFPLAY_BEST_DIR) -> Path:
    """The best network when round `round_no` starts: the newest one accepted in an earlier round, else run1."""
    earlier = [p for p in sorted(best_dir.glob("best_r*.pt")) if int(p.stem.removeprefix("best_r")) < round_no]
    return earlier[-1] if earlier else config.SERVE_MODEL


def save_part(path: Path, games: list[dict]) -> None:
    """
    Write finished games to one .npz file (numpy arrays; variable-length lists are stored flat plus
    start offsets: game i's moves are moves[move_start[i]:move_start[i + 1]]).
      per game:      game (number), seed, winner (1 Black / 2 White / 0 draw), start_kind (index in
                     KINDS), start_len (stones placed without a search), move_start
      per position:  pos_game (row in this file's games), pos_ply (stones on the board before the move),
                     pos_forced, pos_value (result for the side to move), visit_start
      flat:          moves (cells, row * 15 + col), visit_cell + visit_count (the searched moves only)
    The file is written under another name first, then renamed: a crash never leaves half a file.
    """
    games = sorted(games, key=lambda g: g["game"])
    plies = [p for g in games for p in g["plies"]]
    cells = [c for g in games for c in g["cells"]]
    counts = [c for g in games for c in g["counts"]]
    arrays = {
        "game": np.array([g["game"] for g in games], dtype=np.int32),
        "seed": np.array([g["seed"] for g in games], dtype=np.int64),
        "winner": np.array([g["winner"] for g in games], dtype=np.int8),
        "start_kind": np.array([KINDS.index(g["kind"]) for g in games], dtype=np.int8),
        "start_len": np.array([g["start_len"] for g in games], dtype=np.int16),
        "move_start": np.cumsum([0] + [len(g["moves"]) for g in games]).astype(np.int32),
        "moves": np.array([m for g in games for m in g["moves"]], dtype=np.int16),
        "pos_game": np.repeat(np.arange(len(games)), [len(g["plies"]) for g in games]).astype(np.int32),
        "pos_ply": np.array(plies, dtype=np.int16),
        "pos_forced": np.array([f for g in games for f in g["forced"]], dtype=bool),
        "pos_value": np.array([v for g in games for v in g["value"]], dtype=np.int8),
        "visit_start": np.cumsum([0] + [len(c) for c in cells]).astype(np.int32),
        "visit_cell": np.concatenate(cells).astype(np.int16) if cells else np.zeros(0, np.int16),
        "visit_count": np.concatenate(counts).astype(np.int32) if counts else np.zeros(0, np.int32),
    }
    tmp = path.with_name(path.stem + ".tmp")
    with tmp.open("wb") as f:
        np.savez_compressed(f, **arrays)
    os.replace(tmp, path)


def part_files(round_dir: Path) -> list[Path]:
    return sorted(round_dir.glob("part_*.npz"))


def load_round(round_dir: Path) -> dict[str, np.ndarray]:
    """All parts of a round as one set of arrays (same names as in save_part, offsets made global)."""
    parts = [dict(np.load(p)) for p in part_files(round_dir)]
    if not parts:
        raise FileNotFoundError(f"no part_*.npz in {round_dir}")
    out = {k: np.concatenate([p[k] for p in parts]) for k in
           ("game", "seed", "winner", "start_kind", "start_len", "moves", "pos_ply", "pos_forced", "pos_value",
            "visit_cell", "visit_count")}
    games_before = np.cumsum([0] + [len(p["game"]) for p in parts])
    out["pos_game"] = np.concatenate([p["pos_game"] + games_before[i] for i, p in enumerate(parts)])
    for start, flat in (("move_start", "moves"), ("visit_start", "visit_cell")):
        shift = np.cumsum([0] + [len(p[flat]) for p in parts])
        out[start] = np.concatenate([p[start][:-1] + shift[i] for i, p in enumerate(parts)] + [shift[-1:]])
    return out


def position_moves(data: dict[str, np.ndarray], i: int) -> list[tuple[int, int]]:
    """The moves that lead to position i (replay them on an empty Board)."""
    g = data["pos_game"][i]
    first = data["move_start"][g]
    return [divmod(int(c), N) for c in data["moves"][first:first + data["pos_ply"][i]]]


def visit_distribution(data: dict[str, np.ndarray], i: int) -> np.ndarray:
    """Position i's policy target: the visit counts over all 225 points, divided by their sum."""
    a, b = data["visit_start"][i], data["visit_start"][i + 1]
    target = np.zeros(N * N)
    target[data["visit_cell"][a:b]] = data["visit_count"][a:b]
    return target / target.sum()


def round_stats(data: dict[str, np.ndarray]) -> dict:
    games = len(data["game"])
    lengths = np.diff(data["move_start"])
    sequences = {tuple(data["moves"][data["move_start"][i]:data["move_start"][i + 1]]) for i in range(games)}

    def results(mask):
        w = data["winner"][mask]
        return {"games": int(mask.sum()), "black": int((w == BLACK).sum()), "white": int((w == WHITE).sum()),
                "draws": int((w == 0).sum())}

    return {
        "games": games,
        "positions": int(len(data["pos_ply"])),
        "forced_share": round(float(data["pos_forced"].mean()), 3),
        "average_game_length": round(float(lengths.mean()), 1),        # all stones, start position included
        "average_positions_per_game": round(len(data["pos_ply"]) / games, 1),
        "distinct_games": len(sequences),
        "all": results(np.ones(games, dtype=bool)),
        **{f"{kind}_starts": results(data["start_kind"] == i) for i, kind in enumerate(KINDS)},
    }


def file_sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def check_round_settings(round_dir: Path, settings: dict) -> None:
    """The first run writes round.json; a later run (resume) must use the same model and settings."""
    path = round_dir / "round.json"
    if path.exists():
        saved = json.loads(path.read_text(encoding="utf-8"))
        changed = {k: (saved.get(k), v) for k, v in settings.items() if saved.get(k) != v}
        if changed:
            raise SystemExit(f"{round_dir} was started with other settings (saved, now): {changed}\n"
                             f"use the same ones to resume, or another --round")
    else:
        path.write_text(json.dumps(settings, indent=2), encoding="utf-8")


# ---------- many games, in several processes ----------

def play_numbered_game(model, openings: list, round_no: int, game: int, settings: dict) -> dict:
    """Game number `game` of a round: find its start position, play it."""
    seed = game_seed(round_no, game)
    record = play_game(model, start_position(game, seed, openings, model), seed, **settings)
    return {**record, "game": game, "kind": start_kind(game)}


_worker_args = None                                 # (network, openings, round_no, settings) of one worker process


def _init_worker(model_path: str, openings: list, round_no: int, settings: dict) -> None:
    global _worker_args
    signal.signal(signal.SIGINT, signal.SIG_IGN)    # Ctrl+C: the main process saves and stops the workers
    use_fast_cores()
    torch.set_num_threads(1)
    _worker_args = (load_exported(Path(model_path))[0], openings, round_no, settings)


def _play_task(game: int) -> dict:
    model, openings, round_no, settings = _worker_args
    return play_numbered_game(model, openings, round_no, game, settings)


def finished_results(results, stall_minutes: float):
    """
    The results of pool.imap / imap_unordered one by one, but with an error when none comes for
    stall_minutes. If a worker process dies, the pool starts a new one but never finishes the lost
    game, so a plain loop over the results would wait forever.
    """
    if not hasattr(results, "next"):                # not from a pool: played in this process
        yield from results
        return
    while True:
        try:
            result = results.next(timeout=stall_minutes * 60)
        except StopIteration:
            return
        except mp.TimeoutError:
            raise SystemExit(f"nothing finished for {stall_minutes:g} minutes: a worker process probably died; "
                             f"the finished games are saved, the same command continues") from None
        yield result


def run_round(model_path: Path, round_dir: Path, round_no: int, games: int, openings: list,
              workers: int = config.SELFPLAY_WORKERS, simulations: int = config.SELFPLAY_SIMULATIONS,
              save_every: int = config.SELFPLAY_SAVE_EVERY, progress=print) -> dict:
    """
    Play the games 0 .. games-1 of this round that aren't saved yet. workers=1 plays in this process
    (tests, debugging). Returns the round's stats (also written to stats.json).
    """
    round_dir.mkdir(parents=True, exist_ok=True)
    settings = {"simulations": simulations, "noise": config.SELFPLAY_NOISE, "alpha": config.SELFPLAY_ALPHA,
                "temp_moves": config.SELFPLAY_TEMP_MOVES}
    check_round_settings(round_dir, {"model": str(model_path), "model_sha256": file_sha256(model_path),
                                     "early_every": config.SELFPLAY_EARLY_EVERY,
                                     "balanced_stones": list(config.SELFPLAY_BALANCED_STONES),
                                     "balanced_max_q": config.SELFPLAY_BALANCED_MAX_Q,
                                     "balanced_simulations": config.SELFPLAY_BALANCED_SIMULATIONS, **settings})
    existing = part_files(round_dir)
    done = {int(g) for p in existing for g in np.load(p)["game"]}
    todo = [g for g in range(games) if g not in done]
    progress(f"{round_dir}: {len(done)} games saved, {len(todo)} to play, {workers} worker(s), "
             f"{simulations} simulations per move")
    next_part = len(existing)
    buffer: list[dict] = []
    played, started = 0, time.time()

    def flush() -> None:
        nonlocal next_part, buffer
        if buffer:
            save_part(round_dir / f"part_{next_part:04d}.npz", buffer)
            progress(f"     saved part_{next_part:04d}.npz ({len(buffer)} games)")
            next_part += 1
            buffer = []

    pool = None
    if workers == 1:
        model, _ = load_exported(model_path)
        results = (play_numbered_game(model, openings, round_no, g, settings) for g in todo)
    else:
        pool = mp.get_context("spawn").Pool(workers, initializer=_init_worker,
                                            initargs=(str(model_path), openings, round_no, settings))
        results = pool.imap_unordered(_play_task, todo)    # in the order they finish
    try:
        for record in finished_results(results, config.SELFPLAY_STALL_MINUTES):
            buffer.append(record)
            played += 1
            hours = (time.time() - started) / 3600
            rate = played / hours
            winner = {BLACK: "Black wins", WHITE: "White wins", 0: "draw"}[record["winner"]]
            progress(f"game {record['game']:5d} ({played}/{len(todo)}): {record['kind']:8s} "
                     f"{len(record['moves']):3d} stones, {winner:10s} | {rate:5.0f} games/hour, "
                     f"about {(len(todo) - played) / rate * 60:4.0f} min left")
            if len(buffer) >= save_every:
                flush()
    except KeyboardInterrupt:
        progress("stopping: saving the finished games (in-progress games are lost) ...")
    finally:
        if pool is not None:
            pool.terminate()
            pool.join()
        flush()
    if not part_files(round_dir):
        return {}
    stats = round_stats(load_round(round_dir))
    hours = (time.time() - started) / 3600
    stats["last_run"] = {"games": played, "workers": workers, "minutes": round(hours * 60, 1),
                         "games_per_hour": round(played / hours) if played else None,
                         "finished": time.strftime("%Y-%m-%d %H:%M:%S")}
    (round_dir / "stats.json").write_text(json.dumps(stats, indent=2), encoding="utf-8")
    return stats


# ---------- main ----------

def main() -> None:
    parser = argparse.ArgumentParser(description="Self-play: the network plays itself, positions are saved.")
    parser.add_argument("--round", type=int, required=True, help="round number: data goes to round_NNN/")
    parser.add_argument("--model", type=Path, default=None, help="default: the best network before this round")
    parser.add_argument("--games", type=int, default=config.SELFPLAY_GAMES)
    parser.add_argument("--workers", type=int, default=config.SELFPLAY_WORKERS)
    parser.add_argument("--simulations", type=int, default=config.SELFPLAY_SIMULATIONS)
    parser.add_argument("--save-every", type=int, default=config.SELFPLAY_SAVE_EVERY)
    parser.add_argument("--out", type=Path, default=config.SELFPLAY_DIR)
    args = parser.parse_args()
    args.model = args.model or best_model_path(args.round)

    from cnn.evaluate import gomocup_openings
    records = [json.loads(line) for line in config.RECORDS.open(encoding="utf-8")]
    openings = gomocup_openings(records)
    print(f"model {args.model}, {len(openings)} Gomocup openings, "
          f"every {config.SELFPLAY_EARLY_EVERY}th game starts with 2-{max(config.SELFPLAY_BALANCED_STONES)} stones")
    stats = run_round(args.model, args.out / f"round_{args.round:03d}", args.round, args.games, openings,
                      workers=args.workers, simulations=args.simulations, save_every=args.save_every)
    if stats:
        print(json.dumps(stats, indent=2))


if __name__ == "__main__":
    main()

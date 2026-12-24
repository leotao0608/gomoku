"""
Stage 4d: is the candidate really better than the best network so far? (see project_plan.md, stage 4)

1. Open threes: the tactics test of threes.py, for both networks.
2. Match: candidate vs best, ARENA_OPENINGS openings x both colors, the web AI's 400 simulations, no
   noise and no temperature: both play their best moves, so a game's result depends only on its opening
   and colors. The openings are the 36 Gomocup ones + balanced random starts (self_play.py). They are
   made once, with run1, and kept in a file: every round plays the same ones.
   The candidate becomes the new best if it scores >= ARENA_THRESHOLD (a draw counts half).
3. Progress over time, in the same way: vs run1 (when run1 isn't the best any more) and vs MinMax
   depth 6 (Gomocup openings only).

"+-" is the 95% margin of a score, from the spread between openings (both games of an opening counted
together). The threshold isn't a proof: of two equally strong networks, one still reaches 55% now and then.

An accepted candidate is copied to models/selfplay/best_rNNN.pt. Nothing is ever overwritten: run1 and
every earlier best stay, and best_model_path() finds the newest one for the next round.

Files (data/selfplay/round_NNN/):
    arena_games.jsonl   every finished game; running the command again plays only the missing ones
    arena.json          the results and the decision (also collected in results/selfplay/, which is in git)
and once for all rounds, in data/selfplay/: arena_openings.json, open_threes.npz

Run from the gomoku folder (venv active), after train_selfplay.py:
    python -m cnn.arena --round 0
"""
import argparse
import json
import multiprocessing as mp
import shutil
import signal
import time
from pathlib import Path

import numpy as np
import torch

from cnn import config
from cnn.dataset import load_split
from cnn.evaluate import EnginePlayer, gomocup_openings, play_game
from cnn.export_model import load_exported
from cnn.fast_cores import use_fast_cores
from cnn.mcts_nn import NetMCTSPlayer
from cnn.self_play import N, balanced_start, best_model_path, file_sha256, finished_results
from cnn.selfplay_report import save_report
from cnn.threes import as_board, find_positions, judge, summary


# ---------- players, one set per process ----------
# A player is named by a string: the path of an exported network, or "minimax:<depth>" (the C++ engine).

_players: dict = {}


def is_engine(spec: str) -> bool:
    return spec.startswith("minimax:")


def get_player(spec: str, simulations: int):
    if (spec, simulations) not in _players:
        _players[spec, simulations] = (EnginePlayer(spec) if is_engine(spec) else
                                       NetMCTSPlayer(load_exported(Path(spec))[0], simulations=simulations, threads=1))
    return _players[spec, simulations]


def _init_worker() -> None:
    signal.signal(signal.SIGINT, signal.SIG_IGN)    # Ctrl+C is handled by the main process
    use_fast_cores()
    torch.set_num_threads(1)


def _play(task: dict) -> dict:
    """One game of a match."""
    a, b = (get_player(task[side], task["simulations"]) for side in ("a", "b"))
    black, white = (a, b) if task["a_black"] else (b, a)
    winner, moves = play_game(black, white, task["opening"])
    result = 0.5 if winner == "tie" else float((winner == "black") == task["a_black"])
    return {**task["key"], "a_score": result, "moves": [r * N + c for r, c in moves]}


def _solve(task: tuple) -> dict:
    """One open-three position."""
    spec, simulations, position = task
    return {"spec": spec, **judge(position, get_player(spec, simulations).choose(as_board(position)))}


def _balanced(task: tuple) -> list:
    spec, i = task
    return balanced_start(get_player(spec, 1).mcts.model, np.random.default_rng([config.SEED, i, 2]))


# ---------- fixed test material ----------

def arena_openings(path: Path, pool, count: int = config.ARENA_OPENINGS) -> list[dict]:
    """[{"kind": "gomocup" / "balanced", "moves": [[r, c], ...]}, ...], made on the first call."""
    if not path.exists():
        records = [json.loads(line) for line in config.RECORDS.open(encoding="utf-8")]
        openings = [{"kind": "gomocup", "moves": o} for o in gomocup_openings(records)][:count]
        seen = {tuple(map(tuple, o["moves"])) for o in openings}
        extra = pool.imap(_balanced, [(str(config.SERVE_MODEL), i) for i in range(2 * count)])   # some to spare
        while len(openings) < count:
            moves = next(extra)
            if tuple(moves) not in seen:
                seen.add(tuple(moves))
                openings.append({"kind": "balanced", "moves": moves})
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(openings), encoding="utf-8")
    return json.loads(path.read_text(encoding="utf-8"))


def open_three_positions(path: Path, per_kind: int = config.ARENA_THREES) -> list[dict]:
    if not path.exists():
        parts = [load_split(config.DATASET_DIR / f"{name}.npz") for name in ("val", "test")]
        found = find_positions({k: np.concatenate([p[k] for p in parts]) for k in parts[0]}, per_kind)
        path.parent.mkdir(parents=True, exist_ok=True)
        np.savez_compressed(path, kind=[p["kind"] for p in found], board=np.stack([p["board"] for p in found]),
                            last_move=[p["last_move"] for p in found])
    with np.load(path) as data:
        return [{"kind": str(k), "board": b, "last_move": int(m)}
                for k, b, m in zip(data["kind"], data["board"], data["last_move"])]


# ---------- a match ----------

def player_id(spec: str) -> str:
    """A network is its content, not its file name: a retrained candidate must play its games again."""
    return spec if is_engine(spec) else file_sha256(Path(spec))[:16]


def score_of(games: list[dict]) -> dict:
    """Score of a (0..1) with its 95% margin, over the openings of these games (None for one opening)."""
    pairs: dict = {}
    for g in games:
        pairs.setdefault(g["opening"], []).append(g["a_score"])
    means = np.array([np.mean(v) for v in pairs.values()])
    margin = 1.96 * means.std(ddof=1) / np.sqrt(len(means)) if len(means) > 1 else None
    scores = np.array([g["a_score"] for g in games])
    return {"games": len(games), "wins": int((scores == 1).sum()), "losses": int((scores == 0).sum()),
            "draws": int((scores == 0.5).sum()), "score": round(float(scores.mean()), 4),
            "margin": None if margin is None else round(float(margin), 4),
            "wins_as_black": sum(g["a_score"] == 1 and g["a_black"] for g in games),
            "wins_as_white": sum(g["a_score"] == 1 and not g["a_black"] for g in games)}


def run_match(a: str, b: str, openings: list[dict], games_file: Path, pool,
              simulations: int = config.SIMULATIONS, progress=print) -> dict:
    """a against b, every opening with both colors. Finished games are read from games_file."""
    ids = {"a": player_id(a), "b": player_id(b), "simulations": simulations}
    saved = {}
    if games_file.exists():
        for line in games_file.read_text(encoding="utf-8").splitlines():
            g = json.loads(line)
            if all(g[k] == v for k, v in ids.items()):
                saved[g["opening"], g["a_black"]] = g
    wanted = [(i, black) for i in range(len(openings)) for black in (True, False)]
    tasks = [{"a": a, "b": b, "simulations": simulations, "a_black": black,
              "opening": [tuple(m) for m in openings[i]["moves"]],
              "key": {**ids, "opening": i, "a_black": black}} for i, black in wanted if (i, black) not in saved]
    started = time.time()
    with games_file.open("a", encoding="utf-8") as f:
        results = finished_results(pool.imap_unordered(_play, tasks), config.ARENA_STALL_MINUTES)
        for n, g in enumerate(results, start=1):
            saved[g["opening"], g["a_black"]] = g
            f.write(json.dumps(g) + "\n")
            f.flush()
            if n % 20 == 0 or n == len(tasks):
                s = score_of(list(saved.values()))
                left = (time.time() - started) / n * (len(tasks) - n) / 60
                progress(f"   {len(saved):3d}/{len(wanted)} games: {s['wins']}-{s['losses']}-{s['draws']}, "
                         f"score {s['score']:.1%}, about {left:.0f} min left")
    games = [saved[key] for key in wanted]
    result = score_of(games)
    kinds = sorted({o["kind"] for o in openings})
    if len(kinds) > 1:
        result["by_kind"] = {k: score_of([g for g in games if openings[g["opening"]]["kind"] == k])
                             for k in kinds}
    return result


def show(name: str, r: dict, progress=print) -> None:
    progress(f"{name}: {r['wins']}-{r['losses']}-{r['draws']} (W-L-D), "
             f"score {r['score']:.1%} +- {r['margin']:.1%}; "
             f"wins as Black {r['wins_as_black']}, as White {r['wins_as_white']}")
    for kind, k in r.get("by_kind", {}).items():
        progress(f"   {kind:8s} openings: {k['wins']}-{k['losses']}-{k['draws']}, "
                 f"score {k['score']:.1%} +- {k['margin']:.1%}")


# ---------- the decision ----------

def accept(candidate: Path, round_no: int, best_dir: Path = config.SELFPLAY_BEST_DIR) -> Path:
    """Copy the candidate to best_rNNN.pt. An existing file with another network is never replaced."""
    target = best_dir / f"best_r{round_no:03d}.pt"
    if target.exists():
        if file_sha256(target) != file_sha256(candidate):
            raise SystemExit(f"{target} already holds another network; not overwriting it")
        return target
    best_dir.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(candidate, target)
    return target


# ---------- main ----------

def main() -> None:
    parser = argparse.ArgumentParser(description="Candidate vs the best network.")
    parser.add_argument("--round", type=int, required=True)
    parser.add_argument("--candidate", type=Path, default=None, help="default: the round's candidate.pt")
    parser.add_argument("--best", type=Path, default=None, help="default: the best network before this round")
    parser.add_argument("--workers", type=int, default=config.SELFPLAY_WORKERS)
    parser.add_argument("--no-minimax", action="store_true", help="skip the match against MinMax depth 6")
    args = parser.parse_args()

    round_dir = config.SELFPLAY_DIR / f"round_{args.round:03d}"
    candidate = args.candidate or round_dir / "candidate.pt"
    best = args.best or best_model_path(args.round)
    games_file = round_dir / "arena_games.jsonl"
    print(f"candidate {candidate} vs best {best}")
    report = {"candidate": str(candidate), "candidate_sha256": file_sha256(candidate),
              "best": str(best), "best_sha256": file_sha256(best)}
    positions = open_three_positions(config.SELFPLAY_DIR / "open_threes.npz")

    pool = mp.get_context("spawn").Pool(args.workers, initializer=_init_worker)
    try:
        openings = arena_openings(config.SELFPLAY_DIR / "arena_openings.json", pool)
        tasks = [(str(m), config.SIMULATIONS, p) for m in (best, candidate) for p in positions]
        solved = list(finished_results(pool.imap_unordered(_solve, tasks), config.ARENA_STALL_MINUTES))
        report["open_threes"] = {name: summary([r for r in solved if r["spec"] == str(m)])
                                 for name, m in (("best", best), ("candidate", candidate))}
        for name, s in report["open_threes"].items():
            print(f"open threes, {name:9s}: race {s['race']['wins_at_once']}/{s['race']['positions']} won at once, "
                  f"{s['race']['blunders']} blunders; "
                  f"defend {s['defend']['blunders']}/{s['defend']['positions']} blunders")

        report["vs_best"] = run_match(str(candidate), str(best), openings, games_file, pool)
        show("candidate vs best", report["vs_best"])
        if best != config.SERVE_MODEL:
            report["vs_run1"] = run_match(str(candidate), str(config.SERVE_MODEL), openings, games_file, pool)
            show("candidate vs run1", report["vs_run1"])
        if not args.no_minimax:
            gomocup = [o for o in openings if o["kind"] == "gomocup"]
            report["vs_minimax6"] = run_match(str(candidate), "minimax:6", gomocup, games_file, pool)
            show("candidate vs MinMax depth 6", report["vs_minimax6"])
    except KeyboardInterrupt:
        raise SystemExit("stopped: finished games are saved, the same command continues")
    finally:
        pool.terminate()
        pool.join()

    report["accepted"] = report["vs_best"]["score"] >= config.ARENA_THRESHOLD
    if report["accepted"]:
        print(f"accepted (>= {config.ARENA_THRESHOLD:.0%}): saved as {accept(candidate, args.round)}")
    else:
        print(f"not accepted (< {config.ARENA_THRESHOLD:.0%}): {best} stays the best network")
    report["finished"] = time.strftime("%Y-%m-%d %H:%M:%S")
    (round_dir / "arena.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    save_report()


if __name__ == "__main__":
    main()

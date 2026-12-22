"""
Stage 4e: whole self-play rounds, one after another, without anyone watching (see project_plan.md, stage 4).

One round = the three commands of steps 4b-4d, each in its own process:
    games      python -m cnn.self_play        --round N     the best network plays itself (~3 h)
    training   python -m cnn.train_selfplay   --round N     a candidate learns from the last rounds
    matches    python -m cnn.arena            --round N     candidate vs best; accepted with >= 55%
Then the same for round N + 1, with the newest accepted network. If a candidate is refused, the best
network stays and plays new games (the round number is part of the random seeds), so the next candidate
learns from more games.

Resuming: which steps are done is read from the files in data/selfplay/round_NNN/, so after Ctrl+C, a crash
or a reboot the same command continues in the middle of the round. A step that fails is tried once more
(it goes on from its saved games); if it fails again, the loop stops.
It also stops after MAX_REFUSED candidates in a row were refused: then more of the same won't help much,
and the settings need a look (starting the loop again goes on anyway).

While it runs, Windows is asked not to go to sleep (the screen may turn off). Closing the lid or an empty
battery still stops the laptop. The request ends with this program; no setting is changed.

    data/selfplay/loop.log    one line with the time for every step and every round's result

Run from the gomoku folder (venv active):
    python -m cnn.selfplay_loop --rounds 2         finish 2 rounds (about a night), then stop
    python -m cnn.selfplay_loop --status           only show what is done and what comes next
"""
import argparse
import ctypes
import json
import subprocess
import sys
import time
from pathlib import Path

import numpy as np

from cnn import config

MAX_REFUSED = 2
STEPS = {"games": "cnn.self_play", "training": "cnn.train_selfplay", "matches": "cnn.arena"}


# ---------- what is done ----------

def round_folder(round_no: int) -> Path:
    return config.SELFPLAY_DIR / f"round_{round_no:03d}"


def games_saved(round_no: int) -> int:
    total = 0
    for path in round_folder(round_no).glob("part_*.npz"):
        with np.load(path) as data:
            total += len(data["game"])
    return total


def next_step(round_no: int) -> str | None:
    """The first step of this round that isn't finished; None if the round is done."""
    folder = round_folder(round_no)
    if (folder / "arena.json").exists():            # each step writes this kind of file at its very end
        return None
    if (folder / "train_log.jsonl").exists():
        return "matches"
    return "training" if games_saved(round_no) >= config.SELFPLAY_GAMES else "games"


def current_round() -> int:
    round_no = 0
    while next_step(round_no) is None:
        round_no += 1
    return round_no


# ---------- running the steps ----------

def run_module(module: str, arguments: list[str]) -> int:
    """
    python -m module arguments, its output in this terminal. Returns the exit code (0 = fine).
    Ctrl+C reaches the step too: wait until it has saved its games, then stop the loop.
    """
    process = subprocess.Popen([sys.executable, "-u", "-m", module, *arguments])
    try:
        return process.wait()
    except KeyboardInterrupt:
        process.wait()
        raise


def keep_awake(on: bool) -> None:
    """Ask Windows not to sleep while this program runs (Windows forgets it when the program ends)."""
    if sys.platform == "win32":
        ES_CONTINUOUS, ES_SYSTEM_REQUIRED = 0x80000000, 0x00000001
        ctypes.windll.kernel32.SetThreadExecutionState(ES_CONTINUOUS | (ES_SYSTEM_REQUIRED if on else 0))


def note(text: str) -> None:
    """Print a line and add it to loop.log."""
    line = f"{time.strftime('%Y-%m-%d %H:%M')}  {text}"
    print(line, flush=True)
    config.SELFPLAY_DIR.mkdir(parents=True, exist_ok=True)
    with (config.SELFPLAY_DIR / "loop.log").open("a", encoding="utf-8") as f:
        f.write(line + "\n")


def read_result(round_no: int) -> dict:
    return json.loads((round_folder(round_no) / "arena.json").read_text(encoding="utf-8"))


def result_line(round_no: int) -> str:
    r = read_result(round_no)
    parts = [f"round {round_no}: {'ACCEPTED' if r['accepted'] else 'refused'}"]
    for key, name in (("vs_best", "vs best"), ("vs_run1", "vs run1"), ("vs_minimax6", "vs MinMax 6")):
        if key in r:
            m = r[key]
            parts.append(f"{name} {m['wins']}-{m['losses']}-{m['draws']} ({m['score']:.1%})")
    threes = r["open_threes"]["candidate"]
    parts.append(f"open-three blunders {threes['race']['blunders'] + threes['defend']['blunders']}"
                 f"/{threes['race']['positions'] + threes['defend']['positions']}")
    return " | ".join(parts)


def run_loop(rounds: int, run=run_module) -> str:
    """Finish `rounds` rounds, the current unfinished one included. Returns why it stopped."""
    refused, failed = 0, 0
    for _ in range(rounds):
        round_no = current_round()
        while (step := next_step(round_no)) is not None:
            note(f"round {round_no}: {step} ...")
            started = time.time()
            code = run(STEPS[step], ["--round", str(round_no)])
            if code != 0 or next_step(round_no) == step:       # ended, but its files aren't there
                failed += 1
                if failed == 2:
                    return f"round {round_no}: {step} failed twice (exit code {code}); the same command continues it"
                note(f"round {round_no}: {step} didn't finish (exit code {code}), trying once more")
                continue
            failed = 0
            note(f"round {round_no}: {step} finished after {(time.time() - started) / 60:.0f} min")
        note(result_line(round_no))
        refused = 0 if read_result(round_no)["accepted"] else refused + 1
        if refused == MAX_REFUSED:
            return f"{refused} candidates in a row were refused: time to look at the settings"
    return f"{rounds} round(s) finished"


# ---------- main ----------

def show_status() -> None:
    round_no = current_round()
    for done in range(round_no):
        print(result_line(done))
    step = next_step(round_no)
    detail = f" ({games_saved(round_no)} of {config.SELFPLAY_GAMES} games saved)" if step == "games" else ""
    print(f"next: round {round_no}, {step}{detail}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Run whole self-play rounds: games, training, matches.")
    parser.add_argument("--rounds", type=int, default=2, help="how many rounds to finish before stopping")
    parser.add_argument("--status", action="store_true", help="only show what is done and what comes next")
    args = parser.parse_args()
    if args.status:
        show_status()
        return
    keep_awake(True)
    try:
        note(f"stopped: {run_loop(args.rounds)}")
    except KeyboardInterrupt:
        note("stopped with Ctrl+C; the same command continues")
    finally:
        keep_awake(False)


if __name__ == "__main__":
    main()

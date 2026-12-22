"""
Collects the statistics of all self-play rounds in one place, for reports and graphs. data/ isn't in
git, so the numbers would otherwise exist only on the computer that ran the rounds.

Reads data/selfplay/round_NNN/ (stats.json, train_log.jsonl, arena.json; a missing one is left out) and
writes, both committed to git:
    results/selfplay/rounds.json   everything, one entry per round: self-play, every training epoch, matches
    results/selfplay/rounds.csv    one line per network with the main numbers: run1, then every candidate
A round that is in rounds.json but whose folder is gone (deleted, other computer) keeps its entry.

arena.py runs this at the end of every round. By hand, from the gomoku folder (venv active):
    python -m cnn.selfplay_report
"""
import csv
import json
import math
from pathlib import Path

from cnn import config

BASELINE_GAMES = Path("data/checkpoints/run1/games_netmcts400.json")   # run1 vs MinMax depth 6 (stage 2)


def read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else None


def read_round(folder: Path) -> dict:
    log = folder / "train_log.jsonl"
    entry = {
        "round": int(folder.name.removeprefix("round_")),
        "settings": read_json(folder / "round.json"),
        "selfplay": read_json(folder / "stats.json"),
        "training": [json.loads(line) for line in log.read_text(encoding="utf-8").splitlines()]
                    if log.exists() else None,
        "arena": read_json(folder / "arena.json"),
    }
    return {k: v for k, v in entry.items() if v is not None}


def elo_difference(score: float) -> float | None:
    """Elo points that give this score; None for 0% and 100%, where it would be infinite."""
    return round(400 * math.log10(score / (1 - score)), 1) if 0 < score < 1 else None


def match_columns(name: str, m: dict | None) -> dict:
    if not m:
        return {}
    return {f"{name}_score": m["score"], f"{name}_margin": m.get("margin"), f"{name}_wins": m["wins"],
            f"{name}_losses": m["losses"], f"{name}_draws": m.get("draws", m.get("ties"))}


def three_columns(t: dict | None) -> dict:
    if not t:
        return {}
    return {"race_wins_share": t["race"]["wins_at_once"] / t["race"]["positions"],
            "race_blunder_share": t["race"]["blunders"] / t["race"]["positions"],
            "defend_blunder_share": t["defend"]["blunders"] / t["defend"]["positions"]}


def black_share(results: dict) -> float | None:
    decided = results["black"] + results["white"]
    return round(results["black"] / decided, 4) if decided else None


def round_row(entry: dict) -> dict:
    """The main numbers of a round's candidate, flat."""
    row = {"network": f"candidate_r{entry['round']:03d}", "round": entry["round"]}
    s = entry.get("selfplay")
    if s:
        row |= {"games": s["games"], "positions": s["positions"], "distinct_games": s["distinct_games"],
                "average_game_length": s["average_game_length"],
                **{f"black_share_{k}": black_share(s[f"{k}_starts"]) for k in ("opening", "reply", "balanced")}}
    if entry.get("training"):
        before, *epochs = entry["training"]
        saved = min(epochs, key=lambda e: e["held_out_loss"])           # the epoch in candidate.pt
        row |= {"saved_epoch": saved["epoch"], "training_minutes": round(sum(e["seconds"] for e in epochs) / 60, 1)}
        for key in ("held_out_gap", "held_out_top1", "held_out_value", "held_out_sign", "gomocup_top1"):
            row |= {f"{key}_before": round(before[key], 4), f"{key}_after": round(saved[key], 4)}
    a = entry.get("arena")
    if a:
        # while run1 is still the best network, the match against the best IS the match against run1
        vs_run1 = a.get("vs_run1") or (a["vs_best"] if Path(a["best"]).name == config.SERVE_MODEL.name else None)
        row |= {"finished": a["finished"], "best_before": Path(a["best"]).stem, "accepted": a["accepted"],
                **match_columns("vs_best", a["vs_best"]), **match_columns("vs_run1", vs_run1),
                "elo_vs_run1": elo_difference(vs_run1["score"]) if vs_run1 else None,
                **match_columns("vs_minimax6", a.get("vs_minimax6")), **three_columns(a["open_threes"]["candidate"])}
    return row


def baseline_row(entries: list[dict], games: dict | None) -> dict:
    """run1 in the same columns: the starting point of every graph."""
    row = {"network": "run1", "vs_run1_score": 0.5, "elo_vs_run1": 0.0}
    if games:
        row |= match_columns("vs_minimax6", games["games"].get("minimax:6"))
    for e in entries:
        a = e.get("arena")
        if a and Path(a["best"]).name == config.SERVE_MODEL.name:       # run1 solved the open threes there
            return row | three_columns(a["open_threes"]["best"])
    return row


def save_report(selfplay_dir: Path = config.SELFPLAY_DIR, out_dir: Path = config.SELFPLAY_RESULTS_DIR,
                baseline_games: Path = BASELINE_GAMES, progress=print) -> list[dict]:
    """Update both files; returns the lines of the csv."""
    old = read_json(out_dir / "rounds.json") or {}
    rounds = {e["round"]: e for e in old.get("rounds", [])}
    rounds |= {e["round"]: e for e in map(read_round, sorted(selfplay_dir.glob("round_*")))}
    entries = [rounds[r] for r in sorted(rounds)]
    baseline = read_json(baseline_games) or old.get("run1_games")
    rows = [baseline_row(entries, baseline)] + [round_row(e) for e in entries]

    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "rounds.json").write_text(json.dumps({"run1_games": baseline, "rounds": entries}, indent=1) + "\n",
                                         encoding="utf-8")
    columns = list(dict.fromkeys(key for row in reversed(rows) for key in row))    # a full round's order first
    with (out_dir / "rounds.csv").open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, columns, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)
    progress(f"saved the statistics of {len(entries)} round(s) in {out_dir}")
    return rows


if __name__ == "__main__":
    save_report()

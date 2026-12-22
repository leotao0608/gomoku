"""
Tests for cnn/selfplay_report.py, with made-up round folders.
Run from the gomoku folder (venv active):
    python -m pytest cnn/tests
"""
import csv
import json
import shutil

import pytest

from cnn.selfplay_report import elo_difference, save_report


def match(wins, losses, draws=0):
    n = wins + losses + draws
    return {"games": n, "wins": wins, "losses": losses, "draws": draws, "score": (wins + draws / 2) / n, "margin": 0.05}


def threes(wins, blunders):
    return {"race": {"positions": 200, "blunders": 0, "wins_at_once": wins},
            "defend": {"positions": 200, "blunders": blunders}}


def make_round(folder, best, arena=True, **matches):
    folder.mkdir(parents=True)
    kinds = {f"{k}_starts": {"games": 4, "black": b, "white": 4 - b, "draws": 0}
             for k, b in (("opening", 2), ("reply", 3), ("balanced", 4))}
    (folder / "round.json").write_text(json.dumps({"simulations": 400}))
    (folder / "stats.json").write_text(json.dumps({"games": 12, "positions": 400, "distinct_games": 11,
                                                   "average_game_length": 40.5, **kinds}))
    if not arena:
        return
    epochs = [{"epoch": e, "seconds": 60.0 * (e > 0), "held_out_loss": loss, "held_out_gap": loss / 4,
               "held_out_top1": 0.5, "held_out_value": 0.7, "held_out_sign": 0.7, "gomocup_top1": 0.5}
              for e, loss in enumerate([2.4, 2.2, 2.0, 2.1])]
    (folder / "train_log.jsonl").write_text("".join(json.dumps(e) + "\n" for e in epochs))
    (folder / "arena.json").write_text(json.dumps({
        "best": best, "accepted": True, "finished": "2026-12-22 01:00:00", **matches,
        "open_threes": {"best": threes(190, 4), "candidate": threes(196, 2)}}))


@pytest.fixture
def folders(tmp_path):
    data = tmp_path / "data"
    make_round(data / "round_000", "models\\run1.pt" if "\\" in str(tmp_path) else "models/run1.pt",
               vs_best=match(120, 80), vs_minimax6=match(60, 12))
    make_round(data / "round_001", "models/selfplay/best_r000.pt", vs_best=match(110, 90), vs_run1=match(150, 50))
    baseline = tmp_path / "run1.json"
    baseline.write_text(json.dumps({"games": {"minimax:6": {"wins": 68, "losses": 4, "ties": 0, "score": 68 / 72}}}))
    return data, tmp_path / "results", baseline


def test_one_line_per_network(folders):
    data, out, baseline = folders
    save_report(data, out, baseline, progress=lambda line: None)
    with (out / "rounds.csv").open(encoding="utf-8") as f:
        run1, r0, r1 = csv.DictReader(f)
    assert [r["network"] for r in (run1, r0, r1)] == ["run1", "candidate_r000", "candidate_r001"]
    assert (run1["elo_vs_run1"], run1["vs_minimax6_wins"], run1["defend_blunder_share"]) == ("0.0", "68", "0.02")
    assert float(r0["vs_run1_score"]) == float(r0["vs_best_score"]) == 0.6     # run1 was the best then
    assert float(r1["vs_run1_score"]) == 0.75 and float(r1["vs_best_score"]) == 0.55
    assert float(r1["elo_vs_run1"]) == 190.8 and r1["vs_minimax6_score"] == ""
    assert (r0["saved_epoch"], r0["held_out_gap_before"], r0["held_out_gap_after"]) == ("2", "0.6", "0.5")
    assert (r0["black_share_opening"], r0["black_share_reply"], r0["training_minutes"]) == ("0.5", "0.75", "3.0")


def test_everything_is_kept_even_without_the_folder(folders):
    data, out, baseline = folders
    first = save_report(data, out, baseline, progress=lambda line: None)
    saved = json.loads((out / "rounds.json").read_text())
    assert len(saved["rounds"][0]["training"]) == 4 and saved["rounds"][0]["settings"] == {"simulations": 400}
    shutil.rmtree(data / "round_000")
    baseline.unlink()
    assert save_report(data, out, baseline, progress=lambda line: None) == first


def test_unfinished_round_has_only_its_games(folders):
    data, out, baseline = folders
    make_round(data / "round_002", "", arena=False)
    row = save_report(data, out, baseline, progress=lambda line: None)[-1]
    assert row["network"] == "candidate_r002" and row["games"] == 12 and "vs_best_score" not in row


def test_elo_difference():
    assert elo_difference(0.5) == 0 and elo_difference(0.75) == 190.8
    assert elo_difference(1.0) is None and elo_difference(0.0) is None

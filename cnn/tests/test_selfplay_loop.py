"""
Tests for cnn/selfplay_loop.py: the three steps are replaced by a fake that only writes their files.
Run from the gomoku folder (venv active):
    python -m pytest cnn/tests
"""
import json

import numpy as np
import pytest

from cnn import config, selfplay_loop
from cnn.selfplay_loop import current_round, games_saved, next_step, run_loop, run_module


@pytest.fixture(autouse=True)
def folder(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "SELFPLAY_DIR", tmp_path / "selfplay")
    monkeypatch.setattr(config, "SELFPLAY_GAMES", 10)
    return tmp_path / "selfplay"


class FakeSteps:
    """Writes what the real step writes at its end. accepted[N]: whether round N's candidate is accepted."""

    def __init__(self, folder, accepted=(), games_per_call=10):
        self.folder, self.accepted, self.games_per_call = folder, accepted, games_per_call
        self.calls = []
        self.fail = None                            # (module, round) that ends with exit code 1 ...
        self.failures = 99                          # ... this many times

    def __call__(self, module, arguments):
        assert arguments[0] == "--round"
        n = int(arguments[1])
        self.calls.append((module.removeprefix("cnn."), n))
        if self.fail == self.calls[-1] and self.failures > 0:
            self.failures -= 1
            return 1
        out = self.folder / f"round_{n:03d}"
        out.mkdir(parents=True, exist_ok=True)
        if module == "cnn.self_play":
            part = len(list(out.glob("part_*.npz")))
            np.savez(out / f"part_{part:04d}.npz", game=np.arange(self.games_per_call))
        elif module == "cnn.train_selfplay":
            (out / "candidate.pt").write_bytes(b"network")
            (out / "train_log.jsonl").write_text("{}\n")
        else:
            m = {"wins": 110, "losses": 90, "draws": 0, "score": 0.55}
            threes = {k: {"positions": 200, "blunders": 1, "wins_at_once": 190} for k in ("race", "defend")}
            ok = self.accepted[n] if n < len(self.accepted) else True
            (out / "arena.json").write_text(json.dumps({"accepted": ok, "vs_best": m, "vs_minimax6": m,
                                                        "open_threes": {"candidate": threes}}))
        return 0


ROUND = ["self_play", "train_selfplay", "arena"]


def test_rounds_run_their_three_steps_in_order(folder):
    steps = FakeSteps(folder)
    assert run_loop(2, steps) == "2 round(s) finished"
    assert steps.calls == [(m, 0) for m in ROUND] + [(m, 1) for m in ROUND]
    log = (folder / "loop.log").read_text()
    assert log.count("ACCEPTED") == 2 and "vs MinMax 6 110-90-0 (55.0%)" in log and "blunders 2/400" in log
    steps.calls.clear()
    run_loop(1, steps)
    assert steps.calls == [(m, 2) for m in ROUND]              # goes on with the next round


def test_no_training_before_all_games_are_saved(folder):
    """self_play can end normally with too few games: it is started again before the training."""
    steps = FakeSteps(folder, games_per_call=6)
    steps("cnn.self_play", ["--round", "0"])
    assert games_saved(0) == 6 and next_step(0) == "games"
    assert run_loop(1, steps) == "1 round(s) finished"
    assert steps.calls == [("self_play", 0), ("self_play", 0), ("train_selfplay", 0), ("arena", 0)]


def test_ctrl_c_stops_at_once(folder):
    def pressed(module, arguments):
        raise KeyboardInterrupt
    with pytest.raises(KeyboardInterrupt):                     # no second try
        run_loop(1, pressed)


def test_one_failure_is_repaired_by_trying_again(folder):
    steps = FakeSteps(folder)
    steps.fail, steps.failures = ("arena", 0), 1
    assert run_loop(1, steps) == "1 round(s) finished"
    assert steps.calls == [("self_play", 0), ("train_selfplay", 0), ("arena", 0), ("arena", 0)]
    assert "trying once more" in (folder / "loop.log").read_text()


@pytest.mark.parametrize("module", ROUND)
def test_a_step_that_fails_twice_stops_the_loop(folder, module):
    steps = FakeSteps(folder)
    steps.fail = (module, 0)
    assert "failed twice (exit code 1)" in run_loop(3, steps)
    assert steps.calls[-2:] == [(module, 0)] * 2               # nothing after the failed step
    steps.fail = None
    steps.calls.clear()
    run_loop(1, steps)
    assert steps.calls == [(m, 0) for m in ROUND[ROUND.index(module):]]


def test_unfinished_training_is_not_mistaken_for_a_candidate(folder):
    """candidate.pt is written after every epoch; only train_log.jsonl means the training is finished."""
    steps = FakeSteps(folder)
    steps("cnn.self_play", ["--round", "0"])
    (folder / "round_000" / "candidate.pt").write_bytes(b"after epoch 1")
    assert next_step(0) == "training"


def test_two_refused_in_a_row_stop_the_loop(folder):
    steps = FakeSteps(folder, accepted=[False, True, False, False, True])
    assert "2 candidates in a row were refused" in run_loop(10, steps)
    assert current_round() == 4                                # rounds 2 and 3 were the two in a row
    assert run_loop(1, steps) == "1 round(s) finished"         # starting it again goes on


def test_status_only_reads(folder, capsys):
    FakeSteps(folder)("cnn.self_play", ["--round", "0"])
    files = sorted(folder.rglob("*"))
    selfplay_loop.show_status()
    assert "next: round 0, training" in capsys.readouterr().out
    assert sorted(folder.rglob("*")) == files


def test_run_module_gives_the_exit_code():
    assert run_module("cnn.self_play", ["--help"]) == 0
    assert run_module("cnn.self_play", ["--no-such-option"]) == 2

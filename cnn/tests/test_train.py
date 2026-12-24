"""
Tests for running cnn/train.py: network size, resuming, never overwriting a run. Made-up data, tiny network.
Run from the gomoku folder (venv active):
    python -m pytest cnn/tests
"""
import json
import sys

import pytest
import torch

from cnn import config, train
from cnn.dataset import save_split
from cnn.export_model import export, load_exported
from cnn.model import GomokuNet, count_parameters
from cnn.tests.test_model import fake_rows


@pytest.fixture
def run_train(tmp_path, monkeypatch):
    """run_train("--epochs", "1", ...) = python -m cnn.train with these arguments; returns the run's folder."""
    save_split(fake_rows(n=64, seed=0), tmp_path / "dataset" / "train.npz")
    save_split(fake_rows(n=32, seed=1), tmp_path / "dataset" / "val.npz")
    monkeypatch.setattr(config, "DATASET_DIR", tmp_path / "dataset")
    monkeypatch.setattr(config, "BATCH", 32)
    monkeypatch.setattr(train, "keep_awake", lambda on: None)

    def run(*arguments: str):
        monkeypatch.setattr(sys, "argv", ["train.py", "--out", str(tmp_path / "run"), *arguments])
        train.main()
        return tmp_path / "run"
    yield run
    torch.set_flush_denormal(False)             # main() turns it on for the whole process


def test_chosen_size_is_trained_saved_and_exported(run_train, tmp_path):
    folder = run_train("--filters", "8", "--blocks", "1", "--epochs", "1")
    export(folder / "best.pt", tmp_path / "small.pt", "tiny")
    model, info = load_exported(tmp_path / "small.pt")          # would fail with config.py's size
    assert (info["config"]["FILTERS"], info["config"]["BLOCKS"]) == (8, 1)
    assert count_parameters(model) < count_parameters(GomokuNet())


def test_an_existing_run_is_not_overwritten(run_train):
    folder = run_train("--filters", "8", "--blocks", "1", "--epochs", "1")
    before = {p.name: p.read_bytes() for p in folder.iterdir()}
    with pytest.raises(SystemExit, match="already holds a training run"):
        run_train("--filters", "16", "--blocks", "1", "--epochs", "1")
    assert {p.name: p.read_bytes() for p in folder.iterdir()} == before


def test_tiny_numbers_count_as_zero(run_train):
    """Without this, training gets slower and slower: the CPU needs far longer for numbers below 1e-38."""
    tiny = torch.full((4,), 1e-30)
    assert (tiny * 1e-9 != 0).all()
    run_train("--filters", "8", "--blocks", "1", "--epochs", "1")
    assert (tiny * 1e-9 == 0).all()


def test_resume_goes_on_with_the_saved_size(run_train):
    run_train("--filters", "8", "--blocks", "1", "--epochs", "1")
    folder = run_train("--resume", "--epochs", "3")             # the size isn't given again
    epochs = [json.loads(line)["epoch"] for line in (folder / "log.jsonl").read_text().splitlines()]
    assert epochs == [0, 1, 2]
    last = torch.load(folder / "last.pt", weights_only=False)
    assert (last["epoch"], last["config"]["FILTERS"], last["config"]["BLOCKS"]) == (2, 8, 1)

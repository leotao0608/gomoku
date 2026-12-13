"""
Tests for cnn/export_model.py. Uses a tiny made-up checkpoint, so it doesn't need data/.
Run from the gomoku folder (venv active):
    python -m pytest cnn/tests
"""
import pytest
import torch

from cnn import config
from cnn.export_model import SHAPE_KEYS, export, load_exported
from cnn.model import GomokuNet


@pytest.fixture
def checkpoint(tmp_path):
    """A checkpoint shaped like train.py's: model + optimizer + scheduler + config + epoch + val."""
    torch.manual_seed(0)
    model = GomokuNet(filters=8, blocks=1)
    optimizer = torch.optim.Adam(model.parameters())
    model(torch.rand(2, config.PLANES, config.BOARD, config.BOARD))[0].sum().backward()
    optimizer.step()                                        # so the optimizer has state to (not) export
    path = tmp_path / "best.pt"
    torch.save({"model": model.state_dict(), "optimizer": optimizer.state_dict(), "scheduler": {},
                "epoch": 3, "best": 1.5, "bad_epochs": 0, "val": {"top1": 0.5},
                "config": {"FILTERS": 8, "BLOCKS": 1, "RECORDS": "data\\records\\gomocup.jsonl"}}, path)
    return path, model.eval()


def test_exported_network_gives_the_same_outputs(checkpoint, tmp_path):
    path, original = checkpoint
    export(path, tmp_path / "small.pt", "tiny")
    exported, info = load_exported(tmp_path / "small.pt")
    x = torch.rand(5, config.PLANES, config.BOARD, config.BOARD).round()
    with torch.inference_mode():
        for a, b in zip(original(x), exported(x)):
            assert torch.equal(a, b)
    assert info["name"] == "tiny" and info["epoch"] == 3 and info["val"] == {"top1": 0.5}


def test_only_playing_parts_are_kept(checkpoint, tmp_path):
    path, _ = checkpoint
    small = export(path, tmp_path / "small.pt", "tiny")
    assert set(small) == {"name", "model", "config", "epoch", "val"}         # no optimizer, scheduler
    assert set(small["config"]) == set(SHAPE_KEYS)                           # no paths or training numbers
    assert small["config"]["FILTERS"] == 8 and small["config"]["BLOCKS"] == 1
    assert (tmp_path / "small.pt").stat().st_size < path.stat().st_size


def test_loads_with_weights_only(checkpoint, tmp_path):
    """weights_only=True refuses files that contain code; the exported file must still load."""
    path, _ = checkpoint
    export(path, tmp_path / "small.pt", "tiny")
    torch.load(tmp_path / "small.pt", weights_only=True)


def test_wrong_board_size_is_refused(checkpoint, tmp_path):
    path, _ = checkpoint
    small = export(path, tmp_path / "small.pt", "tiny")
    small["config"]["BOARD"] = 19
    torch.save(small, tmp_path / "small.pt")
    with pytest.raises(ValueError, match="19x19"):
        load_exported(tmp_path / "small.pt")


def test_committed_model_file_loads():
    """models/run1.pt (committed to git) is what the AI service plays with."""
    if not config.SERVE_MODEL.exists():
        pytest.skip(f"{config.SERVE_MODEL} not found (run: python -m cnn.export_model)")
    model, info = load_exported(config.SERVE_MODEL)
    assert info["name"] == "run1" and info["config"]["FILTERS"] == 32 and info["config"]["BLOCKS"] == 4

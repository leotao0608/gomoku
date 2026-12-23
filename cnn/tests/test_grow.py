"""
Tests for cnn/grow.py: a deeper network that starts exactly as strong as the old one.
Run from the gomoku folder (venv active):
    python -m pytest cnn/tests
"""
import sys

import pytest
import torch

from cnn import config, grow
from cnn.export_model import SHAPE_KEYS, load_exported
from cnn.grow import add_blocks
from cnn.model import GomokuNet

SHAPE = {**{k: getattr(config, k) for k in SHAPE_KEYS}, "FILTERS": 8, "BLOCKS": 2}


def trained_net() -> GomokuNet:
    """A tiny network after a few training steps, so its BatchNorm averages aren't the starting ones."""
    torch.manual_seed(0)
    net = GomokuNet(filters=8, blocks=2)
    optimizer = torch.optim.Adam(net.parameters(), lr=1e-2)
    for _ in range(3):
        train_step(net, optimizer)
    return net.eval()


def boards(count: int) -> torch.Tensor:
    cells = torch.randint(0, 3, (count, 15, 15))
    return torch.stack([(cells == 1).float(), (cells == 2).float(), torch.zeros(count, 15, 15),
                        torch.ones(count, 15, 15)], dim=1)


def train_step(net, optimizer) -> None:
    logits, value = net(boards(16))
    loss = logits.logsumexp(1).mean() + ((value - 0.5) ** 2).mean()
    optimizer.zero_grad()
    loss.backward()
    optimizer.step()


def test_same_outputs_before_training():
    net = trained_net()
    deeper, shape = add_blocks(net, SHAPE, 5)
    assert len(deeper.blocks) == 5 and shape == {**SHAPE, "BLOCKS": 5}
    x = boards(32)
    with torch.inference_mode():
        for old, new in zip(net(x), deeper(x)):
            assert torch.equal(old, new)


def test_training_changes_the_new_blocks():
    """A block that starts as "do nothing" must not stay stuck there."""
    deeper, _ = add_blocks(trained_net(), SHAPE, 3)
    new = deeper.blocks[2]
    conv = new.conv1.weight.detach().clone()
    deeper.train()
    optimizer = torch.optim.Adam(deeper.parameters(), lr=1e-3)
    for _ in range(3):
        train_step(deeper, optimizer)
    assert new.bn2.weight.abs().max() > 0
    assert not torch.equal(new.conv1.weight, conv)


def test_the_old_network_is_not_changed():
    net = trained_net()
    before = {k: v.clone() for k, v in net.state_dict().items()}
    deeper, _ = add_blocks(net, SHAPE, 3)
    deeper.train()
    train_step(deeper, torch.optim.Adam(deeper.parameters(), lr=1e-2))
    assert all(torch.equal(v, before[k]) for k, v in net.state_dict().items())
    assert SHAPE["BLOCKS"] == 2


@pytest.mark.parametrize("blocks", [1, 2])
def test_needs_more_blocks_than_before(blocks):
    with pytest.raises(ValueError):
        add_blocks(trained_net(), SHAPE, blocks)


def test_command_writes_a_loadable_file_and_never_overwrites(tmp_path, monkeypatch):
    source, out = tmp_path / "small.pt", tmp_path / "new" / "start.pt"
    torch.save({"name": "small", "model": trained_net().state_dict(), "config": SHAPE}, source)
    monkeypatch.setattr(sys, "argv", ["grow", "--model", str(source), "--blocks", "4", "--out", str(out)])
    grow.main()
    net, info = load_exported(out)
    assert len(net.blocks) == 4 and info["grown_from"] == "small.pt"
    content = out.read_bytes()
    with pytest.raises(SystemExit):
        grow.main()
    assert out.read_bytes() == content

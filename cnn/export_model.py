"""
Stage 3: make the small model file that the AI service loads.

data/checkpoints/<run>/best.pt holds everything needed to CONTINUE training (the optimizer's running
averages, the learning-rate scheduler, ...). To PLAY, only two things are needed:
    model   the weights (the network's state_dict)
    config  the network's shape (FILTERS, BLOCKS, ...), so the right GomokuNet can be built first
This script writes those to models/<name>.pt (~0.8 MB instead of 2.3 MB), plus where they came from
(name, epoch, val metrics). That file is committed to git, so a server needs nothing from data/.

The file holds only tensors, numbers and strings, so it loads with torch.load(weights_only=True):
that mode refuses to run code hidden inside a file, which a normal torch.load would run.

Run from the gomoku folder (venv active):
    python -m cnn.export_model                                       run1's best.pt -> models/run1.pt
    python -m cnn.export_model --checkpoint data/checkpoints/run2/best.pt --name run2
"""
import argparse
from pathlib import Path

import torch

from cnn import config
from cnn.model import GomokuNet

SHAPE_KEYS = ("BOARD", "PLANES", "FILTERS", "BLOCKS", "POLICY_CONV_CH", "VALUE_CONV_CH", "VALUE_FC")


def export(checkpoint: Path, out: Path, name: str) -> dict:
    """Write the playing-only file. Returns what was saved."""
    ckpt = torch.load(checkpoint, map_location="cpu", weights_only=False)   # our own file from train.py
    cfg = ckpt.get("config", {})
    small = {
        "name": name,
        "model": ckpt["model"],
        "config": {k: cfg.get(k, getattr(config, k)) for k in SHAPE_KEYS},
        "epoch": int(ckpt.get("epoch", -1)),
        "val": {k: float(v) for k, v in ckpt.get("val", {}).items()},
    }
    out.parent.mkdir(parents=True, exist_ok=True)
    torch.save(small, out)
    return small


def load_exported(path: Path) -> tuple[GomokuNet, dict]:
    """The network from an exported file, ready to play (eval mode), and the file's other entries."""
    data = torch.load(path, map_location="cpu", weights_only=True)
    cfg = data["config"]
    if cfg["BOARD"] != config.BOARD:
        raise ValueError(f"{path} is for a {cfg['BOARD']}x{cfg['BOARD']} board, not {config.BOARD}x{config.BOARD}")
    model = GomokuNet(filters=cfg["FILTERS"], blocks=cfg["BLOCKS"], policy_ch=cfg["POLICY_CONV_CH"],
                      value_ch=cfg["VALUE_CONV_CH"], value_fc=cfg["VALUE_FC"], planes=cfg["PLANES"])
    model.load_state_dict(data["model"])
    return model.eval(), {k: v for k, v in data.items() if k != "model"}


def main() -> None:
    parser = argparse.ArgumentParser(description="Export a trained network for playing (stage 3)")
    parser.add_argument("--checkpoint", type=Path, default=Path("data/checkpoints/run1/best.pt"))
    parser.add_argument("--name", default="run1")
    parser.add_argument("--out", type=Path, default=None, help="default: models/<name>.pt")
    args = parser.parse_args()
    out = args.out or Path("models") / f"{args.name}.pt"

    export(args.checkpoint, out, args.name)

    # check: the exported network gives exactly the same outputs as the checkpoint's
    from cnn.evaluate import load_model
    original, (exported, info) = load_model(args.checkpoint), load_exported(out)
    x = torch.rand(64, config.PLANES, config.BOARD, config.BOARD).round()
    with torch.inference_mode():
        same = all(torch.equal(a, b) for a, b in zip(original(x), exported(x)))
    print(f"{args.checkpoint} ({args.checkpoint.stat().st_size / 1024:.0f} KB) -> {out} "
          f"({out.stat().st_size / 1024:.0f} KB); epoch {info['epoch']}; same outputs: {same}")
    if not same:
        raise SystemExit("the exported network gives different outputs")


if __name__ == "__main__":
    main()

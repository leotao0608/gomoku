"""
Stage 4: a deeper network that starts exactly as strong as a trained one (see project_plan.md, stage 4).

A residual block computes ReLU(x + F(x)), and F ends with a BatchNorm that multiplies by a learned
weight. In the new blocks that weight starts at 0, so F(x) = 0 and the block passes x on unchanged
(x comes out of a ReLU, so it is >= 0 and the last ReLU changes nothing either). All old weights are
kept, so before training the deeper network gives the same outputs as the old one. Training then moves
the new weights away from 0, and the new blocks start to do something.

This works for more BLOCKS only. More FILTERS change the shape of every layer: that is a new network,
trained from the start.

Run from the gomoku folder (venv active):
    python -m cnn.grow --model models/selfplay/best_r000.pt --blocks 8 --out data/grow_8x32/start.pt
    python -m cnn.train_selfplay --round 2 --model data/grow_8x32/start.pt --epochs 8 --out data/grow_8x32/lr3e-4
"""
import argparse
from pathlib import Path

import torch

from cnn import config
from cnn.export_model import load_exported
from cnn.model import GomokuNet, count_parameters


def add_blocks(model: GomokuNet, shape: dict, blocks: int, seed: int = config.SEED) -> tuple[GomokuNet, dict]:
    """(a copy of `model` with `blocks` residual blocks in all, its shape). shape = the file's "config"."""
    old = shape["BLOCKS"]
    if blocks <= old:
        raise ValueError(f"the network already has {old} blocks; {blocks} isn't more")
    torch.manual_seed(seed)      # the new blocks' convolutions start at random, as usual
    deeper = GomokuNet(filters=shape["FILTERS"], blocks=blocks, policy_ch=shape["POLICY_CONV_CH"],
                       value_ch=shape["VALUE_CONV_CH"], value_fc=shape["VALUE_FC"], planes=shape["PLANES"])
    for block in deeper.blocks[old:]:
        torch.nn.init.zeros_(block.bn2.weight)
    deeper.load_state_dict({**deeper.state_dict(), **model.state_dict()})
    return deeper.eval(), {**shape, "BLOCKS": blocks}


def main() -> None:
    parser = argparse.ArgumentParser(description="Add residual blocks to a trained network.")
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--blocks", type=int, required=True, help="how many blocks the new network has in all")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    if args.out.exists():
        raise SystemExit(f"{args.out} exists already; not overwriting it")

    model, info = load_exported(args.model)
    deeper, shape = add_blocks(model, info["config"], args.blocks)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    torch.save({"name": args.out.stem, "model": deeper.state_dict(), "config": shape, "epoch": 0,
                "grown_from": args.model.name}, args.out)

    # check: the saved network gives exactly the old one's outputs
    x = torch.rand(64, config.PLANES, config.BOARD, config.BOARD).round()
    with torch.inference_mode():
        same = all(torch.equal(a, b) for a, b in zip(model(x), load_exported(args.out)[0](x)))
    print(f"{args.model} ({info['config']['BLOCKS']} blocks, {count_parameters(model):,} weights) -> {args.out} "
          f"({args.blocks} blocks, {count_parameters(deeper):,} weights); same outputs: {same}")
    if not same:
        raise SystemExit("the deeper network gives different outputs")


if __name__ == "__main__":
    main()

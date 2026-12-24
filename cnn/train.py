"""
Step 4/5 of stage 1: train GomokuNet on data/dataset/train.npz, check on val.npz.

Run from the gomoku folder (venv active), after dataset.py:
    python -m cnn.train --subset 10000 --epochs 10 --val-subset 5000 --out data/checkpoints/subset10k
        first check: the loss must go down on 10k positions
    python -m cnn.train --max-batches 100 --epochs 1 --out data/checkpoints/timing
        time 100 batches before a full run
    python -m cnn.train                      full run (all numbers from config.py)
    python -m cnn.train --resume             continue an interrupted run from last.pt
    python -m cnn.train --filters 64 --out data/checkpoints/run2_4x64
        another network size (the default is config.py's); --resume --out ... continues it: the size
        is read from last.pt. An existing run is never overwritten: a new one needs its own --out

loss = weighted policy cross-entropy (with label smoothing over the LEGAL points)
     + VALUE_WEIGHT * value MSE (only rows with value_mask)
Weight decay in Adam is the L2 term.
Every epoch: val metrics are printed and appended to log.jsonl; last.pt is saved (for --resume),
best.pt when the val policy loss improves. Stops early after EARLY_STOP_PATIENCE epochs without
improvement. While it runs, Windows is asked not to go to sleep.
"""
import argparse
import json
import math
import time
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F
from torch.utils.data import DataLoader

from cnn import config
from cnn.dataset import GomokuDataset, load_split
from cnn.fast_cores import use_fast_cores
from cnn.model import MASKED, GomokuNet, count_parameters
from cnn.selfplay_loop import keep_awake


# ---------- losses ----------

def policy_loss(logits: torch.Tensor, target: torch.Tensor, weight: torch.Tensor,
                smoothing: float = 0.0) -> torch.Tensor:
    """
    Weighted cross-entropy: sum(w_i * loss_i) / sum(w_i).
    With label smoothing, the target is (1 - smoothing) on the played move + smoothing spread evenly
    over the LEGAL points (spreading it over occupied points too would give a huge loss there).
    """
    log_p = F.log_softmax(logits, dim=1)
    nll = -log_p.gather(1, target.unsqueeze(1)).squeeze(1)       # -log p(played move)
    if smoothing > 0:
        legal = (logits > MASKED / 2).float()
        uniform = -(log_p * legal).sum(1) / legal.sum(1)          # mean of -log p over legal points
        nll = (1 - smoothing) * nll + smoothing * uniform
    return (weight * nll).sum() / weight.sum()


def value_loss(value: torch.Tensor, target: torch.Tensor, mask: torch.Tensor) -> torch.Tensor:
    """Mean squared error over the rows with mask = 1; 0 if there are none."""
    return (mask * (value - target) ** 2).sum() / mask.sum().clamp(min=1)


# ---------- evaluation ----------

@torch.no_grad()
def evaluate(model: GomokuNet, rows: dict[str, np.ndarray], batch: int = 1024) -> dict[str, float]:
    """
    Metrics on a split, without symmetries:
    policy_loss (weighted, no smoothing), value_loss, top1/top3 on all rows and on moves by engines
    with Elo >= EVAL_MIN_ELO ("strong"), value sign accuracy on decisive value rows.
    """
    model.eval()
    loader = DataLoader(GomokuDataset(rows, augment=False), batch_size=batch, shuffle=False)
    strong_all = torch.from_numpy(rows["mover_elo"] >= config.EVAL_MIN_ELO)
    sums = dict(p_loss=0.0, w=0.0, v_loss=0.0, v_n=0.0, sign_ok=0.0, sign_n=0.0,
                top1=0.0, top3=0.0, n=0.0, s_top1=0.0, s_top3=0.0, s_n=0.0)
    start = 0
    for x, policy, value, mask, weight in loader:
        logits, v = model(x)
        strong = strong_all[start:start + len(policy)].float()
        start += len(policy)

        nll = F.cross_entropy(logits, policy, reduction="none")
        sums["p_loss"] += float((weight * nll).sum())
        sums["w"] += float(weight.sum())
        sums["v_loss"] += float((mask * (v - value) ** 2).sum())
        sums["v_n"] += float(mask.sum())
        decisive = mask * (value != 0).float()
        sums["sign_ok"] += float((decisive * (torch.sign(v) == value).float()).sum())
        sums["sign_n"] += float(decisive.sum())

        top3 = logits.topk(3, dim=1).indices
        hit1 = (top3[:, 0] == policy).float()
        hit3 = (top3 == policy.unsqueeze(1)).any(1).float()
        sums["top1"] += float(hit1.sum())
        sums["top3"] += float(hit3.sum())
        sums["n"] += len(policy)
        sums["s_top1"] += float((strong * hit1).sum())
        sums["s_top3"] += float((strong * hit3).sum())
        sums["s_n"] += float(strong.sum())

    def ratio(a, b):
        return sums[a] / sums[b] if sums[b] else float("nan")

    return {
        "policy_loss": ratio("p_loss", "w"),
        "value_loss": ratio("v_loss", "v_n"),
        "top1": ratio("top1", "n"),
        "top3": ratio("top3", "n"),
        "strong_top1": ratio("s_top1", "s_n"),
        "strong_top3": ratio("s_top3", "s_n"),
        "value_sign": ratio("sign_ok", "sign_n"),
    }


# ---------- helpers ----------

def subset(rows: dict[str, np.ndarray], n: int | None, seed: int) -> dict[str, np.ndarray]:
    """n random rows (all rows if n is None or too big), the same ones for the same seed."""
    total = len(rows["policy"])
    if n is None or n >= total:
        return rows
    index = np.sort(np.random.default_rng(seed).choice(total, size=n, replace=False))
    return {key: value[index] for key, value in rows.items()}


def config_snapshot(filters: int = config.FILTERS, blocks: int = config.BLOCKS) -> dict:
    """All UPPER_CASE numbers of config.py + this run's network size, saved with every checkpoint."""
    numbers = {k: (str(v) if isinstance(v, Path) else v) for k, v in vars(config).items() if k.isupper()}
    return {**numbers, "FILTERS": filters, "BLOCKS": blocks}


# ---------- main ----------

def main() -> None:
    parser = argparse.ArgumentParser(description="Train GomokuNet (stage 1)")
    parser.add_argument("--subset", type=int, default=None, help="use only this many train rows")
    parser.add_argument("--val-subset", type=int, default=None, help="use only this many val rows")
    parser.add_argument("--epochs", type=int, default=config.MAX_EPOCHS)
    parser.add_argument("--max-batches", type=int, default=None, help="stop each epoch after this many batches")
    parser.add_argument("--out", type=Path, default=Path("data/checkpoints/run1"))
    parser.add_argument("--resume", action="store_true", help="continue from <out>/last.pt")
    parser.add_argument("--workers", type=int, default=0, help="DataLoader worker processes")
    parser.add_argument("--filters", type=int, default=config.FILTERS, help="network width (--resume: from last.pt)")
    parser.add_argument("--blocks", type=int, default=config.BLOCKS, help="network depth (--resume: from last.pt)")
    args = parser.parse_args()

    ckpt, start_epoch, best, bad_epochs = None, 0, math.inf, 0
    if args.resume:
        ckpt = torch.load(args.out / "last.pt", weights_only=False)
        start_epoch, best, bad_epochs = ckpt["epoch"] + 1, ckpt["best"], ckpt["bad_epochs"]
        args.filters, args.blocks = ckpt["config"]["FILTERS"], ckpt["config"]["BLOCKS"]
        print(f"resumed after epoch {ckpt['epoch']}")
    elif (args.out / "last.pt").exists():
        raise SystemExit(f"{args.out} already holds a training run: add --resume to continue it, "
                         f"or choose another folder with --out")

    use_fast_cores()
    keep_awake(True)                                # Windows forgets it when the program ends
    # Weight decay shrinks the weights of unused filters to < 1e-38. The CPU is very slow with numbers that
    # small (after 5 epochs a 4x64 batch took twice as long), so count them as 0: same losses, full speed
    torch.set_flush_denormal(True)
    torch.manual_seed(config.SEED + start_epoch)    # resumed: not the shuffle of epoch 0 once more
    train_rows = subset(load_split(config.DATASET_DIR / "train.npz"), args.subset, config.SEED)
    val_rows = subset(load_split(config.DATASET_DIR / "val.npz"), args.val_subset, config.SEED)
    loader = DataLoader(GomokuDataset(train_rows, augment=True), batch_size=config.BATCH,
                        shuffle=True, num_workers=args.workers, drop_last=True)
    steps_per_epoch = len(loader) if args.max_batches is None else min(len(loader), args.max_batches)

    model = GomokuNet(filters=args.filters, blocks=args.blocks)
    optimizer = torch.optim.Adam(model.parameters(), lr=config.LR, weight_decay=config.WEIGHT_DECAY)
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(
        optimizer, T_max=args.epochs * steps_per_epoch, eta_min=config.LR_MIN)
    args.out.mkdir(parents=True, exist_ok=True)
    if ckpt is not None:
        model.load_state_dict(ckpt["model"])
        optimizer.load_state_dict(ckpt["optimizer"])
        scheduler.load_state_dict(ckpt["scheduler"])

    print(f"{count_parameters(model):,} parameters ({args.blocks} blocks x {args.filters} filters), "
          f"{len(train_rows['policy']):,} train rows, {len(val_rows['policy']):,} val rows, "
          f"{steps_per_epoch} batches/epoch, {torch.get_num_threads()} threads")

    for epoch in range(start_epoch, args.epochs):
        model.train()
        t0 = time.time()
        totals = {"loss": 0.0, "policy": 0.0, "value": 0.0}
        window = {"loss": 0.0, "policy": 0.0, "value": 0.0}   # sums over the last 100 batches
        for step, (x, policy, value, mask, weight) in enumerate(loader):
            if step >= steps_per_epoch:
                break
            logits, v = model(x)
            p_loss = policy_loss(logits, policy, weight, config.LABEL_SMOOTH)
            v_loss = value_loss(v, value, mask)
            loss = p_loss + config.VALUE_WEIGHT * v_loss

            optimizer.zero_grad()
            loss.backward()
            optimizer.step()
            scheduler.step()

            totals["loss"] += loss.item()
            totals["policy"] += p_loss.item()
            totals["value"] += v_loss.item()
            for key, item in (("loss", loss), ("policy", p_loss), ("value", v_loss)):
                window[key] += item.item()
            if (step + 1) % 100 == 0:
                per_batch = (time.time() - t0) / (step + 1)
                print(f"  epoch {epoch} batch {step + 1}/{steps_per_epoch}: loss {totals['loss'] / (step + 1):.3f}, "
                      f"{per_batch * 1000:.0f} ms/batch, epoch ETA {per_batch * steps_per_epoch / 60:.1f} min",
                      flush=True)
                # the mean of only the LAST 100 batches (the printed loss is the mean since the epoch began),
                # for plot_log.py
                with (args.out / "steps.jsonl").open("a", encoding="utf-8") as log:
                    log.write(json.dumps({"epoch": epoch, "batch": step + 1,
                                          "progress": epoch + (step + 1) / steps_per_epoch,
                                          "lr": scheduler.get_last_lr()[0], "ms_per_batch": per_batch * 1000,
                                          **{k: v / 100 for k, v in window.items()}}) + "\n")
                window = {"loss": 0.0, "policy": 0.0, "value": 0.0}

        train_time = time.time() - t0
        train = {k: v / steps_per_epoch for k, v in totals.items()}
        val = evaluate(model, val_rows)
        improved = val["policy_loss"] < best
        if improved:
            best, bad_epochs = val["policy_loss"], 0
        else:
            bad_epochs += 1

        print(f"epoch {epoch}: train loss {train['loss']:.3f} (policy {train['policy']:.3f}, value {train['value']:.3f}) | "
              f"val policy {val['policy_loss']:.3f} value {val['value_loss']:.3f} top1 {val['top1']:.3f} "
              f"top3 {val['top3']:.3f} strong top1 {val['strong_top1']:.3f} top3 {val['strong_top3']:.3f} "
              f"sign {val['value_sign']:.3f} | {train_time:.0f} s{' *best*' if improved else ''}", flush=True)

        with (args.out / "log.jsonl").open("a", encoding="utf-8") as log:
            log.write(json.dumps({"epoch": epoch, "lr": scheduler.get_last_lr()[0], "train_s": train_time,
                                  **{"train_" + k: v for k, v in train.items()},
                                  **{"val_" + k: v for k, v in val.items()}}) + "\n")
        ckpt = {"model": model.state_dict(), "optimizer": optimizer.state_dict(),
                "scheduler": scheduler.state_dict(), "epoch": epoch, "best": best,
                "bad_epochs": bad_epochs, "config": config_snapshot(args.filters, args.blocks), "val": val}
        torch.save(ckpt, args.out / "last.pt")
        if improved:
            torch.save(ckpt, args.out / "best.pt")
        if bad_epochs >= config.EARLY_STOP_PATIENCE:
            print(f"no val improvement for {bad_epochs} epochs, stopping")
            break


if __name__ == "__main__":
    main()

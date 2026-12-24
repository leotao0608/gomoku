"""
Stage 4c: train a candidate network on self-play games (see project_plan.md, stage 4).

It continues from the best network's weights with a small learning rate. Compared with train.py:
- policy target: how the search spread its visits (e.g. 60% / 25% / 15%), not the one move played.
  The search looks ahead, so its opinion is better than the network's first guess; copying it makes
  that guess better, and the next round's search starts from there
- data: the last SELFPLAY_WINDOW rounds, plus Gomocup rows (SELFPLAY_GOMOCUP_SHARE of the mix, other
  ones every epoch) so the network doesn't forget what it learned in stage 1
- value target: the game result, as in stage 1, and again only VALUE_POS_PER_GAME positions per game:
  all positions of a game share one result, so with every position the network could memorize games
- exact copies of a game within a round are used once
- VAL_FRACTION of the self-play GAMES are held out, never trained on (also not in later rounds)

loss = policy cross-entropy  -sum(target * log p)  +  VALUE_WEIGHT * value MSE

Every epoch prints, on the held-out games:
    gap    how far the network's move probabilities are from the search's (KL divergence, 0 = the same)
    top1   how often its first choice is the search's most visited move (forced moves not counted)
    value  mean squared error against the results; sign = how often it names the right winner
and on Gomocup's val split (engine moves): policy loss and top1. If those get much worse, it's forgetting.
The epoch with the lowest held-out loss is saved. Better numbers here don't prove stronger play: step
4d lets the candidate play against the best network.

Files (data/selfplay/round_NNN/, next to the games):
    candidate.pt       the new network, same format as models/run1.pt (self_play.py can load it)
    train_log.jsonl    one line per epoch; epoch 0 = the network before training

Run from the gomoku folder (venv active), when the round is finished:
    python -m cnn.train_selfplay --round 0                    continue from models/run1.pt
"""
import argparse
import json
import math
import time
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F

from cnn import config
from cnn.dataset import BLACK, CELLS, N, SWAP_COLORS, WHITE, load_split, transform_board
from cnn.export_model import load_exported
from cnn.fast_cores import use_fast_cores
from cnn.self_play import best_model_path, load_round
from cnn.selfplay_loop import keep_awake
from cnn.train import evaluate, subset, value_loss


# ---------- rows: one per position ----------
# boards (0 empty, 1 mine, 2 opponent's), last_move, value and value_mask are as in dataset.py. New:
#   visits     the search's visit count of each of the 225 points (a Gomocup row: 1 on the played move)
#   smoothing  label smoothing: LABEL_SMOOTH for Gomocup rows, 0 for self-play (visits are soft already)
#   forced     the move was forced (five or block), so there was no search

def is_held_out(round_no: int, game: int) -> bool:
    """Depends only on the two numbers, so a held-out game stays held out in every later training."""
    return np.random.default_rng([config.SEED, round_no, game]).random() < config.VAL_FRACTION


def unique_games(data: dict[str, np.ndarray]) -> list[int]:
    """Row numbers of the round's games by game number, without exact copies of an earlier game."""
    seen, keep = set(), []
    for g in np.argsort(data["game"]):
        sequence = data["moves"][data["move_start"][g]:data["move_start"][g + 1]].tobytes()
        if sequence not in seen:
            seen.add(sequence)
            keep.append(int(g))
    return keep


def selfplay_rows(data: dict[str, np.ndarray], games: list[int], round_no: int,
                  value_per_game: int | None = config.VALUE_POS_PER_GAME) -> dict[str, np.ndarray]:
    """All saved positions of these games. value_per_game=None: every position gets a value target."""
    first_pos = np.searchsorted(data["pos_game"], np.arange(len(data["game"]) + 1))
    count = int(sum(first_pos[g + 1] - first_pos[g] for g in games))
    rows = {
        "boards": np.zeros((count, CELLS), dtype=np.uint8),
        "last_move": np.full(count, -1, dtype=np.int16),
        "visits": np.zeros((count, CELLS), dtype=np.uint16),
        "smoothing": np.zeros(count, dtype=np.float32),
        "value": np.zeros(count, dtype=np.int8),
        "value_mask": np.zeros(count, dtype=bool),
        "weight": np.ones(count, dtype=np.float32),
        "forced": np.zeros(count, dtype=bool),
    }
    k = 0
    for g in games:
        moves = data["moves"][data["move_start"][g]:data["move_start"][g + 1]]
        grid, placed, k0 = np.zeros(CELLS, dtype=np.uint8), 0, k
        for i in range(first_pos[g], first_pos[g + 1]):
            ply = int(data["pos_ply"][i])
            while placed < ply:                     # replay the game up to this position
                grid[moves[placed]] = BLACK if placed % 2 == 0 else WHITE
                placed += 1
            rows["boards"][k] = grid if ply % 2 == 0 else SWAP_COLORS[grid]
            if ply > 0:
                rows["last_move"][k] = moves[ply - 1]
            a, b = data["visit_start"][i], data["visit_start"][i + 1]
            rows["visits"][k, data["visit_cell"][a:b]] = data["visit_count"][a:b]
            rows["value"][k] = data["pos_value"][i]
            rows["forced"][k] = data["pos_forced"][i]
            k += 1
        if value_per_game is None:
            rows["value_mask"][k0:k] = True
        else:
            rng = np.random.default_rng([config.SEED, round_no, int(data["game"][g]), 1])
            rows["value_mask"][k0 + rng.choice(k - k0, size=min(value_per_game, k - k0), replace=False)] = True
    return rows


def gomocup_rows(split: dict[str, np.ndarray], index: np.ndarray) -> dict[str, np.ndarray]:
    """Rows of a stage 1 split in the format above."""
    visits = np.zeros((len(index), CELLS), dtype=np.uint16)
    visits[np.arange(len(index)), split["policy"][index]] = 1
    return {
        **{key: split[key][index] for key in ("boards", "last_move", "value", "value_mask", "weight")},
        "visits": visits,
        "smoothing": np.full(len(index), config.LABEL_SMOOTH, dtype=np.float32),
        "forced": np.zeros(len(index), dtype=bool),
    }


def concat_rows(parts: list[dict[str, np.ndarray]]) -> dict[str, np.ndarray]:
    return {key: np.concatenate([p[key] for p in parts]) for key in parts[0]}


# ---------- batches ----------

# PERMUTATIONS[k][i] = the point whose content symmetry k moves to point i, so for a flat board
# board[PERMUTATIONS[k]] is the same as transform_board(board, k), for a whole batch at once
PERMUTATIONS = np.stack([transform_board(np.arange(CELLS).reshape(N, N), k).ravel() for k in range(8)])


def make_batch(rows: dict[str, np.ndarray], index: np.ndarray, symmetry: np.ndarray) -> tuple[torch.Tensor, ...]:
    """
    (x, target, value, value_mask, weight) for the rows `index`, row j turned by symmetry[j] (0..7).
    x is encode_planes() of dataset.py; target is a probability distribution over the 225 points.
    """
    perm = PERMUTATIONS[symmetry]
    boards = np.take_along_axis(rows["boards"][index], perm, axis=1)
    visits = np.take_along_axis(rows["visits"][index], perm, axis=1).astype(np.float32)
    last = np.zeros((len(index), CELLS), dtype=np.float32)
    last_move = rows["last_move"][index]
    has_last = np.flatnonzero(last_move >= 0)
    last[has_last, last_move[has_last]] = 1.0
    last = np.take_along_axis(last, perm, axis=1)
    x = np.stack([boards == 1, boards == 2, last, np.ones_like(last)], axis=1).astype(np.float32)

    legal = (boards == 0).astype(np.float32)
    s = rows["smoothing"][index][:, None]
    target = (1 - s) * visits / visits.sum(1, keepdims=True) + s * legal / legal.sum(1, keepdims=True)
    return (torch.from_numpy(x.reshape(-1, config.PLANES, N, N)), torch.from_numpy(target),
            torch.from_numpy(rows["value"][index].astype(np.float32)),
            torch.from_numpy(rows["value_mask"][index].astype(np.float32)),
            torch.from_numpy(rows["weight"][index].astype(np.float32)))


def soft_policy_loss(logits: torch.Tensor, target: torch.Tensor, weight: torch.Tensor) -> torch.Tensor:
    """Weighted cross-entropy against a distribution. With all of it on one move: train.py's policy_loss."""
    per_row = -(target * F.log_softmax(logits, dim=1)).sum(1)
    return (weight * per_row).sum() / weight.sum()


# ---------- evaluation on the held-out games ----------

@torch.no_grad()
def evaluate_selfplay(model, rows: dict[str, np.ndarray], batch: int = 1024) -> dict[str, float]:
    """See the module docstring. `loss` is the training loss on these rows; it picks the saved epoch."""
    model.eval()
    count = len(rows["value"])
    sums = dict(policy=0.0, entropy=0.0, top1=0.0, searched=0.0, value=0.0, masked=0.0, sign=0.0, decisive=0.0)
    for first in range(0, count, batch):
        index = np.arange(first, min(first + batch, count))
        x, target, value, mask, _ = make_batch(rows, index, np.zeros(len(index), dtype=np.int64))
        logits, v = model(x)
        sums["policy"] += float(-(target * F.log_softmax(logits, dim=1)).sum())
        sums["entropy"] += float(-torch.xlogy(target, target).sum())
        searched = torch.from_numpy(~rows["forced"][index]).float()
        sums["top1"] += float((searched * (logits.argmax(1) == target.argmax(1)).float()).sum())
        sums["searched"] += float(searched.sum())
        sums["value"] += float((mask * (v - value) ** 2).sum())
        sums["masked"] += float(mask.sum())
        decisive = mask * (value != 0).float()
        sums["sign"] += float((decisive * (torch.sign(v) == value).float()).sum())
        sums["decisive"] += float(decisive.sum())
    policy = sums["policy"] / count
    value_mse = sums["value"] / max(sums["masked"], 1)
    return {
        "loss": policy + config.VALUE_WEIGHT * value_mse,
        "policy": policy,
        "gap": policy - sums["entropy"] / count,
        "top1": sums["top1"] / max(sums["searched"], 1),
        "value": value_mse,
        "sign": sums["sign"] / max(sums["decisive"], 1),
    }


# ---------- training ----------

def train_candidate(model_path: Path, train_rows: dict, held_out_rows: dict, gomocup_train: dict,
                    gomocup_val: dict, out_dir: Path, name: str, epochs: int = config.SELFPLAY_EPOCHS,
                    lr: float = config.SELFPLAY_LR, batch: int = config.BATCH,
                    gomocup_share: float = config.SELFPLAY_GOMOCUP_SHARE, seed: int = config.SEED,
                    info: dict | None = None, progress=print) -> list[dict]:
    """Fine-tune the network of model_path. Writes candidate.pt and train_log.jsonl; returns the log."""
    model, meta = load_exported(model_path)
    rng = np.random.default_rng(seed)
    n_selfplay = len(train_rows["value"])
    n_gomocup = min(round(n_selfplay * gomocup_share / (1 - gomocup_share)), len(gomocup_train["value"]))
    steps = (n_selfplay + n_gomocup) // batch
    if steps == 0:
        raise SystemExit(f"only {n_selfplay + n_gomocup} rows: not enough for one batch of {batch}")
    optimizer = torch.optim.Adam(model.parameters(), lr=lr, weight_decay=config.WEIGHT_DECAY)
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=epochs * steps, eta_min=config.LR_MIN)
    progress(f"{n_selfplay:,} self-play rows + {n_gomocup:,} Gomocup rows = {steps} batches per epoch, "
             f"{len(held_out_rows['value']):,} held-out rows, {torch.get_num_threads()} threads")

    log, best = [], math.inf
    out_dir.mkdir(parents=True, exist_ok=True)

    def record(epoch: int, seconds: float, train: dict) -> dict:
        """Evaluate, print one line, add it to the log."""
        held_out = evaluate_selfplay(model, held_out_rows)
        gomocup = evaluate(model, gomocup_val)
        entry = {"epoch": epoch, "seconds": round(seconds, 1), **train,
                 **{"held_out_" + k: v for k, v in held_out.items()},
                 "gomocup_policy": gomocup["policy_loss"], "gomocup_top1": gomocup["top1"]}
        log.append(entry)
        label = "before " if epoch == 0 else f"epoch {epoch}"
        progress(f"{label}: held-out loss {held_out['loss']:.3f} (gap {held_out['gap']:.3f}, "
                 f"top1 {held_out['top1']:.3f}, value {held_out['value']:.3f}, sign {held_out['sign']:.3f}) | "
                 f"Gomocup policy {gomocup['policy_loss']:.3f} top1 {gomocup['top1']:.3f}"
                 + (f" | train policy {train['train_policy']:.3f} value {train['train_value']:.3f}, {seconds:.0f} s"
                    if train else ""))
        return held_out

    record(0, 0.0, {})
    for epoch in range(1, epochs + 1):
        t0 = time.time()
        index = rng.choice(len(gomocup_train["value"]), size=n_gomocup, replace=False)
        rows = concat_rows([train_rows, gomocup_rows(gomocup_train, index)])
        order = rng.permutation(len(rows["value"]))
        sums = {"train_policy": 0.0, "train_value": 0.0}
        model.train()
        for step in range(steps):
            chosen = order[step * batch:(step + 1) * batch]
            x, target, value, mask, weight = make_batch(rows, chosen, rng.integers(8, size=batch))
            logits, v = model(x)
            p_loss = soft_policy_loss(logits, target, weight)
            v_loss = value_loss(v, value, mask)
            optimizer.zero_grad()
            (p_loss + config.VALUE_WEIGHT * v_loss).backward()
            optimizer.step()
            scheduler.step()
            sums["train_policy"] += p_loss.item() / steps
            sums["train_value"] += v_loss.item() / steps
        held_out = record(epoch, time.time() - t0, sums)
        if held_out["loss"] < best:
            best = held_out["loss"]
            torch.save({"name": name, "model": model.state_dict(), "config": meta["config"], "epoch": epoch,
                        "val": {k: float(v) for k, v in held_out.items()}, "start": model_path.name,
                        **(info or {})}, out_dir / "candidate.pt")
    saved = min(log[1:], key=lambda e: e["held_out_loss"])["epoch"]
    progress(f"saved {out_dir / 'candidate.pt'} (epoch {saved})")
    with (out_dir / "train_log.jsonl").open("w", encoding="utf-8") as f:
        f.writelines(json.dumps(entry) + "\n" for entry in log)
    return log


def load_window(selfplay_dir: Path, rounds: list[int], min_games: int = 0,
                progress=print) -> tuple[dict, dict]:
    """(training rows, held-out rows) of these rounds. Stops if one has fewer than min_games games."""
    train, held_out = [], []
    for round_no in rounds:
        data = load_round(selfplay_dir / f"round_{round_no:03d}")
        if len(data["game"]) < min_games:
            raise SystemExit(f"round {round_no} has only {len(data['game'])} of {min_games} games: finish it first "
                             f"(python -m cnn.self_play --round {round_no}), or use --partial")
        games = unique_games(data)
        out = {g for g in games if is_held_out(round_no, int(data["game"][g]))}
        progress(f"round {round_no}: {len(data['game'])} games, {len(data['game']) - len(games)} copies skipped, "
                 f"{len(out)} held out")
        train.append(selfplay_rows(data, [g for g in games if g not in out], round_no))
        # held out: every position gets a value target, for a steadier measurement
        held_out.append(selfplay_rows(data, sorted(out), round_no, value_per_game=None))
    return concat_rows(train), concat_rows(held_out)


# ---------- main ----------

def main() -> None:
    parser = argparse.ArgumentParser(description="Train a candidate network on self-play games.")
    parser.add_argument("--round", type=int, required=True, help="the newest round to train on")
    parser.add_argument("--model", type=Path, default=None, help="default: the best network before this round")
    parser.add_argument("--window", type=int, default=config.SELFPLAY_WINDOW, help="number of rounds to train on")
    parser.add_argument("--epochs", type=int, default=config.SELFPLAY_EPOCHS)
    parser.add_argument("--lr", type=float, default=config.SELFPLAY_LR)
    parser.add_argument("--threads", type=int, default=None, help="torch threads (default: torch's own choice)")
    parser.add_argument("--partial", action="store_true", help="also train on rounds that aren't finished")
    parser.add_argument("--out", type=Path, default=None, help="default: the round's folder")
    args = parser.parse_args()

    use_fast_cores()
    keep_awake(True)                                # Windows forgets it when the program ends
    torch.set_flush_denormal(True)                  # numbers < 1e-38 count as 0: much faster, see train.py
    if args.threads:
        torch.set_num_threads(args.threads)
    torch.manual_seed(config.SEED)
    rounds = list(range(max(0, args.round - args.window + 1), args.round + 1))
    train_rows, held_out_rows = load_window(config.SELFPLAY_DIR, rounds,
                                            min_games=0 if args.partial else config.SELFPLAY_GAMES)
    gomocup_train = load_split(config.DATASET_DIR / "train.npz")
    gomocup_val = subset(load_split(config.DATASET_DIR / "val.npz"), config.SELFPLAY_GOMOCUP_VAL, config.SEED)
    train_candidate(args.model or best_model_path(args.round), train_rows, held_out_rows, gomocup_train, gomocup_val,
                    out_dir=args.out or config.SELFPLAY_DIR / f"round_{args.round:03d}",
                    name=f"candidate_r{args.round:03d}", epochs=args.epochs, lr=args.lr,
                    info={"rounds": rounds, "lr": args.lr})


if __name__ == "__main__":
    main()

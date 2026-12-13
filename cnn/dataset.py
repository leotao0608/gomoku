"""
Step 3 of stage 1: turn games (gomocup.jsonl) into training rows, one row per position.

Run from the gomoku folder (venv active), after psq_to_jsonl.py and elo.py:
    python -m cnn.dataset
writes data/dataset/train.npz, val.npz, test.npz.

1. Split by GAME, never by position: positions of one game are very similar, so a game split
   across train and val would leak answers into val. 90% train / 5% val / 5% test, fixed seed.
2. For every move i after the opening (i >= opening_len), one row:
     boards       board BEFORE move i, 225 values: 0 empty, 1 mine, 2 opponent's
                  ("mine" = the side to move, so the network always plays as "me")
     last_move    index (row * 15 + col) of move i-1, or -1 if there is none
     policy       index of move i: what the network should learn to play
     value        game result for the side to move: +1 won, -1 lost, 0 tie
     value_mask   whether this row enters the value loss: at most VALUE_POS_PER_GAME random rows
                  per game, none if the game has no result (winner null)
     weight       how much the policy loss trusts this move: from the mover's fitted Elo,
                  times LOSER_WEIGHT for the loser's moves in the last LOSER_LAST_PLIES plies
     mover_elo    fitted Elo of the engine that played move i (val/test accuracy uses Elo >= 2200)
     moves_to_end n_moves - i
     game_index   line number of the game in gomocup.jsonl (grouping only, never a network input)
3. Symmetries: a gomoku position rotated or mirrored is just as good, so while training each row is
   shown in one of its 8 symmetric versions, chosen at random (GomokuDataset does this).
"""
import json
from pathlib import Path

import numpy as np
import torch
from torch.utils.data import Dataset

from cnn import config

N = config.BOARD
CELLS = N * N
BLACK, WHITE = 1, 2
SWAP_COLORS = np.array([0, 2, 1], dtype=np.uint8)   # SWAP_COLORS[grid] turns Black/White around


# ---------- 1. split ----------

def split_games(n_games: int, seed: int = config.SEED, val_fraction: float = config.VAL_FRACTION,
                test_fraction: float = config.TEST_FRACTION) -> dict[str, np.ndarray]:
    """Shuffle game indices 0..n_games-1 with a fixed seed and cut them into train / val / test."""
    order = np.random.default_rng(seed).permutation(n_games)
    n_val = round(n_games * val_fraction)
    n_test = round(n_games * test_fraction)
    return {
        "val": np.sort(order[:n_val]),
        "test": np.sort(order[n_val:n_val + n_test]),
        "train": np.sort(order[n_val + n_test:]),
    }


# ---------- 2. rows ----------

def elo_weight(elo: float) -> float:
    """clip((elo - ELO_LOW) / (ELO_HIGH - ELO_LOW), MIN_WEIGHT, 1.0)"""
    w = (elo - config.ELO_LOW) / (config.ELO_HIGH - config.ELO_LOW)
    return float(min(max(w, config.MIN_WEIGHT), 1.0))


def game_rows(record: dict, game_index: int, elo: dict[str, float],
              rng: np.random.Generator) -> dict[str, np.ndarray]:
    """All rows (see the module docstring) of one game, as arrays of equal length."""
    moves = record["moves"]
    n = len(moves)
    first = record["opening_len"]
    winner = record["winner"]            # "black" / "white" / "tie" / None
    count = max(n - first, 0)

    rows = {
        "boards": np.zeros((count, CELLS), dtype=np.uint8),
        "last_move": np.full(count, -1, dtype=np.int16),
        "policy": np.zeros(count, dtype=np.int16),
        "value": np.zeros(count, dtype=np.int8),
        "value_mask": np.zeros(count, dtype=bool),
        "weight": np.zeros(count, dtype=np.float32),
        "mover_elo": np.zeros(count, dtype=np.float32),
        "moves_to_end": np.zeros(count, dtype=np.int16),
        "game_index": np.full(count, game_index, dtype=np.int32),
    }
    grid = np.zeros(CELLS, dtype=np.uint8)   # 1 = Black, 2 = White (not from anyone's view)
    for i, (r, c) in enumerate(moves):
        mover = BLACK if i % 2 == 0 else WHITE
        if i >= first:
            k = i - first
            rows["boards"][k] = grid if mover == BLACK else SWAP_COLORS[grid]
            if i > 0:
                rows["last_move"][k] = moves[i - 1][0] * N + moves[i - 1][1]
            rows["policy"][k] = r * N + c
            rows["moves_to_end"][k] = n - i

            engine = record["black"] if mover == BLACK else record["white"]
            mover_elo = elo.get(engine, config.ELO_LOW)   # unknown engine -> lowest weight
            w = elo_weight(mover_elo)
            if winner in ("black", "white"):
                mover_won = (winner == "black") == (mover == BLACK)
                rows["value"][k] = 1 if mover_won else -1
                if not mover_won and n - i <= config.LOSER_LAST_PLIES:
                    w *= config.LOSER_WEIGHT
            rows["weight"][k] = w
            rows["mover_elo"][k] = mover_elo
        grid[r * N + c] = mover

    if winner is not None and count > 0:
        chosen = rng.choice(count, size=min(config.VALUE_POS_PER_GAME, count), replace=False)
        rows["value_mask"][chosen] = True
    return rows


def build_split(records: list[dict], game_indices: np.ndarray, elo: dict[str, float],
                rng: np.random.Generator) -> dict[str, np.ndarray]:
    """Rows of all the given games, concatenated."""
    parts = [game_rows(records[g], int(g), elo, rng) for g in game_indices]
    return {key: np.concatenate([p[key] for p in parts]) for key in parts[0]}


def save_split(rows: dict[str, np.ndarray], path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(path, **rows)


def load_split(path: Path) -> dict[str, np.ndarray]:
    with np.load(path) as data:
        return {key: data[key] for key in data.files}


# ---------- 3. symmetries and input planes ----------

def transform_board(planes: np.ndarray, k: int) -> np.ndarray:
    """
    Symmetry k (0..7) of an array whose last two axes are the board:
    rotate 90 degrees counter-clockwise k % 4 times, then mirror left-right if k >= 4.
    k = 0 leaves it unchanged.
    """
    out = np.rot90(planes, k % 4, axes=(-2, -1))
    if k >= 4:
        out = np.flip(out, axis=-1)
    return out


def transform_point(row: int, col: int, k: int) -> tuple[int, int]:
    """Where the point (row, col) goes under symmetry k (same as transform_board)."""
    for _ in range(k % 4):
        row, col = N - 1 - col, row      # one counter-clockwise rotation
    if k >= 4:
        col = N - 1 - col
    return row, col


def transform_index(index: int, k: int) -> int:
    """transform_point for an index row * 15 + col; -1 (no point) stays -1."""
    if index < 0:
        return index
    r, c = transform_point(index // N, index % N, k)
    return r * N + c


def encode_planes(board: np.ndarray, last_move: int) -> np.ndarray:
    """
    The network input (PLANES x 15 x 15, float32) for one row:
    plane 0 my stones, plane 1 opponent's stones, plane 2 the last move, plane 3 all ones
    (the ones plane shows the network where the board ends, since convolutions pad with zeros).
    """
    b = board.reshape(N, N)
    planes = np.zeros((config.PLANES, N, N), dtype=np.float32)
    planes[0] = b == 1
    planes[1] = b == 2
    if last_move >= 0:
        planes[2, last_move // N, last_move % N] = 1.0
    planes[3] = 1.0
    return planes


class GomokuDataset(Dataset):
    """
    A split for PyTorch. Item i = (x, policy, value, value_mask, weight):
    x is the PLANES x 15 x 15 input; with augment=True a random symmetry is applied to x and policy.
    """

    def __init__(self, rows: dict[str, np.ndarray], augment: bool = True) -> None:
        self.rows = rows
        self.augment = augment

    def __len__(self) -> int:
        return len(self.rows["policy"])

    def __getitem__(self, i: int):
        x = encode_planes(self.rows["boards"][i], int(self.rows["last_move"][i]))
        policy = int(self.rows["policy"][i])
        if self.augment:
            k = int(torch.randint(8, ()))   # torch's RNG: each DataLoader worker gets its own seed
            x = np.ascontiguousarray(transform_board(x, k))
            policy = transform_index(policy, k)
        return (torch.from_numpy(x),
                torch.tensor(policy, dtype=torch.long),
                torch.tensor(float(self.rows["value"][i])),
                torch.tensor(float(self.rows["value_mask"][i])),
                torch.tensor(float(self.rows["weight"][i])))


# ---------- main ----------

def main() -> None:
    records = [json.loads(line) for line in config.RECORDS.open(encoding="utf-8")]
    elo = {name: e["elo"] for name, e in json.loads(config.ELO_FILE.read_text())["engines"].items()}
    splits = split_games(len(records))
    rng = np.random.default_rng(config.SEED + 1)

    for name in ("train", "val", "test"):
        rows = build_split(records, splits[name], elo, rng)
        path = config.DATASET_DIR / f"{name}.npz"
        save_split(rows, path)
        strong = rows["mover_elo"] >= config.EVAL_MIN_ELO
        print(f"{name:5s}: {len(splits[name]):6d} games, {len(rows['policy']):8d} rows, "
              f"value rows {int(rows['value_mask'].sum()):6d}, mean weight {rows['weight'].mean():.3f}, "
              f"rows by Elo >= {config.EVAL_MIN_ELO}: {int(strong.sum())} -> {path}")


if __name__ == "__main__":
    main()

"""
Stage 1 evaluation of a trained network (what val accuracy alone doesn't show).

Run from the gomoku folder (venv active):
    python -m cnn.evaluate                                   best.pt of run1, all three parts
    python -m cnn.evaluate --checkpoint data/checkpoints/run1/best.pt --opponents random minimax:2 minimax:4
    python -m cnn.evaluate --no-games                        only parts 1 and 2 (fast)
    python -m cnn.evaluate --games-only --player netmcts:400 --opponents net minimax:4

1. Tactics: positions from val + test where the side to move can make five now ("win"), or must
   block the opponent's only five point ("block"). The network's first choice must be right;
   target >= 99%. (If the opponent has two five points the position is lost anyway: skipped.)
2. Memorization: are val positions that also occur in train (same stones, same last move) predicted
   much better than val positions that never occur in train? Only 12 openings per year, so positions
   near the opening repeat across games.
3. Games: the network (top move + "win now / block a five" check, no search) against other players,
   from every Gomocup opening, each opening twice with colors swapped.
   Players: net (no search), net-raw (no win/block check either), netmcts:<simulations> (mcts_nn.py),
   random (a random point next to a stone), minimax:<depth> and cppmcts:<simulations> (your C++ players,
   through search_algorithms/build/engine_cli.exe; see engine_cli.cpp to build it).
Results are printed and saved next to the checkpoint as eval.json.
"""
import argparse
import json
import subprocess
import time
from pathlib import Path

import numpy as np
import torch

from cnn import config
from cnn.board import BLACK, EMPTY, SIZE, Board
from cnn.dataset import encode_planes, load_split
from cnn.model import GomokuNet

N = SIZE
ENGINE = Path("search_algorithms/build/engine_cli.exe")
SWAP_COLORS = np.array([0, 2, 1], dtype=np.uint8)


# ---------- five points (vectorized) ----------

def _windows() -> np.ndarray:
    """Every 5 points in a row on the board, as cell indices: shape (572, 5)."""
    out = []
    for r in range(N):
        for c in range(N):
            for dr, dc in ((0, 1), (1, 0), (1, 1), (-1, 1)):
                cells = [(r + k * dr, c + k * dc) for k in range(5)]
                if all(0 <= rr < N and 0 <= cc < N for rr, cc in cells):
                    out.append([rr * N + cc for rr, cc in cells])
    return np.array(out)


WINDOWS = _windows()


def five_points(boards: np.ndarray, who: int) -> np.ndarray:
    """
    boards: (B, 225) of 0 empty / 1 / 2. Return (B, 225) bool: the empty points where `who` gets
    five (or more) in a row by playing there. That is exactly an empty point in some 5-window whose
    other 4 points are `who`'s stones.
    """
    vals = boards[:, WINDOWS]                                         # (B, 572, 5)
    good = ((vals == who).sum(2) == 4) & ((vals == EMPTY).sum(2) == 1)
    b, w, p = np.nonzero((vals == EMPTY) & good[:, :, None])
    out = np.zeros(boards.shape, dtype=bool)
    out[b, WINDOWS[w, p]] = True
    return out


# ---------- the network ----------

def load_model(path: Path) -> GomokuNet:
    ckpt = torch.load(path, weights_only=False)
    cfg = ckpt.get("config", {})
    model = GomokuNet(filters=cfg.get("FILTERS", config.FILTERS), blocks=cfg.get("BLOCKS", config.BLOCKS))
    model.load_state_dict(ckpt["model"])
    return model.eval()


@torch.no_grad()
def logits_of(model: GomokuNet, boards: np.ndarray, last_moves: np.ndarray, batch: int = 2048) -> np.ndarray:
    """Policy logits (B, 225) for rows of mover-view boards, no symmetries."""
    out = []
    for s in range(0, len(boards), batch):
        x = np.stack([encode_planes(b, int(m)) for b, m in zip(boards[s:s + batch], last_moves[s:s + batch])])
        out.append(model(torch.from_numpy(x))[0].numpy())
    return np.concatenate(out) if out else np.zeros((0, N * N), dtype=np.float32)


# ---------- 1. tactics ----------

def tactics(model: GomokuNet, rows: dict[str, np.ndarray]) -> dict:
    boards = rows["boards"]
    mine, theirs = five_points(boards, 1), five_points(boards, 2)
    win = mine.any(1)
    block = ~win & (theirs.sum(1) == 1)
    result = {}
    for name, sel, targets in (("win", win, mine), ("block", block, theirs)):
        idx = np.flatnonzero(sel)
        pred = logits_of(model, boards[idx], rows["last_move"][idx]).argmax(1)
        label = rows["policy"][idx].astype(np.int64)
        result[name] = {
            "positions": int(len(idx)),
            "network_correct": float(targets[idx, pred].mean()) if len(idx) else float("nan"),
            "engine_correct": float(targets[idx, label].mean()) if len(idx) else float("nan"),
        }
    result["lost_skipped"] = int((~win & (theirs.sum(1) >= 2)).sum())
    return result


# ---------- 2. memorization ----------

def position_hashes(rows: dict[str, np.ndarray], chunk: int = 50_000) -> np.ndarray:
    """
    A 64-bit number per row from its board and last move; equal positions -> equal numbers
    (Zobrist hashing: one random number per (stone color, point), XOR-ed together).
    Different positions get the same number with probability ~1e-19 per pair.
    """
    rng = np.random.default_rng(12345)
    weights = rng.integers(1, 2**63, size=(3, N * N), dtype=np.uint64)
    weights[0] = 0                                   # empty points add nothing
    last_w = rng.integers(1, 2**63, size=N * N + 1, dtype=np.uint64)
    cols = np.arange(N * N)
    h = np.empty(len(rows["boards"]), dtype=np.uint64)
    for s in range(0, len(h), chunk):                # in chunks: a (rows, 225) uint64 array is big
        b = rows["boards"][s:s + chunk]
        h[s:s + chunk] = np.bitwise_xor.reduce(weights[b, cols], axis=1)
    return h ^ last_w[rows["last_move"].astype(np.int64) + 1]


def memorization(model: GomokuNet, train: dict[str, np.ndarray], val: dict[str, np.ndarray]) -> dict:
    seen = np.isin(position_hashes(val), position_hashes(train))
    pred = logits_of(model, val["boards"], val["last_move"]).argmax(1)
    hit = pred == val["policy"]
    plies = val["n_since_opening"]
    out = {"val_rows": int(len(hit)), "seen_in_train": float(seen.mean()),
           "top1_seen": float(hit[seen].mean()), "top1_unseen": float(hit[~seen].mean()), "by_plies": {}}
    for lo, hi in ((0, 1), (2, 5), (6, 11), (12, 23), (24, 999)):
        m = (plies >= lo) & (plies <= hi)
        out["by_plies"][f"{lo}-{hi if hi < 999 else '+'}"] = {
            "rows": int(m.sum()), "seen_in_train": float(seen[m].mean()), "top1": float(hit[m].mean())}
    return out


def add_plies_since_opening(rows: dict[str, np.ndarray], records: list[dict]) -> None:
    opening = np.array([r["opening_len"] for r in records])
    n_moves = np.array([r["n_moves"] for r in records])
    g = rows["game_index"]
    rows["n_since_opening"] = n_moves[g] - rows["moves_to_end"] - opening[g]


# ---------- 3. players and games ----------

def mover_view(board: Board) -> np.ndarray:
    grid = board.grid.reshape(-1).astype(np.uint8)
    return grid if board.current_player() == BLACK else SWAP_COLORS[grid]


class NetPlayer:
    """The network's top move. With tactics=True: make five if possible, else block the opponent's five."""

    def __init__(self, model: GomokuNet, tactics: bool = True) -> None:
        self.model, self.tactics = model, tactics
        self.name = "net" if tactics else "net-raw"

    def choose(self, board: Board) -> tuple[int, int]:
        view = mover_view(board)
        last = board.moves()[-1][0] * N + board.moves()[-1][1] if board.moves() else -1
        logits = logits_of(self.model, view[None], np.array([last]))[0]
        if self.tactics:
            for who in (1, 2):                        # 1: my five, 2: the opponent's five to block
                points = five_points(view[None], who)[0]
                if points.any():
                    logits = np.where(points, logits, -np.inf)
                    break
        i = int(np.argmax(logits))
        return divmod(i, N)


class RandomNearPlayer:
    """A random empty point next to (8 neighbours) any stone; the center on an empty board."""
    name = "random"

    def __init__(self, seed: int = 0) -> None:
        self.rng = np.random.default_rng(seed)

    def choose(self, board: Board) -> tuple[int, int]:
        stones = board.grid != EMPTY
        if not stones.any():
            return N // 2, N // 2
        near = np.zeros_like(stones)
        for dr in (-1, 0, 1):
            for dc in (-1, 0, 1):
                near |= np.roll(np.roll(np.pad(stones, 1), dr, 0), dc, 1)[1:-1, 1:-1]
        cells = np.argwhere(near & ~stones)
        r, c = cells[self.rng.integers(len(cells))]
        return int(r), int(c)


class EnginePlayer:
    """A C++ player through engine_cli.exe. spec: "minimax:<depth>" or "cppmcts:<simulations>"."""

    def __init__(self, spec: str, exe: Path = ENGINE, seed: int = 0) -> None:
        kind, number = spec.split(":")
        if kind not in ("minimax", "cppmcts"):
            raise ValueError(f"unknown C++ player {spec!r}")
        self.name, self.request = spec, (f"minimax {int(number)}" if kind == "minimax"
                                         else f"mcts {int(number)} {seed}")
        if not exe.exists():
            raise FileNotFoundError(f"{exe} not found: build it, see search_algorithms/engine_cli.cpp")
        self.proc = subprocess.Popen([str(exe)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)

    def choose(self, board: Board) -> tuple[int, int]:
        moves = " ".join(f"{r} {c}" for r, c in board.moves())
        self.proc.stdin.write(f"{self.request} {len(board.moves())} {moves}\n")
        self.proc.stdin.flush()
        answer = self.proc.stdout.readline().split()
        if len(answer) != 2 or answer[0] == "error":
            raise RuntimeError(f"engine answered {answer!r}")
        return int(answer[0]), int(answer[1])

    def close(self) -> None:
        self.proc.stdin.close()
        self.proc.wait(timeout=10)


def play_game(black, white, opening: list[tuple[int, int]]) -> tuple[str, list[tuple[int, int]]]:
    """Play from the opening to the end. Return ("black" / "white" / "tie", all moves)."""
    board = Board()
    for m in opening:
        board.play(tuple(m))
    while True:
        player = black if board.current_player() == BLACK else white
        move = player.choose(board)
        board.play(move)                              # raises ValueError on an illegal move
        if board.check_win(move):
            return ("black" if player is black else "white"), list(board.moves())
        if board.is_full():
            return "tie", list(board.moves())


def match(a, b, openings: list[list[tuple[int, int]]], progress=None) -> dict:
    """Each opening twice, a as Black then a as White. Counts from a's side.

    progress: if given, called with one line of text after every game (e.g. print).
    """
    res = {"games": 0, "wins": 0, "losses": 0, "ties": 0, "wins_as_black": 0, "wins_as_white": 0, "plies": 0}
    total = 2 * len(openings)
    start = time.time()
    for opening in openings:
        for a_is_black in (True, False):
            black, white = (a, b) if a_is_black else (b, a)
            t0 = time.time()
            winner, moves = play_game(black, white, opening)
            res["games"] += 1
            res["plies"] += len(moves) - len(opening)
            if winner == "tie":
                res["ties"] += 1
                outcome = "tie"
            elif (winner == "black") == a_is_black:
                res["wins"] += 1
                res["wins_as_black" if a_is_black else "wins_as_white"] += 1
                outcome = "win"
            else:
                res["losses"] += 1
                outcome = "loss"
            if progress is not None:
                elapsed = time.time() - start
                left = elapsed / res["games"] * (total - res["games"])
                progress(f"     game {res['games']:3d}/{total}: {outcome:4s} as {'Black' if a_is_black else 'White'}, "
                         f"{len(moves) - len(opening):3d} moves, {time.time() - t0:5.0f} s | "
                         f"so far {res['wins']}-{res['losses']}-{res['ties']}, "
                         f"{elapsed / 60:.0f} min, about {left / 60:.0f} min left")
    res["score"] = (res["wins"] + 0.5 * res["ties"]) / res["games"]
    return res


def gomocup_openings(records: list[dict]) -> list[list[tuple[int, int]]]:
    """Every distinct opening in the data (12 per year), in a fixed order."""
    unique = {tuple(tuple(m) for m in r["moves"][:r["opening_len"]]) for r in records}
    return [list(o) for o in sorted(unique)]


def make_player(spec: str, model: GomokuNet):
    if spec == "random":
        return RandomNearPlayer(seed=0)
    if spec in ("net", "net-raw"):
        return NetPlayer(model, tactics=spec == "net")
    if spec.startswith("netmcts:"):
        from cnn.mcts_nn import NetMCTSPlayer      # imported here: mcts_nn imports this module
        return NetMCTSPlayer(model, simulations=int(spec.split(":")[1]))
    return EnginePlayer(spec)


# ---------- main ----------

def main() -> None:
    parser = argparse.ArgumentParser(description="Evaluate a trained network (stage 1)")
    parser.add_argument("--checkpoint", type=Path, default=Path("data/checkpoints/run1/best.pt"))
    parser.add_argument("--opponents", nargs="*", default=["random", "minimax:2", "minimax:4"])
    parser.add_argument("--player", default="net", help="net, net-raw or netmcts:<simulations>")
    parser.add_argument("--max-openings", type=int, default=None, help="use only the first N openings")
    parser.add_argument("--no-games", action="store_true", help="only parts 1 and 2")
    parser.add_argument("--games-only", action="store_true", help="only part 3")
    args = parser.parse_args()

    model = load_model(args.checkpoint)
    records = [json.loads(line) for line in config.RECORDS.open(encoding="utf-8")]
    report = {"checkpoint": str(args.checkpoint)}

    if not args.games_only:
        val, test = load_split(config.DATASET_DIR / "val.npz"), load_split(config.DATASET_DIR / "test.npz")
        held_out = {k: np.concatenate([val[k], test[k]]) for k in val}
        report["tactics"] = t = tactics(model, held_out)
        print("1. tactics (val + test):")
        for name in ("win", "block"):
            print(f"   {name:5s}: {t[name]['positions']:5d} positions, network right {t[name]['network_correct']:.1%}"
                  f"  (engines played it {t[name]['engine_correct']:.1%})")
        print(f"   skipped {t['lost_skipped']} lost positions (opponent has two five points)")

        add_plies_since_opening(val, records)
        report["memorization"] = m = memorization(model, load_split(config.DATASET_DIR / "train.npz"), val)
        print(f"2. memorization: {m['seen_in_train']:.1%} of val positions also occur in train; "
              f"top-1 there {m['top1_seen']:.1%}, on unseen positions {m['top1_unseen']:.1%}")
        for bucket, v in m["by_plies"].items():
            print(f"   {bucket:>5} plies after the opening: {v['rows']:6d} rows, {v['seen_in_train']:.0%} seen in train, "
                  f"top-1 {v['top1']:.1%}")

    if not args.no_games:
        openings = gomocup_openings(records)[:args.max_openings]
        me = make_player(args.player, model)
        report["games"] = {}
        print(f"3. games: {me.name} vs. each opponent, {len(openings)} openings x 2 colors")
        for spec in args.opponents:
            opponent = make_player(spec, model)
            t0 = time.time()
            r = match(me, opponent, openings, progress=lambda line: print(line, flush=True))
            if hasattr(opponent, "close"):
                opponent.close()
            report["games"][spec] = r
            print(f"   vs {spec:10s}: {r['wins']}-{r['losses']}-{r['ties']} (W-L-T), score {r['score']:.1%}; "
                  f"wins as Black {r['wins_as_black']}, as White {r['wins_as_white']}; "
                  f"avg {r['plies'] / r['games']:.0f} moves; {time.time() - t0:.0f} s")

    name = "eval.json" if not args.games_only else f"games_{args.player.replace(':', '')}.json"
    out = args.checkpoint.parent / name
    out.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"saved {out}")


if __name__ == "__main__":
    main()

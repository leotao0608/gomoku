"""
Stage 2: Monte Carlo Tree Search guided by the network (PUCT, like AlphaZero). No training here.

Compared with search_algorithms/MCTS.cpp:
- expansion: all children at once, each with a prior P from the policy head (top MAX_CHILDREN)
- selection: PUCT  score = Q + C_PUCT * P * sqrt(N_parent) / (1 + N)
- leaf value: the value head, no random rollout
- forced moves are found in code at every node (five_points from evaluate.py):
    side to move can make five      -> the node is a proven win  (+1, no network call)
    opponent has 2+ five points     -> the node is a proven loss (-1, no network call)
    opponent has exactly 1          -> the block is the only child

Signs (the usual source of bugs): every value is from ONE player's point of view.
- network value v, a node's `terminal`: for the side to MOVE at that node
- child_w[i] / child_n[i] = Q of child i: for the player who CHOOSES at the parent (= who played move i),
  so selection simply takes the highest score. Going one level up flips the sign.

Use it like the players in evaluate.py:
    player = NetMCTSPlayer(load_model(path))
    move = player.choose(board)          # (row, col); board is not changed

Self-play (stage 4) adds two kinds of randomness, both OFF by default (then the moves are exactly as before):
- noise: mixes random Dirichlet noise into the ROOT's priors, so the search sometimes tries a move the
  network gives almost nothing (otherwise it would only ever confirm what the network already thinks)
- temperature_moves: for the first moves of a game, the move is drawn in proportion to the visit counts
  instead of always the most visited one, so games don't all go the same way
    player = NetMCTSPlayer(model, noise=config.SELFPLAY_NOISE, temperature_moves=config.SELFPLAY_TEMP_MOVES,
                           seed=1)       # the same seed plays the same game again

The website (stage 3) uses stop_early: the search ends as soon as the most visited move can't be overtaken
any more. The move is always the same as after all simulations, but ~30% of them are saved. OFF by default:
self-play learns from the visit counts, so it needs all of them.
"""
import math
import time

import numpy as np
import torch

from cnn import config
from cnn.board import SIZE, Board
from cnn.dataset import encode_planes
from cnn.evaluate import five_points, mover_view
from cnn.model import MASKED, GomokuNet

N = SIZE


class Node:
    """
    A position in the search tree. Statistics of its children are kept in arrays (fast to score all
    at once); a child's Node object is created only when the search first goes into it.
    """
    __slots__ = ("moves", "priors", "child_n", "child_w", "children", "n", "value", "terminal", "expanded")

    def __init__(self) -> None:
        self.moves = None          # cell indices (row * 15 + col) of the children
        self.priors = None         # P of each child (sums to 1)
        self.child_n = None        # visits of each child
        self.child_w = None        # sum of values of each child, for the player choosing here
        self.children = None       # list of Node or None (not visited yet)
        self.n = 0                 # visits of this node
        self.value = 0.0           # the network's value for the side to move here
        self.terminal = None       # None, or the exact value for the side to move here (+1 / 0 / -1)
        self.expanded = False


def copy_board(board: Board) -> Board:
    b = Board()
    b.grid = board.grid.copy()
    b.current = board.current
    b.history = list(board.history)
    return b


class MCTS:
    def __init__(self, model: GomokuNet, simulations: int = config.SIMULATIONS, c_puct: float = config.C_PUCT,
                 fpu_reduction: float = config.FPU_REDUCTION, max_children: int = config.MAX_CHILDREN,
                 noise: float = 0.0, alpha: float = config.SELFPLAY_ALPHA,
                 rng: np.random.Generator | None = None, stop_early: bool = False) -> None:
        self.model = model.eval()
        self.simulations = simulations
        self.c_puct = c_puct
        self.fpu_reduction = fpu_reduction
        self.max_children = max_children
        self.noise = noise                          # weight of the root noise; 0 = none
        self.alpha = alpha
        self.rng = rng if rng is not None else np.random.default_rng()
        self.stop_early = stop_early
        self.network_calls = 0

    # ---------- the network ----------

    @torch.inference_mode()
    def evaluate(self, board: Board) -> tuple[np.ndarray, float]:
        """(priors over all 225 points, 0 on occupied ones; value for the side to move)."""
        view = mover_view(board)
        last = board.history[-1][0] * N + board.history[-1][1] if board.history else -1
        x = torch.from_numpy(encode_planes(view, last)).unsqueeze(0)
        logits, value = self.model(x)
        self.network_calls += 1
        logits = logits[0].double()
        p = torch.softmax(logits, 0).numpy()
        p[logits.numpy() <= MASKED / 2] = 0.0
        return p, float(value[0])

    # ---------- one node ----------

    def expand(self, node: Node, board: Board) -> float:
        """Fill in node's children (or mark it proven). Return the value for the side to move."""
        view = mover_view(board)
        mine = five_points(view[None], 1)[0]
        if mine.any():
            node.terminal = 1.0                     # I make five next move
            return 1.0
        theirs = five_points(view[None], 2)[0]
        if theirs.sum() >= 2:
            node.terminal = -1.0                    # I can block only one of them
            return -1.0
        priors, value = self.evaluate(board)
        if theirs.any():                            # exactly one: blocking is the only move
            moves = np.flatnonzero(theirs)
            p = np.ones(1)
        else:
            k = min(self.max_children, int((priors > 0).sum()))
            moves = np.argsort(-priors, kind="stable")[:k]    # most likely first
            p = priors[moves] / priors[moves].sum()
        node.moves, node.priors = moves, p
        node.child_n = np.zeros(len(moves), dtype=np.int64)
        node.child_w = np.zeros(len(moves), dtype=np.float64)
        node.children = [None] * len(moves)
        node.value = value
        node.expanded = True
        return value

    def select(self, node: Node) -> int:
        """Index of the child with the highest PUCT score."""
        visited = node.child_n > 0
        # Q of unvisited children: this node's value for the player choosing here, minus FPU_REDUCTION.
        # That value is the average Q of the children visited so far, or the network's value before that.
        parent_q = node.child_w.sum() / node.child_n.sum() if visited.any() else node.value
        q = np.where(visited, node.child_w / np.maximum(node.child_n, 1), parent_q - self.fpu_reduction)
        u = self.c_puct * node.priors * math.sqrt(max(node.n, 1)) / (1 + node.child_n)
        return int(np.argmax(q + u))               # ties: the first, i.e. the higher prior

    # ---------- one simulation ----------

    def simulate(self, root: Node, board: Board) -> None:
        """Select down to a leaf, evaluate it, back the value up. board is restored at the end."""
        node, path = root, []
        while True:
            if node.terminal is not None:
                value = node.terminal
                break
            if not node.expanded:
                value = self.expand(node, board)
                break
            i = self.select(node)
            move = divmod(int(node.moves[i]), N)
            board.play(move)
            path.append((node, i))
            child = node.children[i]
            if child is None:
                child = node.children[i] = Node()
                if board.check_win(move):
                    child.terminal = -1.0          # the side to move there has just lost
                elif board.is_full():
                    child.terminal = 0.0
            node = child
        node.n += 1
        for parent, i in reversed(path):           # value is for the side to move at `node`
            value = -value                         # ... one level up: for the player who chose
            parent.child_n[i] += 1
            parent.child_w[i] += value
            parent.n += 1
        for _ in path:
            board.undo()

    # ---------- a whole search ----------

    def search(self, board: Board) -> Node:
        """Run self.simulations simulations from board (not changed), or fewer with stop_early. Return the root."""
        b = copy_board(board)
        root = Node()
        self.expand(root, b)
        root.n = 1
        if self.noise > 0 and root.expanded and len(root.moves) > 1:
            self.add_noise(root)
        if root.terminal is None:
            for left in range(self.simulations - 1, -1, -1):
                self.simulate(root, b)
                if self.stop_early and self.decided(root, left):
                    break
        return root

    @staticmethod
    def decided(root: Node, left: int) -> bool:
        """
        Is the choice final, although there are `left` simulations left? Yes if the most visited move is more
        than `left` visits ahead: even if the second one got all of them, it would still be behind.
        """
        if root.n <= left or len(root.child_n) < 2:     # nobody can be that far ahead yet / nothing to choose
            return False
        second, first = np.partition(root.child_n, -2)[-2:]
        return bool(first - second > left)

    def add_noise(self, root: Node) -> None:
        """
        root.priors = (1 - noise) * priors + noise * Dirichlet(alpha, ..., alpha).
        A Dirichlet sample is a random probability distribution over the children (sums to 1); with a small
        alpha most of it lands on a few random moves, which then get a real chance to be searched.
        Only at the root: deeper nodes keep the network's priors.
        """
        d = self.rng.dirichlet(np.full(len(root.moves), self.alpha))
        root.priors = (1 - self.noise) * root.priors + self.noise * d


def forced_move(board: Board, priors_of=None) -> tuple[int, int] | None:
    """
    A move that needs no search: make five if possible, else block the opponent's five point
    (if there are several the game is lost; block one anyway). None if nothing is forced.
    """
    view = mover_view(board)
    for who in (1, 2):
        points = np.flatnonzero(five_points(view[None], who)[0])
        if len(points):
            if priors_of is not None and len(points) > 1:
                points = points[np.argsort(-priors_of(board)[points], kind="stable")]
            return divmod(int(points[0]), N)
    return None


class NetMCTSPlayer:
    """Plays the most visited move after a search (forced moves without searching)."""

    def __init__(self, model: GomokuNet, simulations: int = config.SIMULATIONS, threads: int = config.SEARCH_THREADS,
                 temperature_moves: int = 0, seed: int | None = None, **search_args) -> None:
        torch.set_num_threads(threads)
        self.rng = np.random.default_rng(seed)     # one generator for the noise and the temperature
        self.mcts = MCTS(model, simulations=simulations, rng=self.rng, **search_args)
        self.temperature_moves = temperature_moves  # before this many stones: draw the move by visits
        self.name = f"netmcts:{simulations}"
        self.last = {}                              # info about the last move, for play.py and self-play

    def choose(self, board: Board) -> tuple[int, int]:
        t0 = time.perf_counter()
        forced = forced_move(board, priors_of=lambda b: self.mcts.evaluate(b)[0])
        if forced is not None:
            cell = forced[0] * N + forced[1]
            self.last = {"move": forced, "forced": True, "seconds": time.perf_counter() - t0,
                         "visit_moves": np.array([cell]), "visit_counts": np.array([1])}
            return forced
        root = self.mcts.search(board)
        if len(board.history) < self.temperature_moves:
            # temperature 1: a move searched twice as often is twice as likely to be played
            i = int(self.rng.choice(len(root.moves), p=root.child_n / root.child_n.sum()))
        else:
            i = int(np.argmax(root.child_n))       # most visits; ties: the higher prior
        move = divmod(int(root.moves[i]), N)
        self.last = {
            "move": move, "forced": False, "seconds": time.perf_counter() - t0,
            "visits": int(root.child_n[i]), "simulations": int(root.child_n.sum()),
            "q": float(root.child_w[i] / max(root.child_n[i], 1)),     # this player's expected result, -1..1
            "prior": float(root.priors[i]),
            # the whole visit distribution: self-play saves it as the policy target (cells + counts)
            "visit_moves": root.moves.copy(), "visit_counts": root.child_n.copy(),
        }
        return move

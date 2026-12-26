"""
Every number used by stage 1 (see project_plan.md, "training plan, stage 1").
Experiments change numbers here, not code.
"""
from pathlib import Path

# ---------- paths (relative to the gomoku folder) ----------
RECORDS = Path("data/records/gomocup.jsonl")   # written by psq_to_jsonl.py
ELO_FILE = Path("data/records/elo.json")       # written by elo.py
DATASET_DIR = Path("data/dataset")             # train.npz / val.npz / test.npz, written by dataset.py

# ---------- board / input ----------
BOARD = 15
PLANES = 4          # my stones, opponent's stones, last move, all ones

# ---------- split (by game) ----------
SEED = 42
VAL_FRACTION = 0.05
TEST_FRACTION = 0.05

# ---------- sample weights ----------
# w = clip((elo_mover - ELO_LOW) / (ELO_HIGH - ELO_LOW), MIN_WEIGHT, 1.0), with the fitted Elo from elo.py
ELO_LOW = 1200
ELO_HIGH = 2200
MIN_WEIGHT = 0.1
LOSER_LAST_PLIES = 4     # the loser's moves in the last 4 plies of a decisive game ...
LOSER_WEIGHT = 0.3       # ... get their weight multiplied by this
VALUE_POS_PER_GAME = 8   # at most this many positions per game enter the value loss
EVAL_MIN_ELO = 2200      # val/test accuracy is measured on moves by engines at least this strong

# ---------- model ----------
FILTERS = 32             # stage 1 starts small for the CPU; 64 if 4x32 isn't good enough
BLOCKS = 4               # 6 later
POLICY_CONV_CH = 2
VALUE_CONV_CH = 1
VALUE_FC = 64

# ---------- training ----------
BATCH = 256
MAX_EPOCHS = 20
LR = 1e-3
LR_MIN = 1e-5
WEIGHT_DECAY = 1e-4
LABEL_SMOOTH = 0.05
VALUE_WEIGHT = 1.0
EARLY_STOP_PATIENCE = 3

# ---------- stage 2: MCTS guided by the network (mcts_nn.py) ----------
SIMULATIONS = 400        # simulations per move (try 100 / 400 / 1600)
C_PUCT = 1.5             # how much the prior P counts against the value Q found so far (try 1.0 / 2.5)
FPU_REDUCTION = 0.2      # an unvisited move starts at (parent's value - this)
MAX_CHILDREN = 40        # keep only the most likely moves by prior (forced moves are always kept)
SEARCH_THREADS = 4       # torch threads while searching (measured: 4-8 is faster than 12)

# ---------- stage 4: self-play (only self-play uses these; the web AI and the arena play without) ----------
SELFPLAY_NOISE = 0.25    # root priors = 75% network + 25% Dirichlet noise (AlphaZero's 0.25)
SELFPLAY_ALPHA = 0.25    # Dirichlet alpha: ~10 / number of root children (MAX_CHILDREN = 40). Small alpha
                         # = the noise lands on a few moves; AlphaZero: 0.3 chess (~35 moves), 0.03 Go (~250)
SELFPLAY_TEMP_MOVES = 10 # the first 10 moves after the start position: picked in proportion to visits; then
                         # the most visited (counted from the start, so long Gomocup openings get them too)
SELFPLAY_DIR = Path("data/selfplay")   # round_000/, round_001/, ... written by self_play.py
SELFPLAY_GAMES = 2000    # games per round
SELFPLAY_WORKERS = 8     # processes playing at once, 1 torch thread each (12 cores / 16 threads, 16 GB)
SELFPLAY_SIMULATIONS = 400
SELFPLAY_EARLY_EVERY = 4 # every 4th game starts with only a few stones (25%), the rest from Gomocup openings;
                         # these early games are in turn "reply" and "balanced" starts (see self_play.py)
SELFPLAY_BALANCED_STONES = (3, 5)      # stones of a balanced start (of 40 random 4-stone starts none was even)
SELFPLAY_BALANCED_MAX_Q = 0.2          # even = the search's value is between -0.2 and +0.2
SELFPLAY_BALANCED_SIMULATIONS = 200    # simulations to rate one random start (~1 in 4 is even)
SELFPLAY_SAVE_EVERY = 50 # games per saved file: a crash loses at most this many finished games
SELFPLAY_STALL_MINUTES = 20    # no game finished for this long = a worker process died: stop with an error
                         # (the loop then tries again; without this it would wait forever)

# training on the self-play games (train_selfplay.py)
SELFPLAY_WINDOW = 4      # train on the last 4 rounds (5 in rounds 0-5; 4 leaves out round 2's 4x32 games)
SELFPLAY_GOMOCUP_SHARE = 0.2   # share of Gomocup rows in the mix, against forgetting stage 1
SELFPLAY_EPOCHS = 8      # 4 in rounds 0-2; the epoch that is best on the held-out games is kept
SELFPLAY_LR = 3e-4       # smaller than LR (1e-3): the network is already trained, only adjust it
SELFPLAY_GOMOCUP_VAL = 5000    # Gomocup val rows measured after every epoch

# candidate vs best (arena.py)
SELFPLAY_BEST_DIR = Path("models/selfplay")    # best_r000.pt, ...: every accepted network, never overwritten
SELFPLAY_RESULTS_DIR = Path("results/selfplay")   # statistics of all rounds, in git (selfplay_report.py)
ARENA_OPENINGS = 100     # the 36 Gomocup openings + 64 balanced starts, each with both colors = 200 games
ARENA_THRESHOLD = 0.55   # score the candidate needs to become the best network
ARENA_STALL_MINUTES = 60 # like SELFPLAY_STALL_MINUTES; longer, because MinMax depth 6 can think for 30+ s
                         # about one move on a crowded board
ARENA_THREES = 200       # positions of each kind in the open-three test (threes.py)

# ---------- stage 3: the AI service (ai_service/app.py) ----------
RUN1_MODEL = Path("models/run1.pt")    # the stage 1 network, written by cnn/export_model.py. Never overwritten:
                         # self-play started from it, and every new network is compared with it
SERVE_MODELS = {         # the network of each level that uses the AI service; both files are in git
    "medium": RUN1_MODEL,
    "hard": Path("models/selfplay/best_r004.pt"),      # stage 4: 4x64, trained by self-play
}                        # a new file must also be copied in ai_service/Dockerfile
SERVE_SIMULATIONS = 400  # simulations per move when a request doesn't say (run1: ~0.5 s on one server vCPU)
MAX_SIMULATIONS = 1600   # a request asking for more gets this many (protects the server's CPU)
SERVE_THREADS = 1        # torch threads per search: 4 threads were only 25% faster for 3x the CPU;
                         # to serve more players at once, run more worker processes instead
MAX_QUEUE_SECONDS = 10.0 # a request that waited this long for its turn answers 503 "busy" without
                         # searching. This + the longest search (a hint on hard: ~12 s on the server) must
                         # be below the backend's AI_TIMEOUT_MS (30 s): by then the backend has given
                         # up, and searching for nobody made a 20-game load test collapse (7e: 765
                         # errors, almost no moves).

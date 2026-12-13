# Gomoku Full-Stack + ML Project Plan (v2)

> Revised from the claude.ai handoff doc after reading the actual code (2026-10-24).
> Rule: if this doc disagrees with the code, the code wins. Tell me where.

---

## 0. About me

- First-year CS student at UofT. Know C++, Python, JS/TS, Vue/Nuxt, NestJS, React/Next.js, Firebase, Git.
- Backend/SQL is still new (SELECT / WHERE / ORDER BY / CREATE TABLE / INSERT).
- Env: Windows, VS Code, Git Bash, GitHub Desktop, MSYS2 g++ 15.2.0, Python 3.13.
- Reply in English; use Chinese only for hard concepts.

## 1. Goal and deadline

- **Resume/portfolio project** showing understanding of **ML and backend**, for summer research / internship applications.
- **Target: finished by end of July** (before the summer after first year). Applications for summer research/internships usually open well before this, so a *presentable* version (README, demo, results table) should exist earlier. See section 7.
- Because this is for a resume, I need to be able to **explain every design choice and every number** in an interview. Measured results (win rates, accuracy) matter more than feature count.

## 2. Collaboration rules (most important)

The point is that **I learn**, not that I receive finished code.

1. Explain before coding: what, why, alternatives, trade-offs.
2. Small steps; each step runs and is tested.
3. Let me write the practice parts (endpoints, SQL, tests, parts of the algorithms) after a hint; then review me.
4. Explain new terms briefly (DTO, ORM, policy/value, UCB, ...).
5. Concrete examples over abstractions.
6. Remind me to commit after each small feature; show a good commit message.
7. I have forgotten much of the old code (it is ~1 year old). Re-teach it as we go instead of assuming I remember.

## 3. What actually exists today (verified by reading the code)

| Location | Contents |
|---|---|
| `GitHub\Gomoku-machine-learning-AI` | `AlphaBeta_MinMax.cpp`, `MCTS.cpp` (+ README, training log in history). Console programs. |
| `Documents\gomoku AI` | CNN training scripts, `.keras` models (many versions), `.npz` datasets, `self play code/` (C++ self-play, Python data conversion, `json.hpp`). |
| `GitHub\gomoku-online\gomoku-online\backend` | NestJS. `POST /game/create`, `POST /game/move`. In-memory games. **Minimax re-written in TypeScript inside `game.service.ts`** (not calling C++). |
| `GitHub\gomoku-online\gomoku-online\frontend` | Nuxt, single `app.vue`, 15x15 board, calls `/api/game/*`. |

### Findings that change the plan

1. **The existing "MCTS" is not real MCTS.** It is flat Monte Carlo: pick ~10 heuristic candidates, run 20 random playouts each, rank by win-rate + a UCB-style term. There is **no search tree, no expansion, no back-propagation**. With 20 playouts per move the estimates are very noisy.
2. **The CNN training setup has likely causes for the poor results** (hypotheses to test, not conclusions):
   - Input is **one channel** with absolute colors (`1/-1`), no explicit "side to move" plane.
   - Labels are the **single chosen move (one-hot)** from a noisy teacher (flat MC with 20 playouts), so the teacher's mistakes are learned as truth.
   - Some datasets were filtered to "offence moves only" and trained with varying label smoothing, models were fine-tuned in a chain (model 6 -> 7 -> ... -> 14) with different data each time; hard to know what helped.
   - No fixed evaluation: there is no benchmark like "win-rate vs minimax depth N", so "not ideal" can't be measured or compared.
3. The **minimax exists twice** (C++ and TS) and will drift apart.
4. The TS search is CPU-bound and synchronous, so it **blocks the Node event loop** while the AI thinks. The uncommitted timeout uses a global (`searchStartTime`), which breaks with concurrent games.

## 4. Revised strategy: algorithms first, then data, then CNN, then product

Order I chose: **(A) fix the algorithms -> (B) build an arena to measure them -> (C) generate data -> (D) train the CNN -> (E) plug the CNN into search -> (F) finish backend/frontend/DB.**
The web app already plays a game, so it can wait until the ML core is trustworthy. (Backend stays usable meanwhile as the demo shell.)

### Phase A - Make the two algorithms good

**A1. One engine, one language (C++).** Single source of truth with a clean interface: input = move list (or board + side to move) + config, output = move (+ optional stats). Unit tests for five-in-a-row, move generation, evaluation.

**A2. Minimax / alpha-beta, improved** (one improvement at a time, each measured in the arena):
- Correct win/threat detection, proper terminal scores.
- Move ordering (big alpha-beta win), candidate pruning near existing stones.
- Iterative deepening + time limit (replaces the global-timeout hack).
- Transposition table (Zobrist hashing).
- Better evaluation (pattern scores: live/dead three/four, etc.); consider threat-space search for forced wins.

**A3. Real MCTS:**
- Proper tree: selection (UCT), expansion, simulation, back-propagation.
- Smarter playouts than uniform random (immediate win/block rules, local candidates).
- Many more iterations per move (thousands); time-budget based.
- Later (Phase E) the CNN replaces random rollouts/priors -> AlphaZero-style.

**Done when:** each algorithm has tests and a documented strength (e.g. "minimax depth 4 beats depth 2 by X%").

### Phase B - Arena (evaluation harness)

- Program that plays engine X vs engine Y for N games, alternating colors, with random opening moves so games differ; outputs win/draw/loss and confidence interval.
- This is the **ground truth** for every claim on the resume ("MCTS+CNN beats minimax-d4 62% over 200 games").

### Phase C - Dataset

- Generate games by self-play / cross-play of the improved MCTS and minimax (with randomness/temperature at the opening for diversity).
- **Per position store:** board, side to move, move played, search statistics if available (MCTS visit counts -> soft policy target), final game result (-> value target).
- Rules of thumb:
  - Split train/validation/test **by game**, not by position (otherwise leakage).
  - Use all 8 board symmetries for augmentation; keep augmentation consistent for board and label.
  - Don't filter to only offensive moves; keep forced-win/forced-block positions, they are the tactics.
  - Deduplicate repeated opening positions.
  - Record the version of the engine and parameters used to generate each file (reproducibility).
- Sanity checks before any training: class balance across the board, game length distribution, who wins (should be near balanced, black has an advantage in gomoku), spot-check positions visually.

### Phase D - Train the CNN

- Input planes, e.g. `[my stones, opponent stones, side-to-move, last move]` on 15x15 (always from the current player's view -> no color confusion).
- Start with a **small, well-understood baseline** (the old Conv64-Conv64-Dense256-Dense225 net) so I can compare, then try a small residual net with **policy head + value head**.
- Targets: policy (move distribution) + value (win/loss). Loss: cross-entropy + MSE.
- Metrics: top-1 / top-5 move accuracy on held-out *games*, value error, then **arena win-rate** (the only metric that matters).
- Change one thing per experiment; keep a short experiment log (data version, model, hyperparameters, result).
- **Compute:** this size of network on ~1M positions is small. Options: school lab GPU machines (model unverified - I could not find public specs; ask CS teaching-lab staff / check `teach.cs.toronto.edu`), free Kaggle notebooks (~30 GPU-h/week, reported) or Colab (variable quota), or my own PC. Decide after the first baseline run shows how long an epoch takes.

### Phase E - Put the CNN into the engine

Options (to discuss and decide, record in `docs/decisions.md`):
1. Keep Python for the model: small Python service (FastAPI) that loads the model; C++ engine or NestJS calls it. Simple, TensorFlow/PyTorch native, slower.
2. Export to **ONNX** and run it from C++ with ONNX Runtime: one process, fast, more setup on Windows.
3. Use CNN only as a **move-ordering/prior** inside minimax or as the **policy prior in MCTS** (PUCT), value head replacing random rollouts.
- Also decide TensorFlow vs PyTorch for new training (old models are Keras; PyTorch is more common in research - worth considering).

### Phase F - Product: backend, frontend, database

Same as the original plan but starting from the existing code:

1. **Engine integration in NestJS** - decide how to call the single C++ engine (subprocess via stdin/stdout, HTTP service, N-API, or worker thread). Remove the duplicated TS minimax once decided.
2. Clean REST API: `POST /games`, `POST /games/:id/moves`, `GET /games/:id`, `GET /games`, `GET /games/:id/moves` (resource-style: the id belongs in the URL, not in the body). Errors use proper HTTP status codes, no stack traces to clients.
3. **PostgreSQL** (`users`, `games`, `moves`), migrations, history list + replay. I write the SQL myself where practical.
4. Auth (password hashing, JWT vs session) - P2.
5. Online human vs human via WebSocket - P2, only if time allows.
6. Docker, GitHub Actions CI, deployment - nice to have.

Open design questions for Phase F (discuss first, do not decide for me): engine invocation, monorepo layout, ORM vs raw SQL (I want SQL practice), Postgres via Docker vs native Windows, migration tool. Board state can be rebuilt by replaying `moves`; discuss whether a snapshot is also worth storing.

## 5. Priorities

| Priority | Item |
|---|---|
| P0 | Phase A, B: two solid algorithms + arena with measured results |
| P0 | Phase C, D, E: dataset, CNN that measurably helps |
| P0 | Playable web demo (existing app + engine hooked up) |
| P1 | PostgreSQL: save games, history, replay |
| P1 | README with results table, diagrams, how to run |
| P2 | Accounts / login |
| P2 | Online PvP, deployment, CI |
| P3 | Leaderboard, difficulty levels, game analysis |

## 6. Engineering practices (throughout)

- Monorepo-style layout (`engine/`, `backend/`, `frontend/`, `ml/`, `docs/`) - to be confirmed.
- Tests at each stage (engine unit tests, API tests, small frontend checks).
- `.gitignore`, `.env`; **do not commit** datasets, model files, `dist/`, `.nuxt/`, `*.exe`, `__pycache__`; use Git LFS or external storage/releases for models.
- Decisions in `docs/decisions.md`, experiments in `docs/experiments.md`.
- Keep README current: it is what recruiters actually read.

## 7. Suggested timeline (adjust freely)

| When | Milestone |
|---|---|
| Nov-Dec 2026 (exams!) | Re-learn the old code; A1-A2: clean C++ engine + tests, improved minimax; arena skeleton (B) |
| Jan-Feb 2027 | A3: real MCTS; arena results for both; commit a first README with numbers |
| Mar-Apr 2027 | Phase C-D: dataset generation, baseline CNN, first honest comparison |
| May-Jun 2027 | Phase E: CNN in search; Phase F: backend integration, DB, polished demo |
| July 2027 | Buffer, write-up, deployment/demo link, final resume bullets |

Resume bullets should be drafted early (e.g. "implemented MCTS and alpha-beta search in C++; trained policy-value CNN on N self-play positions; X% win rate vs baseline over N games; full-stack demo with NestJS, Nuxt, PostgreSQL").

## 8. First actions for Claude Code

1. Read this doc and the code in the four locations above; point out anything that contradicts it.
2. Walk me through the existing `AlphaBeta_MinMax.cpp` and `MCTS.cpp` (I forgot the details), explaining each part.
3. Propose the engine interface (A1) and discuss it with me before writing code.
4. Start Phase A, one small tested step at a time.

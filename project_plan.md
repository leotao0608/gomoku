## Searching Algorithms

Design idea: `Player` is an abstract base class. Every kind of player (human, MinMax, MCTS)
inherits from it and implements `choose_move` its own way (polymorphism).
`Game` only knows `Player`, never which kind, so new AIs can be added without changing `Game`.

Include dependencies (arrow = `#includes`):

```
board.h  <-  player.h  <-  MinMax.h, MCTS.h
board.h, player.h  <-  game.h
game.h, player.h, MinMax.h, MCTS.h  <-  main.cpp
```

public vs. private rule of thumb:

- public = what other classes are allowed to use (the class's "promise")
- private = the class's own data and helper methods; nobody else can touch them,
  so the class can make sure its data is always correct (e.g. grid and history always match)
- all class variables are private; other classes read them through const getter methods
- structs (Move, Node, GameResult) are plain data, everything public

### rules.md

The full rules are in rules.md. Summary:

- board size: 15x15, black moves first, five or more in a row wins (freestyle, no forbidden moves)
- tie when the board is full
- coordinates 0-14, (0,0) top-left; user inputs letter (column) + number (row), e.g. H7,
  converted to row first Move {row, col} right after input
- X = Black, O = White, . = empty
- no time limit; AI thinking time is recorded
- human can undo

### board.h / board.cpp

`#includes`: none

`struct Move { int row; int col; }`

`enum class Stone { Empty, Black, White }`

the Board class (knows only the rules, nothing about players or AI):

**public:**

- `static constexpr int SIZE = 15` -- public: other classes need the board size, and it can't be changed
- `static constexpr Move UNDO = {-1, -1}` -- special move meaning "undo"; other files write Board::UNDO
- `Board()`: constructor, fill the grid with Empty, current = Black
- `void play(Move m)`: place a stone for whoever's turn it is, then switch turn
- `void undo()`: take back the last move (used by the AI's search) instead of copying a new board everytime.
- `bool is_valid(Move m) const`: on the board and the point is empty
- `bool check_win(Move last) const`: did the side that just played get five in a row?
- `bool would_win(Move m, Stone color) const` (used by MCTS): if color played the
  empty point m, would it make five? Doesn't change the board.
- `bool is_full() const`: board full -> tie
- `void print() const`: print only the board in the console, with row numbers 0-14 and column letters A-O
- `Stone at(int row, int col) const`: read a point (the AIs need it)
- `Stone current_player() const`
- `const std::vector<Move>& moves() const`: the history, for records

**private:**

- `std::array<std::array<Stone, SIZE>, SIZE> grid` -- the board grid, grid[row][col]
- `Stone current` -- whose turn it is (Black or White)
- `std::vector<Move> history` -- move history (needed for undo and for game records);
  history.size() is also the move count, so no separate counter
- `int count_direction(Move start, int dr, int dc) const`: helper for check_win,
  counts same-color stones in one direction

### player.h / player.cpp

`#includes`:

- board.h

the Player class (abstract, only in player.h, no variables):

**public:**

- `virtual Move choose_move(const Board& board) = 0`
- `virtual ~Player() = default`

the HumanPlayer class : public Player (no variables)

**public:**

- `Move choose_move(const Board& board) override`: read a move from the keyboard (e.g. H7), convert it to
  Move {row, col} (H7 -> {7, 7}), keep asking until it is valid;
  if the input is "undo", return UNDO instead

**private:**

- `void print_instructions() const`: input instructions, including how to undo
- `bool parse(const std::string& input, Move& out) const`: turn "H7" into {7, 7};
  false if the text isn't a move

### MinMax.h / MinMax.cpp

`#includes`:

- player.h

the MinmaxPlayer class : public Player

**public:**

- `explicit MinmaxPlayer(int depth, int radius = 2)`: constructor
- `Move choose_move(const Board& board) override`: copy the board once (`Board b = board;`),
  set my_color, run the search on the copy with play/undo, return the best move
  (on equal scores the earlier move in the sorted order wins; an immediate five stops the search)
- `static constexpr int SURE_WIN = 1'000'000` -- evaluate's "certainly won" score
- `int evaluate(const Board& board, Stone me) const`: score a position from me's point of view
  (public so tests and main can call it; it changes nothing)

**private:**

- `int depth` -- search depth in moves (1 move by one player = 1)
- `int radius` -- candidates are empty points within this distance of a stone (a square)
- `Stone my_color` -- the colour being searched for, set at the start of choose_move;
  minmax passes it to evaluate (maximizing alone doesn't say which colour "me" is)
- `static constexpr int WIN_SCORE = 10'000'000` -- a five found by the search; > SURE_WIN
- `static constexpr int INF = 2 * WIN_SCORE` -- start value for alpha/beta, bigger than any score
- `int minmax(Board& board, int depth_left, int alpha, int beta, bool maximizing)`: alpha-beta
    - depth_left == 0 -> evaluate(board, my_color)
    - no candidates (board full) -> 0, tie
    - after each play: check_win -> +-(WIN_SCORE + depth_left), so faster wins / slower losses score higher
    - maximizing: best = max, alpha = max(alpha, best); minimizing: best = min, beta = min(beta, best)
    - alpha >= beta -> stop trying moves here (prune)
- `std::vector<Move> candidate_moves(const Board& board) const`: only empty points near existing stones;
  empty board -> center (7, 7)

free function in MinMax.h (outside the class):

- `ShapeCounts count_shapes(const Board& board, Stone color)`: shapes of one colour on the whole
  board by matching the patterns on every line. Slow but simple: used by evaluate, and by the tests
  as the reference the Evaluator's lookup table is checked against.

helpers inside MinMax.cpp (unnamed namespace, not in the header):

- evaluate (pattern matching, approach B):
    - every row / column / diagonal -> string per colour: '1' own, '0' empty, '2' opponent or edge
    - PATTERNS table: five, open four, four, open three, three, open two, two (strongest first)
    - each stone counts once per line, in its strongest shape (else `__XXX__` = 2 open threes)
    - turn rules: mover has a four -> mover wins; waiter has an open four -> waiter wins;
      mover has an open three and waiter has no four -> mover wins; all return +-SURE_WIN
    - otherwise: sum of my SHAPE_SCORE - sum of the opponent's
- move ordering (order_moves / move_priority): sort candidates by a quick look at the stones
  touching each move in its 4 lines (completing my five first, then blocking theirs, then longer runs).
  It only changes the ORDER moves are tried in, never the result: alpha-beta prunes far more
  when good moves come first.
- the search counts lines with a lookup table instead (PIECE_SHAPES, see "DONE: lookup table" below)
- speed (-O2, 5 test positions, after the lookup table): depth 3 ~5 ms, depth 4 ~45-70 ms,
  depth 5 ~60-550 ms per move. Build with -O2 (without it the search is several times slower, and startup takes 1.3 s instead of 0.26 s).

**DONE: incremental evaluation** (the Evaluator class in MinMax.h). Measured first: evaluate was ~80% of search time.
What was built, and how it differs from the original idea below:

- stores ShapeCounts per line per colour (not a score): the turn rules need counts ("has an open three?")
- Evaluator::play(board, m) rescans the 4 lines through m and SAVES their old counts;
  Evaluator::undo() puts the saved counts back -- no rescan at all on undo
- moves that win (check_win) skip the Evaluator, the search stops there anyway
- evaluate(board, me) is still the full scan (used by tests); the search scores leaves with
  score_shapes(evaluator totals) -- same function, so same scores
- tests: random play/undo, incremental totals == fresh full scan after every step
- result (-O2, same moves as before in every tested position): depth 3 ~7.7x faster, depth 4 ~3.2x
- what's left: at depth 4+ most time is now candidate_moves + order_moves (they run at every inner node)

**DONE: NearCounts** (MinMax.h) -- near[r][c] = stones within radius of (r, c), +1 / -1 on the
5x5 square around a move in play / undo. candidate_moves = empty points with near > 0.

- candidate_moves 6 us -> 0.75 us, update ~0.03 us; same candidates, same order, same moves
- but the whole search only changed ~0.9-1.1x: candidate_moves was a small part
- measured per node now (-O2, ~95 candidates): order_moves ~6.3 us per inner node,
  evaluator play+undo ~6.9 us per move tried -> these are the next targets:
    - count_line: avoid std::string / std::vector<bool> allocations; later lookup tables
    - order_moves: cheaper priorities, or don't sort everything when the first move cuts off
    - fewer nodes: killer moves, iterative deepening, transposition table

**DONE: lookup table for line shapes + cheaper move_priority.**

- first measured: at depth 4 a node tries only ~2 moves before alpha-beta prunes (49,593 inner nodes,
  100,259 moves tried); count_line took ~1,350 ns per line (new string + vector<bool>, 37 patterns
  tried at every start, ~450 string compares)
- idea: blockers ('2') cut a line into pieces, and no pattern crosses a blocker ('2' only at pattern ends).
  Inside a piece every cell is own or empty -> the piece is a len-bit number.
  PIECE_SHAPES[len][bits] = count_line("2" + piece + "2"), for len 5..15 (65,504 pieces),
  built once at program start (~0.26 s with -O2). count_line_by_pieces walks the line once,
  one lookup per piece: ~43 ns per line (31x)
- evaluate / count_shapes keep the string matching on purpose: it is the simple reference.
  test_evaluator_table_matches_patterns: random boards (empty to crowded), Evaluator (table) ==
  count_shapes (patterns) for both colours. Catches a dropped last piece and a wrong length limit.
- move_priority: only one colour can touch m on each side, so walk once for the first neighbour's
  colour (8 walks per move instead of 16). Same priorities, same order.
- result (5 test positions, same moves in all 24 searches): depth 4 1,874 -> 286 ms (6.6x),
  depth 5 34,045 -> 1,349 ms (25x); slowest depth-5 move 16.7 s -> 0.54 s
- by Amdahl's law, the table's speedup means count_line was ~97% of depth-5 time
- next targets: measure again first. Ideas: order_moves without sorting everything (a node usually
  tries ~2 moves), skip priorities for moves with no neighbour, killer moves / iterative deepening /
  transposition table (fewer nodes). Depth 6-7 may now be affordable: try it.

**Original idea (kept for reference):**
incremental evaluation -- store a score per line, update only the lines a move touches

- why per line, not run-length counts per point: a 棋型 depends on the whole window of ~9 points
  along a line (own stones, empty points, opponent stones). Counts can't tell 活三 `_XXX_` from
  眠三 `OXXX_`, and can't see gaps like 跳三 `_X_XX_`.
- the lines: 15 rows + 15 columns + 29 diagonals (↘) + 29 anti-diagonals (↙) = 88 lines
  - point (r, c) is on: row r, column c, diagonal id r - c + 14, anti-diagonal id r + c (ids 0-28)
  - diagonals shorter than 5 points can never hold five in a row, so they can be skipped
- stored: score of every line for each colour, plus running totals total_black and total_white
- play(m) / undo(): only the 4 lines through m change. For each of them:
    1. subtract the line's old score from the totals
    2. rescan that line for 棋型 (after placing / removing the stone)
    3. add the new score to the totals

  undo does exactly the same rescan, so nothing extra has to be saved per move
- evaluate(me) then just returns from the totals, e.g. my_total - opponent_total
  (maybe weight the opponent's threats differently -- tune later)
- cost: ~4 line scans per move instead of 88 per evaluate -> roughly 20x less work
- testing: keep the simple full-board evaluate. Play random moves (and undos); after every one,
  check incremental totals == full scan. The first mismatch shows exactly which move broke it.
- where it lives: NOT in Board (MCTS never uses evaluate, so it shouldn't pay the cost).
  e.g. a separate Evaluator class inside MinMax, updated together with the board in play/undo.
- even further (much later): per-point pattern codes + precomputed lookup tables (as in Rapfi)
- not for check_win: it only looks around the last move (<= 32 reads), already cheap

### MCTS.h / MCTS.cpp

`#includes`:

- player.h

Real MCTS, not flat Monte Carlo: it builds a TREE, one new node per simulation, and spends
more simulations on promising moves, so it can find the opponent's best reply (a refutation).
Flat Monte Carlo (the old version) gave every root move the same number of random playouts
and never looked at the opponent's best replies.

the Node struct (only used inside MCTS, so it can live in MCTS.cpp or MCTS.h; all public):

- `Move move` -- the move that led here
- `Node* parent` -- does NOT own the parent
- `std::vector<std::unique_ptr<Node>> children` -- owns the children, deleted automatically
- `std::vector<Move> untried_moves` -- candidate moves not expanded yet (see "candidate moves")
- `int visits = 0`
- `double wins = 0.0` -- wins for player_just_moved; double because a tie counts 0.5
- `Stone player_just_moved` -- who made `move`; needed to flip the perspective in backpropagation
- `bool terminal = false` -- the game is over at this node (a five or a full board)

one simulation = 4 steps, on a COPY of the board (`Board b = board;`):

1. selection: from the root, while the node has no untried moves and has children,
   go to the child with the highest UCT score, playing its move on b:

   ```
   UCT = wins / visits + c * sqrt(ln(parent.visits) / visits)
         (exploitation: win rate)  (exploration: big when rarely visited)
   ```

2. expansion: if the node still has untried moves, take one, play it on b, add it as a new child.
   If that move wins or fills the board, mark the child terminal.
3. rollout: from the new node, play moves on b until the game ends (see "smarter rollouts").
   Rollout moves are NOT added to the tree. A terminal node skips the rollout and uses its result.
4. backpropagation: walk up to the root via parent. At every node: visits += 1;
   wins += 1 if player_just_moved won, += 0.5 for a tie, += 0 for a loss.
   The perspective flips every level -- the #1 MCTS bug if it's wrong (the AI then picks the
   opponent's best moves).

after all simulations: return the root child with the MOST VISITS (not the best win rate:
3/3 wins is 100% but unreliable; the most visited move is the one the search trusted most).

candidate moves (shared with MinMax):

- untried_moves and rollouts only use empty points within radius 2 of a stone
  (empty board -> center (7, 7)), same rule as MinMax's candidate_moves
- DONE: NearCounts moved out of MinMax into near_counts.h (header-only, so no extra .cpp to compile),
  shared by MinMax and MCTS. MCTS resets it once per move and copies it back at the start of each simulation.

the problem found in testing: plain UCT missed an immediate win at 200 and 1000 simulations.
In a won position every move wins most rollouts (~90%), so the real win (100%) is only a little
better, exploration spreads the visits almost evenly, and the most visited move was a different one.
Only 5000 simulations found it.

- first fix (replaced): "decisive moves" -- a node could only try its winning move, or only the
  blocks of the opponent's five. Worked, but it was a hand-written gomoku rule that cut moves.
- current fix: MCTS-Solver. Results that are certain are PROVEN, not estimated:
    - `enum class Proof { Unknown, Win, Loss }`, `Proof proof` in Node, for player_just_moved
    - a five is a proven Win
    - update_proofs(node), after backpropagate: a proven Win child -> the parent is a proven Loss;
      ALL children proven Losses (and no untried moves) -> the parent is a proven Win; repeat upward
    - select skips proven Losses and stops at proven nodes (their result is known: no rollout)
    - choose_move: stop early once the root is proven; play a proven Win child; otherwise the most
      visited child that isn't a proven Loss
    - expansion_order: candidates shuffled, but fives expanded FIRST (only the order changes, nothing
      is removed), so a proof is found at once instead of after the ~60th expansion
    - "all children" means all candidates within radius 2, not every empty point
- result: wins and forced blocks found at every simulation count; the open three is now blocked
  with 5000 simulations (10/10 seeds; 2000 sims: 5/10)

smarter rollouts (purely random moves are meaningless on 15x15):

- each rollout move, in order:
    1. if the player to move can make five -> play it (win)
    2. else if the opponent could make five -> play there (block)
    3. else -> a random candidate move (rng)
- uses Board::would_win: "if color played m, would it make five?" (same counting as check_win,
  without placing the stone)
- this is the "detect the losing move" idea from thoughts

the MCTSPlayer class : public Player

**public:**

- `MCTSPlayer(int simulations, unsigned seed)`: constructor; the seed makes games reproducible
- `Move choose_move(const Board& board) override`: run simulations, return the most visited move

**private:**

- `int simulations` -- number of simulations per move
- `double c = 1.41` -- UCT exploration constant (sqrt(2) in theory, tune later)
- `std::mt19937 rng` -- random number generator for rollouts
- `static constexpr int RADIUS = 2`, `NearCounts near_counts` -- candidate moves, kept up to date
- helpers, one per step:
    - `Node* select(Node* root, Board& b)` -> the node to expand
    - `Node* expand(Node* node, Board& b)` -> the new child
    - `Stone rollout(Board& b)` -> the winner (Stone::Empty = tie)
    - `void backpropagate(Node* node, Stone winner)`
    - `double uct(const Node& child, int parent_visits) const` -> the UCT score
- smaller helpers:
    - `void play_move(Board& b, Move m)`: b.play(m) + near_counts.play(m)
    - `std::vector<Move> candidate_moves(const Board& b) const`
    - `void update_proofs(Node* node)`: MCTS-Solver (see above)
    - `std::vector<Move> expansion_order(const Board& b)`: candidates shuffled, fives expanded first
    - `Move rollout_move(const Board& b)`: win, else block, else random

choose_move outline:

```
root = new Node for this position
repeat `simulations` times:
    b = copy of board
    node = select(root, b)
    node = expand(node, b)
    winner = rollout(b)
    backpropagate(node, winner)
return the move of root's most-visited child
```

tests (in tests.cpp, like MinMax): first move center, take an immediate win, block a four,
win instead of blocking, same seed -> same move, always a legal move.

**DONE: first version** (MCTS.cpp). Results (-O2, 1000 simulations):

- ~0.4-0.6 s per move
- 1000 simulations beat 50 simulations 10-0 (colours swapped): more simulations = stronger, so the
  search works
- but it lost 4-0 to MinMax depth 2, in 9-20 moves. Known weakness: it doesn't block an open three.
  Seeing that needs 3 moves ahead (opponent makes an open four, one block, they win at the other end),
  and with ~60 candidates per node 1000 simulations don't reach that deep; rollouts never build threats.

With MCTS-Solver, more simulations vs MinMax (16 games, colours swapped, -O2):

- MCTS 2000 / 5000 / 10000 vs MinMax depth 2: 0-4, 0-4, 0-4. vs MinMax depth 4 (5000, 10000): 0-2, 0-2
- more simulations make the games longer (10000 sims: 15-30 moves, 2000 sims: 10-19) but don't win any
- MCTS 1.7 / 4-5 / 7-9 s per move; MinMax depth 2 under 1 ms, depth 4 ~35-60 ms
- replayed loss (5000 sims, MCTS White, lost in 9 moves): MinMax had `O _ _ X X X _ O`-style space
  (E7 empty, F7 G7 H7 X, I7 empty, J7 O). MCTS played elsewhere (K8); X E7 made an OPEN four, which
  can't be blocked. To prove that, the search must find X's E7 among ~60 replies, then expand all ~60
  of its own answers to see each one loses -- for each of ~60 root moves: far more than 10000 simulations.
  Random rollouts don't help: they almost never play E7 either.
- conclusion: the search itself works, but MCTS with random rollouts knows nothing about shapes
  (threes, fours), while MinMax's evaluate does. It needs knowledge, not just more simulations.
- ideas to make it stronger (measure each one):
    - more simulations, tune c (smaller c = less exploration)
    - smarter rollouts: also make / answer fours and open threes, not just fives
    - fewer candidates per node (radius 1, or the best few by a quick score like MinMax's move_priority)
    - this is also where a CNN would help later (AlphaZero style: the network replaces random rollouts
      and says which moves to try first)

**FUTURE optimization:**

- tree reuse -- after the real move (and the opponent's reply) is played,
  keep the matching child's subtree as the new root instead of starting from an empty tree,
  so the simulations already spent there aren't thrown away.
- "Max-robust child": if the most-visited child isn't also the best by win rate, keep searching until they agree.

### game.h / game.cpp

`#includes`:

- board.h
- player.h

the GameResult struct (all public):

- `std::vector<Move> moves`
- `std::vector<double> think_ms` -- thinking time of each move in milliseconds, same order as moves
- `Stone winner` -- Stone::Empty means a tie

Thinking time: Game measures it with std::chrono around each choose_move call,
so no player class needs timing code.

Undo: `Board::UNDO` (= {-1, -1}, defined inside the Board class). HumanPlayer returns Board::UNDO when the user types "undo".
In the game loop: if the move is UNDO, call board.undo() twice (always, there is no human vs. human),
remove the matching moves and think_ms entries, and ask the same player again. Otherwise play the move.
If fewer than two moves have been played, undo does nothing.

the Game class:

**public:**

- `Game(Player* black, Player* white, bool verbose)`: constructor
- `GameResult play()`: the game loop
    1. ask the current player for a move;
       if it is UNDO -> undo (see above), go back to 1
    2. play it on the board
    3. check win -> stop
    4. check full board -> tie, stop
    5. switch player
- return the result: move list + winner (self_play needs it)

**private:**

- `Board board`
- `Player* black`, `Player* white` -- any subclass; does not own them (main creates the players)
- `bool verbose` -- print the board each move? off for self_play

### main.cpp

`#includes`:

- game.h
- player.h
- MinMax.h
- MCTS.h

main:

- read input:
    - AI vs. AI
    - AI vs. Human
    - maybe difficulties (for later)
- create the two player objects (pick the subclasses)
- print instructions
- create a Game and run it

### self_play.cpp and test_record.cpp (dropped 2026-12-13)

Planned as C++ programs: run many AI vs. AI games and save them to data/, then check the records.
Never written (both files were empty), so they were removed. Self-play is now done in Python with
the network (stage 4, cnn/self_play.py). The checks planned for test_record still apply there:

- each game is valid: moves on the board, no point played twice,
  game ends at the first five in a row, recorded winner is correct
- stats: win rate for Black vs. White, average game length, duplicate games

(I also want this to test the quality of the data I have. Like returning stats of certain types of game records, which will be helpful in future training.)

### tests.cpp

- check_win: horizontal, vertical, both diagonals, lines touching the edge
- evaluate: shape order, each shape counted once, all directions, edges, turn rules, symmetry
- MinMax (depths 1-3): first move center, take an immediate win, block a four,
  win instead of blocking, block an open three, always a legal move
- would_win: four directions, a gap filled in the middle, doesn't change the board
- MCTS: take an immediate win, block a four, always a legal move, same seed -> same move

Note: main.cpp, engine_cli.cpp and tests.cpp each have their own main(),
so each is compiled as a separate program.

## Training of CNN

### ideas:

**Data variety (epsilon-greedy / weak moves)** -- self-play stage only, not for Gomocup data

- sometimes play a random or non-best move so the data covers positions strong engines never reach
- the move PLAYED can be random, but the training LABEL is always the search's best move
- value labels: a random blunder makes earlier positions look lost; either use only positions
  after the last random move, or use the search's evaluation score as the value target

**Tactical puzzles (win in 1 / win in 2)** -- stage 1: measure on a tactics suite first, generate only if needed

- take positions from real games and use the search to find ones with a forced win (VCF/VCT),
  instead of random boards that don't look like real games
- keep them around 10-20% of the data (or balance with sample weights), otherwise the network
  starts seeing forced wins that aren't there

**Labels** -- stage 1: Gomocup gives one move per position; use label smoothing + aggregated repeated positions

- soft policy targets: a probability for every move (MCTS visit counts, or minimax scores
  turned into probabilities) instead of only the one best move
- two heads trained together: policy (225 probabilities: where to play) and
  value (-1 to 1: who is winning)

**Input representation**

- planes from the side to move's point of view: plane 1 = my stones, plane 2 = opponent's stones
- optional planes: last move, a constant plane for "am I Black?"

**Data augmentation**

- 8 symmetries (4 rotations x mirror): every position becomes 8; transform the label the same way
  (test this, it's an easy place for bugs)

**Architecture**

- small fully convolutional ResNet to start: 6-10 blocks x 64 filters
- policy head made of convolutions, not a big dense layer
- mask illegal moves (occupied points) before choosing a move

**Avoid overfitting**

- positions from the same game are almost the same, so the value head memorizes games
- use only a few positions per game and shuffle across games

**Measuring strength (not just loss)**

- arena win rate vs. MinMax and MCTS, colors swapped
- tactical test suite: how often the network's top move is the known correct move

**Getting stronger than the engines**

- training only on MinMax/MCTS games makes the network about as good as those engines
- self-play loop: MCTS + CNN plays itself -> retrain on those games -> repeat
- optional head start: train first on Gomocup game records from strong engines

**Suggested order**

1. stage 1 (supervised): Gomocup games -> positions -> planes, symmetries, Elo weights; train policy + value
2. evaluate: val metrics, auto-extracted tactics suite, arena vs. MinMax
3. MCTS + CNN
4. self-play loop

Decided: first training data = Gomocup 2024-2026 freestyle 15x15 records (`data/gomocup*.zip`).

### training plan, stage 1: supervised training on Gomocup (before self-play)

Goal: a network that predicts strong engines' moves (policy) and who wins (value), good enough
to guide MCTS later. This stage uses only the Gomocup files.

What the zips contain (per year; Freestyle15_1 = top league, Freestyle15_2 = second league):

- `<league>/*.psq`: one game each. Line 1 header "Piskvorky 15x15, ..."; then one move per line
  "x,y,time_ms" (1-based, x = column, y = row); then the two engine names (Black first, White second);
  then "-1" and info lines
- `<league>/ratings.txt`: Elo of every engine in that league that year
  (2024: _1 2187..1301, _2 2074..908; 2025: _1 2236..1191, _2 2247..618; 2026: _1 2121..942, _2 2900..560)
- the openings file: 2024/2025 `openings/openings_freestyle15.txt`, 2026 `openings_freestyle15_piskvork.txt`
  at the zip's top level. The 12 fixed openings of the year, one per line, coordinates relative to
  the center ((0,0) = 1-based (8,8)), 4-25 moves each
- result.pgn, _result.txt, log.txt: not needed (the winner comes from replaying the moves)
- totals: 25,512 games = 24,514 decisive (Black 51.8%) + 470 full-board ties + 494 no five + 34 illegal

**Step 1:** psq_to_jsonl.py reads the zips directly -> `data/records/gomocup.jsonl`, one game per line:

| field                | from                                              | note                                   |
|----------------------|---------------------------------------------------|----------------------------------------|
| game_id              | year/league/file name                             | unique key                             |
| year, league         | zip name, folder                                  |                                        |
| black, white         | the two names after the moves                     | strip the "N#" prefix if present       |
| black_elo, white_elo | ratings.txt of the same year + league             | weight of each mover's moves           |
| opening_len          | longest opening whose moves == game's first moves | those moves are never labels           |
| moves                | [row, col] 0-based = [y-1, x-1]                   |                                        |
| think_ms             | third number of each move line                    | kept for analysis, not a training input|
| winner               | replay all moves, check five                      | "black"/"white"/"tie"(full)/null (no five: timeout or crash) |
| n_moves              | len(moves)                                        |                                        |

Drop: header not 15x15, illegal games (34), duplicate move sequences (1,125).
Print stats and compare with the totals above.

**Step 2:** split by GAME (never by position: leakage): 90% train / 5% val / 5% test, fixed seed.
Optional check: keep one whole opening out of train to see how the net does on an unseen opening.

**Step 3:** dataset.py builds one row PER POSITION, for every move i >= opening_len:

- board before move i: 225 values (0 empty, 1 mine, 2 opponent's), from the side to move's view
- last_move: point of move i-1
- policy target: move i as an index 0..224
- value target z: +1 if the side to move won the game, -1 if it lost, 0 tie; none if winner is null
  (the value loss skips those rows)
- weight w: from the MOVER's Elo (see data adjustments); moves_to_end = n_moves - i
- game_id: for grouping and sampling only, never an input to the network

Store as .npz (uint8 boards, int16 labels, int8 values, float32 weights, int32 game ids), ~1.04M rows.
value_mask (the <= 8 value rows per game) is drawn once with a fixed seed, not per epoch.
Planes are built when loading; one random symmetry of the 8 is applied to board + last_move + label.

**Input planes** (4 x 15 x 15, side to move's view): my stones, opponent's stones, last move, all ones
(the ones plane lets the network see the board edge)

**Data adjustments for stage 1** (ideas reviewed for this stage), by expected gain:

1. Elo weighting / filtering: the biggest lever. Freestyle15_2 holds 81% of the games but includes
   weak engines, and their moves are bad labels.
   Don't use ratings.txt Elo: each league has its own scale (the same engine in the same year is
   rated 600-950 higher in _2 than in _1), and FIGRID / MONAS have none.
   Decided: cnn/elo.py fits ONE Elo for all 53 engines from all games (Bradley-Terry + a first-move
   bonus, average 1500) -> data/records/elo.json. Engines in several leagues/years link the scales.
   Result: RAPFI25 2793 ... WHATATEAM 124; Black bonus +26 Elo; predicted scores match actual ones
   within ~2%; median per game side now _1 1780-2163 > _2 1241-1379, as it should be.
   Start with `w = clip((elo_mover - 1200) / 1000, 0.1, 1.0)` (Elo >= 2200 -> 1.0, <= 1300 -> 0.1).
   Compare with a hard filter elo_mover >= 1700. Val/test metrics use moves by Elo >= 2200
   engines only, so "accuracy" means "plays like a strong engine".
2. Aggregate repeated positions -> natural soft labels. Only 12 openings per year, so the first
   positions after each opening occur in hundreds of games. Group identical positions (board + side
   to move) within the TRAIN split; the Elo-weighted average of their one-hot labels is the target,
   and the group counts once. Positions that occur once keep one-hot + label smoothing 0.05.
   Fixes two things: soft labels where the data has them, and over-counting opening-adjacent positions.
3. Value head: decisive games + ties only; at most VALUE_POS_PER_GAME = 8 positions per game enter
   the value loss (all positions still train the policy). c = 1.0; lower to 0.25-0.5 if val value
   loss rises while train value loss falls. Optional: value weight * (i / n_moves), since positions
   near the end are more certain.
4. Loser's last moves: an engine that is already lost may play anything. Down-weight the loser's
   moves in the last 4 plies (`w *= 0.3`); keep the winner's.
5. Tactics: don't generate puzzles yet. Auto-extract a tactics suite from val/test games: positions
   where the side to move has an immediate five, or must block an opponent's four. Require top-1
   >= 99% there; only if it is lower, oversample such positions in train.
6. Not applicable in stage 1: epsilon-greedy / random moves (we don't generate these games);
   soft labels from our own search (too slow for ~1M positions; aggregation + smoothing instead).
7. Keep both players' moves (the loser's are strong-engine moves until the end); colors are already
   balanced (Black 51.8%), so no "am I Black" plane for now.

**Model** (every number lives in config.py, so experiments only change numbers):

```
BOARD=15, PLANES=4, FILTERS=64, BLOCKS=6, POLICY_CONV_CH=2, VALUE_CONV_CH=1, VALUE_FC=64 (~450k params)
```

- stem: 3x3 conv FILTERS -> BLOCKS residual blocks (3x3 conv-BN-ReLU-3x3 conv-BN, + skip, ReLU)
- policy head: 1x1 conv POLICY_CONV_CH -> flatten -> 225 logits; occupied points -> -inf; softmax
- value head: 1x1 conv VALUE_CONV_CH -> flatten -> dense VALUE_FC, ReLU -> dense 1 -> tanh

Stage 1 starts with FILTERS=32, BLOCKS=4 (CPU); 6x64 only if 4x32 isn't good enough.

**Training** (config):

```
BATCH=256, MAX_EPOCHS=20, LR=1e-3 cosine -> LR_MIN=1e-5, WEIGHT_DECAY=1e-4 (L2), LABEL_SMOOTH=0.05,
VALUE_WEIGHT c=1.0, ELO_LOW=1200, ELO_HIGH=2200, MIN_WEIGHT=0.1, VALUE_POS_PER_GAME=8,
LOSER_LAST_PLIES=4, LOSER_WEIGHT=0.3, EARLY_STOP_PATIENCE=3, SEED=42
```

- loss = weighted policy cross-entropy + c * value MSE (skipped where z is none) + L2
- Adam; reshuffle across games every epoch; one random symmetry per sample
- log per epoch: train/val policy loss, value loss, top-1, top-3, value sign accuracy
- decided: stage 1 trains on the laptop CPU (i5-12500H, 16 GB RAM); Colab/Kaggle GPU only if too slow
- first run: 10k positions to check the pipeline; time 100 batches before a full run;
  save a checkpoint every epoch so an interrupted run can resume
- save the best checkpoint by val policy loss, together with the config used

**Evaluation** (stage 1 is done when all pass):

- val on Elo >= 2200 moves (fitted Elo from elo.json): top-1 and top-3 accuracy, value sign accuracy (rough expectation:
  top-1 ~45%, top-3 ~70%, value sign > 70%; revise after the first full run)
- tactics suite: >= 99%
- play: raw network (argmax + hard-coded win/block check) beats random-near-stones 100%,
  and wins >= 50% vs. MinMax depth 2, colors swapped, 100 games
- sanity: an empty board gives a roughly symmetric policy (it was never in the data, see Early game)

**Files (stage 1):** cnn/ config.py, board.py, psq_to_jsonl.py, elo.py, dataset.py, model.py, train.py,
evaluate.py, tests/ (board, psq parsing, Elo join, symmetries, encoding, split leakage)

**Milestones (stage 1)**

1. board.py passes the same cases as tests.cpp
2. converter: done. data/records/gomocup.jsonl = 24,196 games after dropping 34 illegal + 1,282 duplicates:
   23,389 decisive (Black 51.6%), 470 ties, 337 no five; 1,036,620 positions after the opening;
   opening matched for every game; Elo missing only for FIGRID and MONAS
3. dataset: done. `data/dataset/{train,val,test}.npz` = 931,753 / 52,851 / 52,016 rows
   (21,776 / 1,210 / 1,210 games); value rows 171,503 / 9,495 / 9,558; train rows by Elo >= 2200: 118,805;
   mean weight 0.40 (34% of train rows at MIN_WEIGHT 0.1). Checked on all rows: label on an empty point,
   stone counts consistent, last move = opponent stone. Build 10 s; DataLoader ~10 ms per batch of 256.
   Not done yet: aggregating repeated positions (adjustment 2) -- add after the first baseline run,
   so its gain can be measured.
4. loss drops on a 10k-position subset (CPU): done. cnn/model.py (191,562 params at 4x32) + cnn/train.py.
   10k rows, 10 epochs: val policy loss 4.39 -> 3.61, val top1 0.05 -> 0.10, top3 0.12 -> 0.24
   (random over ~210 legal points would be loss 5.35, top1 0.005). Value barely moves on 10k rows (expected).
   Timing on the full train set: ~210 ms per batch of 256 -> ~13 min per epoch, ~4.3 h for 20 epochs
   (early stopping may end sooner). DataLoader workers don't help (2 workers: ~240 ms).
   Label smoothing is spread over LEGAL points only; occupied logits are -1e9 (not -inf, avoids NaN).
5. full run: val metrics recorded, tactics >= 99%, beats random; Elo-weight vs. hard-filter compared.
   run1 (4x32, Elo weighting, all config defaults) done: 20 epochs, 4.7 h on the CPU, val improved EVERY
   epoch, best.pt = epoch 19. val policy loss 1.692, top1 51.1%, top3 73.8%, strong (Elo >= 2200) top1 51.4%,
   top3 71.9%, value loss 0.568, value sign 77.7%. Still improving slightly at the end and no train/val
   divergence -> no overfitting; more capacity (6x64) or more epochs could still help.
   Val value loss jumped at epochs 3-4 (0.66 -> 0.75) while the LR was high, then recovered.
   Epochs slowed to ~300 ms/batch while the laptop was idle on the "Balanced" power mode (Windows moves
   background work to E-cores); ~13.4 min/epoch otherwise.
   evaluate.py on run1 best.pt (cnn/evaluate.py; C++ players via search_algorithms/engine_cli.cpp):
    - tactics, raw network top-1 on val + test: win now 96.2% (2,343 positions; target 99% NOT met),
      block the only five point 99.4% (16,651 positions). 58% of the missed wins are positions where BOTH
      sides have a five point and the network blocks instead of winning (blocking is 7x more common in the
      data). Harmless when playing: the player and MCTS check "win now / block" in code first.
    - memorization: 25% of val positions also occur in train, but top-1 there is 51.2% vs. 51.1% on unseen
      positions -> no measurable memorization; a held-out-opening retrain isn't needed for now.
      Top-1 is lowest right after the opening (46.7%: engines' opening choices vary most there).
    - games (top move + win/block check, NO search), 36 Gomocup openings x 2 colors:
      vs random 72-0, vs MinMax depth 2 56-16 (77.8%), vs MinMax depth 4 52-20 (72.2%).

   Stage 1 targets met except raw "win now" tactics (96.2% < 99%).
   Still optional: Elo weight vs. hard filter (another ~4.5 h run); oversample win positions if the raw
   network's tactics ever matter.

**Bugs to test for:** symmetry mismatch, flipped value sign for White, row/col swap in psq,
split leakage (by position instead of game), opening moves used as labels, Elo joined to the wrong
engine (names in psq vs. ratings.txt), aggregating positions across train and val

Decided: PyTorch (not TensorFlow). Later export with torch.onnx for the C++ MCTS.

### stage 2 plan: MCTS guided by the network (no new training)

Goal: a player = search (calculation) + run1's network (intuition). The network never changes in this
stage; only the search is new. Stage 1's network alone (no search) already beats MinMax depth 4 52-20.

What changes compared with our C++ MCTS (MCTS.cpp):

| part       | C++ MCTS (now)                             | MCTS + CNN (stage 2)                                     |
|------------|--------------------------------------------|----------------------------------------------------------|
| expansion  | one random untried move per simulation     | ALL children at once, each with prior P from the policy  |
| selection  | UCT: Q + c * sqrt(ln N_parent / N)         | PUCT: Q + C_PUCT * P * sqrt(N_parent) / (1 + N)          |
| leaf value | random rollout to the end of the game      | value head v in [-1, 1], no rollout                      |
| result     | most visited child                         | most visited child (same)                                |

PUCT: a move gets explored more if the network likes it (P large) and it has few visits (N small);
Q (the average value found by the search) takes over as visits grow. So the search spends its time on the
~5-10 moves the network suggests instead of all ~200 empty points, and checks them by calculation.

#### One simulation

1. select: from the root, go to the child with the highest Q + U until a leaf (a node not expanded yet)
   or a terminal node. Q is from the point of view of the player choosing (signs flip each level).
2. at the leaf:
   - terminal (five or full board): value is exact (+1 / -1 / 0), nothing to expand
   - forced (checked in code, like evaluate.py's five_points, at EVERY node, not only the root):
     side to move has a five point -> only child = that move (a proven win);
     opponent has exactly one five point -> only child = the block;
     opponent has two or more -> proven loss, value -1, no network call
   - otherwise: one network call -> priors P (softmax over legal points) and value v; create the
     children (top MAX_CHILDREN moves by P, renormalized)
3. backup: add v to every node on the path, flipping the sign at each level (v is for the side to move
   at the leaf; its parent's player sees -v).

After SIMULATIONS simulations: play the most visited root child (if a root child is a proven win, play it).

#### Decisions (with reasons)

- Python first (cnn/mcts_nn.py): the network is in PyTorch, Board and five_points exist, easy to test.
  C++ + ONNX Runtime only if self-play (stage 4) needs more speed (milestone 9).
- Unvisited children: Q = parent's Q - FPU_REDUCTION ("first play urgency"); with Q = 0 every unvisited
  move would look as good as an average one and the search would spread too thin.
- MAX_CHILDREN = 40: the policy puts almost all probability on a few moves; skipping the rest saves memory
  and time. Forced moves bypass this limit, so a needed block is never pruned.
- No Dirichlet noise and temperature 0 (always the most visited move) in stage 2: those are for self-play
  variety (stage 4). Games stay deterministic; variety comes from the 36 openings x 2 colors.
- Tree reuse: after a move, keep the subtree under the moves actually played (free extra simulations).
  Add after the basic version works.

#### Speed

Measured on the laptop, run1 4x32 network, torch inference_mode:

| threads | batch 1        | batch 8          | batch 32          |
|---------|----------------|------------------|-------------------|
| 1       | 2.8 ms (360/s) | 12.1 ms (660/s)  | 44.6 ms (720/s)   |
| 4       | 1.7 ms (600/s) | 5.1 ms (1,580/s) | 11.0 ms (2,920/s) |
| 8       | 1.7 ms (580/s) | 5.0 ms (1,600/s) | 7.9 ms (4,040/s)  |
| 12      | 2.4 ms (430/s) | 7.3 ms (1,100/s) | 11.8 ms (2,710/s) |

- 12 threads is SLOWER than 4-8 (P-cores vs E-cores); use torch.set_num_threads(4) for search (and try 8
  for training: the 13 min/epoch of run1 may drop).
- v1, one leaf at a time: ~400 simulations/s after Python overhead -> 400 simulations ~ 1 s per move.
- v2, leaf batching (collect LEAF_BATCH leaves per network call; "virtual loss" makes the next leaf go
  down a different path): ~2-4x more simulations/s. Only if v1 is too slow.

#### Config (stage 2 numbers in config.py)

```
SIMULATIONS=400 (try 100 / 400 / 1600), C_PUCT=1.5 (try 1.0 / 1.5 / 2.5), FPU_REDUCTION=0.2,
MAX_CHILDREN=40, SEARCH_THREADS=4, LEAF_BATCH=1 (v2: 8), VIRTUAL_LOSS=1 (v2)
```

#### Files (stage 2)

- cnn/mcts_nn.py: Node, MCTS (search, select, expand, backup), NetMCTSPlayer (choose(board), like the
  players in evaluate.py)
- cnn/tests/test_mcts_nn.py
- cnn/play.py: play against it in the terminal (same input as main.cpp: column letter + row number, undo)
- evaluate.py: add `mcts:<simulations>` as a player for the matches

#### Tests to write

- backup flips the sign each level; visits at the root's children add up to SIMULATIONS (minus forced)
- PUCT picks the high-prior child first, and a child with a much better Q later
- forced moves: win in 1 is played with any network (even an untrained one); the only block is played;
  two five points for the opponent -> proven loss, no crash
- win in 2 (open four: two winning points next move) is found with enough simulations
- a terminal node is never expanded; the root's board is unchanged after the search
- the same position with colors swapped (mirror) gives the mirrored move

#### Evaluation (36 openings x 2 colors, like stage 1)

- vs the raw network (stage 1 player): the search must ADD strength; target >= 70%
- vs MinMax depth 4 and depth 6, vs the C++ MCTS (e.g. 20,000 simulations): target >= 60% vs depth 6
- simulations scaling: 100 vs 400 vs 1600 against the same opponent: score should rise with simulations
- tactics suite from stage 1 with search: win now must be 100% (forced moves), block 100%
- time per move: report the average; keep <= ~2 s at the default SIMULATIONS

#### Milestones (stage 2)

- **6a.** mcts_nn.py + tests pass; plays legal games against itself -- done (13 tests in test_mcts_nn.py).
  First match, 400 simulations vs. the raw network (stage 1 player), 6 openings x 2 colors: 12-0,
  ~0.3 s per searched move (forced moves and proven nodes need no network call).
  Found while testing: with a UNIFORM prior, FPU_REDUCTION 0.2 keeps the search in the first moves it
  tried (an unvisited move scores -0.2 + a tiny bonus); fine with the real network's peaked priors.
  In evaluate.py the players are now: `net`, `net-raw`, `netmcts:<n>`, `random`, `minimax:<d>`, `cppmcts:<n>`
  (the C++ MCTS was `mcts:<n>` before); `--games-only` skips parts 1 and 2.
- **6b.** beats the raw network >= 70% at 400 simulations -- done: 72-0 (36 openings x 2 colors, 480 s).
  Also vs MinMax depth 4: 72-0 (the raw network alone was 52-20).
- **6c.** beats MinMax depth 6 >= 60%; table: score vs. simulations (100 / 400 / 1600)
  -- first part done: 400 simulations vs MinMax depth 6: 68-4 (94.4%); wins as Black 36/36, as White
  32/36; avg 40 moves; 5033 s (84 min, MinMax depth 6 used most of the time). Still to do: the
  100 / 1600 simulations table.
  The 4 losses (openings 1, 5, 8, 34, all as White; replayed exactly, both players are deterministic)
  were all lost to forcing threat sequences: fours that must be answered, then a double threat or an
  open four (opening 8 is a pure VCF). The search still rated its position > 0 a few moves before; with
  6,400 simulations openings 1 and 8 still play the same losing move (a network blind spot), openings 5
  and 34 change their move. Fix later: a small VCF search + self-play (stage 4).
- **6d.** play.py: playable by a human in the terminal -- done: `python -m cnn.play [--color black|white]
  [--sims N] [--opening random|N]`. Same input as main.cpp (H7, undo takes back 2 moves) + quit; shows
  the AI's time, visits and win estimate. Tiny opening book for the first 2 moves (center, then a
  diagonal neighbour), because the network never saw an empty or one-stone board. 27 tests (test_play.py).
- **6e.** (if needed) leaf batching: same moves as v1 at the same simulations, more simulations per second

### stage 3 plan: deploy (play against the AI online)

Decided 2026-12-13: put the AI online first, as a finished product; self-play comes after (stage 4).
Goal of this stage: a public web page where anyone can play the stage 2 AI (MCTS + run1 network).
PostgreSQL, accounts and PvP come after this first version is online.

#### Where the AI runs: on the server, as a separate Python service (option B1)

```
                          (public)                    (public)                  (internal only)
browser (Nuxt) --HTTPS--> NestJS: rules, games --HTTP--> AI service (FastAPI): mcts_nn.py + run1
```

Why B1 and not the browser (option A: ONNX + MCTS rewritten in TypeScript, running on the player's device):

| point                    | A: in the browser                      | B1: Python AI service             |
|--------------------------|----------------------------------------|-----------------------------------|
| development              | ~20-35 h (rewrite MCTS in TS + checks) | ~10-18 h (wrap the existing code) |
| later search changes     | made twice (Python + TS)               | made once                         |
| money, few players       | ~$5-6/month (still needs NestJS + DB)  | ~$5-12/month (one 2 GB server)    |
| money, many players      | flat                                   | grows with players                |
| speed                    | depends on the player's device         | the same for everyone             |
| trust (ratings, history) | the client can fake the AI's moves     | the server decides the AI's moves |

The NestJS <-> AI API (moves -> move) is the only connection, so a browser AI could still be added later
(e.g. a casual mode) without changing the rest.

#### Measured cost of one AI move

Laptop, 400 simulations, 36 real positions; forced moves cost ~0:

| threads | time per move | CPU per move |
|---------|---------------|--------------|
| 1       | 0.35 s        | 0.34 s       |
| 2       | 0.28 s        | 0.56 s       |
| 4       | 0.26 s        | 1.04 s       |

- on the server: 1 thread per search (4 threads is only 25% faster for 3x the CPU).
- memory: ~210 MB per AI process (mostly PyTorch). PyTorch install: ~514 MB.
- estimate for a shared cloud vCPU (~1.5x slower): ~0.5 s CPU per move, ~20 AI moves per game ->
  ~10 s CPU per game -> one vCPU ~ 360 games/hour, ~10 players at the same time without waiting.
- MCTS is mostly Python code, so it holds the GIL: more searches at once need more PROCESSES
  (`uvicorn --workers N`, N = vCPUs), not more threads. Each worker loads its own model (~210 MB).

#### AI service API (internal; only NestJS calls it)

```
POST /move   {"moves": [[row, col], ...], "simulations": 400}
         ->  {"move": [row, col], "book": false, "forced": false, "q": 0.12, "visits": 310,
              "simulations": 400, "seconds": 0.41, "model": "run1"}
GET  /health ->  {"ok": true, "model": "run1", "epoch": 19, "default_simulations": 400,
                  "max_simulations": 1600}
```

- moves: every move from the start, Black first; (row, col) 0-based, like board.py
- errors: 400 illegal move list / game already over / board full; 422 wrong JSON shape
- simulations: optional, capped at MAX_SIMULATIONS; empty or one-stone board -> opening book
- the service never stores games: NestJS sends the whole move list each time (stateless, easy to restart)

#### Decisions (with reasons)

- Rules stay in NestJS (legal move? winner?). The AI service only answers "which move"; it also checks
  the move list, so a bad request can't crash it.
- Model file: a weights-only copy of best.pt (best.pt also holds the optimizer state: 2.3 MB vs ~0.8 MB)
  saved as models/run1.pt and committed to git, so the Docker build needs nothing from data/. Its config
  (FILTERS, BLOCKS) is inside the file, like load_model already expects.
- Default 400 simulations for the web (~0.5 s per move on the server); keep config.SIMULATIONS for
  evaluate.py and play.py separate from the web setting (SERVE_SIMULATIONS).
- Errors are real HTTP errors with a short message. Never send stack traces to the browser (the current
  NestJS controller returns error.stack with status 200).
- The AI service is not reachable from the internet (only inside Docker's network).
- Rate limit in NestJS (e.g. 30 moves per minute per IP, @nestjs/throttler), so nobody can use up the CPU.
  If all AI workers are busy, requests wait (queue); if the wait is too long (> 10 s), answer 503 "busy".

#### Decided before 7c (2026-12-13)

- Repo layout: ONE monorepo = this repo. gomoku-online's backend/ and frontend/ move here as top-level
  backend/ and frontend/ with `git subtree` (keeps their commit history).
  One docker-compose, one CI, one README. The old gomoku-online
  repo stays on GitHub unchanged (archive it later). Its unused backend/gomoku_MinMax.cpp + .exe are
  deleted after the move (the C++ engines live in search_algorithms/).
- The TypeScript MinMax stays in NestJS as the weak opponent ("easy"); the network + MCTS is the
  strong one. The frontend lets the player choose.
- Coordinates: the old API's x, y already meant row, col (the frontend draws board[row][col]); the API
  is renamed to row, col, 0-based, like the AI service.

#### Still to decide (7f)

- Host: compare prices on the day (they changed several times in 2026), then measure the real speed of
  one AI move on that server before paying for a bigger one. 2 GB RAM is enough for everything.
  -- decided (2026-12-13): DigitalOcean, Toronto, Basic Regular 1 vCPU / 2 GB / 50 GB, $12/mo + 13% HST
  (no extra IPv4 fee; 2,000 GiB outbound/month included). Tried first: Azure for Students ($100, no
  card): its policy allows only 5 regions (norwayeast, westus2, francecentral, swedencentral,
  belgiumcentral) and none of them allowed creating a VM for this subscription. Hugging Face Docker
  Spaces now need the $9/mo PRO plan and sleep when unused. Upgrade path: resize to 2 vCPU ($18) and
  AI_WORKERS=2 if the load test on the server says moves are too slow.
- Domain: none yet; SITE_ADDRESS=<ip-with-dashes>.sslip.io gets a real HTTPS certificate. A bought
  domain later (and Cloudflare's free proxy in front) changes only .env.

#### Files (stage 3; paths assume the monorepo)

- `cnn/export_model.py`: best.pt -> models/run1.pt (weights + config only)
- `ai_service/app.py`: FastAPI app (POST /move, GET /health), loads the model once per worker
- `ai_service/requirements.txt`: CPU-only torch, numpy, fastapi, uvicorn
- `ai_service/Dockerfile`
- `ai_service/tests/test_app.py` (FastAPI TestClient)
- `backend/src/ai/ai.client.ts`: calls the AI service (timeout, errors -> 503)
- `backend/src/game/*`: games in memory (as now), create with a color, move -> human move + AI answer
- `frontend/app/*`: choose color, board, last move marked, "AI is thinking...", result, new game
- `docker-compose.yml`: caddy (HTTPS, the only public ports 80/443), frontend, backend, ai
- `.github/workflows/ci.yml`: pytest + NestJS tests on every push

#### Tests to write

- AI service: returns a legal move; same move as NetMCTSPlayer for the same position and simulations
  (both are deterministic); empty board -> center; win in 1 / only block are played; illegal list,
  finished game, full board -> 400; simulations above the cap are capped; /health works
- NestJS: with a fake AI client: AI moves first when the human is White; illegal human move -> 400;
  game over after a five; AI service down / timeout -> 503 and the game is unchanged
- load test (small script): N games at the same time against the running stack; report the average and
  slowest response time

#### Milestones (stage 3)

- **7a.** export_model.py + ai_service with tests pass; the service plays the same moves as play.py
  -- done. `python -m cnn.export_model`: best.pt 2,294 KB -> models/run1.pt 770 KB, same outputs
  (loads with weights_only=True). ai_service/app.py: FastAPI, model loaded once at startup, the same
  player as play.py (BookPlayer + NetMCTSPlayer, 1 thread), one search at a time per process (a lock).
  Settings in config.py: SERVE_MODEL (since 2026-12-26 SERVE_MODELS), SERVE_SIMULATIONS=400, MAX_SIMULATIONS=1600, SERVE_THREADS=1.
  Tests: 23 in ai_service/tests/test_app.py (incl. same move as play.py's player on 3 positions, full
  board -> 400) + 5 in cnn/tests/test_export_model.py; all 189 Python tests pass. Run by hand with
  `uvicorn ai_service.app:app --port 8000`: /health, /move, 400 / 422 answers and /docs all work;
  a mid-game move with 400 simulations took 0.65 s.
  Note: starlette warns that its TestClient will want `httpx2` instead of `httpx` later (only a warning).
- **7b.** AI service in Docker: docker run, POST /move works; report image size and time per move
  -- done. ai_service/Dockerfile with 3 stages: base (python:3.13-slim + CPU torch + code + model),
  test (`--target test`: + httpx, pytest) and server (default: user `app`, not root; HEALTHCHECK on
  /health; uvicorn on 0.0.0.0:8000). .dockerignore is an allow-list (only cnn/, ai_service/, models/),
  so data/, .venv/, .git/ can't get in. Test packages moved to ai_service/requirements-test.txt.
  First build of both images: 99 s. All 28 tests pass inside Linux.
  Image: 1.52 GB; the pip layer is 1.06 GB, CPU torch alone ~810 MB (option later: ONNX Runtime
  instead of torch for playing, much smaller). Container healthy after 4 s, 175 MB of memory.
  Speed, 36 real positions, 400 simulations, 1 thread: Docker 0.49 s per searched move (0.36 s per
  request incl. forced/book moves), the same moves as the native service. The native uvicorn on
  Windows was 1.2-1.5 s: Windows runs background processes on the E-cores ("Balanced" power mode),
  not Docker's Linux VM; a direct foreground benchmark was also 0.49 s.
  Docker Desktop is installed per-user: docker.exe is in
  %LOCALAPPDATA%\Programs\DockerDesktop\resources\bin (on PATH in new terminals).
- **7c.** NestJS calls the AI service (strong opponent); the TS MinMax stays as the weak one; API errors
  fixed (real status codes, no stack traces); create with a color; row/col instead of x/y
  -- done. backend/ (NestJS) is now in this repo (git subtree from gomoku-online); the old copies of
  gomoku_MinMax.cpp/.exe in backend/ were removed (the C++ engines live in search_algorithms/).
  New layout of backend/src:
  - game/rules.ts: the rules in one place (0 empty / 1 Black / 2 White like board.py, makesFive,
    fivePoints); a game is stored as its list of moves, the board is rebuilt from it.
  - opponents/: interface Opponent { chooseMove(moves) }. weak = WeakOpponent: the old TS MinMax
    (minmax.ts, moved out of game.service.ts) + opening book + forced moves (make five / block five).
    strong = ai/ai.client.ts: POST {AI_URL}/move with the whole game, timeout AI_TIMEOUT_MS (env vars,
    defaults http://localhost:8000 and 10 s), checks the answer's shape.
  - game/game.service.ts: games in memory (Map), id = random UUID, forgotten after 2 h idle, at most
    10,000; AI fails / times out / answers an illegal move -> your move is taken back + 503, the real
    reason only in the server log. A second move while the AI thinks -> 409.
  - API: POST /api/game/create {humanColor, opponent?} -> 201; POST /api/game/move {gameId, row, col}
    -> 200; GET /api/game/:id. Each answer: {gameId, humanColor, aiColor, opponent, moves, board,
    status, toMove, yourMove, aiMove}. Bodies checked by DTOs + ValidationPipe (unknown fields -> 400);
    errors are {statusCode, message, error}, never stacks. src/setup.ts is shared by main.ts and tests.
  Bug found in the old MinMax: GameOver counted the stone at (x, y) for both colors, so blocking a four
  looked like losing -> it never blocked fours. Fixed (one line, commented). Search depth 3 -> 2:
  depth 3 took up to 1.4 s on 5 test positions, which blocks the whole server (one JS thread);
  depth 2 took 8-36 ms and picked the same moves in quiet positions.
  Tests: 48 unit (rules, weak opponent, AiClient with a fake fetch, GameService with fake AIs) + 16 HTTP
  (supertest: status codes, validation, 503 without internals); eslint + tsc clean. By hand with the
  gomoku-ai container: a whole game vs the strong AI (about 0.5-0.75 s per move round trip, lost by
  the naive test player in 22 moves), one vs the weak AI, and AI container stopped -> 503, game
  unchanged, the same move works after a restart.
  The frontend still sends {x, y}: it gets 400 until 7d. (Fixed in 7d.)
- **7d.** frontend playable against the AI locally (both colors)
  -- done. Ports: the site (Nuxt) on 3000, the backend on 3001 (it was 3000 too: they collided). Nuxt
  forwards /api/** to BACKEND_URL (env var, default http://localhost:3001), so the browser only ever
  talks to one address (no CORS).
  frontend/app:
  - composables/useGame.ts: all the logic, no HTML (state + actions: newGame, play, resume, leave).
    fetch and localStorage are passed in, so the tests can pass fakes.
  - components: SetupPanel (choose color + strong/weak), GameBoard (stones on the line crossings,
    A-O / 15-1 labels, star points, red dot on the last move, the winning five outlined, a faint
    preview stone under the mouse), GameStatus (whose turn, "AI played H9 · forced · 0.58 s", errors,
    New game).
  - your stone shows at once (optimistic); clicks are blocked while waiting and after the game ends.
  - errors on the page, no alert(): 503 -> stone removed + "AI unavailable, try again"; 404 -> back to
    the start screen, "game expired"; server unreachable -> "can't reach the server".
  - resume after a reload: {gameId, last q} in localStorage, then GET /api/game/:id. If the server
    forgot the game -> start screen; if the server is down -> the save is kept for later.
  - "Show win rate" button (strong AI only): your win rate = 1 - the AI's = (1 - q) / 2, from the AI's
    last searched move (book and forced moves have no q, so the last value stays); a draw counts as
    half. At the end: 100 / 0 / 50 %. It is the network+search's estimate, not a measured probability.
  Tests: Vitest, 20 tests on useGame (fake server + fake storage); `npx nuxi typecheck` clean (added
  vitest, vue-tsc, typescript, @types/node as dev packages; scripts `npm test`, `npm run typecheck`).
  By hand in the browser with the AI container: Black vs strong (win rate 72% after 3 moves, lost on
  purpose: "The AI won." + five outlined, later clicks ignored), page reload keeps the game, White vs
  weak (win-rate button disabled), AI container stopped -> message + stone taken back, phone width
  (375 px) fits.
- **7e.** docker compose up runs the whole app locally; load test: 10 games at once
  -- done. `docker compose up --build -d` (compose.yaml in the gomoku folder) starts ai -> backend ->
  frontend, each only after the one before is healthy; open http://localhost:3000. Only the site's
  port is published (PORT, default 3000); the AI and the backend are reachable only inside compose,
  by name (AI_URL=http://ai:8000, NUXT_BACKEND_URL=http://backend:3001). restart: unless-stopped.
  New: backend/Dockerfile and frontend/Dockerfile (node:24-slim; build stage, test stage
  `--target test`, small server stage as user `node`, HEALTHCHECK), a .dockerignore each, backend
  GET /api/health (replaces the template's "Hello World"). The site's /api proxy moved from
  nuxt.config routeRules (address fixed at BUILD time) to frontend/server/api/[...path].ts, which
  reads NUXT_BACKEND_URL when the site STARTS: one image works on the laptop and on the server.
  Images: frontend 334 MB, backend 390 MB, ai 1.52 GB. Builds: backend 75 s, frontend 19 s.
  Memory while playing: frontend 44 MB, backend 61 MB, ai 195 MB per worker.
  All tests also pass inside the images (backend 48 + 17, frontend 20 + typecheck, ai 29).
  Load test (tools/load_test.mjs: N games at the same time through the site's /api; laptop, Docker
  VM with 16 CPUs; 400 simulations):

  | games at once | AI workers | wait per AI move: average / slowest | AI moves/s | errors |
  |---|---|---|---|---|
  | 1 | 1 | 0.24 s / 0.63 s | 3.9 | 0 |
  | 10 | 1 | 2.95 s / 6.19 s | 3.3 | 0 |
  | 10 | 2 | 1.30 s / 3.28 s | 6.0 | 0 |
  | 10 | 4 | 0.83 s / 2.84 s | 8.7 | 0 |
  | 20 | 1 | collapsed: 765 x 503, 35 moves in 396 s | 0.1 | 765 |
  | 20 | 1 (after the fix) | 4.85 s / 9.12 s, all 20 games finished | 2.2 | 32 x 503 (retried) |

  The collapse: requests wait for the one search lock; after 10 s the backend gives up, but the AI
  still searched for those dead requests later, so every request came too late. Fix in
  ai_service/app.py: wait for the lock at most config.MAX_QUEUE_SECONDS = 8 s (below the backend's
  10 s), else answer 503 "busy" (Retry-After: 2) without searching. Tested (test_app.py) and checked
  that the new lock call costs nothing (10 threads x 50 jobs: 2.51 s either way). The load test now
  waits 2 s after a 503 before trying again, like a person.
  Lessons for 7f: one worker serves about 2-4 AI moves/s; waits grow with players at once. More
  workers help only up to the number of CPU cores (each ~200 MB). Laptop numbers vary by ~30% with
  other load (2.1-3.3 moves/s for the same 10 games): measure on the real server before choosing.
- **7f.** online: server chosen, HTTPS, firewall (only 22/80/443, SSH keys), containers restart by
  themselves; README with the link and how to run it
  -- ONLINE since 2026-12-13; since 2026-12-26 with the database, accounts and messages, on a new server:
  https://201-79-49-81.sslip.io (DigitalOcean Droplet "gomoku", 201.79.49.81, Toronto TOR1, Ubuntu 24.04,
  1 vCPU / 2 GB). Still open: load test on the server (and how long Hard thinks there),
  root README with the link. How it was done:
  - CI job `publish` (main only, after `app` passes): builds the 3 server images, pushes
    ghcr.io/leotao0608/gomoku-{ai,backend,frontend}:latest and :sha-<commit>. The repo is private, so
    the images are too: the server logs in with a classic token that has only read:packages.
  - deploy/compose.yaml: the images + Caddy (ports 80/443 only; Let's Encrypt certificate; zstd/gzip;
    HSTS and other security headers), logs capped at 3 x 10 MB per container. deploy/.env:
    SITE_ADDRESS, AI_WORKERS, TAG (latest, or sha-... to go back).
  - Rate limit per IP in the backend (@nestjs/throttler, backend/src/rate-limit.ts): per minute 15
    creates, 40 moves, 120 other requests; /api/health unlimited; 429 with a short message;
    RATE_LIMITS=off for load tests. The client IP: Caddy overwrites X-Forwarded-For with the real
    address, Nuxt's proxy passes it on, Express 'trust proxy' = loopback + private networks.
  - deploy/setup-server.sh (once, as root): user gomoku with the root SSH key, automatic security
    updates (reboot 09:00 UTC if needed), ufw (22/80/443), fail2ban, 2 GB swap, Docker from
    docker.com, then SSH key-only and no root login. deploy/README.md: all steps.
  - Tested: setup-server.sh in an Ubuntu 24.04 container (firewall/swap/systemctl stubbed), twice;
    the production compose locally with SITE_ADDRESS=localhost: http -> https 308, headers, zstd,
    smoke test over https; the limit gave 429 after 15 creates, a faked X-Forwarded-For from outside
    changed nothing, different IPs inside the network counted apart. Memory: caddy 23 MB, frontend
    44 MB, backend 45 MB, ai 200 MB.
  - On the server (2026-12-13): setup-server.sh ran; smoke test over the internet passed; Let's
    Encrypt certificate (renewed by Caddy by itself). Checked from outside: only 22/80/443 answer
    (3000/3001/8000/2375/5432 closed), SSH offers only publickey, http -> https 308, TLS 1.0/1.1
    refused, Via / X-Powered-By hidden (Caddyfile). IPv6 left off (Docker would show all IPv6
    visitors as one IP to the rate limit). In the DigitalOcean panel: billing alert at $15, Cloud
    Firewall "gomoku-web" (in: 22, 80, 443 tcp; out: all), monitoring alert on public outbound
    bandwidth >= 50 Mb/s for 1 hour (email).
  - To remember: the ghcr.io token (read:packages) on the server expires ~2027-01-13. The site keeps
    running without it; only `docker compose pull` (updating) needs a new token + docker login.
    In-memory games are lost when a container restarts (nightly security reboots too).
  - Later: rebuild the images monthly in CI (base image patches); a bought domain + Cloudflare
    proxy; making the repo + images public (then no token; commit emails become public).
- **7g.** CI: tests run on every push
  -- done (2026-12-13): the first run on GitHub (commit 26da465) passed, all 5 jobs green.
  .github/workflows/ci.yml, on every push / pull request / by hand ("Run workflow"); 5 jobs on
  GitHub's Ubuntu machines, the first 4 at the same time:
  - cpp: g++ builds and runs tests.cpp (asserts on), builds engine_cli
  - python: Python 3.13 + CPU torch (like the image), builds engine_cli so the game against the C++
    engine runs too, then all Python tests
  - backend: npm ci, eslint (check only), compile, unit + HTTP tests
  - frontend: npm ci, type check, tests, production build
  - app (only if all 4 pass): `docker compose up --build -d --wait`, then tools/smoke_test.mjs plays
    through the site (site -> backend -> AI service, strong and weak, a bad move -> clean 400);
    on failure it prints the containers' logs
  A newer push cancels the older run; the jobs can only read the repo.
  backend/src/opponents/minmax.ts (the old MinMax, 465 lint findings, 422 only formatting) is left
  out of lint on purpose; its behaviour is tested in weak.opponent.spec.ts.
  Checked before pushing: the YAML parses (a step name with ": " in it would have broken the whole
  file), the C++ commands build and pass, all Python tests pass on Linux from a clean `git archive`
  of the commit (189 + the engine test, which needs engine_cli built), compose + smoke test pass and
  the smoke test fails (exit 1) when the backend is stopped.

- **7h.** UI polish, no database (planned 2026-12-13). Technical details go into info tooltips: a
  small (i) icon at the top right of an option or a number; hovering (desktop), tapping (phone) or
  focusing it with Tab (keyboard) opens a short popup; Esc or a tap elsewhere closes it. One
  reusable component (InfoTip.vue); the page itself stays short and readable. In order:
  1. Start page: centered, the site's name as the title: "DeepFive Gomoku" (Deep = deep learning,
     Five = five in a row; chosen 2026-12-13; also the browser tab title and the link preview);
     the color and opponent choices as clickable cards with one plain line each, a big Play
     button; a footer.
     Tooltips: Strong (network + MCTS, how many simulations, trained on what, 68-4 vs MinMax
     depth 6), Easy (MinMax depth 2 in TypeScript, forced wins/blocks), Black/White (black moves
     first, freestyle rules: five or more wins).
     -- done (2026-12-13): InfoTip.vue (hover / tap / Tab+Esc, kept on screen on phones),
     SetupPanel.vue as cards (hidden real radio buttons, so arrow keys and screen readers work),
     app.vue header + footer (name + GitHub link; tagline and tech list dropped). Checked in the
     browser: desktop hover, keyboard, a 375 px phone (popup moved back on screen, tap outside
     closes), (i) doesn't select its card, Play works.
     -- three levels (2026-12-13): Easy (MinMax depth 2 in the backend), Medium (network + MCTS,
     400 simulations), Hard (the same, 1600 simulations = the AI service's maximum). API values
     "easy" | "medium" | "hard" (were "weak" | "strong"); the backend's AI timeout 10 s -> 30 s,
     because Hard thinks ~4x longer (laptop Docker, 1 CPU: 400 simulations ~0.6-0.7 s per move).
  2. In the game: tooltips on the win rate (= 1 - the AI's value estimate after its search; a draw
     counts as half), on "opening book" / "forced" tags and the AI's time; a clear "AI is thinking"
     state (board dimmed, small animation); an end-of-game card (result, number of moves, play
     again / switch colors, replay).
     -- done (2026-12-13): the "opening book" / "forced" tags are gone; tooltips on the AI's time
     and the win rate; the AI service now also gives q after book and forced moves (one network
     call on the position after the move, ~ms; q = 1 if the move made five), so the win rate is
     always about the board now; "AI is thinking..." with blinking dots, only after 250 ms (Easy
     answers in ms and would flicker; a dimmed board was tried and dropped: it looked bad); end-of-game card (number of moves, Play again, Switch
     colors, New game). Replay moved to step 4 (it's the same thing as the clickable move list).
  3. Stones with depth and a small placing animation; optional move numbers; stone sound + mute.
     -- done (2026-12-13): stones lit from the top left (gradient + inner and outer shadow); a
     new stone is "tapped" down (0.16 s, off with reduced motion); move numbers on the stones (the
     last one in red) and "Move N: AI played ..." in the panel; a stone sound made with the Web
     Audio API (noise click + low thump, no sound file). "Move numbers" and "Sound" are on/off
     switches (ToggleSwitch.vue, role="switch") in a settings menu behind a gear at the top right
     (SettingsMenu.vue); remembered in localStorage ("gomoku.prefs", composables/usePrefs.ts).
  4. Move list (click a move to look at that position) and a win-rate bar / curve over the game,
     kept in page memory.
     -- postponed (2026-12-13): do it together with the database (saved games), so the move list
     and the win-rate history come from the stored game instead of page memory.
  5. Phones: tap once to preview, again to place; keyboard play; dark mode; favicon + Open Graph
     tags (link previews); local win/loss counts in localStorage.
  6. The page never scrolls -- done (2026-12-26): it is exactly as high as the window (100dvh), and
     <main> is a size container, so the board's cells are computed from the free space (cqw / cqh).
     Lists and the frame with the texts scroll inside themselves. A window higher than wide has the
     frame below the board. The (i) texts are popovers (above everything, never cut off).
     Checked with a script: 7 pages at up to 26 window sizes, 320x568 to 2560x1300.
  Later, with backend changes: undo, a hint move.

After 7f: PostgreSQL (save games), accounts, online PvP

### later stages

#### Stage 4: self-play loop

After the first online version. A new network gets onto the website by changing SERVE_MODELS in
cnn/config.py (one network per level), copying the file in ai_service/Dockerfile and restarting the AI service.

Decisions (2026-12-21): straight to self-play (no threat check / VCF search first); run on the
laptop (i5-12500H: 12 cores / 16 threads, 16 GB); keep the network size (ResNet 4 blocks x 32
filters, start from run1); 2,000 games per round, train on the last 5 rounds; a flat 400
simulations per move. Value target = the game result (standard AlphaZero; blending in the search's
estimate stays an idea for later).

models/run1.pt is never overwritten or deleted (it's the stage 1 baseline, compared at the end):
every accepted network is saved as its own file (models/selfplay/best_rNNN.pt), so any two can be
played against each other later.

One round: the best network plays itself -> save every position (board, the search's visit
counts as the policy target, the result as the value target) -> train a candidate -> candidate vs
best -> the candidate becomes the best if it wins >= 55%.

- **4a.** Search for self-play: temperature (the first 10 moves are picked in proportion to the
  visit counts, then the most visited) and Dirichlet noise at the root (alpha 0.25, weight 0.25:
  to tune), so the search sometimes tries moves the network ignores. Self-play only: the web AI and
  the arena play without them. Tests: same seed = same game; noise off = today's moves.
  -- done (2026-12-21): MCTS(noise=, alpha=, rng=) and NetMCTSPlayer(temperature_moves=, seed=);
  settings SELFPLAY_NOISE / SELFPLAY_ALPHA / SELFPLAY_TEMP_MOVES in cnn/config.py. alpha is ~10 /
  the number of root children: the root keeps only the 40 most likely moves (MAX_CHILDREN), so 0.25
  (like AlphaZero's 0.3 for chess's ~35 moves), not Go's 0.03 for ~250. player.last now also has
  the whole visit distribution (visit_moves, visit_counts; a forced move = just that move) for 4b.
  6 new tests (off = no random numbers drawn at all; same seed = same game; noise only at the root).
- **4b.** cnn/self_play.py: 8 worker processes (1 torch thread each), each plays games with the
  best network and writes them to data/selfplay/round_NNN/ (moves, visit counts per position,
  result). 75% of games start from Gomocup openings, 25% from only 2-5 stones (see below).
  Measure games/hour first (estimate: ~18 s per game per process -> ~1,500 games/hour with 8).
  -- code done (2026-12-21), round 0 not run yet: python -m cnn.self_play --round 0 [--games 40].
  Decided while building: the opening games take the 36 Gomocup openings in turn; temperature
  counts the 10 moves from the start position (else long openings would get none). A game's start
  and seed depend only on its number, the round and the model, so it plays the same in any process. The main process saves every 50 finished games
  (part_NNNN.npz, written under another name and then renamed); the same command resumes; Ctrl+C
  saves first; round.json refuses a resume with another model (SHA-256) or other settings.
  stats.json: games/hour, Black / White / draws (per start kind), distinct games.
  load_round / position_moves / visit_distribution read the data back (for 4c). 14 tests (tiny
  network): legal games, targets, values, forced moves, seeds, resume, 2 processes = 1 process.
  Timing run (2026-12-21, 40 games, 8 workers): 2.5 min, 972 games/hour (~1,050 once all workers are
  busy) -> a 2,000-game round is ~2 h; 30 saved positions per game -> ~60,000 per round; all 40
  games distinct. Black won 21 of 30 opening games and 10 of 10 empty-board games. The network has
  never seen a one-stone board: White's first reply is spread almost evenly over 40 moves (top move
  7-9% of the visits, a third of them 3+ points away from the center stone).
  -- start positions changed (2026-12-21), the 40 timing games deleted. Every 4th game is an early
  one, in turn: "reply" = center + White on a random one of the 8 neighbours (the network never
  plays the 2nd stone, as on the web, where the book does); "balanced" = 3 or 5 random stones near
  the center, kept if a clean 200-simulation search says |q| <= 0.2. Why balanced ones: with 2
  stones the search has Black at about +0.57, and if one side nearly always wins, the results can't
  teach which moves are better. Checked with run1: 22 of 22 starts different, 1.4 s each (~1 min
  per round with 8 workers); rated again with 800 simulations, 91% are within 0.35, mean +0.08.
  -- round 0 done (2026-12-22): 2,000 games in 2 h 55 min (686/hour), 70,105 positions, 29 copies.
  Black / White / draws: openings 725 / 753 / 22, reply 206 / 43 / 1, balanced 161 / 87 / 2 (Black
  65% +- 6 of the decided ones: could be filtered more tightly, but White wins enough to learn from).
- **4c.** Training on self-play data: soft policy targets (cross-entropy against the visit
  distribution; train.py now takes one move index), 8 symmetries, the last 5 rounds (~10,000
  games) + ~20% Gomocup rows so early rounds don't forget; start from the best network's weights,
  a fixed number of epochs per round.
  -- code done (2026-12-21): python -m cnn.train_selfplay --round 0 (its own script; train.py is
  unchanged). Writes candidate.pt (same format as models/run1.pt) and train_log.jsonl into the
  round's folder; the start network is never changed. Refuses an unfinished round (--partial).
  Value target for 8 positions per game, as in stage 1 (a game's positions share one result);
  exact copies of a game are used once; 5% of the games are held out, the same ones in every later
  round; the epoch with the lowest held-out loss is saved. 4 epochs, learning rate 3e-4 -> 1e-5
  (to tune: look at the held-out loss per epoch). 12 tests.
  Trial on 1,500 games, 1 epoch, 2 threads while round 0 was running: 90 s; held-out gap to the
  search 0.642 -> 0.596, value error 0.726 -> 0.709, Gomocup top1 0.517 -> 0.512.
  -- candidate_r000 trained (2026-12-22), 4 epochs in ~4 min; on 86 held-out games, before -> after:
  gap to the search 0.646 -> 0.574, top1 0.523 -> 0.535, value error 0.754 -> 0.720, right winner
  0.700 -> 0.711; Gomocup top1 0.517 -> 0.509 (little forgotten). No overfitting. Epochs 3 and 4 are
  almost equal, but the learning rate is near its minimum by then, so that doesn't show it has
  learned all it can: if 4d finds no gain, try a higher learning rate or more epochs first.
- **4d.** Evaluation per round: candidate vs best, 200 games (100 openings x both colors, 400
  simulations, no noise): >= 55% -> new best. Also every round: vs run1 and vs MinMax depth 6
  (progress over time), and a small tactics test of known weak spots, starting with "an open three
  on each side, AI to move" (it must make its open four or defend; seen in games 2026-12-14).
  -- done (2026-12-22): python -m cnn.arena --round 0 (8 processes, ~40 min; the same command resumes).
  Openings: the 36 Gomocup ones + 64 balanced starts, made once and kept for every round. An
  accepted network is saved as models/selfplay/best_rNNN.pt, never overwritten; self_play.py,
  train_selfplay.py and arena.py use the newest one from an earlier round (run1 if there is none).
  cnn/threes.py: 200 "race" (both sides have an open three) + 200 "defend" positions (only the
  opponent has one, building my own three is tempting) from Gomocup val + test games.
  cnn/selfplay_report.py collects the numbers of every round in results/selfplay/ (rounds.csv for
  graphs, rounds.json with everything), in git because data/ isn't. arena.py runs it at the end.
  -- round 0 result: candidate_r000 beat run1 117-80-3 = 59.2% +- 5.8% (~65 Elo) -> accepted as
  best_r000. Balanced openings 63.3% +- 7.0%, Gomocup ones 52.1% +- 9.8%. vs MinMax depth 6: 64-8
  (run1: 68-4; that difference can be chance). Open threes, run1 -> candidate: race won at once
  193 -> 195 of 200, no blunders; defend 4 -> 4 blunders of 200. So with 400 simulations simple open
  threes are mostly handled; the games lost on 2026-12-14 probably had something harder (not
  reproduced: their moves weren't saved).
- **4e.** One command runs rounds unattended (overnight) and resumes where it stopped after a crash
  or a reboot; a log line per round (games, losses, win rate vs best / run1 / MinMax, tactics).
  -- done (2026-12-22): python -m cnn.selfplay_loop --rounds 2 (about a night; --status shows what is
  done). Runs self_play, train_selfplay and arena one after another, each in its own process; which
  steps are done is read from the round's files, so the same command resumes anywhere. After a
  refused candidate the best network plays new games; two refused in a row stop the loop. Ctrl+C
  saves the finished games first. Asks Windows not to sleep while it runs (not when the lid is
  closed). data/selfplay/loop.log: one line per step and per round.
  A dead worker process would have made a step wait forever: now it ends with an error when no game
  finishes for 20 min (matches: 60 min), and the loop tries a failed step once more.
  MinMax stays at depth 6; on a crowded board (~70 stones) one of its moves can take 30 s or more.
  Tried: two tiny real rounds, a real Ctrl+C, a killed worker.
  -- rounds 1 and 2 (2026-12-22): both candidates refused, 52.0% +- 6.2% and 53.8% +- 6.4% against
  best_r000, so the loop stopped. Against run1 they scored 60.3% and 64.0% (best_r000: 59.3%), so
  there is some progress, but less per round than the 55% bar asks for. 200 games have a margin of
  ~6%: a network that is really 54% strong is refused more often than not. The games themselves are
  fine (5,050 replayed: no missed wins, no unblocked fours), and there is no overfitting (same gap to
  the search on trained and held-out games).
- **4f.** Why did it slow down? Trials on rounds 0-2, 200 games per match on the arena's openings
  (2026-12-23; all results in results/selfplay/trials.csv).
  - Longer training: 8 epochs instead of 4, learning rate 3e-4: held-out loss 2.244 -> 2.237. A higher
    learning rate (1e-3) was worse. Still to do: this network against best_r000.
  - A deeper network, 8x32: cnn/grow.py adds 4 blocks to best_r000 that change nothing at first, so it
    keeps what it has learned; then 8 epochs. Beats best_r000 (58.8% +- 6.4%), but not clearly the 4x32
    trained just as long (53.3% +- 5.5%), and it needs 1.6x the time per move. With equal time (4x32
    with 640 simulations) it loses: 35.8% +- 5.6%. So on this CPU the size stays 4x32. Not tested: a
    larger network trained from scratch (the added blocks had learned very little after 8 epochs).
  - The network answers differently when the board is turned. Averaging all 8 orientations helps at equal
    simulations (60.5% +- 6.3%), but the same time spent on 1,600 simulations is much better (averaging
    scores 35.3% +- 6.2%). Only varying the orientation: no gain (50.0% +- 6.5%).
  - Lesson: compare networks with equal time, not only with equal simulations.
  - Next trial: a wider network, 4x64 (414,570 weights, 2.2x the time per position), from scratch like
    the 4x32: first Gomocup (python -m cnn.train --filters 64 --out data/checkpoints/run2_4x64, ~13 h),
    then self-play rounds 0-2 (train_selfplay.py, 8 epochs, ~1.5 h). Go on after the first step only if
    it is clearly better than run1 (val policy loss 1.692, top1 51.1%); switch to it only if it beats
    the 4x32 trained for 8 epochs with equal time per move.
    -- trained (2026-12-24); every number in results/network_size/ (its README.md explains
    them). Step 1: val policy loss 1.555, top1 53.2%. After step 2, on held-out self-play games over all 8
    orientations, 4x32 (8 epochs) -> 4x64: gap 0.696 -> 0.620, top1 50.3% -> 53.8%, right winner 71.3% ->
    72.9%; strong engines' moves (Gomocup test) 51.5% -> 54.7%. No overfitting.
    -- match with equal time per move (400 against 750 simulations): the 4x64 beat the 4x32 112-81-7 =
    57.8% +- 6.7% (~54 Elo). So the wider network is worth its time, unlike the deeper 8x32.
    -- new best network (2026-12-24): saved as models/selfplay/best_r002.pt, used from round 3 on. Against
    best_r000 with 400 simulations each: 146-48-6 = 74.5% +- 5.5% (~186 Elo; not equal time).
    From round 3 on: 8 training epochs per round (SELFPLAY_EPOCHS). Watch the held-out value error: in the
    4x64's training it was lowest after epoch 5 (0.589, 0.596 after epoch 8), the first place to overfit.
    -- round 3 (2026-12-24): accepted as best_r003, the first network trained on the 4x64's own games. vs
    best_r002 109-82-9 = 56.8% +- 6.0% (~47 Elo), vs run1 150-49-1 = 75.3% (round 2's candidate: 64.0%), vs
    MinMax depth 6 71-1 (run1: 68-4). Defend blunders 4 of 200, as before. No overfitting: held-out loss
    2.210 -> 2.188, value error 0.571 -> 0.561, both lowest after epoch 8. Games 7.1 h (282/hour with 8
    processes), training 2.3 h, matches 1.6 h.
    The MinMax match stays, although 71-1 leaves little room: MinMax is the only opponent with another
    style (all networks come from the same training), so it would show a new weakness.
    -- round 4 (2026-12-25): accepted as best_r004. vs best_r003 109-84-7 = 56.3% +- 6.1% (~44 Elo), vs run1
    154-45-1 = 77.3%, vs MinMax depth 6 70-2. Defend blunders 5 of 200 (best_r002: 3, best_r003: 4).
    Held-out loss 2.178 -> 2.166 (round 3: 2.210 -> 2.188). It rose to 2.233 in epoch 1 and was only back
    below the start after epoch 6, in round 3 also after epoch 6.
    Learning rate 1e-4 instead of 3e-4 on the same data, stopped after 4 of 8 epochs: held-out loss 2.188,
    2.178, 2.177, 2.176 (3e-4: 2.233, 2.226, 2.201, 2.189, ... 2.166 after epoch 8). It rises less at first,
    but then falls slowly, and the lead shrank from 0.045 to 0.013. Not finished, so not decided; 3e-4 stays.
    -- round 5 (2026-12-25): refused, best_r004 stays. vs best_r004 99-93-8 = 51.5% +- 6.1%, vs run1 152-44-4
    = 77.0% (round 4: 77.3%), vs MinMax depth 6 70-2. Held-out loss 2.148 -> 2.144, the smallest gain so far
    (round 3: 0.022, round 4: 0.012); no overfitting (value error 0.556 -> 0.554).
    Measured per round of held-out games: the gap got better on rounds 3-5 (4x64 games, 0.001 to 0.018), but
    not on rounds 1-2 (4x32 games). So 40% of the training went into games that teach it nothing new.
    The same training with only rounds 3-5 and 4 epochs, stopped after epoch 1: held-out loss 2.127 -> 2.190.
    The rise in epoch 1 is as big without the 4x32 games (+0.063, before: +0.042 to +0.055) and small with
    learning rate 1e-4 (+0.010), so the big first steps cause it, not the old games.
    Round 6: 2,000 games, trained on the last 4 rounds (SELFPLAY_WINDOW 5 -> 4, only 4x64 games). Round 5's
    games are still new to best_r004, so half of the training games are new (round 5: a fifth). If it is
    refused too: 4,000 games per round.
    -- round 6 (2026-12-26): refused, best_r004 stays. vs best_r004 102-94-4 = 52.0% +- 6.1%, vs run1 154-45-1
    = 77.3% (rounds 4 and 5: 77.3%, 77.0%), vs MinMax depth 6 69-3. Held-out loss 2.137 -> 2.122 (0.015).
    322 games/hour in the middle cooling mode.
    Why it's stuck: measured over all orientations, 80 games per round (rounds 3-6), the candidate's gap is
    0.569 on games it trained on and 0.581 on unseen ones (best_r004: 0.597 and 0.600). It is almost as far
    from the search on games it has seen, so more games can't help much. Likely limits: the network's size and
    the random part of the search, which no network can predict. The winner error didn't clearly improve on
    unseen games (-0.006 +- 0.008).
    Speed compared with 4x64: 6x64 1.4x slower, 8x64 1.9x, 4x96 1.8x, 6x96 2.7x (playing and training alike).
    Freezing the network with PyTorch (jit) makes it only 1.15x faster.
    -- end of the training (2026-12-26): best_r004 is the final network. On the website, Hard now plays with
    it (1600 simulations); Medium keeps run1 (400 simulations), Easy keeps MinMax. The backend sends the
    level to the AI service (`level`), which has one network per level; games.ai_model stores "run1" or
    "best_r004". On the laptop a move takes ~0.5 s on Medium and 4-5 s on Hard. The service asks Windows for
    the fast cores (cnn/fast_cores.py): without that, Hard took 7 s.
    -- Hard was too slow on the server: 16 s per move on average, and other players waited at most 8 s for their turn
    (then "busy"; 10 s since then). Two changes (2026-12-26), measured on 65 positions from self-play:
      - stop early: the search ends when the most visited move can't be overtaken any more (MCTS.decided). Always
        the same move, ~30% fewer simulations. Its estimate differs by ~1 point of win rate, so hints and replay
        comments, which compare estimates, still run all simulations. Self-play too: it learns from the visit counts.
      - 800 simulations instead of 1,600: the same move in 91% of the positions (600: 88%, 400: 78%). Not tested
        with a match.
    Together ~1/3 of the time. 86% of the thinking time is the network, so a faster runtime (ONNX, milestone 9)
    would be the next step.
    Laptop: Lenovo's cooling mode (Fn+Q) limits the CPU. Loud mode: 454 games/hour (quiet: 280-300).
    Copies per round: 29, 31, 27, 48, 73, 85 of 2,000. Still few, but rising.
  - Training got 3x slower after 4 epochs: weight decay shrinks unused weights below 1e-38, and the CPU
    is very slow with such numbers. train.py and train_selfplay.py now count them as 0 (same losses).
  - train_selfplay.py measures held-out games in one orientation only, which hid the 4x64's lead (gap
    0.525 against 0.528).
- Later, if needed: playout cap randomization (full search on ~25% of moves) or batched network
  calls for speed; search-found VCF/VCT puzzles as 10-20% of the data; a VCF search before MCTS.

#### Early game (Gomocup openings never show the first moves)

- opening book: Black plays the center first; White answers next to it
- search covers early positions before the network knows them
- self-play games from an empty board teach the network the early game

Files: cnn/mcts_nn.py (4a), cnn/self_play.py (4b), cnn/train_selfplay.py (4c),
cnn/arena.py + cnn/threes.py + cnn/selfplay_report.py (4d), cnn/selfplay_loop.py (4e)

#### Milestones (later)

- **6.** MCTS + CNN beats MinMax (see stage 2: 6a-6e)
- **7.** online: anyone can play the AI on the web (see stage 3: 7a-7g) -- online 2026-12-13
- **8.** self-play: round N network beats round 1; the lost games vs MinMax depth 6 showed the next weak
  spot: long forcing lines (VCF: continuous fours) that even 6,400 simulations miss -> also add a
  small VCF search before MCTS
- **9.** (optional) ONNX + C++ MCTS gives the same moves, faster


## Searching Algorithms

Design idea: `Player` is an abstract base class. Every kind of player (human, MinMax, MCTS)
inherits from it and implements `choose_move` its own way (polymorphism).
`Game` only knows `Player`, never which kind, so new AIs can be added without changing `Game`.

Include dependencies (arrow = "#includes"):
```
board.h  <-  player.h  <-  MinMax.h, MCTS.h
board.h, player.h  <-  game.h
game.h, player.h, MinMax.h, MCTS.h  <-  main.cpp, self_play.cpp
```

public vs. private rule of thumb:
- public = what other classes are allowed to use (the class's "promise")
- private = the class's own data and helper methods; nobody else can touch them,
  so the class can make sure its data is always correct (e.g. grid and history always match)
- all class variables are private; other classes read them through const getter methods
- structs (Move, Node, GameResult) are plain data, everything public

**rules.md**
The full rules are in rules.md. Summary:
- board size: 15x15, black moves first, five or more in a row wins (freestyle, no forbidden moves)
- tie when the board is full
- coordinates 0-14, (0,0) top-left; user inputs letter (column) + number (row), e.g. H7,
  converted to row first Move {row, col} right after input
- X = Black, O = White, . = empty
- no time limit; AI thinking time is recorded
- human can undo

**board.h / board.cpp**
#includes:
none

struct Move { int row; int col; }

enum class Stone { Empty, Black, White }

the Board class (knows only the rules, nothing about players or AI):
public:
- `static constexpr int SIZE = 15` -- public: other classes need the board size, and it can't be changed
- `static constexpr Move UNDO = {-1, -1}` -- special move meaning "undo"; other files write Board::UNDO
- `Board()`: constructor, fill the grid with Empty, current = Black
- `void play(Move m)`: place a stone for whoever's turn it is, then switch turn
- `void undo()`: take back the last move (used by the AI's search) instead of copying a new board everytime.
- `bool is_valid(Move m) const`: on the board and the point is empty
- `bool check_win(Move last) const`: did the side that just played get five in a row?
- `bool is_full() const`: board full -> tie
- `void print() const`: print only the board in the console, with row numbers 0-14 and column letters A-O
- `Stone at(int row, int col) const`: read a point (the AIs need it)
- `Stone current_player() const`
- `const std::vector<Move>& moves() const`: the history, for records

private:
- `std::array<std::array<Stone, SIZE>, SIZE> grid` -- the board grid, grid[row][col]
- `Stone current` -- whose turn it is (Black or White)
- `std::vector<Move> history` -- move history (needed for undo and for game records);
  history.size() is also the move count, so no separate counter
- `int count_direction(Move start, int dr, int dc) const`: helper for check_win,
  counts same-color stones in one direction

**player.h / player.cpp**
#includes:
- board.h

the Player class (abstract, only in player.h, no variables):
public:
- `virtual Move choose_move(const Board& board) = 0`
- `virtual ~Player() = default`

the HumanPlayer class : public Player (no variables)
public:
- `Move choose_move(const Board& board) override`: read a move from the keyboard (e.g. H7), convert it to
  Move {row, col} (H7 -> {7, 7}), keep asking until it is valid;
  if the input is "undo", return UNDO instead
private:
- `void print_instructions() const`: input instructions, including how to undo
- `bool parse(const std::string& input, Move& out) const`: turn "H7" into {7, 7};
  false if the text isn't a move

**MinMax.h / MinMax.cpp**
#includes:
- player.h

the MinimaxPlayer class : public Player
public:
- `explicit MinimaxPlayer(int depth)`: constructor
- `Move choose_move(const Board& board) override`: copy the board once (`Board b = board;`),
  run the search on the copy with play/undo, return the best move
private:
- `int depth` -- search depth
- `int radius = 2` -- candidates are empty points within this distance of a stone
- `static constexpr int WIN_SCORE = 1'000'000`
- `int minimax(Board& board, int depth, int alpha, int beta, bool maximizing)`: alpha-beta pruning
- `int evaluate(const Board& board, Stone me) const`: score a position
- `std::vector<Move> candidate_moves(const Board& board) const`: only empty points near existing stones

LATER (optimization, only after the simple evaluate works and is measured to be slow):
incremental evaluation -- store a score per line, update only the lines a move touches
- why per line, not run-length counts per point: a 棋型 depends on the whole window of ~9 points
  along a line (own stones, empty points, opponent stones). Counts can't tell 活三 _XXX_ from
  眠三 OXXX_, and can't see gaps like 跳三 _X_XX_.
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

**MCTS.h / MCTS.cpp**
#includes:
- player.h

the Node struct (only used inside MCTS, so it can live in MCTS.cpp or MCTS.h; all public):
- `Move move` -- the move that led here
- `Node* parent` -- does NOT own the parent
- `std::vector<std::unique_ptr<Node>> children` -- owns the children, deleted automatically
- `std::vector<Move> untried_moves` -- not expanded yet
- `int visits = 0`
- `double wins = 0.0` -- double because a tie counts 0.5
- `Stone player_just_moved`

the MCTSPlayer class : public Player
public:
- `MCTSPlayer(int simulations, unsigned seed)`: constructor; the seed makes games reproducible
- `Move choose_move(const Board& board) override`: run simulations, return the most visited move
private:
- `int simulations` -- number of simulations per move
- `double c = 1.41` -- UCT exploration constant
- `std::mt19937 rng` -- random number generator for rollouts
- helpers: select (UCT), expand, rollout (random moves to the end), backpropagate
  (exact signatures TBD when we get to MCTS)

**game.h / game.cpp**
#includes:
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
public:
- `Game(Player* black, Player* white, bool verbose)`: constructor
- `GameResult play()`: the game loop
    1. ask the current player for a move
       if it is UNDO -> undo (see above), go back to 1
    2. play it on the board
    3. check win -> stop
    4. check full board -> tie, stop
    5. switch player
- return the result: move list + winner (self_play needs it)
private:
- `Board board`
- `Player* black`, `Player* white` -- any subclass; does not own them (main creates the players)
- `bool verbose` -- print the board each move? off for self_play

**main.cpp**
#includes:
- game.h
- player.h
- MinMax.h
- MCTS.h

main:
read input:
- AI vs. AI
- AI vs. Human
- maybe difficulties (for later)
create the two player objects (pick the subclasses)
print instructions
create a Game and run it

**self_play.cpp**
#includes:
- game.h
- MinMax.h
- MCTS.h

main:
- run many AI vs. AI games with Game
- save each game's moves and winner to data/
- record format: TBD (decide before writing this and test_record)

**test_record.cpp**
main:
- read the records in data/
- check each game is valid: moves on the board, no point played twice,
  game ends at the first five in a row, recorded winner is correct
- print stats: win rate for Black vs. White, average game length, duplicate games
(I also want this to test the quality of the data I have. Like returning stats of certain types of game records, which will be helpful in future training.)

**tests.cpp**
- check_win: horizontal, vertical, both diagonals, lines touching the edge
- MinMax / MCTS: take an immediate win, block an open four

Note: main.cpp, self_play.cpp, test_record.cpp and tests.cpp each have their own main(),
so each is compiled as a separate program.


thoughts:
for ai training, in order to train ai to spot weeknesses, when creating chess data we can make one of the ai play moves that's not the best choice, or even write a function that detects the lose move(if we don't play there, then we would loose instantly(opponent will play there and win))...
playing a random move some of the time = epsilon-greedy, adds variety to the data
make special training data where you can win by playing one correct step or two steps, to train the model to play the winning step. Add weights as well. 

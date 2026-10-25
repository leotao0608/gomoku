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

**rules.md**
TBD, decide before writing check_win:
- board size (15x15?)
- does six or more in a row win, or exactly five?
- who moves first (Black?)
- draw when the board is full

**board.h / board.cpp**
#includes:
none

struct Move { int row; int col; }

the Board class (knows only the rules, nothing about players or AI):
class variables:
- the board grid
- whose turn it is
- move history (needed for undo and for game records)
- move count (to detect a full board -> draw)
methods:
- play(move): place a stone for whoever's turn it is, then switch turn
- undo: take back the last move (used by the AI's search)
- is_valid(move): on the board and the point is empty
- check_win(last_move): did the side that just played get five in a row?
- is_full: board full -> draw
- print: draw only the board in the console

**player.h / player.cpp**
#includes:
- board.h

the Player class (abstract, only in player.h):
- virtual Move choose_move(const Board& board) = 0

the HumanPlayer class : Player
- choose_move: read a move from the keyboard, keep asking until it is valid
- print input instructions

**MinMax.h / MinMax.cpp**
#includes:
- player.h

the MinimaxPlayer class : Player
class variables:
- search depth
methods:
- choose_move: run the search and return the best move
- minimax with alpha-beta pruning
- evaluate(board): score a position
- candidate moves: only empty points near existing stones

**MCTS.h / MCTS.cpp**
#includes:
- player.h

the Node struct: move, parent, children, visit count, win count

the MCTSPlayer class : Player
class variables:
- number of simulations (or time limit) per move
methods:
- choose_move: run simulations, return the most visited move
- select (UCT), expand, rollout (random moves to the end), backpropagate

**game.h / game.cpp**
#includes:
- board.h
- player.h
(not MCTS.h / MinMax.h: Game doesn't care which kind of player it runs)

the Game class:
class variables:
- board object
- player1, player2 -- Player pointers (any subclass)
methods:
- play: the game loop
    1. ask the current player for a move
    2. play it on the board
    3. check win -> stop
    4. check full board -> draw, stop
    5. switch player
- return the result: move list + winner (self_play needs it)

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

**tests.cpp**
- check_win: horizontal, vertical, both diagonals, lines touching the edge
- MinMax / MCTS: take an immediate win, block an open four

Note: main.cpp, self_play.cpp, test_record.cpp and tests.cpp each have their own main(),
so each is compiled as a separate program.


thoughts:
for ai training, in order to train ai to spot weeknesses, when creating chess data we can make one of the ai play moves that's not the best choice, or even write a function that detects the lose move(if we don't play there, then we would loose instantly(opponent will play there and win))...
- playing a random move some of the time = epsilon-greedy, adds variety to the data
- "must block / can win now" = threat detection; MinMax and MCTS can check it first

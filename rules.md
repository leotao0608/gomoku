# Rules

## Game
- Board: 15x15.
- Black moves first, then players alternate.
- Five or more stones in a row (horizontal, vertical or diagonal) wins.
- Freestyle: no forbidden moves for Black (no double-three, double-four or overline restrictions).
- No opening rule: Black's first stone can go anywhere.
- No passing: a player must place a stone every turn.
- Only the player who just moved can win, so both players can never win at once.
- If the board is full and nobody has five in a row, the game is a tie.

## Coordinates
- Indices are 0-14. (0, 0) is the top-left corner.
- Rows are numbers 0-14, top to bottom.
- Columns are letters A-O (A = column 0, O = column 14), left to right.
- The user types moves column first: letter + number, e.g. `H7` = column H (7), row 7.
- After input, the move is converted to row first: Move {row, col}, e.g. `H7` -> {7, 7}, `C10` -> {10, 2}.
- Internally everything is row first: Move {row, col} and grid[row][col].

## Display
- `X` = Black, `O` = White, `.` = empty.

## Invalid moves
- Human: the move is rejected and the player is asked again.
- AI: an invalid move is a bug. The program stops with an error message so the bug can be found and fixed.

## Time
- No time limit for the AI or the human.
- The AI's thinking time is measured for every move and saved in the game record.

## Undo
- A human player can undo from the console.
- Undo always takes back two moves (the opponent's reply and the player's own last move), so it is the same player's turn again.
- If fewer than two moves have been played, undo does nothing.
- Undone moves are removed from the game record.

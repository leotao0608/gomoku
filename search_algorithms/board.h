#pragma once // prevents the same header being included twice inside the same .cpp file
#include <array>
#include <vector>

struct Move {
    int row;
    int col;
    bool operator==(const Move& other) const {
        return row == other.row && col == other.col;
    }
    bool operator!=(const Move& other) const {
        return !(*this == other);
    }
    bool operator<(const Move& other) const {
        if (row != other.row) return row < other.row;
        return col < other.col;
    }
};
enum class Stone {
    Empty,
    Black,
    White
};
class Board{
public:
    static constexpr int SIZE = 15;
    static constexpr Move UNDO = {-1, -1};

    /*
    Create an empty board with Black to move.
    */
    Board();

    /*
    Place a stone for the current player at m, add m to the history,
    then switch the turn to the other player.
    Precondition: is_valid(m)
    */
    void play(Move m);

    /*
    Take back the last move: clear its point, remove it from the history,
    and switch the turn back. Does nothing if no move has been played.
    */
    void undo();

    /*
    Return whether m is inside the board and its point is empty.
    */
    bool is_valid(Move m) const;

    /*
    Return whether the stone at last is part of five or more in a row
    (horizontal, vertical or diagonal).
    Precondition: last is the most recent move played.
    */
    bool check_win(Move last) const;

    /*
    Return whether color would get five or more in a row by playing m
    (horizontal, vertical or diagonal). The board is not changed.
    Used to find winning moves and moves that must be blocked.
    Precondition: is_valid(m)
    */
    bool would_win(Move m, Stone color) const;

    /*
    Return whether every point on the board has a stone (the game is a tie
    if nobody has won).
    */
    bool is_full() const;

    /*
    Print the board to the console: row numbers 0-14, column letters A-O,
    X = Black, O = White, . = empty.
    */
    void print() const;

    /*
    Return the stone at (row, col).
    Precondition: 0 <= row < SIZE and 0 <= col < SIZE
    */
    Stone at(int row, int col) const;

    /*
    Return the player whose turn it is (Stone::Black or Stone::White).
    */
    Stone current_player() const;

    /*
    Return the moves played so far, in order (read-only).
    */
    const std::vector<Move>& moves() const;

private:
    std::vector<Move> history;
    std::array<std::array<Stone, SIZE>, SIZE> grid;
    Stone current;

    /*
    Starting at start and stepping by (dr, dc) each time, count how many
    stones in a row have the same colour as the stone at start.
    The stone at start itself is counted.
    e.g. dr = 0, dc = 1 counts to the right.
    */
    int count_direction(Move start, int dr, int dc) const;

    /*
    Check if the paramiter cell is on the board: (0<= r, c < SIZE)
    */
    bool in_bounds(int row, int col) const;
};

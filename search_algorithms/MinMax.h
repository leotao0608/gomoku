#pragma once
#include "player.h"
#include <array>
#include <cstddef>
#include <vector>

// Shapes evaluate looks for, strongest first (the patterns are in MinMax.cpp).
// A plain enum (not enum class) so a Shape can be used directly as an array index.
enum Shape : std::size_t { FIVE, OPEN_FOUR, FOUR, OPEN_THREE, THREE, OPEN_TWO, TWO, NUM_SHAPES };

// How many shapes of each kind: counts[OPEN_THREE] = number of open threes.
using ShapeCounts = std::array<int, NUM_SHAPES>;

// Shapes of color on the whole board, found by matching the patterns on every line:
// slow but simple. evaluate uses it, and the tests use it to check the Evaluator's lookup table.
ShapeCounts count_shapes(const Board& board, Stone color);

/*
Keeps the shape counts of every line on the board, so the search doesn't rescan all lines
for every position. A move only changes the 4 lines through it (its row, column and two
diagonals), so after board.play(m) only those 4 lines are rescanned. Their old counts are
saved, so undo just puts them back without scanning anything.
Lines are rescanned with a lookup table (see PIECE_SHAPES in MinMax.cpp), not by matching patterns.
*/
class Evaluator{
public:
    // Scan the whole board. Call once before the search starts.
    void reset(const Board& board);
    // Call right after board.play(m): rescans the 4 lines through m.
    void play(const Board& board, Move m);
    // Call right after board.undo(): restores the counts from before the matching play.
    void undo();
    // Shape counts of one colour on the whole board (all lines added up).
    const ShapeCounts& totals(Stone color) const;
    // 15 rows + 15 columns + 29 diagonals + 29 anti-diagonals
    static constexpr int NUM_LINES = 88;
private:
    // line_counts[line][0] = Black's shapes on that line, [1] = White's
    std::array<std::array<ShapeCounts, 2>, NUM_LINES> line_counts{};
    std::array<ShapeCounts, 2> total{}; // the sum of line_counts over all lines
    // The counts a line had before a play changed it. Each play adds 4, each undo removes 4.
    struct SavedLine{
        int line;
        std::array<ShapeCounts, 2> counts;
    };
    std::vector<SavedLine> saved;
    void rescan_line(const Board& board, int line);
};

/*
For every point: how many stones are within radius of it (in a square around it).
A point is a candidate move when it is empty and this count is > 0. Kept up to date during
the search, so candidate_moves doesn't have to look around every point each time.
*/
class NearCounts{
public:
    // Count from scratch for every stone on board. Call once before the search starts.
    void reset(const Board& board, int radius);
    // Call after a stone is placed at m / removed from m.
    void play(Move m);
    void undo(Move m);
    int at(int row, int col) const;
private:
    int radius = 2;
    std::array<std::array<int, Board::SIZE>, Board::SIZE> near{};
    void add_around(Move m, int delta); // add delta to every point within radius of m
};

class MinmaxPlayer: public Player{
public:
    explicit MinmaxPlayer(int depth, int radius = 2){
        this->depth = depth;
        this->radius = radius;
    }
    Move choose_move(const Board& board) override;

    // evaluate's score for a position that is certainly won (e.g. side to move has a four).
    // Smaller than WIN_SCORE, so a real five found by the search always ranks higher.
    static constexpr int SURE_WIN = 1000000;
    // Score a position by scanning the whole board (slow, but needs no setup).
    // Public so tests (and main, for debugging) can call it; it doesn't change anything.
    // The search itself uses the Evaluator instead, which gives the same scores faster.
    int evaluate(const Board& board, Stone me) const;
private:
    int depth;   // how many moves ahead to search (1 move by one player = 1)
    int radius;
    Stone my_color = Stone::Black; // the colour this player searches for; set at the start of choose_move
    Evaluator evaluator; // shape counts of the board being searched, kept up to date in play/undo
    NearCounts near_counts; // which points are near a stone, kept up to date in play/undo
    static constexpr int WIN_SCORE = 10000000;
    static constexpr int INF = 2 * WIN_SCORE; // bigger than any score; starting value for alpha/beta
    int minmax(Board& board, int depth_left, int alpha, int beta, bool maximizing);
    std::vector<Move> candidate_moves(const Board& board) const;
};

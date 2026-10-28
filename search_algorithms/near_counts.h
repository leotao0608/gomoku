#pragma once
#include "board.h"
#include <array>
#include <cstddef>

/*
For every point: how many stones are within radius of it (in a square around it).
A point is a candidate move when it is empty and this count is > 0. Kept up to date during
the search, so candidate moves don't have to be found by looking around every point each time.
Shared by MinmaxPlayer and MCTSPlayer.
Header-only (the methods are short and written here), so no extra .cpp has to be compiled.
*/
class NearCounts{
public:
    // Count from scratch for every stone on board. Call once before the search starts.
    void reset(const Board& board, int new_radius){
        radius = new_radius;
        near = {};
        for(Move m : board.moves()){ // every stone on the board was placed by one of these moves
            add_around(m, 1);
        }
    }
    // Call after a stone is placed at m / removed from m.
    void play(Move m){
        add_around(m, 1);
    }
    void undo(Move m){
        add_around(m, -1);
    }
    int at(int row, int col) const{
        return near[static_cast<std::size_t>(row)][static_cast<std::size_t>(col)];
    }
private:
    int radius = 2;
    std::array<std::array<int, Board::SIZE>, Board::SIZE> near{};
    // add delta to every point within radius of m
    void add_around(Move m, int delta){
        for(int r = m.row - radius; r <= m.row + radius; r++){
            for(int c = m.col - radius; c <= m.col + radius; c++){
                if(r >= 0 && r < Board::SIZE && c >= 0 && c < Board::SIZE){
                    near[static_cast<std::size_t>(r)][static_cast<std::size_t>(c)] += delta;
                }
            }
        }
    }
};

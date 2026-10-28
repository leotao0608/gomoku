#include "board.h"
#include <iostream>
#include <cassert>
Board::Board(){
    /*
    Set initial player to be black.
    Set grid to be all empty.
    */
    current = Stone::Black;
    for(auto& row : grid){
        for(auto& column : row){
            column = Stone::Empty;
        }
    }
}
void Board::play(Move m){
    assert(is_valid(m) && "Error in board.play(), invalid move."); // Check if the move is valid
    grid[m.row][m.col] = current; // Place the move on the grid
    history.push_back(m); // Add move to history
    current = current == Stone::White ? Stone::Black : Stone::White; // switch player

}
void Board::undo(){
    if(history.empty()) return; // Report error?
    Move last_move = history.back(); // Take last move from history
    history.pop_back(); // Remove last move from history
    grid[last_move.row][last_move.col] = Stone::Empty; // Clear last move from grid
    current = current == Stone::White ? Stone::Black : Stone::White; // Switch back turns
}
bool Board::is_valid(Move m) const{
    if(!in_bounds(m.row, m.col)) // Check if the move is inside the board
        return false; //report error?
    if(grid[m.row][m.col] != Stone::Empty) // Check if the cell is empty
        return false; // report error?
    return true;
}
bool Board::check_win(Move last) const{
    const int dir[4][2] = {{1, 0}, {1, 1}, {0, 1}, {-1, 1}};
    
    for(auto i : dir){
        if(count_direction(last, i[0], i[1]) 
            + count_direction(last, -i[0], -i[1]) - 1 >= 5){ //count both directions, subtract the starting point, which is counted twice.
                return true;
        }
    }
    return false;
}
bool Board::would_win(Move m, Stone color) const{
    assert(is_valid(m) && "Error in board.would_win(), m must be an empty point on the board.");
    const int dir[4][2] = {{1, 0}, {1, 1}, {0, 1}, {-1, 1}};

    for(auto d : dir){
        int count = 1; // the stone color would place at m
        // walk both ways from m, counting color's stones (m itself is empty, so start next to it)
        for(int sign = -1; sign <= 1; sign += 2){
            int r = m.row + sign * d[0];
            int c = m.col + sign * d[1];
            while(in_bounds(r, c) && grid[r][c] == color){
                count++;
                r += sign * d[0];
                c += sign * d[1];
            }
        }
        if(count >= 5) return true;
    }
    return false;
}
bool Board::is_full() const{
    return history.size() == SIZE * SIZE;
}
void Board::print() const{
    // column letters
    std::cout << "   ";
    for(int c = 0; c < SIZE; c++){
        std::cout << static_cast<char>('A' + c) << ' ';
    }
    std::cout << '\n';

    for(int r = 0; r < SIZE; r++){
        // row number, right-aligned to 2 characters so the columns line up
        if(r < 10) std::cout << ' ';
        std::cout << r << ' ';
        for(int c = 0; c < SIZE; c++){
            char symbol = '.';
            if(grid[r][c] == Stone::Black) symbol = 'X';
            else if(grid[r][c] == Stone::White) symbol = 'O';
            std::cout << symbol << ' ';
        }
        std::cout << '\n';
    }
}
Stone Board::at(int row, int col) const{
    return grid[row][col];
}
Stone Board::current_player() const{
    return current;
}
const std::vector<Move>& Board::moves() const{
    return history;
}
int Board::count_direction(Move start, int dr, int dc) const{
    int r = start.row;
    int c = start.col;
    Stone color = at(r, c);
    int count = 0;
    while(in_bounds(r, c) && grid[r][c] == color){
        count ++;
        r += dr;
        c += dc;
    }
    return count;
}
bool Board::in_bounds(int row, int col) const{
    return row < SIZE && col < SIZE && row >= 0 && col >= 0;
}
#include "player.h"
#include <string>
#include <iostream>
#include <cctype>
#include <cstdlib>
Move HumanPlayer::choose_move(const Board& board){
    // show the instructions on this player's first turn (Black: 0 moves played, White: 1)
    if(board.moves().size() < 2){
        print_instructions();
    }
    const char* name = board.current_player() == Stone::Black ? "Black (X)" : "White (O)";
    while(true){
        std::cout << name << ", your move: ";
        std::string input;
        if(!(std::cin >> input)){ // input ended (e.g. Ctrl+Z), nothing more can be read
            std::cout << "\nInput ended, quitting." << std::endl;
            std::exit(0);
        }
        Move m;
        if(parse(input, m)){
            if(board.is_valid(m) || m == Board::UNDO){
                return m;
            }else{
                std::cout << "That point is already taken." << std::endl;
            }
        }else{
            std::cout << "Invalid input. Type a column letter and a row number, e.g. H7." << std::endl;
        }
    }
}
void HumanPlayer::print_instructions() const{
    std::cout << "How to play:\n"
              << "  Enter a move as column letter + row number, e.g. H7 or C10.\n"
              << "  Columns: A-O (left to right). Rows: 0-14 (top to bottom).\n"
              << "  Type 'undo' to take back your last move.\n"
              << "  Get five or more in a row (across, down or diagonal) to win.\n"
              << std::endl;
}
bool HumanPlayer::parse(const std::string& input, Move& out) const{
    if(input == "undo"){
        out = Board::UNDO;
        return true;
    }
    if(input.length() < 2 || input.length() > 3) return false; // invalid input
    // toupper turns 'h' into 'H' (and leaves 'H' alone), so lowercase letters work too
    int col = std::toupper(static_cast<unsigned char>(input[0])) - 'A';
    if(col < 0 || col > Board::SIZE - 1) return false;
    if(input.length() == 3){
        int n1 = int(input[1]) - '0';
        int n2 = int(input[2]) - '0';
        if(n1 != 1 || n2 < 0 || n2 > 4) return false;
        int row = 10 + n2;
        out.col = col;
        out.row = row;
        return true;
    }else{
        int row = int(input[1]) - '0';
        if(row < 0 || row > 9) return false;
        out.col = col;
        out.row = row;
        return true;
    }
}
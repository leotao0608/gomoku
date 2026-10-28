#include "game.h"
#include <chrono>
#include <iostream>
Game::Game(Player* black, Player* white, bool verbose){
    this->black = black;
    this->white = white;
    this->verbose = verbose;
}
GameResult Game::play(){
    GameResult result;
    while(true){
        Stone mover = board.current_player();
        Player* current_player = (mover == Stone::Black) ? black : white;
        if(verbose){
            board.print();
        }
        auto start = std::chrono::steady_clock::now();
        Move move = current_player->choose_move(board);
        auto end = std::chrono::steady_clock::now();
        double ms = std::chrono::duration<double, std::milli>(end - start).count();
        if(move == Board::UNDO){
            if(result.moves.size() < 2){
                std::cout << "Not enough moves played\n";
                continue;
            }
            for(int i=0;i<2;i++){
                board.undo();
                result.think_ms.pop_back();
                result.moves.pop_back();
            }
            continue;
        }
        board.play(move);
        result.think_ms.push_back(ms);
        result.moves.push_back(move);
        if(verbose){
            // e.g. "White (O) played H8 (812 ms)", so a human can see the AI's move
            std::cout << (mover == Stone::Black ? "Black (X)" : "White (O)") << " played "
                      << static_cast<char>('A' + move.col) << move.row
                      << " (" << static_cast<int>(ms) << " ms)\n";
        }
        if(board.check_win(move)){
            result.winner = mover;
            break;
        }
        if(board.is_full()){
            result.winner = Stone::Empty;
            break;
        }
    }
    if(verbose){
        board.print();
        if(result.winner == Stone::Black){
            std::cout<<"Black wins\n";
        }else if(result.winner == Stone::White){
            std::cout<<"White wins\n";
        }else{
            std::cout<<"It's a tie\n";
        }
    }
    return result;
}
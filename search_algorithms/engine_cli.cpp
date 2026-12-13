#include "board.h"
#include "MinMax.h"
#include "MCTS.h"
#include <iostream>
#include <memory>
#include <sstream>
#include <string>

/*
A tiny text interface to the C++ players, so other programs (cnn/evaluate.py) can play against them.
Reads one request per line from stdin and answers one line on stdout, until stdin closes:

    request:  minimax <depth> <n> r1 c1 r2 c2 ... rn cn
              mcts <simulations> <seed> <n> r1 c1 ... rn cn
              (the n moves played so far, 0-based row and column, Black first)
    answer:   <row> <col>          the move the player chooses
              error <message>      bad request (wrong format, illegal move, full board)

Build (from search_algorithms/; -static so it runs without the MSYS2 DLLs on PATH):
    g++ -std=c++17 -O2 -static engine_cli.cpp board.cpp MinMax.cpp MCTS.cpp -o build/engine_cli.exe
*/

int main(){
    std::string line;
    while(std::getline(std::cin, line)){
        std::istringstream in(line);
        std::string kind;
        in >> kind;
        std::unique_ptr<Player> player;
        if(kind == "minimax"){
            int depth;
            if(!(in >> depth) || depth < 1){
                std::cout << "error bad depth" << std::endl;
                continue;
            }
            player = std::make_unique<MinmaxPlayer>(depth);
        }else if(kind == "mcts"){
            int simulations;
            unsigned seed;
            if(!(in >> simulations >> seed) || simulations < 1){
                std::cout << "error bad simulations/seed" << std::endl;
                continue;
            }
            player = std::make_unique<MCTSPlayer>(simulations, seed);
        }else{
            std::cout << "error unknown player '" << kind << "'" << std::endl;
            continue;
        }

        int n;
        Board board;
        bool ok = static_cast<bool>(in >> n) && n >= 0;
        for(int i = 0; ok && i < n; i++){
            Move m;
            ok = static_cast<bool>(in >> m.row >> m.col) && board.is_valid(m);
            if(ok) board.play(m);
        }
        if(!ok){
            std::cout << "error bad move list" << std::endl;
            continue;
        }
        if(board.is_full()){
            std::cout << "error board is full" << std::endl;
            continue;
        }
        Move m = player->choose_move(board);
        std::cout << m.row << " " << m.col << std::endl; // endl flushes, so the caller gets it now
    }
    return 0;
}

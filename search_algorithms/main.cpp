#include "game.h"
#include "player.h"
#include "MinMax.h"
#include "MCTS.h"
#include <iostream>
#include <limits>

/*
Print prompt and read a whole number between min and max, asking again until one is typed.
Return -1 if input ended (e.g. Ctrl+Z).
*/
int read_int(const char* prompt, int min, int max){
    while(true){
        std::cout << prompt;
        int value;
        if(std::cin >> value){
            if(value >= min && value <= max) return value;
            continue; // a number, but out of range: ask again
        }
        if(std::cin.eof()) return -1; // input ended: nothing more can be read
        std::cin.clear(); // leave the fail state
        std::cin.ignore(std::numeric_limits<std::streamsize>::max(), '\n'); // discard the bad line
    }
}

int main(){
    while(true){
        int mode = read_int("Choose mode: \n1 - AI vs. AI\n2 - AI vs. Human\n3 - Human vs. Human\n0 - Quit\nChoice: ", 0, 3);
        if(mode <= 0) break; // 0 = quit, -1 = input ended
        if(mode == 1){
            // Skip for now
        }else if(mode == 2){
            int color = read_int("Play as 1 - Black (X, moves first) or 2 - White (O): ", 1, 2);
            if(color < 0) break;
            int depth = read_int("AI search depth 1-4 (6 recommended, with thinking time ~3s): ", 1, 10);
            if(depth < 0) break;
            HumanPlayer human;
            MinmaxPlayer ai(depth);
            // Game takes Player*, so both a HumanPlayer* and a MinmaxPlayer* fit.
            Player* black = &ai;
            Player* white = &human;
            if(color == 1){
                black = &human;
                white = &ai;
            }
            Game game(black, white, true);
            game.play();
        }else{
            HumanPlayer player1;
            HumanPlayer player2;
            Game game(&player1, &player2, true);
            game.play();
        }
    }
    return 0;
}
/*
cd C:/Users/Lisaq/Documents/GitHub/gomoku/search_algorithms
g++ -std=c++17 -O2 -Wall main.cpp board.cpp player.cpp game.cpp MinMax.cpp -o play
./play
*/
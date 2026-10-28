#include "game.h"
#include "player.h"
#include "MinMax.h"
#include "MCTS.h"
#include <iostream>
#include <limits>
#include <memory>
#include <random>
#include <string>

/*
Print prompt and read a whole number between min and max, asking again until one is typed.
Return -1 if input ended (e.g. Ctrl+Z).
*/
int read_int(const std::string& prompt, int min, int max){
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

/*
Ask which AI to use (MinMax or MCTS) and how strong, then create it.
who: shown in the questions, e.g. "Black (X) AI".
Return nullptr if input ended.
The return type is unique_ptr<Player>, so one function can return either kind of AI,
and main owns it: it is deleted automatically when main is done with it.
*/
std::unique_ptr<Player> make_ai(const std::string& who){
    int kind = read_int(who + ": 1 - MinMax or 2 - MCTS: ", 1, 2);
    if(kind < 0) return nullptr;
    if(kind == 1){
        int depth = read_int("MinMax search depth 1-10 (6 recommended, with thinking time ~3s): ", 1, 10);
        if(depth < 0) return nullptr;
        return std::make_unique<MinmaxPlayer>(depth);
    }
    int simulations = read_int("MCTS simulations per move 1-100000 (1000 = ~0.5s, 5000 = ~4s per move): ", 1, 100000);
    if(simulations < 0) return nullptr;
    unsigned seed = std::random_device{}(); // a different seed (so a different game) every time
    std::cout << "MCTS seed: " << seed << " (the same seed replays the same AI choices)\n";
    return std::make_unique<MCTSPlayer>(simulations, seed);
}

int main(){
    while(true){
        int mode = read_int("Choose mode: \n1 - AI vs. AI\n2 - AI vs. Human\n3 - Human vs. Human\n0 - Quit\nChoice: ", 0, 3);
        if(mode <= 0) break; // 0 = quit, -1 = input ended
        if(mode == 1){
            std::unique_ptr<Player> black = make_ai("Black (X) AI");
            if(!black) break;
            std::unique_ptr<Player> white = make_ai("White (O) AI");
            if(!white) break;
            // .get() gives the plain pointer; Game only borrows the players, main still owns them
            Game game(black.get(), white.get(), true);
            game.play();
        }else if(mode == 2){
            int color = read_int("Play as 1 - Black (X, moves first) or 2 - White (O): ", 1, 2);
            if(color < 0) break;
            std::unique_ptr<Player> ai = make_ai("AI");
            if(!ai) break;
            HumanPlayer human;
            // Game takes Player*, so a HumanPlayer*, a MinmaxPlayer* and an MCTSPlayer* all fit.
            Player* black = ai.get();
            Player* white = &human;
            if(color == 1){
                black = &human;
                white = ai.get();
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
g++ -std=c++17 -O2 -Wall main.cpp board.cpp player.cpp game.cpp MinMax.cpp MCTS.cpp -o play
./play
*/
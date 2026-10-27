#include "game.h"
#include "player.h"
#include "MinMax.h"
#include "MCTS.h"
#include <iostream>
#include <limits>

int main(){
    while(true){
        std::cout << "Choose mode: \n1 - AI vs. AI\n2 - AI vs. Human\n3 - Human vs. Human\n0 - Quit\n";
        std::cout << "Choice: ";
        int mode = -1;
        if(!(std::cin >> mode)){
            if(std::cin.eof()) break; // input ended (e.g. Ctrl+Z): quit
            std::cin.clear(); // leave the fail state
            std::cin.ignore(std::numeric_limits<std::streamsize>::max(), '\n'); // discard the bad line
            continue;
        }
        if(mode == 0) break;
        if(mode > 3){
            continue;
        }
        if(mode == 1){
            // Skip for now
        }else if(mode == 2){
            //skip for now
        }else{
            HumanPlayer player1;
            HumanPlayer player2;
            Game game(&player1, &player2, true);
            game.play();
        }
    }
    return 0;
}
#pragma once
#include "board.h"
#include "player.h"
#include <vector>

struct GameResult{
    std::vector<Move> moves;
    std::vector<double> think_ms;
    Stone winner = Stone::Empty; // Empty - tie. Initially empty
};
class Game{
public:
    Game(Player* black, Player* white, bool verbose);
    GameResult play();
private:
    Board board;
    Player* black;
    Player* white;
    bool verbose;
};
#pragma once
#include "board.h"
#include<string>
class Player{
public:
    /*
    virtual: when called through a Player*, run the real object's version 
    (e.g. HumanPlayer's).
    = 0: no code in Player; every subclass must implement it. This makes Player 
    abstract.
    */
    virtual Move choose_move(const Board& board) = 0;
    /*
    ~ Player() is the destructor, the code that runs when the object is destructed

    */
    virtual ~Player() = default;
};

class HumanPlayer: public Player{
public:
    Move choose_move(const Board& board) override;
private:
    void print_instructions() const;
    bool parse(const std::string& input, Move& out) const;
};

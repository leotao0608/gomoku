#pragma once
#include "player.h"
#include "near_counts.h"
#include <vector>
#include <memory>
#include <random>

// A result the search has PROVEN (not just estimated from rollouts), for a node's player_just_moved.
// Win: player_just_moved wins whatever the opponent does. Loss: player_just_moved loses whatever it does next.
enum class Proof { Unknown, Win, Loss };

/*
One position in the search tree. The root is the position choose_move was called on;
every other node is the position after its parent's position plus `move`.
*/
struct Node{
    Move move = Board::UNDO;                       // the move that led here ({-1, -1} for the root)
    Node* parent = nullptr;                        // does NOT own the parent; nullptr for the root
    std::vector<std::unique_ptr<Node>> children;   // owns the children: deleted with this node
    std::vector<Move> untried_moves;               // candidate moves that have no child yet
    int visits = 0;
    double wins = 0.0;                             // wins for player_just_moved (tie = 0.5)
    Stone player_just_moved = Stone::Empty;        // who played `move`
    bool terminal = false;                         // the game is over here (a five or a full board)
    Stone winner = Stone::Empty;                   // only if terminal: who won (Empty = tie)
    Proof proof = Proof::Unknown;                  // proven result for player_just_moved (MCTS-Solver)
};

/*
Monte Carlo Tree Search. Each simulation walks down the tree by UCT (select), adds one new node
(expand), plays the game to the end with simple rules (rollout), and records the result on the
path back to the root (backpropagate). The move played is the root's most visited child.

MCTS-Solver: besides the win rates, nodes whose result is certain are marked as proven
(a five is a proven Win), and proofs are passed up the tree:
    - a child is a proven Win  -> its parent is a proven Loss (the player to move there just plays it)
    - ALL children are proven Losses (and none are untried) -> the parent is a proven Win
Selection never goes into a proven Loss again, and choose_move plays a proven Win right away.
*/
class MCTSPlayer: public Player{
public:
    // num_simulations: how many simulations per move (more = stronger and slower).
    // seed: starts the random number generator; the same seed gives the same games.
    MCTSPlayer(int num_simulations, unsigned seed);
    Move choose_move(const Board& board) override;
private:
    int simulations;
    double c = 1.41;                    // UCT exploration constant (sqrt(2) in theory, tune later)
    std::mt19937 rng;
    static constexpr int RADIUS = 2;    // candidate moves: empty points within 2 of a stone
    NearCounts near_counts;             // kept up to date with the board of the current simulation

    // walk down by UCT (skipping proven Losses), playing moves on b; return the node to expand
    Node* select(Node* root, Board& b);
    // add one child for one of node's untried moves, play it on b; return the new child
    // (or node itself if it is terminal or proven)
    Node* expand(Node* node, Board& b);
    // play to the end of the game; return the winner (Stone::Empty = tie)
    Stone rollout(Board& b);
    // add the result to every node from node up to the root
    void backpropagate(Node* node, Stone winner);
    // pass node's proof up the tree as far as it decides its ancestors (see the class comment)
    void update_proofs(Node* node);
    // UCT score of child, whose parent has parent_visits visits. Precondition: child.visits > 0
    double uct(const Node& child, int parent_visits) const;

    // b.play(m) and keep near_counts up to date
    void play_move(Board& b, Move m);
    // empty points within RADIUS of a stone, row by row; empty board -> center
    std::vector<Move> candidate_moves(const Board& b) const;
    // a new node's untried_moves: all candidate moves in a random order, except that moves
    // making five come last, so expand (which takes from the back) tries them first
    std::vector<Move> expansion_order(const Board& b);
    // one rollout move: win if possible, else block the opponent's win, else a random candidate
    Move rollout_move(const Board& b);
};

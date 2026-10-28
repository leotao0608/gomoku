#include "MCTS.h"
#include <algorithm>
#include <cassert>
#include <cmath>
#include <cstddef>
#include <utility>

// Only visible inside MCTS.cpp.
namespace {

Stone opposite(Stone color){
    return color == Stone::Black ? Stone::White : Stone::Black;
}

} // namespace

// Member initializer list: simulations and rng get their values as they are created.
MCTSPlayer::MCTSPlayer(int num_simulations, unsigned seed)
    : simulations(num_simulations), rng(seed){}

/*
Run up to `simulations` simulations from board and return the move to play:
a proven Win if there is one, else the most visited move that isn't a proven Loss.
Each simulation plays on its own copy of the board, so the real game board is never changed.
The tree is built fresh for every move and deleted when choose_move returns
(the unique_ptrs in children delete it, starting from root).
*/
Move MCTSPlayer::choose_move(const Board& board){
    assert(simulations > 0 && "MCTSPlayer needs at least one simulation");
    near_counts.reset(board, RADIUS);
    const NearCounts start_counts = near_counts; // copied back at the start of every simulation

    auto root = std::make_unique<Node>();
    root->player_just_moved = opposite(board.current_player());
    root->untried_moves = expansion_order(board);
    assert(!root->untried_moves.empty() && "choose_move called on a full board");

    for(int i = 0; i < simulations; i++){
        if(root->proof != Proof::Unknown){
            break; // the result is already certain: more simulations can't change the move
        }
        Board b = board;
        near_counts = start_counts;
        Node* node = select(root.get(), b);                     // 1. selection
        node = expand(node, b);                                 // 2. expansion
        Stone winner;                                           // 3. rollout, unless the result is known
        if(node->proof == Proof::Win){
            winner = node->player_just_moved;
        }else if(node->proof == Proof::Loss){
            winner = opposite(node->player_just_moved);
        }else if(node->terminal){
            winner = node->winner;                              // a full board: tie
        }else{
            winner = rollout(b);
        }
        backpropagate(node, winner);                            // 4. backpropagation
        update_proofs(node);                                    //    and pass on any new proof
    }

    // A proven Win can't be beaten: play it.
    for(const auto& child : root->children){
        if(child->proof == Proof::Win){
            return child->move;
        }
    }
    // Otherwise the most visits, not the best win rate: a child with 3/3 wins is 100% but barely
    // tested. Proven Losses are skipped. On equal visits the first child found stays.
    Node* best = nullptr;
    for(const auto& child : root->children){
        if(child->proof != Proof::Loss && (best == nullptr || child->visits > best->visits)){
            best = child.get();
        }
    }
    if(best == nullptr){
        // every move is a proven Loss: the opponent wins whatever we do. Play the most visited one.
        best = root->children[0].get();
        for(const auto& child : root->children){
            if(child->visits > best->visits){
                best = child.get();
            }
        }
    }
    return best->move;
}

/*
Start at root and go down while the node is fully expanded (every candidate move has a child),
each time to the child with the highest UCT score, playing its move on b.
Proven Losses are never chosen: the player to move would never play them.
Stop at a node that still has untried moves, at a terminal node (no moves at all),
or at a proven node (its result is already known).
*/
Node* MCTSPlayer::select(Node* root, Board& b){
    Node* node = root;
    while(node->proof == Proof::Unknown && node->untried_moves.empty() && !node->children.empty()){
        Node* best = nullptr;
        double best_score = 0.0;
        for(const auto& child : node->children){
            if(child->proof == Proof::Loss){
                continue;
            }
            double score = uct(*child, node->visits);
            if(best == nullptr || score > best_score){
                best = child.get();
                best_score = score;
            }
        }
        if(best == nullptr){
            break; // every child is a proven Loss (update_proofs marks node a Win before this happens)
        }
        play_move(b, best->move);
        node = best;
    }
    return node;
}

/*
Take one untried move of node, play it on b and add a child for it.
If that move wins or fills the board, the child is terminal and stores the result;
a five is also a proven Win.
Return the new child, or node itself if nothing can be expanded (node is terminal or proven).
*/
Node* MCTSPlayer::expand(Node* node, Board& b){
    if(node->terminal || node->proof != Proof::Unknown || node->untried_moves.empty()){
        return node;
    }
    Move m = node->untried_moves.back(); // a five if there is one, else a random move (expansion_order)
    node->untried_moves.pop_back();
    Stone mover = b.current_player();
    play_move(b, m);

    auto child = std::make_unique<Node>();
    child->move = m;
    child->parent = node;
    child->player_just_moved = mover;
    if(b.check_win(m)){
        child->terminal = true;
        child->winner = mover;
        child->proof = Proof::Win;
    }else if(b.is_full()){
        child->terminal = true;
        child->winner = Stone::Empty; // tie (not a Win or a Loss, so it stays Unknown)
    }else{
        child->untried_moves = expansion_order(b);
    }

    Node* new_child = child.get();          // get the address before the unique_ptr is moved away
    node->children.push_back(std::move(child)); // node owns the child from now on
    return new_child;
}

/*
Play rollout moves on b until someone gets five or the board is full.
Rollout moves are not added to the tree. Return the winner (Stone::Empty = tie).
Precondition: the game on b is not over yet.
*/
Stone MCTSPlayer::rollout(Board& b){
    while(true){
        Stone mover = b.current_player();
        Move m = rollout_move(b);
        play_move(b, m);
        if(b.check_win(m)){
            return mover;
        }
        if(b.is_full()){
            return Stone::Empty;
        }
    }
}

/*
Walk from node up to the root. Every node gets one more visit, and a win (1) or a tie (0.5)
if the result is good for the player who made that node's move. A loss adds nothing.
Because players alternate, the same result counts as a win on every other level
(the perspective flips each level).
*/
void MCTSPlayer::backpropagate(Node* node, Stone winner){
    for(; node != nullptr; node = node->parent){
        node->visits++;
        if(winner == Stone::Empty){
            node->wins += 0.5;
        }else if(winner == node->player_just_moved){
            node->wins += 1.0;
        }
    }
}

/*
Starting at node (the end of this simulation's path), pass proofs up the tree:
    - node is a proven Win  -> its parent is a proven Loss
      (the parent's player_just_moved is node's opponent, who now has a winning reply against them)
    - node is a proven Loss -> its parent is a proven Win, but only if the parent has no untried moves
      and ALL its children are proven Losses (every reply loses)
Stop as soon as a parent isn't decided. New proofs only appear at the end of a simulation's path,
so starting there is enough.
Note: "all children" means all candidate moves (radius 2), not every empty point on the board.
*/
void MCTSPlayer::update_proofs(Node* node){
    while(node->parent != nullptr && node->proof != Proof::Unknown){
        Node* parent = node->parent;
        if(parent->proof != Proof::Unknown){
            break; // already decided
        }
        if(node->proof == Proof::Win){
            parent->proof = Proof::Loss;
        }else{
            if(!parent->untried_moves.empty()){
                break; // a move not tried yet might still save the parent
            }
            for(const auto& child : parent->children){
                if(child->proof != Proof::Loss){
                    return; // at least one reply isn't proven lost
                }
            }
            parent->proof = Proof::Win;
        }
        node = parent;
    }
}

/*
UCT = win rate + c * sqrt(ln(parent visits) / visits)
The first part prefers moves that did well (exploitation); the second part is big for
rarely visited moves, so they still get tried (exploration).
Every child is visited by the simulation that creates it, so visits is never 0 here.
*/
double MCTSPlayer::uct(const Node& child, int parent_visits) const{
    assert(child.visits > 0);
    double visits = child.visits;
    double exploitation = child.wins / visits;
    double exploration = c * std::sqrt(std::log(static_cast<double>(parent_visits)) / visits);
    return exploitation + exploration;
}

void MCTSPlayer::play_move(Board& b, Move m){
    b.play(m);
    near_counts.play(m);
}

/*
Empty points with at least one stone within RADIUS, row by row.
Empty board -> just the center.
Precondition: near_counts is up to date with b.
*/
std::vector<Move> MCTSPlayer::candidate_moves(const Board& b) const{
    if(b.moves().empty()){
        return {Move{7, 7}};
    }
    std::vector<Move> moves;
    for(int i = 0; i < Board::SIZE; i++){
        for(int j = 0; j < Board::SIZE; j++){
            if(b.at(i, j) == Stone::Empty && near_counts.at(i, j) > 0){
                moves.push_back(Move{i, j});
            }
        }
    }
    return moves;
}

/*
The untried_moves of a new node: every candidate move, in a random order (so expansion doesn't
favour the top-left), except that moves making five are put at the back. expand takes moves from
the back, so a five is expanded first and proven a Win at once. Nothing is removed: this only
changes the order. Without it a five could be expanded last of ~60 moves, and the solver would
only find the proof after many simulations.
*/
std::vector<Move> MCTSPlayer::expansion_order(const Board& b){
    Stone me = b.current_player();
    std::vector<Move> moves = candidate_moves(b);
    std::shuffle(moves.begin(), moves.end(), rng);
    // stable_partition: moves that DON'T make five go first, fives last; each group keeps its order
    std::stable_partition(moves.begin(), moves.end(),
                          [&](Move m){ return !b.would_win(m, me); });
    return moves;
}

/*
Choose one rollout move for the player to move on b:
    1. a move that makes five -> play it
    2. else a move where the opponent would make five -> block it
    3. else a random candidate move
Purely random moves are meaningless on 15x15; rules 1 and 2 make rollouts end like real games.
*/
Move MCTSPlayer::rollout_move(const Board& b){
    Stone me = b.current_player();
    Stone opponent = opposite(me);
    std::vector<Move> moves = candidate_moves(b);
    assert(!moves.empty());

    Move block = Board::UNDO; // UNDO = no block found yet
    for(Move m : moves){
        if(b.would_win(m, me)){
            return m;
        }
        if(block == Board::UNDO && b.would_win(m, opponent)){
            block = m; // keep looking: a winning move of my own is still better
        }
    }
    if(block != Board::UNDO){
        return block;
    }
    std::uniform_int_distribution<std::size_t> pick(0, moves.size() - 1);
    return moves[pick(rng)];
}

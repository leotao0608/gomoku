#include "MinMax.h"
#include <algorithm>
#include <array>
#include <cassert>
#include <cstddef>
#include <string>
#include <utility>
#include <vector>

// Everything in this unnamed namespace is only visible inside MinMax.cpp:
// helpers for evaluate that no other file needs.
namespace {

// (Shape and ShapeCounts are declared in MinMax.h, because the Evaluator class uses them.)

// Score of one shape of each kind, same order as Shape.
// FIVE is 0 here because evaluate handles it separately (the game is over).
const ShapeCounts SHAPE_SCORE = {0, 100000, 10000, 8000, 500, 200, 50};

struct Pattern {
    std::string text;
    Shape shape;
};

// Pattern characters, from the point of view of the colour being counted:
// '1' = own stone, '0' = empty, '2' = blocked (opponent stone or board edge).
// In the comments: X = own stone, _ = empty, O = blocked.
// Ordered strongest first: count_line gives each stone to the strongest shape it is part of.
const std::vector<Pattern> PATTERNS = {
    {"11111", FIVE},                                    // XXXXX (six or more contains this too)

    {"011110", OPEN_FOUR},                              // _XXXX_   two ways to make five

    {"211110", FOUR}, {"011112", FOUR},                 // OXXXX_   _XXXXO
    {"11101", FOUR}, {"10111", FOUR}, {"11011", FOUR},  // XXX_X    X_XXX    XX_XX

    {"011100", OPEN_THREE}, {"001110", OPEN_THREE},     // _XXX__   __XXX_
    {"011010", OPEN_THREE}, {"010110", OPEN_THREE},     // _XX_X_   _X_XX_

    {"211100", THREE}, {"001112", THREE},               // OXXX__   __XXXO
    {"211010", THREE}, {"010112", THREE},               // OXX_X_   _X_XXO
    {"210110", THREE}, {"011012", THREE},               // OX_XX_   _XX_XO
    {"2011102", THREE},                                 // O_XXX_O
    {"11001", THREE}, {"10011", THREE}, {"10101", THREE}, // XX__X  X__XX  X_X_X

    {"001100", OPEN_TWO}, {"011000", OPEN_TWO}, {"000110", OPEN_TWO}, // __XX__  _XX___  ___XX_
    {"001010", OPEN_TWO}, {"010100", OPEN_TWO}, {"010010", OPEN_TWO}, // __X_X_  _X_X__  _X__X_

    {"211000", TWO}, {"000112", TWO},                   // OXX___   ___XXO
    {"210100", TWO}, {"001012", TWO},                   // OX_X__   __X_XO
    {"210010", TWO}, {"010012", TWO},                   // OX__X_   _X__XO
    {"10001", TWO},                                     // X___X
};

// The 4 line directions: right, down, down-right, down-left.
// (The other 4 directions are the same lines walked backwards.)
const int DIRECTIONS[4][2] = {{0, 1}, {1, 0}, {1, 1}, {1, -1}};

bool on_board(int row, int col){
    return row >= 0 && row < Board::SIZE && col >= 0 && col < Board::SIZE;
}

Stone opposite(Stone color){
    return color == Stone::Black ? Stone::White : Stone::Black;
}

/*
Find the shapes in one line (a string of '0', '1', '2') and add them to counts.
Each stone is counted in at most one shape per line, the strongest one it belongs to.
Without this rule, __XXX__ would count as two open threes ("001110" and "011100" both match).
*/
void count_line(const std::string& line, ShapeCounts& counts){
    std::vector<bool> used(line.size(), false);
    for(const Pattern& p : PATTERNS){
        std::size_t len = p.text.size();
        for(std::size_t start = 0; start + len <= line.size(); start++){
            if(line.compare(start, len, p.text) != 0) continue;
            // skip the match if one of its stones already belongs to a stronger shape
            bool overlaps = false;
            for(std::size_t k = 0; k < len; k++){
                if(p.text[k] == '1' && used[start + k]) overlaps = true;
            }
            if(overlaps) continue;
            for(std::size_t k = 0; k < len; k++){
                if(p.text[k] == '1') used[start + k] = true;
            }
            counts[p.shape]++;
        }
    }
}

/*
Add the shapes of color on one line to counts. The line starts at (r, c) on the board edge
and goes in direction (dr, dc) until it leaves the board.
*/
void count_line_from(const Board& board, int r, int c, int dr, int dc, Stone color, ShapeCounts& counts){
    // Build the line as text, with '2' at both ends for the board edges.
    std::string line = "2";
    bool has_own_stone = false;
    for(int i = r, j = c; on_board(i, j); i += dr, j += dc){
        Stone s = board.at(i, j);
        if(s == color){
            line += '1';
            has_own_stone = true;
        }else if(s == Stone::Empty){
            line += '0';
        }else{
            line += '2';
        }
    }
    line += '2';

    // Lines shorter than 5 cells (short diagonals) can never hold a five.
    if(has_own_stone && line.size() >= 7){
        count_line(line, counts);
    }
}

/*
Build PIECE_SHAPES: the answers of count_line, worked out in advance.

A blocker ('2') splits a line into pieces, and no shape crosses a blocker: in every pattern,
'2' is only at the ends. So the shapes of a line = the shapes of its pieces added up.
Inside a piece every cell is an own stone or empty, so a piece of len cells is just a number:
bit k = 1 if cell k is an own stone. Example: _XXX___ has len 7, bits = 2 + 4 + 8 = 14.
table[len][bits] = what count_line finds in "2" + piece + "2".
Pieces shorter than 5 cells are left out: every pattern needs 5 cells that aren't blocked.
2^5 + 2^6 + ... + 2^15 = 65504 pieces in all.
*/
std::vector<std::vector<ShapeCounts>> build_piece_shapes(){
    std::vector<std::vector<ShapeCounts>> table(Board::SIZE + 1); // index = piece length 0..15
    for(std::size_t len = 5; len <= Board::SIZE; len++){
        table[len].resize(std::size_t{1} << len); // 2^len possible pieces of this length
        for(std::size_t bits = 0; bits < table[len].size(); bits++){
            std::string piece = "2";
            for(std::size_t k = 0; k < len; k++){
                piece += ((bits >> k) & 1) ? '1' : '0';
            }
            piece += '2';
            count_line(piece, table[len][bits]);
        }
    }
    return table;
}

// Built once when the program starts (~0.2 s with -O2).
// Globals in one file are built in the order they are written, so PATTERNS above is ready by now.
const std::vector<std::vector<ShapeCounts>> PIECE_SHAPES = build_piece_shapes();

/*
Same result as count_line_from, but each piece of the line is looked up in PIECE_SHAPES
instead of matching every pattern (~30x faster). The Evaluator uses this for every move searched.
*/
void count_line_by_pieces(const Board& board, int r, int c, int dr, int dc, Stone color, ShapeCounts& counts){
    std::size_t len = 0;  // cells in the current piece so far
    std::size_t bits = 0; // which of them are own stones
    // Add the current piece's shapes to counts, then start a new empty piece.
    // [&] lets the lambda use and change len, bits and counts.
    auto end_piece = [&](){
        if(len >= 5 && bits != 0){ // shorter pieces, or pieces with no own stone, have no shapes
            const ShapeCounts& piece = PIECE_SHAPES[len][bits];
            for(std::size_t s = 0; s < NUM_SHAPES; s++){
                counts[s] += piece[s];
            }
        }
        len = 0;
        bits = 0;
    };
    for(int i = r, j = c; on_board(i, j); i += dr, j += dc){
        Stone s = board.at(i, j);
        if(s == color){
            bits |= std::size_t{1} << len;
            len++;
        }else if(s == Stone::Empty){
            len++;
        }else{
            end_piece(); // opponent stone: a blocker
        }
    }
    end_piece(); // the board edge is a blocker too
}

/*
Turn the shape counts into a score from me's point of view (positive = good for me).
my_turn: whether it is me's move. Used by both evaluate (full scan) and the search (Evaluator).
*/
int score_shapes(const ShapeCounts& mine, const ShapeCounts& theirs, bool my_turn){
    const int SURE_WIN = MinmaxPlayer::SURE_WIN;

    // A five means the game is already over.
    if(mine[FIVE] > 0) return SURE_WIN;
    if(theirs[FIVE] > 0) return -SURE_WIN;

    // Whose turn it is decides some positions outright.
    // mover = the side to move now, waiter = the other side.
    const ShapeCounts& mover = my_turn ? mine : theirs;
    const ShapeCounts& waiter = my_turn ? theirs : mine;
    int mover_sign = my_turn ? 1 : -1; // turns "good for the mover" into "good for me"

    // 1. The mover has a four: it plays the fifth stone and wins.
    if(mover[OPEN_FOUR] + mover[FOUR] > 0) return mover_sign * SURE_WIN;
    // 2. The waiter has an open four: the mover can block only one end, so the waiter wins.
    if(waiter[OPEN_FOUR] > 0) return -mover_sign * SURE_WIN;
    // 3. The mover has an open three and the waiter has no four to answer with:
    //    the mover turns it into an open four now, and wins after that.
    if(mover[OPEN_THREE] > 0 && waiter[FOUR] == 0) return mover_sign * SURE_WIN;

    // Otherwise: add up my shapes, subtract the opponent's.
    int score = 0;
    for(std::size_t s = OPEN_FOUR; s < NUM_SHAPES; s++){
        score += SHAPE_SCORE[s] * (mine[s] - theirs[s]);
    }
    return score;
}

/*
Every line has a number (id) from 0 to 87:
  0-14 rows (id = row), 15-29 columns (15 + col),
  30-58 diagonals going down-right (30 + row - col + 14),
  59-87 diagonals going down-left (59 + row + col).
Return the id of the line through (row, col) in direction DIRECTIONS[dir].
*/
int line_id(int row, int col, int dir){
    switch(dir){
        case 0: return row;
        case 1: return 15 + col;
        case 2: return 30 + row - col + 14;
        default: return 59 + row + col;
    }
}

/*
Find where line id starts (on the board edge) and its direction.
*/
void line_start(int id, int& r, int& c, int& dr, int& dc){
    if(id < 15){            // row
        r = id; c = 0; dr = 0; dc = 1;
    }else if(id < 30){      // column
        r = 0; c = id - 15; dr = 1; dc = 0;
    }else if(id < 59){      // down-right: row - col is the same on the whole line
        int diff = id - 30 - 14;
        r = diff >= 0 ? diff : 0;
        c = diff >= 0 ? 0 : -diff;
        dr = 1; dc = 1;
    }else{                  // down-left: row + col is the same on the whole line
        int sum = id - 59;
        r = sum <= 14 ? 0 : sum - 14;
        c = sum <= 14 ? sum : 14;
        dr = 1; dc = -1;
    }
}

// Index into the Evaluator's arrays: 0 = Black, 1 = White.
std::size_t color_index(Stone color){
    return color == Stone::Black ? 0 : 1;
}

/*
A quick guess of how good m is for the side to move, from the stones touching it in its 4 lines.
Only used to SORT moves: alpha-beta prunes much more when good moves are tried first.
It never decides which move is played; the search does that.
*/
int move_priority(const Board& board, Move m){
    const int MY_RUN[5] = {0, 2, 20, 200, 100000};   // 4 of mine touching: m makes five
    const int THEIR_RUN[5] = {0, 1, 10, 100, 50000}; // 4 of theirs touching: m blocks their five
    Stone mover = board.current_player();
    int priority = 0;
    for(auto d : DIRECTIONS){
        int mine = 0, theirs = 0; // stones touching m in this line, both sides added up
        for(int side = -1; side <= 1; side += 2){ // side = -1: backwards, +1: forwards
            int r = m.row + side * d[0], c = m.col + side * d[1];
            if(!on_board(r, c) || board.at(r, c) == Stone::Empty) continue;
            // Only one colour can touch m on this side: the first neighbour's.
            // So walk once, for that colour (stopping at the first gap), instead of once per colour.
            Stone run_color = board.at(r, c);
            int run = 0;
            while(on_board(r, c) && board.at(r, c) == run_color){
                run++;
                r += side * d[0];
                c += side * d[1];
            }
            if(run_color == mover){
                mine += run;
            }else{
                theirs += run;
            }
        }
        priority += MY_RUN[std::min(mine, 4)] + THEIR_RUN[std::min(theirs, 4)];
    }
    return priority;
}

/*
Sort moves so the most promising ones come first.
*/
void order_moves(const Board& board, std::vector<Move>& moves){
    std::vector<std::pair<int, Move>> scored; // (priority, move)
    for(Move m : moves){
        scored.push_back({move_priority(board, m), m});
    }
    // stable_sort: moves with equal priority keep their board order, so results are repeatable.
    // The [](...){...} is a lambda: a small unnamed function telling the sort "higher priority first".
    std::stable_sort(scored.begin(), scored.end(),
        [](const std::pair<int, Move>& a, const std::pair<int, Move>& b){ return a.first > b.first; });
    for(std::size_t i = 0; i < moves.size(); i++){
        moves[i] = scored[i].second;
    }
}

} // namespace

/*
Count the shapes of one colour on the whole board: every row, column and diagonal.
(Declared in MinMax.h, so it is outside the unnamed namespace.)
*/
ShapeCounts count_shapes(const Board& board, Stone color){
    ShapeCounts counts{}; // {} = all zero
    for(auto d : DIRECTIONS){
        for(int r = 0; r < Board::SIZE; r++){
            for(int c = 0; c < Board::SIZE; c++){
                // (r, c) starts a line only if the cell before it is off the board
                if(on_board(r - d[0], c - d[1])) continue;
                count_line_from(board, r, c, d[0], d[1], color, counts);
            }
        }
    }
    return counts;
}

// ---------- Evaluator ----------

void Evaluator::reset(const Board& board){
    line_counts = {};
    total = {};
    saved.clear();
    for(int line = 0; line < NUM_LINES; line++){
        rescan_line(board, line);
    }
}

void Evaluator::play(const Board& board, Move m){
    // only the row, column and two diagonals through m can have changed
    for(int dir = 0; dir < 4; dir++){
        int line = line_id(m.row, m.col, dir);
        saved.push_back({line, line_counts[static_cast<std::size_t>(line)]});
        rescan_line(board, line);
    }
}

void Evaluator::undo(){
    // put back the 4 lines saved by the last play, fixing the totals as we go
    for(int k = 0; k < 4; k++){
        SavedLine s = saved.back();
        saved.pop_back();
        std::array<ShapeCounts, 2>& current = line_counts[static_cast<std::size_t>(s.line)];
        for(std::size_t ci = 0; ci < 2; ci++){
            for(std::size_t shape = 0; shape < NUM_SHAPES; shape++){
                total[ci][shape] += s.counts[ci][shape] - current[ci][shape];
            }
        }
        current = s.counts;
    }
}

const ShapeCounts& Evaluator::totals(Stone color) const{
    return total[color_index(color)];
}

/*
Recount one line for both colours: take its old counts out of the totals,
count it again, and put the new counts in.
*/
void Evaluator::rescan_line(const Board& board, int line){
    int r, c, dr, dc;
    line_start(line, r, c, dr, dc);
    std::size_t index = static_cast<std::size_t>(line);
    for(Stone color : {Stone::Black, Stone::White}){
        std::size_t ci = color_index(color);
        ShapeCounts& old_counts = line_counts[index][ci];
        for(std::size_t s = 0; s < NUM_SHAPES; s++){
            total[ci][s] -= old_counts[s];
        }
        ShapeCounts new_counts{};
        count_line_by_pieces(board, r, c, dr, dc, color, new_counts);
        for(std::size_t s = 0; s < NUM_SHAPES; s++){
            total[ci][s] += new_counts[s];
        }
        old_counts = new_counts;
    }
}

// ---------- NearCounts ----------

void NearCounts::reset(const Board& board, int new_radius){
    radius = new_radius;
    near = {};
    for(Move m : board.moves()){ // every stone on the board was placed by one of these moves
        add_around(m, 1);
    }
}

void NearCounts::play(Move m){
    add_around(m, 1);
}

void NearCounts::undo(Move m){
    add_around(m, -1);
}

int NearCounts::at(int row, int col) const{
    return near[static_cast<std::size_t>(row)][static_cast<std::size_t>(col)];
}

void NearCounts::add_around(Move m, int delta){
    for(int r = m.row - radius; r <= m.row + radius; r++){
        for(int c = m.col - radius; c <= m.col + radius; c++){
            if(on_board(r, c)){
                near[static_cast<std::size_t>(r)][static_cast<std::size_t>(c)] += delta;
            }
        }
    }
}

// ---------- MinmaxPlayer ----------

/*
Search depth moves ahead and return the best move for the player to move.
The search runs on a copy of the board, so the real game board is never changed.
*/
Move MinmaxPlayer::choose_move(const Board& board){
    Board b = board;
    my_color = b.current_player();
    evaluator.reset(b); // full scan once; after this only the lines a move touches are rescanned
    near_counts.reset(b, radius);
    std::vector<Move> moves = candidate_moves(b);
    assert(!moves.empty() && "choose_move called on a full board");
    order_moves(b, moves);

    Move best_move = moves[0];
    int alpha = -INF; // best score found so far at the root
    for(Move m : moves){
        b.play(m);
        int score;
        if(b.check_win(m)){
            score = WIN_SCORE + depth; // winning right now: nothing can be better
        }else{
            evaluator.play(b, m); // only needed when the search goes on from here
            near_counts.play(m);
            score = minmax(b, depth - 1, alpha, INF, false); // the opponent moves next
            near_counts.undo(m);
            evaluator.undo();
        }
        b.undo();
        if(score > alpha){ // strictly better: on a tie the earlier (higher priority) move stays
            alpha = score;
            best_move = m;
        }
        if(score >= WIN_SCORE + depth) break; // an immediate win can't be beaten
    }
    return best_move;
}

/*
Return the score of the position on board from my_color's point of view, searching depth_left more moves.
maximizing: true if it is my_color's turn (pick the highest score), false if the opponent's (lowest).
alpha: the score my_color is already guaranteed elsewhere in the tree.
beta:  the score the opponent is already guaranteed elsewhere.
Once alpha >= beta, the other player would never let the game reach this position,
so the remaining moves here can be skipped (pruned).
*/
int MinmaxPlayer::minmax(Board& board, int depth_left, int alpha, int beta, bool maximizing){
    if(depth_left <= 0){
        // same score as evaluate(board, my_color), but from the Evaluator's running totals
        return score_shapes(evaluator.totals(my_color), evaluator.totals(opposite(my_color)),
                            board.current_player() == my_color);
    }
    std::vector<Move> moves = candidate_moves(board);
    if(moves.empty()){
        return 0; // board full: tie
    }
    order_moves(board, moves);

    int best = maximizing ? -INF : INF;
    for(Move m : moves){
        board.play(m);
        int score;
        if(board.check_win(m)){
            // The player who just moved won. A win found with more depth_left left is a faster win,
            // so it scores higher: my_color prefers quick wins and slow losses.
            score = maximizing ? WIN_SCORE + depth_left : -(WIN_SCORE + depth_left);
        }else{
            evaluator.play(board, m); // only needed when the search goes on from here
            near_counts.play(m);
            score = minmax(board, depth_left - 1, alpha, beta, !maximizing);
            near_counts.undo(m);
            evaluator.undo();
        }
        board.undo();

        if(maximizing){
            best = std::max(best, score);
            alpha = std::max(alpha, best);
        }else{
            best = std::min(best, score);
            beta = std::min(beta, best);
        }
        if(alpha >= beta){
            break; // prune: the rest of the moves here can't change the result
        }
    }
    return best;
}
/*
Score the position from me's point of view: positive = good for me.
Shapes are found by pattern matching every line (see PATTERNS above).
*/
int MinmaxPlayer::evaluate(const Board& board, Stone me) const{
    ShapeCounts mine = count_shapes(board, me);
    ShapeCounts theirs = count_shapes(board, opposite(me));
    return score_shapes(mine, theirs, board.current_player() == me);
}
/*
Empty points with at least one stone within radius (a square around them).
Precondition: near_counts is up to date with board (the search keeps it that way).
*/
std::vector<Move> MinmaxPlayer::candidate_moves(const Board& board) const{
    if(board.moves().empty()){
        return {Move{7, 7}};
    }
    // Each point (i, j) is visited exactly once, so no duplicates: a vector is enough.
    std::vector<Move> candidates;
    for(int i=0;i<Board::SIZE;i++){
        for(int j=0;j<Board::SIZE;j++){
            // near_counts already knows whether a stone is nearby: one lookup instead of 24
            if(board.at(i, j) == Stone::Empty && near_counts.at(i, j) > 0){
                candidates.push_back(Move{i, j});
            }
        }
    }
    return candidates;
}
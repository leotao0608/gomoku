#include "board.h"
#include "MinMax.h"
#include "MCTS.h"
#include <cassert>
#include <iostream>
#include <random>
#include <vector>

/*
Tests for the Board class, MinmaxPlayer (evaluate and the search) and MCTSPlayer.
Build and run (do NOT add -DNDEBUG, it turns every assert off;
-O2 is fine, it only makes the program faster: ~2 s instead of ~11 s):
    g++ -std=c++17 -O2 -Wall tests.cpp board.cpp MinMax.cpp MCTS.cpp -o tests
    ./tests
*/

/*
Play the given Black moves in order. After every Black move except the last,
White plays a filler move on filler_row at columns 0, 2, 4, ... (spaced out so
White never gets five in a row).
Return the last Black move, so it can be passed to check_win.
Precondition: black is not empty, and no Black move is on a filler point.
*/
Move play_black(Board& b, const std::vector<Move>& black, int filler_row) {
    for (size_t i = 0; i < black.size(); i++) {
        b.play(black[i]);
        if (i + 1 < black.size()) {
            b.play({filler_row, static_cast<int>(i) * 2});
        }
    }
    return black.back();
}

// ---------- check_win: the four directions ----------

void test_horizontal_win() {
    Board b;
    Move last = play_black(b, {{7, 3}, {7, 4}, {7, 5}, {7, 6}, {7, 7}}, 14);
    assert(b.check_win(last));
}

void test_vertical_win() {
    Board b;
    Move last = play_black(b, {{3, 7}, {4, 7}, {5, 7}, {6, 7}, {7, 7}}, 14);
    assert(b.check_win(last));
}

void test_diagonal_down_right_win() {
    Board b;
    Move last = play_black(b, {{3, 3}, {4, 4}, {5, 5}, {6, 6}, {7, 7}}, 14);
    assert(b.check_win(last));
}

void test_diagonal_up_right_win() {
    Board b;
    Move last = play_black(b, {{7, 3}, {6, 4}, {5, 5}, {4, 6}, {3, 7}}, 14);
    assert(b.check_win(last));
}

// ---------- check_win: not a win ----------

void test_four_is_not_a_win() {
    Board b;
    Move last = play_black(b, {{7, 3}, {7, 4}, {7, 5}, {7, 6}}, 14);
    assert(!b.check_win(last));
}

void test_gap_breaks_the_line() {
    // X X X . X X  -> no five in a row
    Board b;
    Move last = play_black(b, {{7, 0}, {7, 1}, {7, 2}, {7, 4}, {7, 5}}, 14);
    assert(!b.check_win(last));
}

void test_other_color_breaks_the_line() {
    // X X O X X X -> no five in a row for Black
    Board b;
    b.play({7, 0});   // Black
    b.play({7, 2});   // White, in the middle of Black's line
    b.play({7, 1});   // Black
    b.play({14, 0});  // White filler
    b.play({7, 3});   // Black
    b.play({14, 2});  // White filler
    b.play({7, 4});   // Black
    b.play({14, 4});  // White filler
    b.play({7, 5});   // Black: 7,3 7,4 7,5 is only three after the White stone
    assert(!b.check_win({7, 5}));
}

// ---------- check_win: freestyle and the middle stone ----------

void test_six_in_a_row_wins() {
    // freestyle rule: five OR MORE wins. Play columns 0-2 and 4-5 first, then 3 makes six (0-5).
    Board b;
    Move last = play_black(b, {{7, 0}, {7, 1}, {7, 2}, {7, 4}, {7, 5}, {7, 3}}, 14);
    assert(b.check_win(last));
}

void test_last_stone_in_the_middle() {
    // the winning stone fills the gap: both directions must be counted
    Board b;
    Move last = play_black(b, {{7, 0}, {7, 1}, {7, 3}, {7, 4}, {7, 2}}, 14);
    assert(b.check_win(last));
}

void test_white_can_win() {
    Board b;
    b.play({0, 0});   // Black filler moves on row 0, spaced out
    b.play({7, 3});   // White
    b.play({0, 2});
    b.play({7, 4});
    b.play({0, 4});
    b.play({7, 5});
    b.play({0, 6});
    b.play({7, 6});
    b.play({0, 8});
    b.play({7, 7});   // White's fifth
    assert(b.check_win({7, 7}));
}

// ---------- check_win: edges and corners ----------

void test_win_along_top_edge() {
    Board b;
    Move last = play_black(b, {{0, 10}, {0, 11}, {0, 12}, {0, 13}, {0, 14}}, 14);
    assert(b.check_win(last));
}

void test_win_along_right_edge() {
    Board b;
    Move last = play_black(b, {{10, 14}, {11, 14}, {12, 14}, {13, 14}, {14, 14}}, 7);
    assert(b.check_win(last));
}

void test_win_on_corner_diagonal() {
    Board b;
    Move last = play_black(b, {{4, 4}, {3, 3}, {2, 2}, {1, 1}, {0, 0}}, 14);
    assert(b.check_win(last));
}

void test_win_on_anti_corner_diagonal() {
    // from the bottom-left corner going up-right
    Board b;
    Move last = play_black(b, {{14, 0}, {13, 1}, {12, 2}, {11, 3}, {10, 4}}, 0);
    assert(b.check_win(last));
}

// ---------- play / undo / turns ----------

void test_new_board() {
    Board b;
    assert(b.current_player() == Stone::Black);
    assert(b.moves().empty());
    assert(!b.is_full());
    for (int r = 0; r < Board::SIZE; r++) {
        for (int c = 0; c < Board::SIZE; c++) {
            assert(b.at(r, c) == Stone::Empty);
        }
    }
}

void test_play_places_stone_and_switches_turn() {
    Board b;
    b.play({7, 7});
    assert(b.at(7, 7) == Stone::Black);
    assert(b.current_player() == Stone::White);
    b.play({7, 8});
    assert(b.at(7, 8) == Stone::White);
    assert(b.current_player() == Stone::Black);
    assert(b.moves().size() == 2);
    assert(b.moves()[0].row == 7 && b.moves()[0].col == 7);
    assert(b.moves()[1].row == 7 && b.moves()[1].col == 8);
}

void test_undo() {
    Board b;
    b.play({7, 7});
    b.play({7, 8});
    b.undo();
    assert(b.at(7, 8) == Stone::Empty);
    assert(b.at(7, 7) == Stone::Black);   // the earlier move is untouched
    assert(b.current_player() == Stone::White);
    assert(b.moves().size() == 1);
    b.undo();
    assert(b.at(7, 7) == Stone::Empty);
    assert(b.current_player() == Stone::Black);
    assert(b.moves().empty());
}

void test_undo_on_empty_board_does_nothing() {
    Board b;
    b.undo();
    assert(b.current_player() == Stone::Black);
    assert(b.moves().empty());
}

// ---------- is_valid ----------

void test_is_valid() {
    Board b;
    assert(b.is_valid({0, 0}));
    assert(b.is_valid({14, 14}));
    assert(!b.is_valid({-1, 0}));
    assert(!b.is_valid({0, -1}));
    assert(!b.is_valid({15, 0}));
    assert(!b.is_valid({0, 15}));
    assert(!b.is_valid(Board::UNDO));
    b.play({7, 7});
    assert(!b.is_valid({7, 7}));   // occupied
}

// ---------- would_win ----------
// (uses play_black from above; White's fillers are on row 14)

void test_would_win_completes_five() {
    // Black XXXX at (7, 3..6): (7, 7) and (7, 2) make five, (8, 7) doesn't
    Board b;
    play_black(b, {{7, 3}, {7, 4}, {7, 5}, {7, 6}}, 14);
    assert(b.would_win({7, 7}, Stone::Black));
    assert(b.would_win({7, 2}, Stone::Black));
    assert(!b.would_win({8, 7}, Stone::Black));
    assert(!b.would_win({7, 7}, Stone::White));   // they're Black's stones, not White's
}

void test_would_win_all_directions() {
    // four with the gap at the end, in each direction
    std::vector<std::vector<Move>> fours = {
        {{3, 7}, {4, 7}, {5, 7}, {6, 7}},     // vertical, (7, 7) completes it
        {{3, 3}, {4, 4}, {5, 5}, {6, 6}},     // diagonal down-right
        {{11, 3}, {10, 4}, {9, 5}, {8, 6}},   // diagonal up-right
    };
    for (const auto& four : fours) {
        Board b;
        play_black(b, four, 14);
        assert(b.would_win({7, 7}, Stone::Black));
    }
}

void test_would_win_fills_a_gap() {
    // XX_XX: the middle point makes five
    Board b;
    play_black(b, {{7, 3}, {7, 4}, {7, 6}, {7, 7}}, 14);
    assert(b.would_win({7, 5}, Stone::Black));
}

void test_would_win_three_is_not_enough() {
    // XXX + one more = four, not five
    Board b;
    play_black(b, {{7, 3}, {7, 4}, {7, 5}}, 14);
    assert(!b.would_win({7, 6}, Stone::Black));
}

void test_would_win_does_not_change_board() {
    Board b;
    play_black(b, {{7, 3}, {7, 4}, {7, 5}, {7, 6}}, 14);
    size_t moves_before = b.moves().size();
    Stone turn_before = b.current_player();
    b.would_win({7, 7}, Stone::Black);
    assert(b.at(7, 7) == Stone::Empty);
    assert(b.moves().size() == moves_before);
    assert(b.current_player() == turn_before);
}

// ---------- MinmaxPlayer::evaluate ----------
// These tests compare scores (e.g. open three > blocked three) instead of checking
// exact numbers, so they still pass after the shape scores are tuned.
// Only SURE_WIN is checked exactly, because it is a public constant.

/*
Return a board where Black played the moves in black and White the moves in white,
alternating: black[0], white[0], black[1], white[1], ...
Precondition: black.size() == white.size() or black.size() == white.size() + 1.
*/
Board setup(const std::vector<Move>& black, const std::vector<Move>& white) {
    Board b;
    for (size_t i = 0; i < black.size(); i++) {
        b.play(black[i]);
        if (i < white.size()) {
            b.play(white[i]);
        }
    }
    return b;
}

// White filler moves in the four corners: far apart, so they never form a shape.
const Move C1 = {0, 0}, C2 = {14, 14}, C3 = {0, 14}, C4 = {14, 0};

// Scores of single shapes for Black with White to move (so the turn rules don't decide it).
int open_three_score() {
    return MinmaxPlayer(1).evaluate(setup({{7, 5}, {7, 6}, {7, 8}}, {C1, C2}), Stone::Black);  // _XX_X_
}
int blocked_three_score() {
    return MinmaxPlayer(1).evaluate(setup({{7, 5}, {7, 6}, {7, 7}}, {{7, 4}, C1}), Stone::Black); // OXXX__
}

void test_evaluate_empty_board() {
    assert(MinmaxPlayer(1).evaluate(Board(), Stone::Black) == 0);
}

void test_evaluate_shape_order() {
    MinmaxPlayer p(1);
    int open_two = p.evaluate(setup({{7, 5}, {7, 6}}, {C1}), Stone::Black);                         // _XX_
    int four = p.evaluate(setup({{7, 5}, {7, 6}, {7, 8}, {7, 9}}, {C1, C2, C3}), Stone::Black);    // XX_XX
    assert(0 < open_two);
    assert(open_two < blocked_three_score());
    assert(blocked_three_score() < open_three_score());
    assert(open_three_score() < four);
    assert(four < MinmaxPlayer::SURE_WIN);
}

void test_evaluate_open_three_counted_once() {
    // __XXX__ matches both "001110" and "011100"; it must still count as ONE open three,
    // the same as _XX_X_ (which only matches one pattern).
    Board b = setup({{7, 5}, {7, 6}, {7, 7}}, {C1, C2});
    assert(MinmaxPlayer(1).evaluate(b, Stone::Black) == open_three_score());
}

void test_evaluate_all_directions() {
    MinmaxPlayer p(1);
    int vertical = p.evaluate(setup({{5, 7}, {6, 7}, {7, 7}}, {C1, C2}), Stone::Black);
    int diagonal = p.evaluate(setup({{5, 5}, {6, 6}, {7, 7}}, {C3, C4}), Stone::Black);
    int anti_diagonal = p.evaluate(setup({{4, 10}, {5, 9}, {6, 8}}, {C1, C2}), Stone::Black);
    assert(vertical == open_three_score());
    assert(diagonal == open_three_score());
    assert(anti_diagonal == open_three_score());
}

void test_evaluate_edge_blocks_like_a_stone() {
    // XXX against the top-left corner = blocked three, same as OXXX__
    Board b = setup({{0, 0}, {0, 1}, {0, 2}}, {C2, C4});
    assert(MinmaxPlayer(1).evaluate(b, Stone::Black) == blocked_three_score());
}

void test_evaluate_dead_four_is_worthless() {
    // OXXXXO: can never become five
    Board b = setup({{7, 5}, {7, 6}, {7, 7}, {7, 8}}, {{7, 4}, C1, C2, {7, 9}});
    assert(MinmaxPlayer(1).evaluate(b, Stone::Black) == 0);
}

void test_evaluate_is_from_me_point_of_view() {
    Board b = setup({{7, 5}, {7, 6}, {7, 7}}, {C1, C2});
    MinmaxPlayer p(1);
    assert(p.evaluate(b, Stone::Black) > 0);
    assert(p.evaluate(b, Stone::White) == -p.evaluate(b, Stone::Black));
}

void test_evaluate_five_is_sure_win() {
    // six in a row also counts as five (freestyle)
    Board b = setup({{7, 3}, {7, 4}, {7, 5}, {7, 6}, {7, 7}, {7, 8}}, {C1, C2, C3, C4, {1, 7}});
    assert(MinmaxPlayer(1).evaluate(b, Stone::Black) == MinmaxPlayer::SURE_WIN);
    assert(MinmaxPlayer(1).evaluate(b, Stone::White) == -MinmaxPlayer::SURE_WIN);
}

// ---------- evaluate: whose turn it is ----------

void test_evaluate_four_on_my_turn_wins() {
    // OXXXX_ with Black to move: Black plays the fifth stone
    Board b = setup({{7, 5}, {7, 6}, {7, 7}, {7, 8}}, {{7, 4}, C1, C2, C3});
    assert(b.current_player() == Stone::Black);
    assert(MinmaxPlayer(1).evaluate(b, Stone::Black) == MinmaxPlayer::SURE_WIN);
}

void test_evaluate_open_four_cannot_be_blocked() {
    // _XXXX_ with White to move: White can block only one end
    Board b = setup({{7, 5}, {7, 6}, {7, 7}, {7, 8}}, {C1, C2, C3});
    assert(b.current_player() == Stone::White);
    assert(MinmaxPlayer(1).evaluate(b, Stone::Black) == MinmaxPlayer::SURE_WIN);
    assert(MinmaxPlayer(1).evaluate(b, Stone::White) == -MinmaxPlayer::SURE_WIN);
}

void test_evaluate_open_three_on_my_turn_wins() {
    // _XXX_ with Black to move and no White four: Black makes an open four next
    Board b = setup({{7, 5}, {7, 6}, {7, 7}}, {C1, C2, C3});
    assert(b.current_player() == Stone::Black);
    assert(MinmaxPlayer(1).evaluate(b, Stone::Black) == MinmaxPlayer::SURE_WIN);
}

void test_evaluate_open_three_vs_four_not_decided() {
    // Black has an open three and is to move, but White has a four (against the edge):
    // Black must block first, so the position is NOT a sure win.
    Board b = setup({{7, 5}, {7, 6}, {7, 7}, {12, 2}}, {{3, 0}, {3, 1}, {3, 2}, {3, 3}});
    assert(b.current_player() == Stone::Black);
    int score = MinmaxPlayer(1).evaluate(b, Stone::Black);
    assert(-MinmaxPlayer::SURE_WIN < score && score < MinmaxPlayer::SURE_WIN);
}

void test_evaluate_symmetric_in_random_games() {
    // In any position, my score must be exactly minus the opponent's score.
    std::mt19937 rng(42);   // fixed seed: the same "random" games every run
    std::uniform_int_distribution<int> coord(3, 11);
    MinmaxPlayer p(1);
    for (int game = 0; game < 100; game++) {
        Board b;
        for (int k = 0; k < 40; k++) {
            Move m = {coord(rng), coord(rng)};
            if (!b.is_valid(m)) continue;
            b.play(m);
            if (b.check_win(m)) break;
            assert(p.evaluate(b, Stone::Black) == -p.evaluate(b, Stone::White));
        }
    }
}

// ---------- Evaluator (incremental shape counts) ----------

void test_evaluator_matches_full_scan() {
    // Play and undo random moves, updating the Evaluator after each one.
    // After every step its running totals must equal a fresh scan of the whole board.
    std::mt19937 rng(3);
    std::uniform_int_distribution<int> coord(0, 14);
    std::uniform_int_distribution<int> coin(0, 3);
    for (int game = 0; game < 30; game++) {
        Board b;
        Evaluator incremental;
        incremental.reset(b);
        for (int step = 0; step < 120; step++) {
            if (!b.moves().empty() && coin(rng) == 0) {
                b.undo();                        // undo 1 time in 4
                incremental.undo();
            } else {
                Move m = {coord(rng), coord(rng)};
                if (!b.is_valid(m)) continue;
                b.play(m);
                incremental.play(b, m);
            }
            Evaluator full;
            full.reset(b);
            assert(incremental.totals(Stone::Black) == full.totals(Stone::Black));
            assert(incremental.totals(Stone::White) == full.totals(Stone::White));
        }
    }
}

void test_evaluator_table_matches_patterns() {
    // The Evaluator finds shapes with a lookup table (PIECE_SHAPES in MinMax.cpp);
    // count_shapes matches the patterns on every line directly. They must find exactly the same shapes.
    // Random stones all over the board, from empty to crowded (fives included).
    std::mt19937 rng(7);
    std::uniform_int_distribution<int> coord(0, 14);
    for (int game = 0; game < 40; game++) {
        Board b;
        Evaluator table;
        for (int k = 0; k < 100; k++) {
            Move m = {coord(rng), coord(rng)};
            if (!b.is_valid(m)) continue;
            b.play(m);
            table.reset(b);
            assert(table.totals(Stone::Black) == count_shapes(b, Stone::Black));
            assert(table.totals(Stone::White) == count_shapes(b, Stone::White));
        }
    }
}

// ---------- NearCounts (which points are near a stone) ----------

/*
Brute force: is there a stone within radius of (row, col), not counting (row, col) itself?
*/
bool stone_nearby(const Board& b, int row, int col, int radius) {
    for (int r = row - radius; r <= row + radius; r++) {
        for (int c = col - radius; c <= col + radius; c++) {
            if (r == row && c == col) continue;
            if (r < 0 || r >= Board::SIZE || c < 0 || c >= Board::SIZE) continue;
            if (b.at(r, c) != Stone::Empty) return true;
        }
    }
    return false;
}

void test_near_counts_match_brute_force() {
    // Random plays and undos; after each step, for every EMPTY point,
    // "near count > 0" must agree with looking around the point directly.
    std::mt19937 rng(5);
    std::uniform_int_distribution<int> coord(0, 14);
    std::uniform_int_distribution<int> coin(0, 3);
    for (int radius = 1; radius <= 2; radius++) {
        for (int game = 0; game < 20; game++) {
            Board b;
            NearCounts near;
            near.reset(b, radius);
            for (int step = 0; step < 100; step++) {
                if (!b.moves().empty() && coin(rng) == 0) {
                    Move last = b.moves().back();   // undo 1 time in 4
                    b.undo();
                    near.undo(last);
                } else {
                    Move m = {coord(rng), coord(rng)};
                    if (!b.is_valid(m)) continue;
                    b.play(m);
                    near.play(m);
                }
                for (int r = 0; r < Board::SIZE; r++) {
                    for (int c = 0; c < Board::SIZE; c++) {
                        if (b.at(r, c) != Stone::Empty) continue;
                        assert((near.at(r, c) > 0) == stone_nearby(b, r, c, radius));
                    }
                }
            }
        }
    }
}

// ---------- MinmaxPlayer::choose_move (search) ----------
// Each tactic is checked at depths 1, 2 and 3: a deeper search must not "forget" what a shallow one sees.

void test_minimax_first_move_is_center() {
    for (int depth = 1; depth <= 3; depth++) {
        assert(MinmaxPlayer(depth).choose_move(Board()) == (Move{7, 7}));
    }
}

void test_minimax_takes_immediate_win() {
    // Black OXXXX_ and Black to move: (7, 9) wins
    Board b = setup({{7, 5}, {7, 6}, {7, 7}, {7, 8}}, {{7, 4}, C1, C2, C3});
    for (int depth = 1; depth <= 3; depth++) {
        assert(MinmaxPlayer(depth).choose_move(b) == (Move{7, 9}));
    }
}

void test_minimax_blocks_four() {
    // White OXXXX_ and Black to move with nothing of its own: Black must block (7, 9)
    Board b = setup({{7, 4}, C1, C2, C3}, {{7, 5}, {7, 6}, {7, 7}, {7, 8}});
    assert(b.current_player() == Stone::Black);
    for (int depth = 1; depth <= 3; depth++) {
        assert(MinmaxPlayer(depth).choose_move(b) == (Move{7, 9}));
    }
}

void test_minimax_wins_instead_of_blocking() {
    // Both sides have an open four and Black is to move: winning beats blocking
    Board b = setup({{3, 5}, {3, 6}, {3, 7}, {3, 8}}, {{7, 5}, {7, 6}, {7, 7}, {7, 8}});
    assert(b.current_player() == Stone::Black);
    for (int depth = 1; depth <= 3; depth++) {
        Move m = MinmaxPlayer(depth).choose_move(b);
        assert(m == (Move{3, 4}) || m == (Move{3, 9}));
    }
}

void test_minimax_blocks_open_three() {
    // White _XXX_ at (7, 5..7) and Black to move: only (7, 4) or (7, 8) stop an open four
    Board b = setup({C1, C2, {12, 1}}, {{7, 5}, {7, 6}, {7, 7}});
    assert(b.current_player() == Stone::Black);
    for (int depth = 1; depth <= 3; depth++) {
        Move m = MinmaxPlayer(depth).choose_move(b);
        assert(m == (Move{7, 4}) || m == (Move{7, 8}));
    }
}

void test_minimax_returns_valid_moves() {
    // In random positions, the chosen move must always be legal.
    std::mt19937 rng(7);
    std::uniform_int_distribution<int> coord(4, 10);
    MinmaxPlayer p(2);
    for (int game = 0; game < 20; game++) {
        Board b;
        while (static_cast<int>(b.moves().size()) < 8 + game) {
            Move m = {coord(rng), coord(rng)};
            if (!b.is_valid(m)) continue;
            b.play(m);
            if (b.check_win(m)) b.undo();   // keep the game unfinished
        }
        assert(b.is_valid(p.choose_move(b)));
    }
}

// ---------- MCTSPlayer::choose_move ----------
// Few simulations (200) keep the tests fast. Wins and forced blocks are found even with few:
// a five is expanded first and proven a Win (MCTS-Solver), and a move that doesn't block the
// opponent's five is proven a Loss as soon as the opponent's five is expanded under it.

void test_mcts_first_move_is_center() {
    assert(MCTSPlayer(200, 1).choose_move(Board()) == (Move{7, 7}));
}

void test_mcts_takes_immediate_win() {
    // Black OXXXX_ and Black to move: (7, 9) wins
    Board b = setup({{7, 5}, {7, 6}, {7, 7}, {7, 8}}, {{7, 4}, C1, C2, C3});
    assert(MCTSPlayer(200, 1).choose_move(b) == (Move{7, 9}));
}

void test_mcts_blocks_four() {
    // White OXXXX_ and Black to move with nothing of its own: Black must block (7, 9)
    Board b = setup({{7, 4}, C1, C2, C3}, {{7, 5}, {7, 6}, {7, 7}, {7, 8}});
    assert(MCTSPlayer(200, 1).choose_move(b) == (Move{7, 9}));
}

void test_mcts_wins_instead_of_blocking() {
    // Both sides have an open four and Black is to move: winning beats blocking
    Board b = setup({{3, 5}, {3, 6}, {3, 7}, {3, 8}}, {{7, 5}, {7, 6}, {7, 7}, {7, 8}});
    Move m = MCTSPlayer(200, 1).choose_move(b);
    assert(m == (Move{3, 4}) || m == (Move{3, 9}));
}

void test_mcts_blocks_open_three_with_enough_simulations() {
    // White _XXX_ at (7, 5..7) and Black to move: only (7, 4) or (7, 8) stop an open four.
    // Needs 3 moves of look-ahead, so it needs more simulations than the tests above:
    // measured with 10 seeds, 2000 simulations block it 5/10 times, 5000 simulations 10/10 (~4.5 s).
    Board b = setup({C1, C2, {12, 1}}, {{7, 5}, {7, 6}, {7, 7}});
    Move m = MCTSPlayer(5000, 1).choose_move(b);
    assert(m == (Move{7, 4}) || m == (Move{7, 8}));
}

void test_mcts_same_seed_same_move() {
    // the seed decides every random choice, so the same seed must give the same move
    Board b = setup({{7, 7}, {8, 8}}, {{7, 8}, {6, 6}});
    Move first = MCTSPlayer(300, 42).choose_move(b);
    for (int i = 0; i < 3; i++) {
        assert(MCTSPlayer(300, 42).choose_move(b) == first);
    }
}

void test_mcts_returns_valid_moves() {
    // In random positions, the chosen move must always be legal.
    std::mt19937 rng(7);
    std::uniform_int_distribution<int> coord(4, 10);
    MCTSPlayer p(100, 3);
    for (int game = 0; game < 20; game++) {
        Board b;
        while (static_cast<int>(b.moves().size()) < 8 + game) {
            Move m = {coord(rng), coord(rng)};
            if (!b.is_valid(m)) continue;
            b.play(m);
            if (b.check_win(m)) b.undo();   // keep the game unfinished
        }
        assert(b.is_valid(p.choose_move(b)));
    }
}

int main() {
    test_horizontal_win();
    test_vertical_win();
    test_diagonal_down_right_win();
    test_diagonal_up_right_win();
    test_four_is_not_a_win();
    test_gap_breaks_the_line();
    test_other_color_breaks_the_line();
    test_six_in_a_row_wins();
    test_last_stone_in_the_middle();
    test_white_can_win();
    test_win_along_top_edge();
    test_win_along_right_edge();
    test_win_on_corner_diagonal();
    test_win_on_anti_corner_diagonal();
    test_new_board();
    test_play_places_stone_and_switches_turn();
    test_undo();
    test_undo_on_empty_board_does_nothing();
    test_is_valid();

    test_would_win_completes_five();
    test_would_win_all_directions();
    test_would_win_fills_a_gap();
    test_would_win_three_is_not_enough();
    test_would_win_does_not_change_board();

    test_evaluate_empty_board();
    test_evaluate_shape_order();
    test_evaluate_open_three_counted_once();
    test_evaluate_all_directions();
    test_evaluate_edge_blocks_like_a_stone();
    test_evaluate_dead_four_is_worthless();
    test_evaluate_is_from_me_point_of_view();
    test_evaluate_five_is_sure_win();
    test_evaluate_four_on_my_turn_wins();
    test_evaluate_open_four_cannot_be_blocked();
    test_evaluate_open_three_on_my_turn_wins();
    test_evaluate_open_three_vs_four_not_decided();
    test_evaluate_symmetric_in_random_games();

    test_evaluator_matches_full_scan();
    test_evaluator_table_matches_patterns();
    test_near_counts_match_brute_force();

    test_minimax_first_move_is_center();
    test_minimax_takes_immediate_win();
    test_minimax_blocks_four();
    test_minimax_wins_instead_of_blocking();
    test_minimax_blocks_open_three();
    test_minimax_returns_valid_moves();

    test_mcts_first_move_is_center();
    test_mcts_takes_immediate_win();
    test_mcts_blocks_four();
    test_mcts_wins_instead_of_blocking();
    test_mcts_blocks_open_three_with_enough_simulations();
    test_mcts_same_seed_same_move();
    test_mcts_returns_valid_moves();

    std::cout << "All tests passed\n";
    return 0;
}

#include "board.h"
#include <cassert>
#include <iostream>
#include <vector>

/*
Tests for the Board class.
Build and run (do NOT add -DNDEBUG, it turns every assert off):
    g++ -std=c++17 -Wall tests.cpp board.cpp -o tests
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

    std::cout << "All tests passed\n";
    return 0;
}

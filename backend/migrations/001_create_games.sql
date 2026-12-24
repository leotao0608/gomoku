-- One row per game. The stones are in the table "moves" (002_create_moves.sql).
-- Run from the gomoku folder:
--     psql -U gomoku -d gomoku -f backend/migrations/001_create_games.sql

CREATE TABLE games (
    id uuid PRIMARY KEY,
    human_color text NOT NULL CHECK (human_color IN ('black', 'white')),
    opponent text NOT NULL CHECK (opponent IN ('easy', 'medium', 'hard')),
    status text NOT NULL DEFAULT 'playing' CHECK (status IN ('playing', 'black_won', 'white_won', 'tie')),
    ai_model text,
    created_at timestamptz DEFAULT now() NOT NULL,
    finished_at timestamptz
);
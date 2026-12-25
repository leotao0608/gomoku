-- Which account a game belongs to. Empty for guests: their games have a player_id instead (never both).
-- Deleting an account deletes its games, and those delete their stones (002_create_moves.sql).
ALTER TABLE games
    ADD COLUMN user_id uuid REFERENCES users (id) ON DELETE CASCADE,
    ADD CONSTRAINT games_one_owner CHECK (user_id IS NULL OR player_id IS NULL);

-- "My games" and the record look for one owner's games: an index finds them without reading the whole table
CREATE INDEX games_user_id ON games (user_id, created_at);
CREATE INDEX games_player_id ON games (player_id, created_at);

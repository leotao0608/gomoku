CREATE TABLE moves (
    game_id uuid NOT NULL REFERENCES games (id) ON DELETE CASCADE,
    move_no smallint NOT NULL CHECK (move_no BETWEEN 1 AND 225),
    row_no smallint NOT NULL CHECK (row_no BETWEEN 0 AND 14),
    col_no smallint NOT NULL CHECK (col_no BETWEEN 0 AND 14),
    q real CHECK (q BETWEEN -1 AND 1),
    think_ms integer CHECK (think_ms >= 0),
    PRIMARY KEY (game_id, move_no),
    UNIQUE (game_id, row_no, col_no)
);
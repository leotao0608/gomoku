-- One row per account. The password itself is never stored, only its hash (src/auth/password.ts).
CREATE TABLE users (
    id uuid PRIMARY KEY,
    username text NOT NULL CHECK (username ~ '^[A-Za-z0-9_-]{3,20}$'),
    password_hash text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- "Leo" and "leo" are the same name: only one of them can register
CREATE UNIQUE INDEX users_username_key ON users (lower(username));

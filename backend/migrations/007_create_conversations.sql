-- One row for each "Contact me" or "Report a bug". What was written is in messages (008): one conversation
-- has many messages, like one game has many moves.
CREATE TABLE conversations (
    id uuid PRIMARY KEY,
    kind text NOT NULL CHECK (kind IN ('contact', 'bug')),
    -- Who wrote. Empty for guests: they can't read an answer here, only by email.
    -- Deleting an account deletes its conversations, and those delete their messages.
    user_id uuid REFERENCES users (id) ON DELETE CASCADE,
    name text,
    email text,
    category text CHECK (category IN ('ai_behavior', 'ui', 'performance', 'suggestion', 'other')),
    details text, -- for bugs: the browser, the size of the window, the game
    done boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT conversations_bug_category CHECK ((kind = 'bug') = (category IS NOT NULL)),
    CONSTRAINT conversations_contact_sender CHECK (kind = 'bug' OR (name IS NOT NULL AND email IS NOT NULL))
);

CREATE INDEX conversations_user_id ON conversations (user_id);

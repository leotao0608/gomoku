-- What was written in a conversation, by the person who started it or by the site's owner.
CREATE TABLE messages (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, -- counts up, so it is also the order
    conversation_id uuid NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
    from_admin boolean NOT NULL, -- true: the owner's answer
    body text NOT NULL CHECK (body <> ''),
    created_at timestamptz NOT NULL DEFAULT now(),
    read_at timestamptz -- when the other side opened it; empty: not yet
);

CREATE INDEX messages_conversation_id ON messages (conversation_id, id);

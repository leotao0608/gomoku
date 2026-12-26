-- The site's owner reads and answers all messages. No request to the backend can change this column, only
-- somebody at the database: UPDATE users SET is_admin = true WHERE username = '...';
ALTER TABLE users
    ADD COLUMN is_admin boolean NOT NULL DEFAULT false;

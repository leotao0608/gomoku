-- Which browser a game belongs to, for "My games". Empty for the games from before this step.

ALTER TABLE games ADD COLUMN player_id uuid; 

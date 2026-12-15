-- Reverts 004: drops the score history. Take a backup first: the records cannot be rebuilt.
SET ROLE ci_compass_owner;
DROP TABLE IF EXISTS assurance_scores;
RESET ROLE;

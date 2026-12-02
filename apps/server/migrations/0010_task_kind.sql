-- Allowed the "task" kind by rebuilding items. Superseded by 0011, which rebuilds items (and the tables
-- pointing at it) so that kinds belong to each project; a database that ran the earlier version of
-- this file ends up the same after 0011. Kept as a no-op so migration numbering stays intact, and
-- because rebuilding items alone fails on D1, which keeps foreign keys on.
SELECT 1;

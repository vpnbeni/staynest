-- Extensions the schema relies on. Must run before any table is created.
CREATE EXTENSION IF NOT EXISTS citext;     -- case-insensitive emails
--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS pg_trgm;    -- fast ILIKE search on title and city
--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS btree_gist; -- lets the no-overlap exclusion constraint mix = and &&

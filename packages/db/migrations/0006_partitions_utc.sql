-- The partition helpers turn a date into a timestamptz bound using the session time zone. Pin UTC, so
-- a scheduler connected with another zone cannot create months that overlap or leave gaps.
ALTER FUNCTION raw_events_create_partition(date) SET timezone = 'UTC';--> statement-breakpoint
ALTER FUNCTION audit_create_partition(date) SET timezone = 'UTC';

-- Ingestion must answer a webhook within 3 s (ADR-033), so a stuck statement fails early and the
-- provider retries. Set on the role: it applies at login, so it also works through pgbouncer.
ALTER ROLE ingestion_rw SET statement_timeout = '1s';--> statement-breakpoint
-- An ingestion process that dies mid-transaction must not keep its locks.
ALTER ROLE ingestion_rw SET idle_in_transaction_session_timeout = '5s';

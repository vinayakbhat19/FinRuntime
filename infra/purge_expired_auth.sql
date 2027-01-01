-- Run periodically using a dedicated operator with BYPASSRLS and DELETE on these
-- ephemeral tables only, or the local demo database administrator.
-- All rows already fail authorization once expires_at passes.
BEGIN;
DELETE FROM oidc_requests WHERE expires_at <= clock_timestamp();
DELETE FROM browser_sessions WHERE expires_at <= clock_timestamp();
DELETE FROM idempotency_keys WHERE expires_at <= clock_timestamp();
COMMIT;

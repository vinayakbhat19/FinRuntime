-- Run as the migration owner after upgrading. finruntime_runtime is a separately
-- provisioned LOGIN role without SUPERUSER, BYPASSRLS, or table ownership.
GRANT USAGE ON SCHEMA public TO finruntime_runtime;
GRANT SELECT ON alembic_version, users, workspaces, memberships, connections,
    proposals, proposal_decisions, forecast_runs, executions, idempotency_keys,
    audit_events, workspace_events TO finruntime_runtime;
GRANT UPDATE (mutation_frozen, event_sequence) ON workspaces TO finruntime_runtime;
GRANT UPDATE (revoked_at) ON connections TO finruntime_runtime;
GRANT UPDATE (status, version) ON proposals TO finruntime_runtime;
GRANT INSERT ON proposals, proposal_decisions, forecast_runs, executions, idempotency_keys,
    audit_events, workspace_events TO finruntime_runtime;
GRANT DELETE ON idempotency_keys TO finruntime_runtime;
GRANT SELECT, INSERT, DELETE ON oidc_requests, browser_sessions TO finruntime_runtime;
GRANT INSERT ON organizations, workspaces, memberships TO finruntime_runtime;
GRANT INSERT ON users TO finruntime_runtime;
GRANT SELECT, INSERT ON modules, module_revisions, records, record_transitions TO finruntime_runtime;
GRANT UPDATE (version) ON modules TO finruntime_runtime;
GRANT UPDATE (values, state, version, evaluation) ON records TO finruntime_runtime;
GRANT SELECT ON actual_sets, actual_rows, budget_versions, financial_heads TO finruntime_runtime;
GRANT INSERT ON budget_versions, financial_heads TO finruntime_runtime;
GRANT UPDATE (budget_id) ON financial_heads TO finruntime_runtime;
GRANT INSERT ON connections TO finruntime_runtime;
GRANT UPDATE (security_version) ON workspaces TO finruntime_runtime;
GRANT INSERT ON actual_sets, actual_rows TO finruntime_runtime;
GRANT UPDATE (actual_set_id) ON financial_heads TO finruntime_runtime;
GRANT UPDATE (last_used_at) ON connections TO finruntime_runtime;

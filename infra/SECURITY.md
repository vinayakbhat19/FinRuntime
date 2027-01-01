# FinRuntime privacy and deployment security

## Data and access

- The browser login persists the provider issuer and subject and an internal UUID. The backend does not request email or profile scopes. It discards provider tokens after validating the ID token and stores a hash of the opaque browser session identifier.
- Login state, PKCE verifier and nonce expire after five minutes. The callback consumes the request atomically. Browser session expiry is checked on every request and logout revokes the corresponding row. HTTPS cookies use the `__Host-` prefix, HttpOnly, Secure and SameSite=Lax. The server checks the exact origin on authenticated browser mutations.
- Connector tokens use a different audience and cannot enter human approval routes. The token must match the grant's workspace, user, client and connection; effective scopes are the intersection with current membership and grant scopes. Revocation cancels pending proposals from that connection.
- Business operations use explicit tenant predicates and PostgreSQL row-level security with a transaction-local workspace. The workspace directory opens a user-scoped read policy for that request. Run the service with a separate role, and apply column-level grants for application mutations.
- Manually prepared forecasts and new draft records can be confirmed only by their author in the browser session that created them. Requests from MCP, policy and budget changes, publishing modules, and record submissions require separate review. The API keeps the session binding internal.
- Decisions recheck the exact hash, current roles, target or policy version, expiry and freeze. Approval, resource changes, decision, audit and event commit in one transaction. New typed records and the demo use synthetic content. Actuals publication accepts bounded synthetic monthly aggregates.
- Audit and events record action, actor, resource, revision, time and correlation ID. Containment reasons are hashed in audit. Proposal payloads and reviewer reasons remain internal business artifacts and are visible only through authorized routes. Keep credentials and raw provider data out of proposal descriptions and record fields.

## Operations

- Run [purge_expired_auth.sql](purge_expired_auth.sql) from a restricted maintenance job for expired login requests, sessions and retry entries. Do not apply that retention job to approved financial records or the audit trail.
- Keep the deployment reverse proxy and application on one origin. Require HTTPS, disable raw query-string/access logging for OAuth callback URLs, protect application access logs, and restrict network access to PostgreSQL. Use a managed secrets store for credentials.
- The included request limits are per process and depend on the trusted ingress peer address. Configure distributed or edge rate limits before multi-instance deployment. The API also bounds request bodies, timeouts, pages and pending proposals.
- Release requires an actual provider selection, MFA policy for privileged users, verified token issuance and browser callback, and a real Claude OAuth read/propose test from public HTTPS. Verify database migrations and restore in the target environment, set retention with the workspace owner, and review authorization against actual customer resource assignments and scopes before using live data.
- Polling is the current event transport. Later work includes the advanced approval model, resource-level assignments within a workspace, customer export/erasure, and deploy-time security review.

# FinRuntime

FinRuntime runs approved financial and operating workflows through the same backend for REST and MCP. The backend covers workspace onboarding, typed modules and records, policy thresholds, approved synthetic actuals and budgets, a deterministic cash forecast, same-session draft confirmation, proposals and independent review, audit, polling, and connector containment. The [shared contract](packages/contracts/README.md) describes the web integration. The [privacy and security notes](infra/SECURITY.md) describe the controls and release work.

## Local setup

1. Use Python 3.11+ and PostgreSQL. To start a loopback database, export `FINRUNTIME_MIGRATOR_PASSWORD` and run `docker compose -f infra/compose.yml up -d --wait`.
2. With a migration login, create the separate `finruntime_runtime` LOGIN role. It needs a password for local Compose. Use a role without table ownership, superuser privileges, bypass-RLS privileges, or migration role membership. For local Compose, enter a password through the interactive `psql` `\password finruntime_runtime` command.
3. Export the database settings and identity settings from [.env.example](.env.example). In `apps/api`, run `uv sync --locked` and `uv run alembic upgrade head`. Apply [infra/grant_runtime.sql](infra/grant_runtime.sql) against that database using the migration login.
4. For a synthetic demo workspace with separate human roles, run `uv run python seed_demo.py --owner-subject OWNER --operator-subject OPERATOR --reviewer-subject REVIEWER --with-financial-data` from `apps/api`. Supply three existing subjects from the configured provider. For self-service onboarding, enable signup after configuring browser OIDC and provision a distinct reviewer through the one-time bootstrap route.
5. Run `uv run uvicorn finruntime.main:app --host 127.0.0.1 --no-access-log`. Check `/healthz` and `/readyz`. Readiness validates identity configuration and the database role and migration. It does not contact the provider.

## Run the Antigravity web app

Set `FINRUNTIME_PUBLIC_URL=http://localhost:5173` on the API process and register `http://localhost:5173/api/v1/auth/callback` for the local OIDC client. Start the API on `127.0.0.1:8000`, then run `npm --prefix apps/web ci` and `npm --prefix apps/web run dev`. Open [the development web app](http://localhost:5173). Vite proxies API, health and MCP requests on the same browser origin. Set `FINRUNTIME_DEV_API_TARGET` on Vite if the API listens on a different loopback port.

Live API mode is the default. `VITE_USE_DEV_FIXTURES=true npm --prefix apps/web run dev` opens the isolated design demo. Production builds use the live API. Serve `apps/web/dist` with SPA route fallback and proxy `/api`, `/healthz`, `/readyz`, `/mcp`, and protected-resource metadata to FastAPI on the same HTTPS origin.

## Identity and OAuth

For browser login, register a confidential OIDC web client with an exact callback URI of `<origin>/api/v1/auth/callback` and configure its HTTPS authorization, token and JWKS endpoints. The backend uses Authorization Code, S256 PKCE, state, nonce and client-secret basic authentication. A random cookie identifies a revocable PostgreSQL session. The session lasts no longer than the verified ID token or the configured session TTL. Login requests `openid` only and identifies users by issuer and subject. [OIDC Core](https://openid.net/specs/openid-connect-core-1_0.html), [OAuth 2.0 Security BCP](https://www.rfc-editor.org/rfc/rfc9700.html)

Bearer-based workspace REST clients use a signed RS256 access token with a dedicated web API audience, registered web client ID and `finruntime:web` scope. Use distinct audiences for ID tokens, web API and MCP.

Set `FINRUNTIME_ENABLE_MCP=true` to enable Streamable HTTP at `/mcp` and its protected-resource metadata. Add approved connector client IDs to `FINRUNTIME_CONNECTOR_CLIENT_IDS` to allow owner-created grants for those clients. The authorization server needs to issue connector access tokens for the audience `<public origin>/mcp` with signed `finruntime_workspace_id` and `finruntime_connection_id` claims derived from consent. The backend checks the issuing client, current membership, token and grant scopes, expiry and revocation. Provisioning that identity-provider integration and running the real Claude consent flow require the selected provider and a reachable HTTPS deployment. [Claude connector setup](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp), [MCP authorization](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization)

## Verify

From `apps/api`, run `uv run pytest -q` and `uv run ruff check`. Supply `FINRUNTIME_TEST_MIGRATION_DATABASE_URL` and `FINRUNTIME_TEST_DATABASE_URL` to include integration tests. Use a disposable database and the restricted `finruntime_runtime` role. The fixture applies the migrations, grants runtime permissions, and provisions synthetic test rows. The identity provider is simulated in tests with signed tokens and the application’s production verification path.

From the workspace root, run `npm --prefix packages/contracts ci` and `npm --prefix packages/contracts run generate` to refresh the frontend contract.

## Cloudflare hosting

The Cloudflare deployment serves the web build and routes the API and MCP over the same origin. See the [Cloudflare build, verification and deployment instructions](infra/cloudflare/README.md).

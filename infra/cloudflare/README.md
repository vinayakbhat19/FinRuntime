# FinRuntime on Cloudflare

The Worker serves the production React build and runs FastAPI in a Cloudflare Container. `/api`, the browser callback, `/mcp`, OAuth resource metadata and health checks share one origin. PostgreSQL holds all business data, sessions and event history. The container can stop when idle. The launch configuration uses one logical API instance. [Cloudflare Containers](https://developers.cloudflare.com/containers/) · [Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/binding/)

## Free demo Worker

`npm --prefix infra/cloudflare run demo:deploy` builds the React app in demo mode and publishes the `finruntime-demo` Worker on the free plan. It serves the frontend as static assets and returns 404 for API and MCP paths. The demo uses synthetic data in the browser to show the workspace, forecasts, and human review. The banner describes the simulated assistant activity and reset-on-refresh behavior. The production Worker uses the live build and its separate configuration. [Static asset pricing](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/)

## Build and verify locally

From the repository root, with a running Docker engine and a supported Node.js release:

```sh
npm --prefix apps/web ci
npm --prefix apps/web test
npm --prefix apps/web run build
npm --prefix infra/cloudflare ci
npm --prefix infra/cloudflare run check
```

Run the Python suite against a disposable, migrated PostgreSQL database using the URLs described in the [root README](../../README.md#verify). For the Cloudflare path, run `npm --prefix infra/cloudflare run dev -- --env-file /path/to/local.vars` with the required settings from [wrangler.jsonc](wrangler.jsonc). Use `http://localhost:8787` as `FINRUNTIME_PUBLIC_URL` for that check and a database address reachable inside the Docker container. A browser login also requires a callback registered for that origin.

## Configure and publish

1. Sign in to the intended Cloudflare account with access to Workers, Containers and the registry. The API container requires the Workers Paid plan. Use `npm --prefix infra/cloudflare run auth` to check which account Wrangler can access. Select the `workers.dev` hostname or configure the intended custom domain before registering OAuth clients. Set `FINRUNTIME_PUBLIC_URL` to the exact HTTPS origin without a trailing slash. [Container deployment](https://developers.cloudflare.com/containers/guides/deploy/) · [Container pricing](https://developers.cloudflare.com/containers/platform/pricing/)
2. Provision managed PostgreSQL and test connectivity from the container. Use TLS with hostname verification and a restricted `finruntime_runtime` role. Apply Alembic and [grant_runtime.sql](../grant_runtime.sql) with the migration identity before rollout. Keep that identity outside the Worker. Prefer the database provider’s direct connection endpoint for the current transaction-scoped tenant context. [Container outbound networking](https://developers.cloudflare.com/containers/configuration/outbound-traffic/)
3. Register the browser OIDC client with the exact `<origin>/api/v1/auth/callback` URL. Register the approved Claude connector client and configure the MCP audience and consent-bound claims described in the [root README](../../README.md#identity-and-oauth). Supply the required Worker settings in an untracked JSON file from the secret manager. This deployment enables self-service workspace creation after browser sign-in. The identity provider controls account registration and who may use the browser client. For a limited pilot, restrict access to the assigned users at the provider. [Cloudflare runtime secrets](https://developers.cloudflare.com/containers/examples/env-vars-and-secrets/)
4. Build and review the release, then run `npm --prefix infra/cloudflare run deploy -- --secrets-file /absolute/path/to/release-secrets.json`. Check `/healthz`, `/readyz`, browser login, independent approval in the workspace, and the real Claude consent → read → propose flow from the deployed origin. Use only approved synthetic data in the demo.

## Supabase and Clerk settings

Use a dedicated Supabase project for FinRuntime. Disable the project's Data API because FastAPI is the application API. Use the direct PostgreSQL endpoint for migrations and runtime where reachable. The Supabase session pooler on port 5432 is the IPv4 alternative. Use `finruntime_runtime.<project-ref>` as the pooler username for the application role. Keep the migration connection out of Cloudflare. Verify the server certificate with `sslmode=verify-full` and the project CA available to the client. [Supabase PostgreSQL connections](https://supabase.com/docs/guides/database/connecting-to-postgres) · [Supabase Data API security](https://supabase.com/docs/guides/api/securing-your-api)

In Clerk, enable sign-up with verified email and sign-in by email verification code. Use Clerk's hosted Account Portal and register a confidential OAuth application for the FinRuntime browser callback. Enable the `openid` scope and require S256 PKCE. Start with the endpoints from the instance's `/.well-known/oauth-authorization-server` document. [Clerk email authentication](https://clerk.com/docs/guides/configure/auth-strategies/sign-up-sign-in-options) · [Clerk OAuth and OIDC](https://clerk.com/docs/guides/configure/auth-strategies/oauth/single-sign-on)

| Cloudflare setting | Source |
| --- | --- |
| `FINRUNTIME_PUBLIC_URL` | The chosen Cloudflare HTTPS origin. Register `<origin>/api/v1/auth/callback` in Clerk. |
| `FINRUNTIME_DATABASE_URL` | Supabase PostgreSQL connection URL for the restricted runtime role. Use the `postgresql+psycopg://` scheme. |
| `FINRUNTIME_ISSUER`, `FINRUNTIME_JWKS_URL` | Clerk metadata fields `issuer` and `jwks_uri`. |
| `FINRUNTIME_OIDC_AUTHORIZATION_URL`, `FINRUNTIME_OIDC_TOKEN_URL` | Clerk metadata fields `authorization_endpoint` and `token_endpoint`. |
| `FINRUNTIME_WEB_CLIENT_ID`, `FINRUNTIME_OIDC_CLIENT_SECRET` | Credentials for the confidential Clerk OAuth application. |
| `FINRUNTIME_WEB_AUDIENCE` | The separate FinRuntime REST audience, distinct from the browser client ID and the MCP resource URL. |
| `FINRUNTIME_CONNECTOR_CLIENT_IDS` | JSON array of separately authorized MCP clients. Use `[]` until a connector is configured. |

For browser sign-in acceptance, check that Clerk returns the configured issuer, the browser client ID as audience, and the original nonce in its signed ID token. Then test verified email → create workspace → returning sign-in. Clerk can issue MCP access tokens with a resource audience and custom scopes. The current FinRuntime connector also requires the signed `finruntime_workspace_id` and `finruntime_connection_id` claims. Confirm that binding before granting any Claude access. [Clerk MCP registration](https://clerk.com/docs/guides/ai/mcp/register-with-cli) · [Clerk OAuth token verification](https://clerk.com/docs/guides/configure/auth-strategies/oauth/verify-oauth-tokens)

## Local acceptance scope

The local verification passed 19 backend tests on PostgreSQL 17, 13 frontend tests, and the production web build. Wrangler built the deployment in a dry run. The local Worker also served the SPA and routed a browser-session smoke test through the API container to PostgreSQL. The smoke test verified readiness, forecast confirmation and reload, committed events, and logout. A separate check verified OAuth resource metadata and that anonymous MCP requests were denied.

| Workflow | Local coverage |
| --- | --- |
| Identity and workspace | Simulated provider callbacks with signed tokens, workspace creation and selection, tenant access and logout |
| Records, rules and governance | Module and record proposals, typed fields, thresholds, pinned policy versions, independent execution, rejection, audit, freeze and resume |
| Finance engines | Synthetic actuals publication, budget variance, and deterministic forecast preview and save |
| Claude path | Scoped MCP protocol, proposal creation, module changes and draft submission through human review, and revocation with pending proposal cancellation |
| Workspace UI | Production bundle, inline review, existing deep links, and manual module creation with the connector revoked using frontend fixtures |

The one-page UI has budget variance and forecast controls. A manual budget editor and synthetic actuals publication form have no entry in that page. Synthetic actuals publication is available through the manual API, and budget proposals are available through REST and MCP. The broader roadmap includes staged CSV import, reconciliation, export and advanced workflow automation. Public OAuth, deployment and hosted recovery require the actual environment.

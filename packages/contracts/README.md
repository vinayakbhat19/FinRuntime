# FinRuntime backend contract

Antigravity owns `apps/web`. Codex owns the API, database migrations, runtime infrastructure and this contract. The frontend reads these wire types through its live API adapter. The generated [OpenAPI](openapi.json) and [TypeScript](types.ts) describe the current wire format. Use `components["schemas"]` in TypeScript and use `paths` for endpoint signatures. Regenerate with `npm --prefix packages/contracts run generate` when the server contract changes.

## Authentication and workspace selection

| Action | Integration |
| --- | --- |
| Sign up or sign in | Both entry pages navigate the browser to `GET /api/v1/auth/login`. Render credential entry at the identity provider. A successful callback sets the session cookie and redirects to `/onboarding`. |
| Check session | `GET /api/v1/auth/session` returns the internal user ID and expiry as Unix seconds, or 401. |
| Create or choose a workspace | Check the session first, then use `GET /api/v1/workspaces` to load active memberships. On first use, collect the workspace name and dataset. `POST /api/v1/workspaces` requires an authenticated browser session and signup enabled. It accepts `dataset: "empty" | "synthetic"`. Open `/app/{id}` with the ID returned by a successful creation. Returning users open or select an existing workspace. |
| Sign out | `POST /api/v1/auth/logout` revokes that browser session and clears its cookie. |
| Browser API calls | Use same-origin cookies. Unsafe requests need the application origin, which modern browsers send in `Origin`. Workspace REST routes also accept the configured OAuth access-token audience for clients that use Bearer authentication. |

## Workspace routes

All routes below use `/api/v1/workspaces/{workspace_id}`.

| UI use | Routes and fields |
| --- | --- |
| Shell | `GET /me`, `GET /capabilities`, `GET /settings`. Membership exposes `roles[]` and `permissions[]`. Capability kinds are filtered to the caller. |
| Overview and finance | `GET /overview`, `GET /actuals`, `GET /budgets`, `GET /budgets/variance?period=YYYY-MM-01`. Approved data is labeled with snapshot or budget version. Cash figures can be null in a new workspace. Positive expense variance is overspend. Percent variance is null for a zero allocation. |
| Forecasts | `POST /analytics/forecast/preview`, `GET /forecasts`, `GET /forecasts/{id}`. Use returned rows, warnings and hashes. Money and growth rates are decimal strings. Supplying an approved `source_snapshot_id` pins the immutable snapshot used as provenance for the explicit assumptions. |
| Module builder | `POST /models/validate`, `GET /modules`, `GET /modules/{id}`. Module definitions have typed fields and support one required money-field threshold rule. |
| Records and policies | `GET /modules/{id}/records`, `GET /records/{id}`, `GET /policies`. A policy ID is its module ID. Records carry the original schema revision and submission policy evaluation. |
| Proposals | `POST /proposals/preview`, `POST /proposals`, `GET /proposals`, `GET /proposals/{id}`, `POST /proposals/{id}/decision`, `POST /proposals/{id}/cancel`. Use `proposal_id`, `required_roles`, and `eligible_actions`. Send the exact `expected_payload_hash` with a decision. A manually created forecast save or draft record may return `self_confirm`, which binds confirmation to the browser session that created it. Assistant proposals and other changes require independent review. Read committed result IDs from `result.id`. Keep the same idempotency key for identical retries. |
| Status refresh | `GET /events?after=0` returns an authorized poll page. Advance `after` to the latest returned `sequence`. Refetch affected resources after each event. Also refresh on tab focus and after mutations. Proposal events may carry `proposal_origin` for an assistant-arrival notice. Connection access, grants and revocations are owner-visible events. Authorized connector requests record access once per 30-minute interval. |
| Connections | Owners use `GET /connections`, `POST /connections` and `POST /connections/{id}/revoke`. Grant creation needs a configured OAuth client, explicit scopes and confirmation. The provider must still issue the matching signed workspace and connection claims. |
| Governance | `POST /admin/freeze` freezes mutations immediately. To resume, use a `workspace.unfreeze` proposal with the workspace ID, current `security_version`, and `payload: {"action":"unfreeze"}`. `POST /admin/bootstrap-reviewer` is a one-time owner browser-session action for a distinct provisioned issuer subject. `GET /audit` returns metadata and revision references. |
| Health | `GET /healthz` and `GET /readyz` are at the origin root. |

Creation proposals omit target metadata; editing proposals supply the current target ID and version. An initial budget or actuals snapshot omits both. Supported kinds include `forecast.save`, `module.create`, `module.update`, `record.create`, `record.update`, `record.transition`, `policy.update`, `budget.update`, `actuals.replace`, and `workspace.unfreeze`.

Lists return `{ items, next_cursor }`; pass the cursor as `cursor`, except event sequences use `after`. Errors include `code`, `message`, optional `field_path` and `correlation_id`. Refetch proposal or target state after a conflict. With Vite, keep browser and API requests on the same origin through the dev proxy. Use a single origin for the deployed frontend and backend as well.

## One workspace page

This updates the navigation and review flow in master PRD/SRD sections 5.3 and 11.2–11.4. Antigravity owns the workspace UI. The browser integration uses the existing REST responses and generated types.

- Make **Workspace** the single entry after onboarding. Start with the workspace name, a short explanation that people can manage records, rules, budgets and forecasts here, and the actions available to the signed-in member. In an empty workspace, surface a first action such as creating a module. Keep the workspace switcher and account controls accessible.
- Show **Records and rules**, **Budgets and forecasts**, and **Workspace settings** as in-page sections. Open module builders, record forms, policy and budget edits, forecast previews, activity and authorized settings in the page or a panel. Load the data for the opened section on demand. Use approved modules and `/me.permissions` to show relevant options. Put Claude setup and connection status on the same page. Manual tools work with Claude disconnected.
- Put the workspace destinations in one sidebar that becomes a scrollable navigation strip on narrow screens. Use `/app/{workspace_id}/overview#workspace-…` links to open and focus the matching panel while preserving drafts and other open sections. Keep existing detail links and proposal links compatible.
- Populate the dashboard with approved financial data and the proposals and audit events the current role can see. Use the month range to filter the cash chart and cash summary together. Keep review links inside the workspace.
- Show a persistent **Needs your review** notice in the workspace header when an eligible review is pending. Open the review beside the affected module, record, policy, budget or forecast. For a proposed new resource, anchor the card to the section where it would appear. The card shows the source, reason, exact before/after values, warnings, expiry and status. Use the author-facing **Awaiting review** state when the user can see the proposal but cannot decide it. Label the source **Connected assistant** unless the UI can establish that the connection belongs to Claude.
- Use `GET /proposals?status=pending` on entry and follow `next_cursor` as needed. Use `kind` and `target_id` to place a proposal, with `payload.module_id` for record creation and the record lookup for a record submission. `proposal.created` events use the proposal ID as `resource_id`. Refresh the list on proposal events and tab focus. Open legacy `approval_url` links from Claude and bookmarks through the same in-workspace review panel.
- Use `required_approval` and `eligible_actions` from the latest proposal to render controls. For `self_confirm`, show **Confirm & save** in the originating browser session. For independent review, use **Approve change** and **Reject change** for the eligible reviewer. Keep approved values visible while a proposal is pending. Refresh the affected data after a committed response and use `result.id` to open the saved resource. Show expiry, stale proposals and failures in the review panel.

### Manual and Claude workflows

Both entry points use the same proposal types and execution rules. Claude can view permitted data and preview forecasts via MCP. For changes, it sends a proposal and gets an `approval_url` that opens the human review. Tool access depends on the user’s membership, enabled grant and token scopes. Connection consent, freeze/resume and business record approval decisions are handled by people in the workspace.

| Workspace panel | Claude MCP tools |
| --- | --- |
| Records and rules | `propose_module_creation`, `propose_module_update`, `propose_policy_update`, `propose_record_creation`, `propose_record_update`, `propose_record_submission` |
| Budgets and forecasts | `propose_budget`, `run_forecast`, `propose_forecast_save` |

The new tools use existing scopes. `propose_module_update` requires `module:propose` and `propose_record_submission` requires `record:propose`. A record submission proposes the `submit` transition. After independent review of the proposal, the current business rule determines the record’s resulting status. Synthetic actuals publication uses the manual workflow with `actuals:propose`. Extending it to Claude requires a coordinated connector scope change.

Frontend acceptance should cover a new user setting up a module manually, a Claude proposal opening in the context of that module, an eligible reviewer approving it in place, and the updated module appearing after the commit. Cover rejection with the existing resource unchanged, older deep links, and manual operation after revoking Claude access. For the forecast confirmation fixture, return a forecast reference with `id`, `type` and `version` so the same result link works in the demo and live workspace.

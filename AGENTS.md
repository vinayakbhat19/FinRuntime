# FinRuntime workspace ownership

- Codex owns `apps/api`, `packages/contracts`, and backend infrastructure.
- Antigravity owns `apps/web` and frontend tests.
- Coordinate wire changes in `packages/contracts` before either side updates the shared integration. Use the generated OpenAPI and TypeScript files in that directory.
- Use the master PRD/SRD as the design baseline. Document and coordinate changes to the baseline. Keep development fixtures out of deployed business paths.

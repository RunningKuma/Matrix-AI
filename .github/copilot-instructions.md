## Backend Overview
- FastAPI boots from `backend/run.py` and `app.main:app`; `.env` is loaded early and `app/utils/timezone_patch.py` must import before any Tortoise models to strip tzinfo for openGauss.
- `app/database.py` uses Tortoise with `NoUnlistenConnection` to dodge unsupported `UNLISTEN`; keep `connections.default.credentials` in sync with `.env` and call `ensure_user_table()` when wiring new lifespans.
- Assignment data persists JSON blobs as strings (`AssignmentCode.sample_input`, `submit_code` payloads); always `json.dumps(..., ensure_ascii=False)` on writes and convert via `app/utils/assign.listStrToList` on reads to satisfy Pydantic schemas.
- AI endpoints in `app/routers/ai.py` wrap `AIAnalysisGenerator`; they expect `Analysis` rows to store JSON via `.model_dump_json()`, and `AssignmentController.submit_code` clears caches with a `ThreadPoolExecutor` to avoid event loop reuse—extend those tasks with the same pattern.
- `Playground.run_code` requires `firejail` on non-Windows and only compiles C++ via g++/gcc; keep temp-dir isolation and tighten resource flags through `_get_firejail_args` when adding languages.

## Frontend Overview
- Angular 20 uses standalone components (`app.ts`) and lazy routes in `app.routes.ts`; new pages should mirror the `loadComponent` pattern for tree-shaking.
- REST calls go through `api/util/api-http.service.ts`, which auto-prefixes `/api`, dedupes requests, and offers `cacheTTL` plus Promise helpers—reuse it instead of raw `HttpClient`.
- Services like `services/course/course-api.service.ts` and `services/assign/assign.service.ts` centralise API error handling via `NotificationService`; keep responses returning `of([]|undefined)` on failure to preserve consumer safety.
- Monaco bundling is opinionated: `scripts/fix-monaco-editor.js` strips CSS imports on install and `scripts/clean-monaco.js` prunes languages during `pnpm run publish`; include new assets under `angular.json` assets instead of ad-hoc copies.

## Workflows & Tooling
- Backend dev: `cd backend && python run.py`; ensure `OPENAI_*` and `DB_*` env vars are set (see `backend/.env.example`) before hitting AI or database paths.
- Frontend dev: `cd frontend && pnpm install && pnpm start`; `angular.json` already wires `proxy.conf.json` so `/api` calls reach the FastAPI server on :8000.
- Production build runs `pnpm run publish`, which chains `build` and Monaco cleanup; deploying manually or via CI expects output under `frontend/dist/matrix-ai-frontend/`.
- GitHub Actions workflow `.github/workflows/deploy-matrix-ai-on-loongarch.yml` targets a self-hosted Loongson box, SCPs frontend/dist and backend files, installs Python deps, and restarts `run.py`; keep secrets and paths aligned if you adjust deployment steps.

## Patterns & Pitfalls
- Always `prefetch_related("assignments__submissions")` when returning courses; `AssignDBtoSchema` assumes submissions are already in memory.
- Deadlines arrive as ISO strings; `AssignmentController.set_assignment` converts blank strings to `None` and expects `testSample` JSON—frontends must send strings, not objects.
- AI endpoints guard deadlines and submission presence; return `HTTPException` 400/403 to signal “too early” or “not submitted” so the Angular client can surface friendly toasts.
- Database schema was tuned for openGauss; avoid LISTEN/UNLISTEN, store datetimes as naive UTC, and keep default admin user (`UserMatrixAI`) intact for AI profiling jobs.
- Tests are minimal (`backend/tests/test_api.py`); verify major flows manually or add FastAPI/AIOHTTP tests when touching routing, and remember the sandbox requires `firejail` in CI.

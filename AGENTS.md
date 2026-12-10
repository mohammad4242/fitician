# AGENTS.md

## Project

Fitician is an AI-powered fitness and nutrition companion. The monorepo contains the following components.

- `backend/` — Python 3.12, FastAPI, SQLAlchemy, Alembic, PostgreSQL
- `frontend/` — React 19, TypeScript, Vite, Vitest, Oxlint
- `mobile/` — Expo, React Native, native platform builds
- `packages/fitician-core/` — platform-neutral shared client package
- `agent-service/` — provider execution and diagnostics
- `ops/` and `contracts/` — CI, operations, and API contract artifacts

See the [engineering guide](docs/engineering/guide.md) for service boundaries and verification commands.

## Setup

### Backend

```bash
cd backend
uv sync
cp ../.env.example .env   # edit values; keep OPENCODE_ZEN_API_KEY out of git
```

### Frontend

```bash
npm ci
npm run build:core
```

### Services (PostgreSQL + backend)

```bash
docker compose up --build
```

The compose stack runs `alembic upgrade head` before starting the backend. The Docker
init script (`docker/postgres/init/01-create-test-db.sql`) creates the `fitician_test`
database used by the test suite.

## Commands

### Backend

| Task | Command |
|---|---|
| Dev server | `uv run uvicorn app.main:app --reload --port 8001` |
| Lint | `ruff check` |
| Format | `ruff format` |
| Typecheck | `mypy` |
| Test | `pytest` |
| Migrations | `alembic upgrade head` |
| Autogenerate migration | `alembic revision --autogenerate -m "msg"` |
| Seed exercises | `python -m app.exercises.seed` |
| Import exercise dataset | `python -m app.exercises.free_exercise_db_import --source-root <path>` |
| Dry-run 5 owner videos | `python -m app.exercises.owner_video_import --dry-run --source-root ../exercise-import/raw --limit 5 --report var/imports/owner-video/dry-run-5.json` |
| Import all owner videos | `python -m app.exercises.owner_video_import --apply --source-root ../exercise-import/raw --report var/imports/owner-video/full-import.json` |
| Grant admin | `python -m app.admin.grant_admin <email>` |

### Frontend

| Task | Command |
|---|---|
| Dev server | `npm run dev` |
| Build | `npm run build` |
| Lint | `npm run lint` |
| Test | `npm run test` |
| Preview | `npm run preview` |

## Workflow

- Work in small, logical steps and run relevant checks after each step.
- When the user explicitly requests autonomous, end-to-end, or "continue until finished"
  execution, continue through every required step without waiting for intermediate approval.
- Progress updates must describe completed work or current verification; they must not end the
  turn while safe, in-scope implementation work remains.
- Stop early only for a genuine blocker that requires user authority, a material product choice,
  or an unavailable external dependency.

## Persistent Development Branch & Local-First Policy

- Use `dev/fitician-workbench` for regular frontend and backend development. For an explicitly
  scoped task, stay in the Worktree and branch named by the user. Create or switch branches only
  with the user's explicit permission. Do not develop directly on `main`.
- Implement and verify changes locally first. Local commits are allowed. For hot reload, run
  `npm run dev --workspace frontend` from the repository root and open the URL printed by Vite.
  Use the local Compose backend or run `uv run uvicorn app.main:app --reload --port 8001` from
  `backend/` with local dependencies running. Both options serve Vite's default API proxy.
- Push, create a pull request, merge, or deploy only with the user's explicit permission.
  This also applies to autonomous tasks. When the user says «Push کن و PR بساز», push the
  ready changes together from `dev/fitician-workbench` and open one pull request against
  `main`. Merge and deployment require separate authorization.

## Key Architecture Notes

### Backend

- **Settings** (`app/config.py`): loaded from a `.env` file in the current working
  directory. Run backend commands from `backend/` so it picks up `backend/.env`.
  `app_env` controls cookie security: `production` requires HTTPS, secure cookies,
  and the `__Host-fitician_session` cookie name.
- **App entrypoint** (`app/main.py`): `app = create_app()`. The lifespan handler
  creates an `httpx.AsyncClient` stored on `app.state.zen_http_client` for the
  OpenCode Zen API.
- **Modules** include `auth`, `profile`, `workouts`, `nutrition`, and `program_conversations`.
  Nutrition routers are assembled in `app/nutrition/router.py`. Program conversations keep HTTP
  handlers, schemas, and service logic in separate modules.
- **Exercise import** (`app/exercises/free_exercise_db_import.py`): requires
  `--source-root` pointing to a directory containing `data/exercises.json`,
  `videos/male`, `videos/female`, `thumbnails/male`, `thumbnails/female`.
  Each exercise needs at least one local video asset. Uses
  `CuratedExerciseTranslator` by default; pass `--dry-run` to skip translation.
  Reports are written with `--report <path>`.
- **Exercise seed** (`app/exercises/seed.py`): loads 16 curated exercises with
  Persian translations and GIFs from `app/exercises/seed_data.py`.
- **Admin grant** (`app/admin/grant_admin.py`): promotes an existing user to
  admin by email. Admin routes are under `/admin/*`.
- **Test DB** (`tests/conftest.py`): uses `TEST_DATABASE_URL` env var
  (default `postgresql+psycopg://fitician:fitician@localhost:5432/fitician_test`).
  A session-scoped fixture runs `alembic upgrade head` automatically. Each test
  gets a transaction that rolls back. The fixture recreates the test schema at session start.
  For work on the isolated `clean` Worktree, set URLs for test, development, and benchmark
  databases to port `15432` and Redis to port `16379` before running checks.
- **Media**: stored in `var/media/` (gitignored). Served at `/media` via
  `StaticFiles`. Import copies files by SHA-256 hash into `var/media/free-exercise-db/`.
- **AI provider**: `app/ai/provider.py` defines the `WorkoutPlanModelProvider`
  protocol. `opencode_zen.py` is the real implementation; `fake_provider.py` is
  for tests. The HTTP client is created in the app lifespan and configured with
  `OPENCODE_ZEN_PROXY_URL` support.

### Frontend

- **Vite proxy** (`vite.config.ts`): `/api` and `/media` are proxied to
  `http://localhost:8001` during dev. No proxy needed in production (served by
  the same backend).
- **Tests** (`vitest.config` in `vite.config.ts`): jsdom environment, globals
  enabled, setup file at `src/test/setup.ts`.
- **i18n**: `src/i18n/` with `i18next` and `react-i18next`. Persian (fa) is the
  primary language.
- **Routing** (`src/App.tsx`): React Router v7 with nested routes. Route guards:
  `GuestRoute` (login/register), `ProtectedRoute`, `AdminRoute`, `OnboardingRoute`,
  `CompletedProfileRoute`.

## Conventions

- Backend: ruff line-length 100, target py312, select `E F I B UP`. mypy strict
  with pydantic plugin.
- Frontend: TypeScript strict, `verbatimModuleSyntax`, `noUnusedLocals`,
  `noUnusedParameters`. Oxlint with react and typescript plugins.
- Exercise slugs are generated as `fedb-<source_id>-<normalized_name>` for
  imported exercises, or manually defined for seeded exercises.
- Never commit `backend/.env` or any real API keys.

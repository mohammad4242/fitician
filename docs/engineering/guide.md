# Fitician engineering guide

## Architecture and project structure

| Location | Responsibility |
| --- | --- |
| `backend/app/` | FastAPI contracts, domain services, authorization, SQLAlchemy persistence, and worker entry points |
| `backend/alembic/` | Versioned PostgreSQL schema and data migrations |
| `agent-service/` | Separate provider execution, authentication, and runtime diagnostics service |
| `frontend/` | React web client, public SSR and prerendering, and the member PWA |
| `mobile/` | Expo and React Native clients, native integrations, and release validation |
| `packages/fitician-core/` | Platform-neutral client types, calculations, translations, and domain helpers |
| `contracts/` | OpenAPI snapshot and the source of the generated client types |
| `ops/` | CI classification, deployment and maintenance scripts, and operational contract tests |

A typical member request reaches the FastAPI router after authentication and origin checks. The router
validates incoming data, calls a domain service, and maps known domain failures to stable response
codes. Services own business rules and transaction boundaries. SQLAlchemy loads and writes state,
with PostgreSQL constraints protecting data across requests and workers. React and React Native
consume the same API and reuse logic from `@fitician/core`.

Nutrition HTTP routes are assembled by `backend/app/nutrition/router.py` from the modules in
`nutrition/routers/`. That assembly preserves route order, shared tags, and the compatibility
imports used by router tests. Program conversations use separate HTTP handlers, request and response
schemas, and messaging service code. The service checks review ownership and assignment, resolves
review lineages, and writes messages idempotently.

The member web shell uses `frontend/src/seo/appSeo.ts`. Public pages use the full SEO registry
during prerendering and can load it on demand in development. Member routes receive
`noindex, follow`, and the service worker excludes the registry from its precache.

## Dependency and coding guidelines

- Keep Core free of Node.js and browser or React Native platform globals. Put transport and storage
  behind platform adapters. Build Core from the workspace root before type-checking or testing clients.
- Generate API types with `npm run generate:openapi` after an intentional wire contract change.
  Check the review diff for route, operation, schema, and security changes. Keep the existing
  component identities during module moves.
- Keep HTTP status mapping near the router. Raise domain errors with stable codes, preserve rollback
  behavior, and avoid sending provider responses or private user details to callers or diagnostics.
- Use aware UTC instants for timestamps and expiry. Use the member's IANA timezone for calendar-day
  calculations tied to a member. Use a fixed test instant around midnight to exercise both dates.
- Use Ruff and strict MyPy for Python. Use strict TypeScript and Oxlint for web code. Follow the
  existing module patterns and keep regression tests on the production entry points.
- Give sensitive routes explicit authentication and role or ownership checks. Cookie mutations
  require trusted origins when exposed to the browser. Shared mutation dependencies handle valid
  mobile bearer tokens separately. Check both API metadata and runtime enforcement.
- Keep worker module paths discoverable by CI. Review dependency updates for effects on Google
  authentication, platform builds, and patched archives under `vendor/`.

## Database guidelines

Check PostgreSQL's actual indexes before adding a migration. Consider leading column order, partial
predicates, and whether an existing primary or unique key already serves the lookup. Update ORM
metadata alongside new schema migrations, keep downgrades reversible, and exercise historical
round trips. The bundle-to-selected-plan foreign key uses named deferred DDL for SQLAlchemy table
ordering while retaining the existing PostgreSQL constraint and deletion policy.

Batch reads for collections and use a query budget test to detect per-row database round trips.
Keep reads constrained to the relevant owner or lineage. Use unique constraints and atomic inserts
for work that can be retried or run concurrently.

## Development and testing

Use a supported Node version from the root `package.json`, Python 3.12 for production parity, uv,
Docker Compose, and the Android SDK and JDK configured for Expo when building native code. Run
`npm ci` and `npm run build:core` from the repository root. Run Python commands from the relevant
service directory.

Before running Backend tests or migrations, configure and verify the database host, port, and test
database. The pytest fixture recreates the test schema. The nutrition suite also seeds its dedicated
audit database, and workout benchmark tools use a separate database configuration. When working in
the isolated `clean` Worktree, use its PostgreSQL port 15432 and Redis port 16379 for every process
that connects to those services. Keep credentials in the process environment.

| Gate | Command |
| --- | --- |
| Backend static checks | From `backend/`, run `uv run ruff check app tests`, `uv run ruff format --check app tests`, and `uv run mypy app`. |
| Backend tests | From `backend/`, run `uv run pytest` for focused checks. For the CI partition use `uv run python ../ops/run-backend-test-shard.py --total 4 --index 0` for each index 0 through 3. Use a shared fresh manifest path with `--manifest` to validate consistent collection. |
| Agent | From `agent-service/`, run `uv run pytest`, `uv run mypy app`, `uv run ruff check .`, and `uv run ruff format --check .`. |
| Core and contracts | Run `npm run build:core`, `npm run test:core`, `npm run check:openapi`, and `npm run test:contracts`. The Core build includes source and test type checks. |
| Web | Run `npm run lint --workspace frontend`, `npm run test --workspace frontend`, and `npm run build --workspace frontend`. The build includes TypeScript, client build, SSR, and prerendering. |
| Mobile | Run `npm run typecheck:mobile`, `npm run test --workspace @fitician/mobile`, `npm run test:native --workspace @fitician/mobile`, and `npm run test:mobile:foundation`. Run the validation and dependency audit scripts before native release work. |
| Android | Run `CI=1 EXPO_NO_TELEMETRY=1 npm run prebuild --workspace @fitician/mobile -- --platform android --no-install` from the root, then `./gradlew :app:assembleDebug` from `mobile/android`. Verify `app/build/outputs/apk/debug/app-debug.apk` after Gradle completes. |
| Ops | Run `python -m pytest -q ops/tests` with the Ops test dependencies and Docker Compose available. Run `npm run security:secrets` from the root. |

The default local web server uses Vite on port 5173 and the API on port 8001. From the repository
root, `npm run dev --workspace frontend` starts Vite. Run the Backend in local Compose or use
`uv run uvicorn app.main:app --reload --port 8001` from `backend/` with the local services running.

from __future__ import annotations

import os
import subprocess
import tempfile
import unittest
from datetime import UTC, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "ops/deploy-regional.sh"
OLD = "a" * 40
NEW = "b" * 40


class RegionalDeployTests(unittest.TestCase):
    def setUp(self) -> None:
        scratch = ROOT / ".codex-tmp"
        scratch.mkdir(exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(dir=scratch)
        self.addCleanup(self.temp.cleanup)
        self.app = Path(self.temp.name)
        self.bin = self.app / "bin"
        self.bin.mkdir()
        self.releases = self.app / "releases"
        self.old_release = self.releases / OLD
        self.new_release = self.releases / NEW
        self.old_release.mkdir(parents=True)
        self.new_release.mkdir()
        self.old_contract = self.old_release / "compose.prod.iran.yaml"
        self.old_contract.touch()
        self.contract = self.new_release / "compose.prod.iran.yaml"
        self.contract.touch()
        (self.app / ".regional-iran-active-contract").write_text(
            str(self.old_contract) + "\n"
        )
        (self.app / ".regional-germany-active-contract").write_text(
            str(self.old_contract).replace("iran", "germany") + "\n"
        )
        (self.app / ".scalability-foundation-accepted").write_text(
            "foundation_version=1\n"
            f"image_tag={OLD}\n"
            "evidence_run_id=12345\n"
            f"accepted_at={datetime.now(UTC).isoformat()}\n"
        )
        (self.app / ".env").write_text(
            f"IMAGE_TAG={OLD}\nFRONTEND_IMAGE_TAG={OLD}\n"
            f"BACKEND_API_IMAGE_TAG={OLD}\nWORKER_IMAGE_TAG={OLD}\n"
            f"AGENT_IMAGE_TAG={OLD}\nDOCKERHUB_USERNAME=example\n"
            "AGENT_PRIVATE_VALUE=synthetic-no-log\n"
            "POSTGRES_VOLUME_NAME=pg-data\n"
            "REDIS_VOLUME_NAME=redis-data\nCADDY_DATA_VOLUME_NAME=caddy-data\n"
            "CADDY_CONFIG_VOLUME_NAME=caddy-config\nAGENT_HOME_VOLUME_NAME=agent-home\n"
        )
        self.original_env_mode = (self.app / ".env").stat().st_mode & 0o777
        (self.new_release / "backup-production.sh").write_text(
            "#!/bin/sh\nprintf 'backup-production.sh\\n' >> \"$FAKE_CALLS\"\n"
            "exit ${FAKE_BACKUP_STATUS:-0}\n"
        )
        (self.new_release / "backup-production.sh").chmod(0o755)
        (self.new_release / "ops").mkdir()
        (self.new_release / "ops" / "diagnostics-release.py").write_text(
            (ROOT / "ops/diagnostics-release.py").read_text()
        )
        (self.new_release / "ops" / "verify-regional.sh").write_text(
            (ROOT / "ops/verify-regional.sh").read_text()
        )
        for name in ("check-db-connection-budget.py", "check-runtime-capacity.py"):
            path = self.new_release / "ops" / name
            path.write_text(
                "#!/usr/bin/env python3\nimport os, sys\n"
                "with open(os.environ['FAKE_CALLS'], 'a') as calls:\n"
                "    calls.write('PREFLIGHT ' + ' '.join(sys.argv) + '\\n')\n"
                "raise SystemExit(int(os.environ.get('FAKE_CAPACITY_STATUS', '0')) "
                "if 'runtime-capacity' in sys.argv[0] else 0)\n"
            )
            path.chmod(0o755)
        rolling = self.new_release / "ops" / "rolling-backend.py"
        rolling.write_text(
            "#!/usr/bin/env python3\nimport os, sys\n"
            "open(os.environ['FAKE_CALLS'], 'a').write('ROLLING ' + ' '.join(sys.argv[1:]) + '\\n')\n"
            "raise SystemExit(int(os.environ.get('FAKE_ROLLING_STATUS', '0')))\n"
        )
        rolling.chmod(0o755)
        self.calls = self.app / "calls"
        self.calls.touch()
        self.tags = self.app / "running-tags"
        self.tags.write_text(f"FRONTEND={OLD}\nAPI={OLD}\nWORKER={OLD}\nAGENT={OLD}\n")
        self.command(
            "chown",
            "#!/bin/sh\nprintf 'CHOWN %s\\n' \"$*\" >> \"$FAKE_CALLS\"\n",
        )
        self.command(
            "docker",
            r"""#!/usr/bin/env bash
if [[ "$1" == run && "$*" == *"--mount type=volume,source=agent-home,target=/home/agent,readonly"* ]]; then
  if [[ "$*" == *"target=/backup"* ]]; then
    if [[ "${FAKE_ARCHIVE_STATUS:-0}" != 0 ]]; then
      exit "$FAKE_ARCHIVE_STATUS"
    fi
    for arg in "$@"; do
      if [[ "$arg" == type=bind,source=* ]]; then
        archive_dir=${arg#type=bind,source=}
        archive_dir=${archive_dir%,target=/backup}
      fi
    done
    if [[ "$*" != *"--user $(id -u):$(id -g)"* ]]; then exit 2; fi
    mkdir -p "$archive_dir"
    [[ "$(stat -c %a "$archive_dir")" == 700 ]] || exit 3
    [[ "$(stat -c %u:%g "$archive_dir")" == "$(id -u):$(id -g)" ]] || exit 4
    printf 'mock auth archive\n' > "$archive_dir/auth-volume.tar"
    chmod 600 "$archive_dir/auth-volume.tar"
    printf 'AUTH_ARCHIVE_USER=%s\n' "$(id -u):$(id -g)" >> "$FAKE_CALLS"
    exit 0
  fi
  printf 'AUTH_DIGEST\n' >> "$FAKE_CALLS"
  count=$(grep -c '^AUTH_DIGEST$' "$FAKE_CALLS")
  if [[ "${FAKE_AUTH_CHANGED:-false}" == true && "$count" -gt 2 ]]; then
    printf '%064d\n' 2
  else
    printf '%064d\n' 1
  fi
  exit 0
fi
if [[ "$1" == run && "$*" == *"--entrypoint python3"* && "$*" != *"target=/home/agent"* ]]; then
  printf '%s:%s\n' "$(id -u)" "$(id -g)"
  exit 0
fi
printf '%s\n' "$*" >> "$FAKE_CALLS"
if [[ "$*" == "ps -aq --filter volume=agent-home" ]]; then
  printf 'legacy-agent\n'
  if [[ "${FAKE_EXTRA_AUTH_CONTAINER:-false}" == true ]]; then
    printf 'stopped-agent\n'
  fi
elif [[ "$*" == "ps -q --filter volume=agent-home" ]]; then
  printf 'legacy-agent\n'
elif [[ "$*" == *" ps -q "* ]]; then
  for arg in "$@"; do service=$arg; done
  printf 'container-%s\n' "$service"
elif [[ "$*" == *"config --format json"* ]]; then
  if [[ "${COMPOSE_PROJECT_NAME:-}" == fitician_de ]]; then
    printf '{"services":{"agent-service":{"image":"example/fitician-agent:%s","volumes":[{"type":"volume","source":"agent-state","target":"/home/agent"}]}},"volumes":{"agent-state":{"name":"agent-home","external":true}}}' "$IMAGE_TAG"
  else
    printf '{"services":{"db":{"image":"postgres:18-alpine@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","environment":{"POSTGRES_DB":"fitician"}},"redis":{"image":"redis:8-alpine@sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"},"caddy":{"image":"caddy:2-alpine@sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"},"migrations":{"image":"example/fitician-backend:%s","environment":{"DATABASE_URL":"%s"}},"backend":{"image":"example/fitician-backend:%s","environment":{"DATABASE_URL":"%s"}},"backend-2":{"image":"example/fitician-backend:%s"},"scheduler":{"image":"example/fitician-backend:%s"},"food-photo-worker":{"image":"example/fitician-backend:%s"},"body-analysis-worker":{"image":"example/fitician-backend:%s"},"notification-worker":{"image":"example/fitician-backend:%s"},"frontend":{"image":"example/fitician-frontend:%s"}},"volumes":{"pg":{"name":"pg-data","external":%s},"redis":{"name":"redis-data","external":true},"caddy-data":{"name":"caddy-data","external":true},"caddy-config":{"name":"caddy-config","external":true}}}' \
      "$IMAGE_TAG" \
      "${FAKE_DATABASE_URL:-postgresql+psycopg://user:pass@db:5432/fitician}" \
      "$IMAGE_TAG" \
      "${FAKE_DATABASE_URL:-postgresql+psycopg://user:pass@db:5432/fitician}" \
      "$IMAGE_TAG" "$IMAGE_TAG" "$IMAGE_TAG" "$IMAGE_TAG" "$IMAGE_TAG" "$IMAGE_TAG" \
      "${FAKE_POSTGRES_EXTERNAL:-true}"
  fi
elif [[ "$*" == *"volume inspect"* ]]; then
  [ "${FAKE_AUTH_VOLUME_MISSING:-false}" != true ]
elif [[ "$*" == *"ps --status running -q caddy"* || "$*" == *"label=com.docker.compose.project=fitician_iran-diagnostics"* ]]; then
  :
elif [[ "$1" == ps ]]; then
  printf 'legacy-agent\n'
elif [[ "$*" == *"com.docker.compose.service"* ]]; then
  printf 'agent-service\n'
elif [[ "$*" == *"com.docker.compose.project"* ]]; then
  printf '%s\n' "${FAKE_LEGACY_PROJECT:-fitician-agent-source}"
elif [[ "$*" == *"RestartPolicy.Name"* ]]; then
  printf 'unless-stopped\n'
elif [[ "$*" == *"stop "* && "$*" == *"agent-service"* ]]; then
  exit "${FAKE_STOP_CANDIDATE_STATUS:-0}"
elif [[ "$*" == *"{{.Image}}"* ]]; then
  printf 'sha256:%064d\n' 3
elif [[ "$*" == *"image inspect"* ]]; then
  [ "${FAKE_IMAGE_PRESENT:-true}" = true ]
elif [[ "$*" == *"Config.Image"* ]]; then
  for arg in "$@"; do id=$arg; done
  service=${id#container-}
  [[ "$id" == legacy-agent ]] && service=agent-service
  case "$service" in
    frontend) tag=$(awk -F= '$1=="FRONTEND" {print $2}' "$FAKE_TAGS") ;;
    backend|backend-2) tag=$(awk -F= '$1=="API" {print $2}' "$FAKE_TAGS") ;;
    scheduler|food-photo-worker|body-analysis-worker|notification-worker) tag=$(awk -F= '$1=="WORKER" {print $2}' "$FAKE_TAGS") ;;
    agent-service) tag=$(awk -F= '$1=="AGENT" {print $2}' "$FAKE_TAGS") ;;
    *) tag=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa ;;
  esac
  if [[ "$service" == backend-2 && -n "${FAKE_SECOND_API_TAG:-}" ]]; then
    tag=$FAKE_SECOND_API_TAG
  fi
  case "$service" in
    frontend) image=${FAKE_RUNNING_PREFIX:-example}/fitician-frontend:$tag ;;
    backend|backend-2) image=${FAKE_RUNNING_PREFIX:-example}/fitician-backend:$tag ;;
    agent-service) image=${FAKE_RUNNING_PREFIX:-example}/fitician-agent:$tag ;;
    *) image=${FAKE_RUNNING_PREFIX:-example}/fitician-backend:$tag ;;
  esac
  printf '%s\n' "$image"
elif [[ "$*" == *"State.Status"* ]]; then
  printf 'running\n'
elif [[ "$*" == *"State.Health.Status"* ]]; then
  printf '%s\n' "${FAKE_HEALTH:-healthy}"
elif [[ "$*" == *"SELECT version_num"* ]]; then
  if [[ "${FAKE_FAIL_MIGRATION:-false}" != true && "${FAKE_MIGRATION_LEAVES_REVISION:-false}" != true ]] && grep -q '^MIGRATION_TAGSTATE|' "$FAKE_CALLS"; then
    printf '%s\n' "${FAKE_TARGET_REVISION:-head_old}"
  else
    printf '%s\n' "${FAKE_CURRENT_REVISION:-head_old}"
  fi
elif [[ "$*" == *"pg_stat_activity"* ]]; then
  printf '%s\n' "${FAKE_OPEN_SESSIONS:-0}"
elif [[ "$*" == *"SELECT count(*) FROM users"* ]]; then
  printf '%s\n' "${FAKE_USER_COUNT:-3}"
elif [[ "$*" == *"alembic heads"* ]]; then
  printf 'HEADS_TAGSTATE|%s|%s\n' "$BACKEND_API_IMAGE_TAG" "$WORKER_IMAGE_TAG" >> "$FAKE_CALLS"
  if [[ "$WORKER_IMAGE_TAG" == bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb ]]; then
    printf '%s (head)\n' "${FAKE_TARGET_REVISION:-head_old}"
  else
    printf '%s (head)\n' "${FAKE_CURRENT_REVISION:-head_old}"
  fi
elif [[ "$*" == *"AGENT_SERVICE_TOKEN"* ]]; then
  exit "${FAKE_AGENT_STATUS:-0}"
elif [[ "$*" == *"run --pull never --rm --no-deps migrations alembic upgrade"* ]]; then
  printf 'MIGRATION_TAGSTATE|%s|%s\n' "$BACKEND_API_IMAGE_TAG" "$WORKER_IMAGE_TAG" >> "$FAKE_CALLS"
  [ "${FAKE_FAIL_MIGRATION:-false}" != true ]
elif [[ "$*" == *" up "* ]]; then
  if [[ "${FAKE_FAIL_NEW_UP:-false}" == true && "${IMAGE_TAG:-}" == "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" ]]; then
    exit 1
  fi
  printf 'FRONTEND=%s\nAPI=%s\nWORKER=%s\nAGENT=%s\n' \
    "${FRONTEND_IMAGE_TAG:-}" "${BACKEND_API_IMAGE_TAG:-}" \
    "${WORKER_IMAGE_TAG:-}" "${AGENT_IMAGE_TAG:-}" > "$FAKE_TAGS"
  printf 'TAGSTATE|%s|%s|%s|%s\n' \
    "${FRONTEND_IMAGE_TAG:-}" "${BACKEND_API_IMAGE_TAG:-}" \
    "${WORKER_IMAGE_TAG:-}" "${AGENT_IMAGE_TAG:-}" >> "$FAKE_CALLS"
fi
""",
        )
        self.command("curl", "#!/bin/sh\nexit ${FAKE_CURL_STATUS:-0}\n")
        self.env = {
            **os.environ,
            "PATH": f"{self.bin}:{os.environ['PATH']}",
            "REGION": "iran",
            "DEPLOY_KIND": "full",
            "IMAGE_TAG": NEW,
            "APP_DIR": str(self.app),
            "RELEASE_DIR": str(self.new_release),
            "COMPOSE_FILE": str(self.contract),
            "COMPOSE_PROJECT_NAME": "fitician_iran",
            "FITICIAN_ENV_FILE": str(self.app / ".env"),
            "OWNER_APPROVED": "true",
            "ALLOW_SCHEMA_MIGRATIONS": "false",
            "FAKE_CALLS": str(self.calls),
            "FAKE_TAGS": str(self.tags),
        }

    def command(self, name: str, contents: str) -> None:
        path = self.bin / name
        path.write_text(contents)
        path.chmod(0o755)

    def run_deploy(self) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            ["bash", str(SCRIPT)],
            env=self.env,
            capture_output=True,
            text=True,
            check=False,
        )

    def record_diagnostics(self):
        (self.new_release / "ops/diagnostics-release.py").write_text(
            "import os, sys\n"
            "with open(os.environ['FAKE_CALLS'], 'a') as log:\n"
            "    log.write('DIAGNOSTICS ' + sys.argv[1] + '\\n')\n"
            "raise SystemExit(1 if os.environ.get('FAIL_DIAGNOSTICS_MODE') == sys.argv[1] else 0)\n"
        )

    def test_worker_capacity_failure_precedes_backup_pull_and_application_mutation(
        self,
    ):
        self.record_diagnostics()
        self.env["FAIL_DIAGNOSTICS_MODE"] = "preflight"
        result = self.run_deploy()
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self.calls.read_text().splitlines(), ["DIAGNOSTICS preflight"])

    def test_workers_pause_after_backup_and_resume_only_after_application_start(self):
        self.record_diagnostics()
        result = self.run_deploy()
        self.assertEqual(result.returncode, 0, result.stderr)
        calls = self.calls.read_text().splitlines()
        backup = calls.index("backup-production.sh")
        paused = calls.index("DIAGNOSTICS pause")
        started = calls.index("DIAGNOSTICS start")
        application = next(i for i, line in enumerate(calls) if " up -d" in line)
        self.assertLess(backup, paused)
        self.assertLess(paused, application)
        self.assertLess(application, started)

    def test_failed_worker_start_rolls_back_application_and_previous_workers(self):
        self.record_diagnostics()
        self.env["FAIL_DIAGNOSTICS_MODE"] = "start"
        result = self.run_deploy()
        self.assertNotEqual(result.returncode, 0)
        calls = self.calls.read_text().splitlines()
        self.assertIn("DIAGNOSTICS rollback", calls)
        self.assertIn(f"API={OLD}", self.tags.read_text())

    def test_schema_release_drains_all_writers_before_final_backup(self):
        self.record_diagnostics()
        self.env.update(ALLOW_SCHEMA_MIGRATIONS="true", FAKE_TARGET_REVISION="new")
        result = self.run_deploy()
        self.assertEqual(result.returncode, 0, result.stderr)
        calls = self.calls.read_text().splitlines()
        ingress = next(i for i, line in enumerate(calls) if " stop caddy" in line)
        writers = next(
            i for i, line in enumerate(calls) if " stop backend backend-2" in line
        )
        for service in (
            "scheduler",
            "food-photo-worker",
            "body-analysis-worker",
            "notification-worker",
        ):
            self.assertIn(service, calls[writers].split())
        backup = calls.index("backup-production.sh")
        migration = next(i for i, line in enumerate(calls) if "alembic upgrade" in line)
        self.assertLess(ingress, writers)
        self.assertLess(writers, calls.index("DIAGNOSTICS pause"))
        self.assertLess(calls.index("DIAGNOSTICS pause"), backup)
        self.assertLess(backup, migration)
        application = next(i for i, line in enumerate(calls) if "up -d" in line and "backend-2" in line)
        caddy = next(i for i, line in enumerate(calls) if "up -d" in line and line.endswith(" caddy"))
        self.assertLess(migration, application)
        self.assertLess(application, calls.index("DIAGNOSTICS start"))
        self.assertLess(calls.index("DIAGNOSTICS start"), caddy)
        self.assertFalse((self.app / ".regional-iran-schema-cutover").exists())

    def test_schema_release_with_an_open_database_session_restores_previous_services(
        self,
    ):
        self.env.update(
            ALLOW_SCHEMA_MIGRATIONS="true",
            FAKE_TARGET_REVISION="new",
            FAKE_OPEN_SESSIONS="1",
        )
        result = self.run_deploy()
        self.assertNotEqual(result.returncode, 0)
        calls = self.calls.read_text().splitlines()
        self.assertNotIn("backup-production.sh", calls)
        self.assertFalse(any("alembic upgrade" in line for line in calls))
        self.assertIn(f"API={OLD}", self.tags.read_text())
        self.assertFalse((self.app / ".regional-iran-schema-cutover").exists())

    def test_schema_release_with_failed_final_backup_reopens_previous_release(self):
        self.env.update(
            ALLOW_SCHEMA_MIGRATIONS="true",
            FAKE_TARGET_REVISION="new",
            FAKE_BACKUP_STATUS="1",
        )
        result = self.run_deploy()
        self.assertNotEqual(result.returncode, 0)
        calls = self.calls.read_text().splitlines()
        self.assertIn("backup-production.sh", calls)
        self.assertFalse(any("alembic upgrade" in line for line in calls))
        self.assertIn(f"API={OLD}", self.tags.read_text())
        self.assertFalse((self.app / ".regional-iran-schema-cutover").exists())

    def test_schema_release_checks_revision_before_starting_candidate_writers(self):
        self.env.update(
            ALLOW_SCHEMA_MIGRATIONS="true",
            FAKE_TARGET_REVISION="new",
            FAKE_MIGRATION_LEAVES_REVISION="true",
        )
        result = self.run_deploy()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("migration did not reach", result.stderr)
        self.assertFalse(
            any(" up -d" in line for line in self.calls.read_text().splitlines())
        )
        cutover = self.app / ".regional-iran-schema-cutover"
        self.assertEqual((cutover / "state").read_text().strip(), "migration")

    def test_failed_migration_quiesces_workers_without_image_only_worker_rollback(self):
        self.record_diagnostics()
        self.env.update(
            ALLOW_SCHEMA_MIGRATIONS="true",
            FAKE_TARGET_REVISION="new",
            FAKE_FAIL_MIGRATION="true",
        )
        result = self.run_deploy()
        self.assertNotEqual(result.returncode, 0)
        calls = self.calls.read_text().splitlines()
        self.assertIn("DIAGNOSTICS quiesce", calls)
        self.assertNotIn("DIAGNOSTICS rollback", calls)
        cutover = self.app / ".regional-iran-schema-cutover"
        self.assertEqual((cutover / "state").read_text().strip(), "migration")
        self.assertTrue((cutover / "backup.log").is_file())
        self.calls.write_text("")
        retry = self.run_deploy()
        self.assertNotEqual(retry.returncode, 0)
        self.assertIn("recovery", retry.stderr)
        self.assertNotIn("backup-production.sh", self.calls.read_text())

    def test_capacity_failure_blocks_iran_before_pull_or_runtime_mutation(self) -> None:
        self.env["FAKE_CAPACITY_STATUS"] = "1"

        result = self.run_deploy()

        self.assertNotEqual(result.returncode, 0)
        calls = self.calls.read_text()
        self.assertNotIn(" pull ", calls)
        self.assertNotIn(" up -d", calls)
        self.assertNotIn("backup-production.sh", calls)

    def test_germany_capacity_failure_blocks_agent_adoption(self) -> None:
        contract = self.new_release / "compose.prod.germany.yaml"
        contract.touch()
        (self.old_release / "compose.prod.germany.yaml").touch()
        self.env.update(
            REGION="germany",
            DEPLOY_KIND="agent",
            COMPOSE_FILE=str(contract),
            COMPOSE_PROJECT_NAME="fitician_de",
            FAKE_CAPACITY_STATUS="1",
        )

        result = self.run_deploy()

        self.assertNotEqual(result.returncode, 0)
        calls = self.calls.read_text()
        self.assertNotIn(" pull ", calls)
        self.assertNotIn(" up -d", calls)
        self.assertNotIn("update --restart", calls)

    def test_capacity_gate_uses_measured_host_before_pull(self) -> None:
        result = self.run_deploy()

        self.assertEqual(result.returncode, 0, result.stderr)
        calls = self.calls.read_text().splitlines()
        capacity = next(
            line for line in calls if "PREFLIGHT" in line and "runtime-capacity" in line
        )
        self.assertIn("--host-memory-mib ", capacity)
        self.assertIn("--host-cpus ", capacity)
        self.assertIn("--region iran", capacity)
        self.assertLess(
            calls.index(capacity),
            next(i for i, line in enumerate(calls) if " pull " in line),
        )

    def test_inspect_worker_role_returns_consistent_readonly_worker_sha(self) -> None:
        self.env.update(DEPLOY_KIND="backend", INSPECT_ONLY="true", INSPECT_ROLE="worker")
        marker_before = (self.app / ".regional-iran-active-contract").read_text()
        env_before = (self.app / ".env").read_text()

        result = self.run_deploy()

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.strip(), OLD)
        self.assertEqual((self.app / ".env").read_text(), env_before)
        self.assertEqual(
            (self.app / ".regional-iran-active-contract").read_text(), marker_before
        )
        self.assertFalse(any(" up -d" in line for line in self.calls.read_text().splitlines()))

    def test_frontend_api_inspection_is_readonly_and_refuses_mixed_replicas(self) -> None:
        self.env.update(DEPLOY_KIND="frontend", INSPECT_ONLY="true", INSPECT_ROLE="api")
        before = (self.app / ".env").read_bytes()
        result = self.run_deploy()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.strip(), OLD)
        self.assertEqual((self.app / ".env").read_bytes(), before)
        self.assertNotIn(" up -d", self.calls.read_text())
        self.env["FAKE_SECOND_API_TAG"] = NEW
        mixed = self.run_deploy()
        self.assertNotEqual(mixed.returncode, 0)
        self.assertIn("API replicas have mixed versions", mixed.stderr)
        self.assertNotIn(" up -d", self.calls.read_text())

    def test_frontend_failure_restores_only_frontend_and_preserves_release_settings(self) -> None:
        self.env.update(DEPLOY_KIND="frontend", FAKE_FAIL_NEW_UP="true")
        env_before = (self.app / ".env").read_bytes()
        marker_before = (self.app / ".regional-iran-active-contract").read_bytes()
        result = self.run_deploy()
        self.assertNotEqual(result.returncode, 0)
        ups = [line for line in self.calls.read_text().splitlines() if " up -d " in line]
        self.assertEqual(len(ups), 2)
        self.assertTrue(all(line.endswith("--no-deps --wait frontend") for line in ups))
        self.assertIn(str(self.old_contract), ups[-1])
        self.assertIn(f"FRONTEND={OLD}", self.tags.read_text())
        self.assertEqual((self.app / ".env").read_bytes(), env_before)
        self.assertEqual((self.app / ".regional-iran-active-contract").read_bytes(), marker_before)
        self.assertNotIn("alembic upgrade", self.calls.read_text())

    def test_contract_refresh_is_manual_protected_and_checks_observed_api_source(self) -> None:
        workflow = (ROOT / ".github/workflows/deploy-regional.yml").read_text()
        self.assertIn('test "$TARGET:$DEPLOY_KIND" = iran:frontend', workflow)
        self.assertIn('test "$GITHUB_EVENT_NAME" = workflow_dispatch', workflow)
        self.assertIn('test "$ALLOW_SCHEMA_MIGRATIONS" = false', workflow)
        owner_gate = workflow.split("  owner-approval:", 1)[1].split("  deploy:", 1)[0]
        self.assertIn("frontend_contract_refresh == 'true'", owner_gate)
        self.assertIn("environment: production-owner-approval", owner_gate)
        self.assertIn("frontend_contract_refresh != 'true'", workflow)
        self.assertIn("INSPECT_ONLY=true INSPECT_ROLE=api", workflow)
        self.assertIn('--frontend-api-base "$FRONTEND_API_BASE"', workflow)
        self.assertIn('test "$AUTO_RELEASE" = false', workflow)

    def test_iran_full_backs_up_before_rollout_and_persists_tags_after_verify(
        self,
    ) -> None:
        result = self.run_deploy()

        self.assertEqual(result.returncode, 0, result.stderr)
        calls = self.calls.read_text().splitlines()
        backup = next(
            index for index, line in enumerate(calls) if "backup-production.sh" in line
        )
        rollout = next(index for index, line in enumerate(calls) if " up -d" in line)
        self.assertLess(backup, rollout)
        self.assertEqual(
            (self.app / ".regional-iran-active-contract").read_text(),
            str(self.contract) + "\n",
        )
        self.assertIn("IMAGE_TAG=" + NEW, (self.app / ".env").read_text())
        self.assertEqual((self.app / ".env").stat().st_mode & 0o777, 0o600)

    def test_backup_failure_stops_before_any_rollout(self) -> None:
        self.env["FAKE_BACKUP_STATUS"] = "9"

        result = self.run_deploy()

        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(
            any(" up -d" in line for line in self.calls.read_text().splitlines())
        )
        self.assertEqual(
            (self.app / ".env").stat().st_mode & 0o777, self.original_env_mode
        )

    def test_unapproved_schema_change_stops_before_backup_or_freeze(self) -> None:
        self.env.update(
            FAKE_CURRENT_REVISION="old_head", FAKE_TARGET_REVISION="new_head"
        )

        result = self.run_deploy()

        self.assertNotEqual(result.returncode, 0)
        calls = self.calls.read_text().splitlines()
        self.assertNotIn("backup-production.sh", calls)
        self.assertFalse(any(" stop " in line for line in calls))
        self.assertFalse(any(" up -d" in line for line in calls))

    def test_initial_iran_writes_scalability_marker_only_after_verified_release(
        self,
    ) -> None:
        (self.app / ".regional-iran-active-contract").unlink()
        (self.app / ".scalability-foundation-accepted").unlink()
        self.env.update(
            INITIAL_DEPLOY="true",
            FIRST_SCALABILITY_RELEASE_APPROVED="true",
            SCALABILITY_EVIDENCE_RUN_ID="67890",
        )

        result = self.run_deploy()

        self.assertEqual(result.returncode, 0, result.stderr)
        marker = (self.app / ".scalability-foundation-accepted").read_text()
        self.assertIn(f"image_tag={NEW}\n", marker)
        self.assertIn("evidence_run_id=67890\n", marker)

    def test_failed_initial_iran_release_does_not_accept_scalability_foundation(
        self,
    ) -> None:
        (self.app / ".regional-iran-active-contract").unlink()
        (self.app / ".scalability-foundation-accepted").unlink()
        self.env.update(
            INITIAL_DEPLOY="true",
            FIRST_SCALABILITY_RELEASE_APPROVED="true",
            SCALABILITY_EVIDENCE_RUN_ID="67890",
            FAKE_FAIL_NEW_UP="true",
        )

        result = self.run_deploy()

        self.assertNotEqual(result.returncode, 0)
        self.assertFalse((self.app / ".scalability-foundation-accepted").exists())

    def test_empty_initial_database_stops_the_new_runtime(self) -> None:
        (self.app / ".regional-iran-active-contract").unlink()
        self.env.update(INITIAL_DEPLOY="true", FAKE_USER_COUNT="0")
        result = self.run_deploy()
        self.assertNotEqual(result.returncode, 0)
        self.assertTrue(
            any(
                " stop backend backend-2 " in line
                for line in self.calls.read_text().splitlines()
            )
        )
        self.assertFalse((self.app / ".regional-iran-active-contract").exists())

    def test_initial_germany_stops_candidate_before_restarting_legacy(self) -> None:
        (self.app / ".regional-germany-active-contract").unlink()
        contract = self.new_release / "compose.prod.germany.yaml"
        contract.touch()
        self.env.update(
            REGION="germany",
            DEPLOY_KIND="agent",
            INITIAL_DEPLOY="true",
            COMPOSE_FILE=str(contract),
            COMPOSE_PROJECT_NAME="fitician_de",
            FAKE_AGENT_STATUS="1",
        )
        result = self.run_deploy()
        self.assertNotEqual(result.returncode, 0)
        calls = self.calls.read_text().splitlines()
        stop = next(
            i for i, line in enumerate(calls) if " stop --timeout -1 agent-service" in line
        )
        start = next(i for i, line in enumerate(calls) if line == "start legacy-agent")
        self.assertLess(stop, start)
        self.assertIn("update --restart=unless-stopped legacy-agent", calls)
        self.assertFalse((self.app / ".regional-germany-active-contract").exists())
        backup_dirs = list((self.app / "backups" / "agent-auth").glob("*"))
        self.assertEqual(len(backup_dirs), 1)
        self.assertEqual(
            (backup_dirs[0] / "active-contract.before").read_text(),
            "active_contract_present=false\n",
        )
        self.assertTrue((backup_dirs[0] / "auth-volume" / "auth-volume.tar").is_file())

    def test_initial_germany_never_starts_two_auth_volume_writers(self) -> None:
        (self.app / ".regional-germany-active-contract").unlink()
        contract = self.new_release / "compose.prod.germany.yaml"
        contract.touch()
        self.env.update(
            REGION="germany",
            DEPLOY_KIND="agent",
            INITIAL_DEPLOY="true",
            COMPOSE_FILE=str(contract),
            COMPOSE_PROJECT_NAME="fitician_de",
            FAKE_AGENT_STATUS="1",
            FAKE_STOP_CANDIDATE_STATUS="1",
        )
        result = self.run_deploy()
        self.assertNotEqual(result.returncode, 0)
        self.assertNotIn("start legacy-agent", self.calls.read_text().splitlines())

    def test_initial_germany_auth_change_blocks_legacy_restart(self) -> None:
        (self.app / ".regional-germany-active-contract").unlink()
        contract = self.new_release / "compose.prod.germany.yaml"
        contract.touch()
        self.env.update(
            REGION="germany",
            DEPLOY_KIND="agent",
            INITIAL_DEPLOY="true",
            COMPOSE_FILE=str(contract),
            COMPOSE_PROJECT_NAME="fitician_de",
            FAKE_AGENT_STATUS="1",
            FAKE_AUTH_CHANGED="true",
        )

        result = self.run_deploy()

        self.assertNotEqual(result.returncode, 0)
        calls = self.calls.read_text().splitlines()
        self.assertIn(
            "Agent auth volume changed; previous Agent was not restarted. Manual encrypted-auth recovery is required",
            result.stderr,
        )
        self.assertNotIn("start legacy-agent", calls)
        self.assertEqual(calls.count("AUTH_DIGEST"), 3)
        archive = next(
            (self.app / "backups" / "agent-auth").glob("*/auth-volume/auth-volume.tar")
        )
        self.assertTrue(archive.is_file())
        self.assertEqual(archive.stat().st_mode & 0o777, 0o600)

    def test_germany_auth_change_blocks_rollback_to_old_agent_image(self) -> None:
        contract = self.new_release / "compose.prod.germany.yaml"
        contract.touch()
        (self.app / ".regional-germany-active-contract").write_text(
            str(self.old_release / "compose.prod.germany.yaml") + "\n"
        )
        (self.old_release / "compose.prod.germany.yaml").touch()
        self.env.update(
            REGION="germany",
            DEPLOY_KIND="agent",
            COMPOSE_FILE=str(contract),
            COMPOSE_PROJECT_NAME="fitician_de",
            FAKE_AGENT_STATUS="1",
            FAKE_AUTH_CHANGED="true",
        )

        result = self.run_deploy()

        self.assertNotEqual(result.returncode, 0)
        self.assertIn(
            "Agent auth volume changed; previous Agent was not restarted", result.stderr
        )
        calls = self.calls.read_text().splitlines()
        ups = [line for line in calls if " up -d" in line]
        self.assertEqual(len(ups), 1)
        self.assertEqual(calls.count("AUTH_DIGEST"), 3)
        self.assertTrue(any(" stop --timeout -1 agent-service" in line for line in calls))

    def test_initial_germany_rejects_stopped_containers_using_auth_volume(self) -> None:
        (self.app / ".regional-germany-active-contract").unlink()
        contract = self.new_release / "compose.prod.germany.yaml"
        contract.touch()
        self.env.update(
            REGION="germany",
            DEPLOY_KIND="agent",
            INITIAL_DEPLOY="true",
            COMPOSE_FILE=str(contract),
            COMPOSE_PROJECT_NAME="fitician_de",
            FAKE_EXTRA_AUTH_CONTAINER="true",
        )

        result = self.run_deploy()

        self.assertNotEqual(result.returncode, 0)
        self.assertIn("exactly one running Agent", result.stderr)
        calls = self.calls.read_text().splitlines()
        self.assertFalse(
            any(" stop agent-service" in line or " up -d" in line for line in calls)
        )

    def test_initial_germany_rejects_baseline_in_target_compose_project(self) -> None:
        (self.app / ".regional-germany-active-contract").unlink()
        contract = self.new_release / "compose.prod.germany.yaml"
        contract.touch()
        self.env.update(
            REGION="germany",
            DEPLOY_KIND="agent",
            INITIAL_DEPLOY="true",
            COMPOSE_FILE=str(contract),
            COMPOSE_PROJECT_NAME="fitician_de",
            FAKE_LEGACY_PROJECT="fitician_de",
        )

        result = self.run_deploy()

        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Compose project must be separate", result.stderr)
        calls = self.calls.read_text().splitlines()
        self.assertFalse(
            any(" stop agent-service" in line or " up -d" in line for line in calls)
        )

    def test_approved_schema_migration_uses_candidate_images_and_manual_recovery(
        self,
    ) -> None:
        self.env.update(
            ALLOW_SCHEMA_MIGRATIONS="true",
            FAKE_CURRENT_REVISION="old_head",
            FAKE_TARGET_REVISION="new_head",
            FAKE_FAIL_MIGRATION="true",
        )

        result = self.run_deploy()

        self.assertNotEqual(result.returncode, 0)
        self.assertIn("manual recovery", result.stderr.lower())

        calls = self.calls.read_text().splitlines()
        migration = next(
            line for line in calls if line.startswith("MIGRATION_TAGSTATE|")
        )
        self.assertEqual(migration, f"MIGRATION_TAGSTATE|{NEW}|{NEW}")
        self.assertFalse(any(" up -d" in line for line in calls))
        stopped = next(
            line for line in calls if " stop caddy frontend backend " in line
        )
        self.assertIn("body-analysis-worker notification-worker", stopped)
        self.assertNotIn(" db", stopped)
        self.assertNotIn(" redis", stopped)

    def test_approved_schema_failure_requires_manual_recovery_without_image_rollback(
        self,
    ) -> None:
        self.env.update(
            ALLOW_SCHEMA_MIGRATIONS="true",
            FAKE_CURRENT_REVISION="old_head",
            FAKE_TARGET_REVISION="new_head",
            FAKE_FAIL_NEW_UP="true",
        )

        result = self.run_deploy()

        self.assertNotEqual(result.returncode, 0)
        calls = self.calls.read_text().splitlines()
        self.assertFalse(
            any(
                " up -d" in line and "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" in line
                for line in calls
            )
        )
        self.assertIn("reconcile writes", result.stderr.lower())
        stopped = next(
            line for line in calls if " stop caddy frontend backend " in line
        )
        self.assertNotIn(" db", stopped)
        self.assertNotIn(" redis", stopped)

    def test_failed_iran_full_release_restores_mixed_running_versions(self) -> None:
        frontend, api, worker, agent = ("c" * 40, "d" * 40, "e" * 40, "f" * 40)
        self.tags.write_text(
            f"FRONTEND={frontend}\nAPI={api}\nWORKER={worker}\nAGENT={agent}\n"
        )
        self.env["FAKE_CURL_STATUS"] = "1"

        result = self.run_deploy()

        self.assertNotEqual(result.returncode, 0)
        states = [
            line
            for line in self.calls.read_text().splitlines()
            if line.startswith("TAGSTATE|")
        ]
        self.assertEqual(len(states), 2)
        self.assertEqual(states[0], f"TAGSTATE|{NEW}|{NEW}|{NEW}|{OLD}")
        self.assertEqual(states[1], f"TAGSTATE|{frontend}|{api}|{worker}|{OLD}")
        self.assertEqual(
            (self.app / ".regional-iran-active-contract").read_text(),
            str(self.old_contract) + "\n",
        )
        self.assertNotIn("IMAGE_TAG=" + NEW, (self.app / ".env").read_text())

    def test_backend_component_rejects_schema_change_before_rollout(self) -> None:
        self.env.update(
            DEPLOY_KIND="backend",
            FAKE_CURRENT_REVISION="old_head",
            FAKE_TARGET_REVISION="new_head",
        )

        result = self.run_deploy()

        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(
            any(" up -d" in line for line in self.calls.read_text().splitlines())
        )
        self.assertFalse(
            any(
                "backup-production.sh" in line
                for line in self.calls.read_text().splitlines()
            )
        )
        self.assertIn(
            f"HEADS_TAGSTATE|{NEW}|{NEW}", self.calls.read_text().splitlines()
        )

    def test_backend_component_uses_rolling_helper_and_readonly_schema_gate(self) -> None:
        self.env.update(DEPLOY_KIND="backend")
        result = self.run_deploy()
        self.assertEqual(result.returncode, 0, result.stderr)
        calls = self.calls.read_text().splitlines()
        rolling = next(line for line in calls if line.startswith("ROLLING "))
        self.assertIn("--candidate-tag " + NEW, rolling)
        self.assertIn("--rollback-tag " + OLD, rolling)
        self.assertIn("--verify-script", rolling)
        self.assertTrue(any("SELECT version_num" in line for line in calls))
        self.assertTrue(any("alembic heads" in line for line in calls))
        self.assertFalse(any(" up -d" in line for line in calls))

    def test_backend_rolling_failure_codes_do_not_fallback_to_both_replicas(self) -> None:
        for status in (73, 74, 75):
            with self.subTest(status=status):
                self.calls.write_text("")
                self.env.update(DEPLOY_KIND="backend", FAKE_ROLLING_STATUS=str(status))
                result = self.run_deploy()
                self.assertEqual(result.returncode, status)
                calls = self.calls.read_text().splitlines()
                self.assertFalse(any(" up -d" in line for line in calls))

    def test_backend_metadata_failure_rolls_back_sequentially_and_restores_markers(self) -> None:
        self.env.update(DEPLOY_KIND="backend", FAKE_FAIL_MARKER_MV="true")
        self.command(
            "mv",
            "#!/usr/bin/env bash\n"
            "if [[ \"${FAKE_FAIL_MARKER_MV:-false}\" == true && \"$2\" == *regional-iran-active-contract ]]; then exit 1; fi\n"
            "exec /usr/bin/mv \"$@\"\n",
        )
        original_env = (self.app / ".env").read_text()
        original_marker = (self.app / ".regional-iran-active-contract").read_text()

        result = self.run_deploy()

        self.assertNotEqual(result.returncode, 0)
        self.assertEqual((self.app / ".env").read_text(), original_env)
        self.assertEqual(
            (self.app / ".regional-iran-active-contract").read_text(), original_marker
        )
        calls = self.calls.read_text().splitlines()
        rolls = [line for line in calls if line.startswith("ROLLING ")]
        self.assertEqual(len(rolls), 2)
        self.assertIn("--candidate-tag " + OLD, rolls[1])
        self.assertIn("--rollback-tag " + NEW, rolls[1])
        self.assertFalse(any(" up -d" in line for line in calls))

    def test_iran_rejects_database_url_pointing_outside_local_database_service(
        self,
    ) -> None:
        self.env["FAKE_DATABASE_URL"] = (
            "postgresql+psycopg://user:pass@germany:5432/fitician"
        )

        result = self.run_deploy()

        self.assertNotEqual(result.returncode, 0)
        self.assertIn("DATABASE_URL", result.stderr)
        self.assertFalse(
            any(
                "backup-production.sh" in line
                for line in self.calls.read_text().splitlines()
            )
        )
        self.assertNotIn("germany", result.stderr)

    def test_iran_rejects_non_external_persistent_volume_before_rollout(self) -> None:
        self.env["FAKE_POSTGRES_EXTERNAL"] = "false"

        result = self.run_deploy()

        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Compose safety", result.stderr)
        self.assertFalse(
            any(" up -d" in line for line in self.calls.read_text().splitlines())
        )

    def test_preloaded_release_requires_every_candidate_image_before_mutation(
        self,
    ) -> None:
        self.env.update(IMAGE_SOURCE="preloaded", FAKE_IMAGE_PRESENT="false")

        result = self.run_deploy()

        self.assertNotEqual(result.returncode, 0)
        self.assertIn("preloaded immutable image is missing", result.stderr)
        self.assertFalse(
            any(" up -d" in line for line in self.calls.read_text().splitlines())
        )

    def test_preloaded_full_release_checks_infrastructure_images_before_bootstrap(
        self,
    ) -> None:
        (self.app / ".regional-iran-active-contract").unlink()
        self.env.update(INITIAL_DEPLOY="true", IMAGE_SOURCE="preloaded")
        result = self.run_deploy()
        self.assertEqual(result.returncode, 0, result.stderr)
        calls = self.calls.read_text()
        for image in (
            "postgres:18-alpine@sha256:" + "a" * 64,
            "redis:8-alpine@sha256:" + "b" * 64,
            "caddy:2-alpine@sha256:" + "c" * 64,
        ):
            self.assertIn(f"image inspect {image}", calls)
            self.assertLess(calls.index(f"image inspect {image}"), calls.index("up -d"))

    def test_image_reference_must_match_configured_registry_owner(self) -> None:
        env_file = Path(self.env["FITICIAN_ENV_FILE"])
        env_file.write_text(
            env_file.read_text().replace(
                "DOCKERHUB_USERNAME=example", "DOCKERHUB_USERNAME=untrusted"
            )
        )

        result = self.run_deploy()

        self.assertNotEqual(result.returncode, 0)
        self.assertIn("approved repository", result.stderr)
        calls = self.calls.read_text()
        self.assertNotIn(" pull ", calls)
        self.assertNotIn(" up -d", calls)

    def test_running_rollback_baseline_must_match_configured_repository(self) -> None:
        self.env["FAKE_RUNNING_PREFIX"] = "untrusted"

        result = self.run_deploy()

        self.assertNotEqual(result.returncode, 0)
        self.assertIn("configured immutable repository", result.stderr)
        calls = self.calls.read_text()
        self.assertNotIn("backup-production.sh", calls)
        self.assertNotIn(" up -d", calls)

    def test_missing_local_rollback_image_stops_before_runtime_mutation(self) -> None:
        self.env["FAKE_IMAGE_PRESENT"] = "false"

        result = self.run_deploy()

        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Rollback image is missing locally", result.stderr)
        calls = self.calls.read_text()
        self.assertNotIn("backup-production.sh", calls)
        self.assertNotIn(" up -d", calls)

    def test_unpinned_infrastructure_image_stops_before_pull_or_rollout(self) -> None:
        docker_stub = self.bin / "docker"
        contents = docker_stub.read_text()
        contents = contents.replace(
            "postgres:18-alpine@sha256:" + "a" * 64,
            "postgres:18-alpine",
        )
        docker_stub.write_text(contents)

        result = self.run_deploy()

        self.assertNotEqual(result.returncode, 0)
        self.assertIn("pinned by digest", result.stderr)
        calls = self.calls.read_text()
        self.assertNotIn(" pull ", calls)
        self.assertNotIn(" up -d", calls)

    def test_iran_requires_valid_scalability_marker_before_mutation(self) -> None:
        (self.app / ".scalability-foundation-accepted").unlink()

        result = self.run_deploy()

        self.assertNotEqual(result.returncode, 0)
        self.assertIn("scalability evidence", result.stderr)
        self.assertFalse(
            any(" up -d" in line for line in self.calls.read_text().splitlines())
        )

    def test_germany_agent_deploy_skips_database_and_checks_auth_capabilities(
        self,
    ) -> None:
        contract = self.new_release / "compose.prod.germany.yaml"
        contract.touch()
        (self.app / ".regional-germany-active-contract").write_text(
            str(self.old_release / "compose.prod.germany.yaml") + "\n"
        )
        (self.old_release / "compose.prod.germany.yaml").touch()
        self.env.update(
            REGION="germany",
            DEPLOY_KIND="agent",
            COMPOSE_FILE=str(contract),
            COMPOSE_PROJECT_NAME="fitician_de",
        )

        result = self.run_deploy()

        self.assertEqual(result.returncode, 0, result.stderr)
        calls = self.calls.read_text().splitlines()
        self.assertFalse(any("backup-production.sh" in line for line in calls))
        self.assertFalse(any("migrations" in line or "db " in line for line in calls))
        self.assertTrue(any("AGENT_SERVICE_TOKEN" in line for line in calls))

    def test_germany_agent_failure_rolls_back_only_agent_image(self) -> None:
        contract = self.new_release / "compose.prod.germany.yaml"
        contract.touch()
        (self.app / ".regional-germany-active-contract").write_text(
            str(self.old_release / "compose.prod.germany.yaml") + "\n"
        )
        (self.old_release / "compose.prod.germany.yaml").touch()
        self.env.update(
            REGION="germany",
            DEPLOY_KIND="agent",
            COMPOSE_FILE=str(contract),
            COMPOSE_PROJECT_NAME="fitician_de",
            FAKE_AGENT_STATUS="1",
        )

        result = self.run_deploy()

        self.assertNotEqual(result.returncode, 0)
        ups = [line for line in self.calls.read_text().splitlines() if " up -d" in line]
        self.assertEqual(len(ups), 2)
        self.assertTrue(all(line.endswith("agent-service") for line in ups))
        self.assertNotIn("AGENT_IMAGE_TAG=" + NEW, (self.app / ".env").read_text())
        calls = self.calls.read_text().splitlines()
        stops = [line for line in calls if " stop " in line and "agent-service" in line]
        self.assertTrue(stops)
        self.assertTrue(all("--timeout -1" in line for line in stops))
        archives = list(
            (self.app / "backups" / "agent-auth").glob("*/auth-volume/auth-volume.tar")
        )
        self.assertEqual(len(archives), 1)
        backup_dir = archives[0].parent.parent
        self.assertEqual(backup_dir.stat().st_mode & 0o777, 0o700)
        self.assertEqual(archives[0].parent.stat().st_mode & 0o777, 0o700)
        self.assertEqual(archives[0].parent.stat().st_uid, os.getuid())
        self.assertEqual(archives[0].parent.stat().st_gid, os.getgid())
        self.assertEqual(archives[0].stat().st_uid, os.getuid())
        self.assertTrue(any(line.startswith("CHOWN 0:0 ") for line in calls))
        self.assertNotIn("synthetic-no-log", result.stdout + result.stderr)
        self.assertEqual((backup_dir / "env.before").stat().st_mode & 0o777, 0o600)
        self.assertEqual(
            (backup_dir / "active-contract.before").stat().st_mode & 0o777, 0o600
        )
        baseline = (backup_dir / "baseline.txt").read_text()
        self.assertIn(OLD, baseline)
        self.assertIn("sha256:" + "0" * 63 + "3", baseline)
        self.assertEqual(archives[0].stat().st_mode & 0o777, 0o600)
        archive_call = next(i for i, line in enumerate(calls) if line.startswith("AUTH_ARCHIVE_USER="))
        self.assertLess(
            archive_call,
            next(i for i, line in enumerate(calls) if " up -d " in line),
        )
        old_stop = next(
            i for i, line in enumerate(calls) if "stop --timeout -1 agent-service" in line
        )
        self.assertLess(old_stop, archive_call)

    def test_germany_agent_archive_failure_blocks_candidate_and_preserves_metadata_copy(self) -> None:
        contract = self.new_release / "compose.prod.germany.yaml"
        contract.touch()
        (self.app / ".regional-germany-active-contract").write_text(
            str(self.old_release / "compose.prod.germany.yaml") + "\n"
        )
        (self.old_release / "compose.prod.germany.yaml").touch()
        self.env.update(
            REGION="germany",
            DEPLOY_KIND="agent",
            COMPOSE_FILE=str(contract),
            COMPOSE_PROJECT_NAME="fitician_de",
            FAKE_ARCHIVE_STATUS="1",
        )

        result = self.run_deploy()

        self.assertNotEqual(result.returncode, 0)
        calls = self.calls.read_text().splitlines()
        ups = [line for line in calls if " up -d " in line]
        self.assertEqual(len(ups), 1)
        self.assertIn(str(self.old_release), ups[0])
        backup_dir = next((self.app / "backups" / "agent-auth").glob("*"))
        self.assertTrue((backup_dir / "env.before").is_file())
        self.assertTrue((backup_dir / "active-contract.before").is_file())
        self.assertTrue((backup_dir / "baseline.txt").is_file())
        self.assertFalse((backup_dir / "auth-volume" / "auth-volume.tar").exists())

    def test_germany_requires_existing_external_auth_volume_before_rollout(
        self,
    ) -> None:
        contract = self.new_release / "compose.prod.germany.yaml"
        contract.touch()
        (self.app / ".regional-germany-active-contract").write_text(
            str(self.old_release / "compose.prod.germany.yaml") + "\n"
        )
        (self.old_release / "compose.prod.germany.yaml").touch()
        self.env.update(
            REGION="germany",
            DEPLOY_KIND="agent",
            COMPOSE_FILE=str(contract),
            COMPOSE_PROJECT_NAME="fitician_de",
            FAKE_AUTH_VOLUME_MISSING="true",
        )

        result = self.run_deploy()

        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(
            any(" up -d" in line for line in self.calls.read_text().splitlines())
        )

    def test_germany_agent_auth_archive_excludes_rebuildable_caches_and_preserves_credentials(
        self,
    ) -> None:
        import sys
        import tarfile

        script_text = (ROOT / "ops/deploy-regional.sh").read_text()
        snippet = script_text.split("archive_agent_auth_volume() {", 1)[1].split(
            "--entrypoint python3 \"$auth_image_id\" -c '", 1
        )[1].split("\n'\n", 1)[0]
        with tempfile.TemporaryDirectory(dir=ROOT / ".codex-tmp") as tmpdir:
            base = Path(tmpdir)
            home = base / "home"
            dest = base / "auth-volume.tar"
            preserved = [
                home / ".claude.json",
                home / ".claude" / "credentials.json",
                home / ".codex" / "auth.json",
                home / ".codex" / "state_5.sqlite",
                home / ".gemini" / "antigravity-cli" / "antigravity-oauth-token",
                home / ".gemini" / "config" / "config.json",
                home / ".local" / "share" / "keyrings" / "login.keyring",
                home / "unknown-custom-auth-file",
            ]
            excluded = [
                home / ".npm" / "_cacache" / "blob",
                home / ".cache" / "uv" / "archive-v0" / "wheel.whl",
                home / ".codex" / "cache" / "remote_plugin_catalog" / "catalog.json",
                home / ".codex" / "tmp" / "scratch",
                home / ".gemini" / "antigravity-cli" / "fitician-cache" / ".fitician-1.5.14-staging" / "bin" / "agy",
                home / ".gemini" / "antigravity-cli" / "cache" / "item",
                home / ".gemini" / "antigravity-cli" / "crashes" / "dump",
            ]
            for path in preserved:
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text("credential-or-state")
            for path in excluded:
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(b"x" * 1024)
            subprocess.run(
                [sys.executable, "-c", snippet],
                env={
                    **os.environ,
                    "FITICIAN_AUTH_SOURCE": str(home),
                    "FITICIAN_AUTH_ARCHIVE": str(dest),
                },
                check=True,
            )
            self.assertEqual(dest.stat().st_mode & 0o777, 0o600)
            with tarfile.open(dest, "r") as archive:
                names = set(archive.getnames())
            for path in preserved:
                rel = "agent/" + path.relative_to(home).as_posix()
                self.assertIn(rel, names)
            for path in excluded:
                rel = "agent/" + path.relative_to(home).as_posix()
                self.assertNotIn(rel, names)

    def test_workflow_is_manual_and_uses_separate_region_environments(self) -> None:
        workflow = (ROOT / ".github/workflows/deploy-regional.yml").read_text()

        self.assertIn("workflow_dispatch:", workflow)
        self.assertIn("workflow_run:", workflow)
        self.assertIn("vars.REGIONAL_CD_ENABLED == 'true'", workflow)
        self.assertIn("vars.REGIONAL_AUTO_CD_ENABLED == 'true'", workflow)
        self.assertIn("production-iran", workflow)
        self.assertIn("production-germany", workflow)
        self.assertIn("ops/ci-release-gate.py", workflow)
        self.assertIn("--require-full", workflow)
        self.assertIn("ops/check-component-release.py", workflow)
        self.assertIn("frontend-full", workflow)
        self.assertIn("--auto-agent", workflow)

        # Ordering only has meaning within a job. The separate verifier job
        # can use SSH without the automatic gate because it is manual-only.
        jobs = workflow.split("\njobs:\n", 1)[1]
        deploy = jobs.split("\n  deploy:\n", 1)[1].split(
            "\n  deploy-debug-runtime:\n", 1
        )[0]
        self.assertLess(
            deploy.index("--recheck-current-main"),
            deploy.index("uses: webfactory/ssh-agent"),
        )
        self.assertGreater(
            deploy.index("VPS_HOST: ${{ secrets.VPS_HOST }}"),
            deploy.index("--recheck-current-main"),
        )

        verifier = jobs.split("\n  deploy-google-verifier:\n", 1)[1].split(
            "\n  deploy:\n", 1
        )[0]
        guard = verifier.split("    if: >-\n", 1)[1].split("    runs-on:", 1)[0]
        self.assertIn("github.event_name == 'workflow_dispatch'", guard)
        self.assertNotIn("'workflow_run'", guard)
        self.assertIn("needs.verify-release.result == 'success'", guard)
        self.assertIn("needs['owner-approval'].result == 'success'", guard)


if __name__ == "__main__":
    unittest.main()

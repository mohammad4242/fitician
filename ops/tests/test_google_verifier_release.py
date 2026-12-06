from __future__ import annotations

import hashlib
import importlib.util
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
RELEASE = ROOT / "ops/google-verifier-release.py"
WORKFLOW = ROOT / ".github/workflows/deploy-regional.yml"


class GoogleVerifierReleaseTests(unittest.TestCase):
    def git(self, cwd, *args):
        return subprocess.check_output(
            ["git", "-C", str(cwd), *args], text=True
        ).strip()

    def test_backend_and_docs_only_do_not_select_verifier(self):
        with tempfile.TemporaryDirectory(dir=ROOT) as temp:
            root = Path(temp)
            self.git(root, "init", "-q")
            self.git(
                root,
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.test",
                "commit",
                "-qm",
                "base",
                "--allow-empty",
            )
            for path in (
                "backend/app/workouts/service.py",
                "docs/google-login-verifier.md",
                "frontend/src/styles.css",
            ):
                file = root / path
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_text("changed")
            self.git(root, "add", ".")
            self.git(
                root,
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.test",
                "commit",
                "-qm",
                "ordinary changes",
            )
            result = subprocess.check_output(
                ["python3", RELEASE, "changed", "HEAD^", "HEAD"],
                cwd=root,
                text=True,
            )
            self.assertEqual(result.strip(), "false")

    def test_verifier_change_selects_and_exports_exact_image_with_checksum(self):
        with tempfile.TemporaryDirectory(dir=ROOT) as temp:
            root = Path(temp)
            self.git(root, "init", "-q")
            self.git(
                root,
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.test",
                "commit",
                "-qm",
                "base",
                "--allow-empty",
            )
            path = root / "backend/app/google_verifier/contract.py"
            path.parent.mkdir(parents=True)
            path.write_text("VERIFY_PATH = '/test'\n")
            self.git(root, "add", ".")
            self.git(
                root,
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.test",
                "commit",
                "-qm",
                "verifier contract change",
            )
            sha = self.git(root, "rev-parse", "HEAD")
            result = subprocess.check_output(
                ["python3", RELEASE, "changed", "HEAD^", "HEAD"],
                cwd=root,
                text=True,
            )
            self.assertEqual(result.strip(), "true")

            docker = root / "docker"
            docker.write_text("""#!/bin/sh
set -eu
image="fitician-google-verifier:$TEST_SHA"
case "$1" in
  build)
    test "$*" = "build -f backend/Dockerfile.google-verifier --build-arg APP_BUILD_SHA=$TEST_SHA -t $image backend"
    ;;
  save)
    test "$2" = "$image"
    printf 'image contents'
    ;;
  *) exit 1 ;;
esac
""")
            docker.chmod(0o755)
            subprocess.run(
                ["python3", RELEASE, "build", sha, str(root / "bundle")],
                cwd=root,
                env={
                    **os.environ,
                    "TEST_SHA": sha,
                    "PATH": f"{root}:{os.environ['PATH']}",
                },
                check=True,
            )
            archive = root / "bundle/image.tar.gz"
            self.assertEqual(
                (root / "bundle/image.tar.gz.sha256").read_text(),
                hashlib.sha256(archive.read_bytes()).hexdigest() + "  image.tar.gz\n",
            )

    def test_unhealthy_germany_candidate_restores_the_previous_unit(self):
        spec = importlib.util.spec_from_file_location("verifier_release", RELEASE)
        release = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(release)

        with tempfile.TemporaryDirectory(dir=ROOT) as temp:
            root = Path(temp)
            old_sha, new_sha = "a" * 40, "b" * 40
            old = root / "releases" / old_sha
            old.mkdir(parents=True)
            (old / release.TLS_OVERRIDE).write_text("existing TLS override")
            (root / ".env").write_text("existing environment fixture")
            unit = root / release.UNIT
            compose = f"-f {old / release.COMPOSE} -f {old / release.TLS_OVERRIDE}"
            old_unit = f"[Service]\nExecStart=compose {compose} up\nExecStop=compose {compose} stop\n"
            unit.write_text(old_unit)
            bundle = root / "incoming"
            bundle.mkdir()
            (bundle / release.COMPOSE).write_text("candidate Compose fixture")
            (bundle / "image.tar.gz").write_bytes(b"candidate")
            checksum = hashlib.sha256(b"candidate").hexdigest()
            (bundle / "image.tar.gz.sha256").write_text(f"{checksum}  image.tar.gz\n")

            def command_output(*args):
                if args[:2] == ("docker", "inspect"):
                    return f"{release.PROJECT}:{old_sha} old-image-id"
                if args[:3] == ("docker", "image", "inspect"):
                    return (
                        "old-image-id"
                        if args[-1].endswith(old_sha)
                        else f"new-image-id {new_sha} amd64"
                    )
                if args[:2] == ("systemctl", "show"):
                    return {
                        "FragmentPath": str(unit),
                        "DropInPaths": "",
                        "NeedDaemonReload": "no",
                    }[args[3]]
                if args[:2] == ("docker", "exec"):
                    return "synthetic previous contract"
                self.fail(f"Unexpected command: {args}")

            def health_check(image):
                if image == "new-image-id":
                    self.assertIn(
                        f"Environment=GOOGLE_VERIFIER_IMAGE={release.PROJECT}:{new_sha}",
                        unit.read_text(),
                    )
                    raise ValueError("unhealthy candidate")
                self.assertEqual(image, "old-image-id")
                self.assertEqual(unit.read_text(), old_unit)

            with (
                patch.multiple(
                    release,
                    ROOT=root,
                    UNIT_FILE=unit,
                    output=command_output,
                    running_container=lambda: "old-container",
                    healthy=lambda *args: True,
                    wait_healthy=health_check,
                ),
                patch.object(release, "run") as run,
                patch.object(release.subprocess, "run") as probe,
            ):
                probe.return_value.returncode = 1
                with self.assertRaisesRegex(ValueError, "wire compatibility failed"):
                    release.activate(new_sha, bundle)
                self.assertEqual(unit.read_text(), old_unit)
                self.assertNotIn(
                    ("systemctl", "stop", release.UNIT),
                    [call.args for call in run.call_args_list],
                )

                probe.return_value.returncode = 0
                with self.assertRaisesRegex(ValueError, "unhealthy candidate"):
                    release.activate(new_sha, bundle)
                self.assertEqual(
                    [
                        call.args
                        for call in run.call_args_list
                        if call.args[:2] == ("systemctl", "start")
                    ],
                    [("systemctl", "start", release.UNIT)] * 2,
                )

            self.assertEqual(unit.read_text(), old_unit)
            self.assertEqual(
                (root / ".env").read_text(), "existing environment fixture"
            )
            self.assertEqual(
                (old / release.TLS_OVERRIDE).read_text(), "existing TLS override"
            )

    def test_failed_germany_job_blocks_iran(self):
        workflow = WORKFLOW.read_text()
        germany = workflow.split("\n  deploy-google-verifier:\n", 1)[1]
        germany = germany.split("\n  deploy:\n", 1)[0]
        iran = workflow.split("\n  deploy:\n", 1)[1].split(
            "\n  deploy-debug-runtime:\n"
        )[0]
        self.assertIn("needs['owner-approval'].result == 'success'", germany)
        self.assertIn(
            "needs: [normalize-request, verify-release, owner-approval, deploy-google-verifier]",
            iran,
        )
        self.assertIn(
            "needs.verify-release.outputs.deploy_google_verifier != 'true' ||\n"
            "      needs.deploy-google-verifier.result == 'success'",
            iran,
        )
        self.assertNotIn("needs.deploy-google-verifier.result == 'skipped'", iran)

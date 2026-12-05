import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location(
    "ci_required", ROOT / "ops/ci-required.py"
)
module = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(module)


class RequiredCITests(unittest.TestCase):
    def test_full_ci_requires_real_controlled_validation_profiles(self):
        results = {name: "success" for name in module.ALL_JOBS}
        results["debug-validation"] = "skipped"
        self.assertIn(
            "debug-validation",
            module.failures({"full_ci_required": True}, results, image_required=False),
        )

    def test_ci_workflow_exposes_stable_aggregate_over_all_validation_jobs(self):
        workflow = (ROOT / ".github/workflows/ci.yml").read_text(encoding="utf-8")
        self.assertIn("required-ci:", workflow)
        required = workflow.split("  required-ci:", 1)[1]
        for job in module.ALL_JOBS:
            self.assertIn(f"needs.{job}.result", required)
        self.assertIn("if: always()", required)
        self.assertIn("ops/ci-required.py", required)
        self.assertIn("--plan-file .ci-evidence/release-plan.json", required)

    def test_explicit_release_dispatch_requires_full_validation_and_images(self):
        workflow = (ROOT / ".github/workflows/ci.yml").read_text(encoding="utf-8")
        self.assertIn('"$DISPATCH_MODE" == full || "$DISPATCH_MODE" == release', workflow)
        required = workflow.split("  required-ci:\n", 1)[1]
        self.assertIn("github.event_name == 'workflow_dispatch' && inputs.mode == 'release'", required)

    def test_reads_full_release_plan_larger_than_one_command_argument(self):
        plan = {
            "full_ci_required": True,
            "run_android": True,
            "changed_paths": [f"backend/app/fixture/{index:05d}.py" for index in range(6000)],
        }
        results = {name: "success" for name in module.ALL_JOBS}
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "release-plan.json"
            path.write_text(json.dumps(plan), encoding="utf-8")
            for android_result, expected_exit in (("success", 0), ("failure", 1)):
                with self.subTest(android_result=android_result):
                    results["android"] = android_result
                    process = subprocess.run(
                        [
                            sys.executable,
                            str(ROOT / "ops/ci-required.py"),
                            "--plan-file",
                            str(path),
                            "--image-required",
                        ],
                        env={**os.environ, "CI_JOB_RESULTS": json.dumps(results)},
                        capture_output=True,
                        text=True,
                    )
                    self.assertEqual(process.returncode, expected_exit, process.stderr)
                    if expected_exit:
                        self.assertIn("Required CI checks failed: android", process.stderr)

    def test_selected_jobs_and_security_gates_must_succeed(self):
        plan = {name: False for name in module.PLAN_JOBS}
        plan.update(
            run_backend=True, run_production_contract=True, full_ci_required=True
        )
        results = {name: "skipped" for name in module.ALL_JOBS}
        results.update(
            changes="success",
            secrets="success",
            backend="success",
            agent="success",
            **{"production-contract": "success", "debug-validation": "success"},
        )
        self.assertEqual(module.failures(plan, results, image_required=False), [])
        results["backend"] = "skipped"
        self.assertIn("backend", module.failures(plan, results, image_required=False))
        results["secrets"] = "failure"
        self.assertIn("secrets", module.failures(plan, results, image_required=False))

    def test_main_image_publication_is_required_only_when_requested(self):
        plan = {name: False for name in module.PLAN_JOBS}
        results = {name: "skipped" for name in module.ALL_JOBS}
        results.update(changes="success", secrets="success")
        self.assertEqual(module.failures(plan, results, image_required=False), [])
        self.assertIn(
            "container-images", module.failures(plan, results, image_required=True)
        )

    def test_main_component_pushes_do_not_require_skipped_full_image_job(self):
        for selector, job in (
            ("run_frontend", "frontend"),
            ("run_backend", "backend-component"),
        ):
            plan = {name: False for name in module.PLAN_JOBS}
            plan.update(
                deployable=True,
                full_ci_required=False,
                selective_ci_required=False,
                **{selector: True},
            )
            results = {name: "skipped" for name in module.ALL_JOBS}
            results.update(changes="success", secrets="success", **{job: "success"})
            self.assertEqual(
                module.failures(plan, results, image_required=False), [], selector
            )
        workflow = (ROOT / ".github/workflows/ci.yml").read_text(encoding="utf-8")
        self.assertIn("needs.changes.outputs.full_ci_required == 'true'", workflow)
        self.assertIn("needs.changes.outputs.selective_ci_required == 'true'", workflow)

    def test_any_selected_failure_fails_the_stable_gate(self):
        plan = {name: False for name in module.PLAN_JOBS}
        plan["run_android"] = True
        results = {name: "skipped" for name in module.ALL_JOBS}
        results.update(changes="success", secrets="success", android="failure")
        self.assertIn("android", module.failures(plan, results, image_required=False))


if __name__ == "__main__":
    unittest.main()

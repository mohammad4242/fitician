#!/usr/bin/env python3
"""Check exact-run, exact-SHA release evidence; never infer release from CI success alone."""

from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import os
import re
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from app.debugging.release_contract import validate_release, validate_runtime_release

SPEC = importlib.util.spec_from_file_location(
    "classifier", Path(__file__).with_name("ci-classify.py")
)
classifier = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(classifier)


def trusted_run(run: dict, sha: str, repository: str, name: str) -> bool:
    workflow_path = (
        ".github/workflows/ci.yml"
        if name == "Fitician CI"
        else ".github/workflows/public-seo.yml"
    )
    return (
        run.get("head_sha") == sha
        and run.get("conclusion") == "success"
        and run.get("status") == "completed"
        and run.get("name") == name
        and run.get("path") == workflow_path
        and run.get("head_branch") == "main"
        and run.get("event") in {"push", "workflow_dispatch"}
        and (run.get("head_repository") or {}).get("full_name") == repository
    )


def require_seo_evidence(repository: str, sha: str) -> None:
    endpoint = (
        f"repos/{repository}/actions/workflows/public-seo.yml/runs"
        f"?head_sha={sha}&branch=main&status=success&per_page=100"
    )
    runs = json.loads(subprocess.check_output(["gh", "api", endpoint]))["workflow_runs"]
    if not any(
        trusted_run(run, sha, repository, "Public SEO delivery") for run in runs
    ):
        raise SystemExit("Missing successful exact-main-SHA production SEO tests")


def release_path(plan: dict, jobs: list[dict], sha: str) -> str:
    if plan.get("sha") != sha:
        raise ValueError("Release evidence SHA mismatch")
    if not plan.get("release_requested") or not plan.get("deployable"):
        return "none"

    def passed(name):
        matches = [job for job in jobs if job["name"].split(" / ")[-1] == name]
        return len(matches) == 1 and matches[0]["conclusion"] == "success"

    if not passed("Secret scan"):
        raise ValueError("Missing successful secret scan")
    if plan.get("deploy_google_verifier") is True and not passed(
        "Build exact-SHA Google verifier artifact"
    ):
        raise ValueError("Missing successful Google verifier artifact build")
    if plan.get("selective_ci_required"):
        proof = plan.get("baseline", {})
        if (
            plan.get("full_ci_required")
            or not isinstance(proof.get("run_id"), int)
            or proof["run_id"] < 1
            or not re.fullmatch(r"[0-9a-f]{40}", proof.get("sha", ""))
            or proof.get("changed_paths") != plan.get("changed_paths")
            or not classifier.baseline.ops_only(plan.get("changed_paths", []))
        ):
            raise ValueError("Invalid selective baseline proof")
        for name in (
            "Dependency audit",
            "Production Compose and deployment checks",
            "Isolated Iran and Germany HTTP smoke",
            "Build and publish immutable production images",
        ):
            if not passed(name):
                raise ValueError(f"Missing successful selective check: {name}")
        return "selective"
    if plan.get("full_ci_required"):
        if not passed("Build and publish immutable production images"):
            raise ValueError("Exact SHA did not publish full release images")
        return (
            "frontend-full"
            if classifier.frontend_release_paths(plan.get("changed_paths", []))
            else "full"
        )
    if plan.get("deploy_frontend"):
        if not passed("Frontend verification") or not passed(
            "Build, verify, and push frontend image"
        ):
            raise ValueError("Exact SHA did not pass frontend validation/image checks")
    if plan.get("deploy_backend"):
        if not passed("Backend domain verification") or not passed(
            "Build, verify, and push backend image"
        ):
            raise ValueError("Exact SHA did not pass backend validation/image checks")
    if plan.get("run_shared") and not passed("Shared core and contract checks"):
        raise ValueError("Missing successful shared contract checks")
    if plan.get("deploy_agent"):
        raise ValueError("Agent deployment requires Full CI")
    if not plan.get("deploy_frontend") and not plan.get("deploy_backend"):
        return "none"
    return "component"


def runtime_release_path(plan: dict, jobs: list[dict], sha: str) -> str:
    """Full exact-source validation for the independent runtime, without application publication."""
    if plan.get("sha") != sha or plan.get("full_ci_required") is not True:
        raise ValueError("Independent runtime requires complete exact-SHA CI")
    required = [
        "Secret scan",
        "Dependency audit",
        "Shared core and contract checks",
        "Backend tests",
        "Agent complete suite",
        "Frontend verification",
        "Frontend browser regression (Chromium and WebKit)",
        "Production Compose and deployment checks",
        "Scalability foundation contract checks",
        "Isolated Iran and Germany HTTP smoke",
        "Short two-replica runtime smoke",
    ]
    if plan.get("run_mobile"):
        required.append("Mobile tests and validation")
    if plan.get("run_android"):
        required.append("Android debug build")
    for name in required:
        matches = [j for j in jobs if j["name"].split(" / ")[-1] == name]
        if len(matches) != 1 or matches[0]["conclusion"] != "success":
            raise ValueError("Missing successful runtime check: " + name)
    return "debug-runtime"


def require_selective_evidence(
    repository: str, plan: dict, sha: str, directory: Path
) -> None:
    if plan.get("sha") != sha or not plan.get("selective_ci_required"):
        raise SystemExit("Invalid exact-SHA selective release plan")
    proof = plan.get("baseline", {})
    run_id = proof.get("run_id")
    if not isinstance(run_id, int) or run_id < 1:
        raise SystemExit("Missing Full CI baseline run")
    evidence = classifier.baseline.load_run(repository, run_id, directory)
    verified = classifier.baseline.verify(evidence, repository, sha)
    if proof != verified or plan.get("changed_paths") != verified["changed_paths"]:
        raise SystemExit(
            "Selective release proof does not match the actual candidate tree"
        )


def require_release_manifest(
    repository: str,
    run_id: int,
    sha: str,
    directory: Path,
    *,
    runtime_only: bool = False,
) -> str:
    result = subprocess.run(
        [
            "gh",
            "run",
            "download",
            str(run_id),
            "--repo",
            repository,
            "--name",
            (
                "fitician-debug-runtime-manifest-"
                if runtime_only
                else "fitician-release-manifest-"
            )
            + sha,
            "--dir",
            str(directory),
        ],
        capture_output=True,
        check=False,
    )
    if result.returncode:
        raise ValueError("Exact CI release manifest is unavailable")
    path = directory / "manifest.json"
    if path.is_symlink() or path.stat().st_size > 16384:
        raise ValueError("Release manifest exceeds limit")
    content = path.read_bytes()
    validator = validate_runtime_release if runtime_only else validate_release
    validator(json.loads(content), commit=sha, ci_run_id=run_id)
    digest = hashlib.sha256(content).hexdigest()
    expected = os.environ.get("EXPECTED_MANIFEST_SHA256", "")
    if expected and (not re.fullmatch(r"[a-f0-9]{64}", expected) or expected != digest):
        raise ValueError("Release manifest no longer matches deployment authorization")
    return digest


def main() -> None:
    parser = argparse.ArgumentParser()
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--run-id")
    source.add_argument("--verify-selective-plan", type=Path)
    parser.add_argument("--sha", required=True)
    parser.add_argument("--require-full", action="store_true")
    parser.add_argument("--require-runtime", action="store_true")
    parser.add_argument("--require-frontend-full", action="store_true")
    parser.add_argument("--directory", type=Path, default=Path(".ci-evidence"))
    args = parser.parse_args()
    if args.require_runtime and (
        args.require_full or args.require_frontend_full or args.verify_selective_plan
    ):
        raise SystemExit("Runtime scope cannot authorize an application release")
    repository = os.environ["GITHUB_REPOSITORY"]
    if args.verify_selective_plan:
        plan = json.loads(args.verify_selective_plan.read_text())
        require_selective_evidence(repository, plan, args.sha, args.directory)
        print(f"Verified exact-SHA selective baseline: {args.sha}")
        return
    endpoint = f"repos/{repository}/actions/runs/{args.run_id}"
    run = json.loads(subprocess.check_output(["gh", "api", endpoint]))
    if not trusted_run(run, args.sha, repository, "Fitician CI"):
        raise SystemExit("Untrusted or unsuccessful exact-SHA CI run")
    args.directory.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        [
            "gh",
            "run",
            "download",
            args.run_id,
            "--repo",
            repository,
            "--name",
            "fitician-release-plan",
            "--dir",
            str(args.directory),
        ],
        check=True,
    )
    plan = json.loads((args.directory / "release-plan.json").read_text())
    jobs = classifier.baseline.api_jobs(endpoint)
    path = (
        runtime_release_path(plan, jobs, args.sha)
        if args.require_runtime
        else release_path(plan, jobs, args.sha)
    )
    if path == "selective":
        require_selective_evidence(repository, plan, args.sha, args.directory)
    if args.require_frontend_full and path != "frontend-full":
        raise SystemExit("Frontend-only Full CI deployment scope was not verified")
    if path == "frontend-full":
        require_seo_evidence(repository, args.sha)
    if args.require_full and path not in {"full", "selective"}:
        raise SystemExit(
            "Full image release requires complete or verified selective CI and published images"
        )
    if args.require_full or args.require_runtime:
        digest = require_release_manifest(
            repository,
            int(args.run_id),
            args.sha,
            args.directory,
            runtime_only=args.require_runtime,
        )
        if os.environ.get("GITHUB_OUTPUT"):
            with open(os.environ["GITHUB_OUTPUT"], "a") as stream:
                print(f"manifest_sha256={digest}", file=stream)
    print(f"Verified release path={path}; sha={args.sha}; CI run={args.run_id}")
    if os.environ.get("GITHUB_OUTPUT"):
        with open(os.environ["GITHUB_OUTPUT"], "a") as stream:
            values = {
                "ready": path != "none",
                "release_path": path,
                "deploy_frontend": path == "frontend-full"
                or path == "component"
                and plan["deploy_frontend"],
                "full_ci_run_id": args.run_id if path == "frontend-full" else "",
                "deploy_backend": path == "component" and plan["deploy_backend"],
                "shared_validated": plan.get("run_shared", False),
                "backend_tests": plan.get("backend_tests", []),
            }
            for key, value in values.items():
                rendered = (
                    value
                    if isinstance(value, str)
                    else json.dumps(value, separators=(",", ":"))
                )
                print(f"{key}={rendered}", file=stream)


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""Select, package, and activate exact-SHA releases of the existing Google verifier."""

import argparse
import fcntl
import gzip
import hashlib
import json
import os
import re
import shutil
import signal
import subprocess
import tempfile
import time
from pathlib import Path

PROJECT = "fitician-google-verifier"
UNIT = f"{PROJECT}.service"
ROOT = Path("/opt") / PROJECT
UNIT_FILE = Path("/etc/systemd/system") / UNIT
COMPOSE = "compose.google-verifier.yaml"
TLS_OVERRIDE = "compose.google-verifier.tls.yaml"
LOCK_INPUTS = ("backend/pyproject.toml", "backend/uv.lock")
IMAGE_INPUTS = (
    "backend/Dockerfile.google-verifier",
    "backend/.dockerignore",
    "backend/Dockerfile.google-verifier.dockerignore",
    "backend/app/__init__.py",
    "backend/app/observability/__init__.py",
    "backend/app/observability/logging.py",
    COMPOSE,
)
CONTRACT = "/app/app/google_verifier/contract.py"

COMPATIBILITY_PROBE = """
import json
import sys
import types

from fastapi.testclient import TestClient
from app.google_verifier import contract
from app.google_verifier.service import VerifierSettings, create_app

contracts = [contract]
for index, source in enumerate(json.load(sys.stdin)):
    previous = types.ModuleType(f"previous_verifier_contract_{index}")
    sys.modules[previous.__name__] = previous
    exec(compile(source, "<previous verifier contract>", "exec"), previous.__dict__)
    contracts.append(previous)

key = "synthetic-verifier-release-probe-key"
settings = VerifierSettings(client_ids="release-probe.apps.googleusercontent.com", signing_key=key)
app = create_app(settings)
expected = {"sub": "probe", "email": "probe@example.test",
            "email_verified": True, "hosted_domain": None}

class FixtureVerifier:
    def verify(self, _credential):
        return contract.VerifiedIdentity(**expected)

with TestClient(app) as client:
    verifier = app.state.verifier
    for wire in contracts:
        body = wire.VerificationRequest(credential="invalid-release-probe").model_dump_json().encode()
        app.state.verifier = verifier
        response = client.post(
            wire.VERIFY_PATH, content=body, headers=wire.sign_request(key.encode(), body),
        )
        if response.status_code != 401 or response.json() != {"detail": "invalid_credential"}:
            raise SystemExit("Verifier changed its invalid credential response")
        app.state.verifier = FixtureVerifier()
        response = client.post(
            wire.VERIFY_PATH, content=body, headers=wire.sign_request(key.encode(), body),
        )
        if response.status_code != 200 or wire.VerifiedIdentity.model_validate_json(
            response.content
        ).model_dump(include=set(expected)) != expected:
            raise SystemExit("Verifier changed its verified identity response")
"""

TLS_PROBE = """
import http.client
import json
import socket
import ssl
import sys

from cryptography import x509

from app.google_verifier.contract import VerificationRequest, VERIFY_PATH, sign_request
from app.google_verifier.service import VerifierSettings

try:
    args = json.loads(sys.argv[1])
    address = args[args.index("--host") + 1]
    port = int(args[args.index("--port") + 1])
    certificate = x509.load_pem_x509_certificate(open("/run/fitician-tls/cert.pem", "rb").read())
    names = certificate.extensions.get_extension_for_class(x509.SubjectAlternativeName)
    hostname, = [name for name in names.value.get_values_for_type(x509.DNSName)
                 if name.endswith(".ts.net")]
    settings = VerifierSettings()
    body = VerificationRequest(credential="invalid-release-probe").model_dump_json().encode()
    headers = sign_request(settings.signing_key.get_secret_value().encode(), body)
    connection = http.client.HTTPSConnection(hostname, port, timeout=5)
    with socket.create_connection((address, port), timeout=5) as raw:
        with ssl.create_default_context().wrap_socket(raw, server_hostname=hostname) as tls:
            connection.sock = tls
            connection.request("POST", VERIFY_PATH, body, headers)
            response = connection.getresponse()
            if response.status != 401 or json.loads(response.read(8193)) != {
                "detail": "invalid_credential"
            }:
                raise RuntimeError
except Exception:
    raise SystemExit("Google verifier signed TLS probe failed") from None
"""


def run(*args, **kwargs):
    return subprocess.run(args, check=True, **kwargs)


def output(*args):
    return run(*args, stdout=subprocess.PIPE, text=True).stdout.strip()


def require(condition, message):
    if not condition:
        raise ValueError(message)


def verify_sha(sha):
    require(re.fullmatch(r"[a-f0-9]{40}", sha), "Expected an exact Git SHA")


def dependency_export(revision):
    with tempfile.TemporaryDirectory(dir=Path.cwd()) as temp:
        directory = Path(temp)
        for path in LOCK_INPUTS:
            (directory / Path(path).name).write_bytes(
                run("git", "show", f"{revision}:{path}", stdout=subprocess.PIPE).stdout
            )
        return output(
            "uv",
            "export",
            "--project",
            temp,
            "--quiet",
            "--frozen",
            "--only-group",
            "google-verifier",
            "--no-emit-project",
            "--no-header",
            "--no-annotate",
        )


def changed(base, head):
    paths = output(
        "git", "diff", "--no-renames", "--name-only", "-z", base, head, "--"
    ).split("\0")
    if any(
        path in IMAGE_INPUTS
        or path.startswith("backend/app/google_verifier/")
        and not path.endswith(".md")
        for path in paths
    ):
        return True
    return bool(set(paths).intersection(LOCK_INPUTS)) and dependency_export(
        base
    ) != dependency_export(head)


def build(sha, bundle):
    require(
        output("git", "rev-parse", "HEAD") == sha,
        "Verifier build checkout SHA mismatch",
    )
    image = f"{PROJECT}:{sha}"
    run(
        "docker",
        "build",
        "-f",
        "backend/Dockerfile.google-verifier",
        "--build-arg",
        f"APP_BUILD_SHA={sha}",
        "-t",
        image,
        "backend",
    )
    bundle.mkdir(parents=True, exist_ok=True)
    archive = bundle / "image.tar.gz"
    with subprocess.Popen(("docker", "save", image), stdout=subprocess.PIPE) as saved:
        with gzip.open(archive, "wb", compresslevel=1) as compressed:
            shutil.copyfileobj(saved.stdout, compressed)
        require(saved.wait() == 0, "Could not export verifier image")
    with archive.open("rb") as stream:
        checksum = hashlib.file_digest(stream, "sha256").hexdigest()
    (bundle / "image.tar.gz.sha256").write_text(f"{checksum}  {archive.name}\n")


def running_container():
    return output(
        "docker",
        "ps",
        "-q",
        "--filter",
        f"label=com.docker.compose.project={PROJECT}",
        "--filter",
        "label=com.docker.compose.service=google-verifier",
    )


def healthy(container, image_id):
    return bool(
        container
        and output(
            "docker",
            "inspect",
            "--format",
            "{{.State.Health.Status}} {{.Image}}",
            container,
        )
        == f"healthy {image_id}"
    )


def wait_healthy(image_id):
    for _ in range(45):
        container = running_container()
        if healthy(container, image_id):
            run("systemctl", "is-active", "--quiet", UNIT)
            run("systemctl", "is-active", "--quiet", f"{PROJECT}-tls-renew.timer")
            cmd = output(
                "docker", "inspect", "--format", "{{json .Config.Cmd}}", container
            )
            run("docker", "exec", container, "python", "-c", TLS_PROBE, cmd)
            return
        time.sleep(2)
    raise ValueError("Google verifier did not become healthy")


def replace_unit(content):
    with tempfile.NamedTemporaryFile(dir=UNIT_FILE.parent, delete=False) as file:
        path = Path(file.name)
        file.write(content.encode())
    try:
        path.chmod(UNIT_FILE.stat().st_mode & 0o777)
        path.replace(UNIT_FILE)
    finally:
        path.unlink(missing_ok=True)
    run("systemctl", "daemon-reload")
    run("systemctl", "start", UNIT)


def activate(sha, directory):
    archive = directory / "image.tar.gz"
    checksum = (directory / "image.tar.gz.sha256").read_text()
    with archive.open("rb") as stream:
        require(
            checksum
            == f"{hashlib.file_digest(stream, 'sha256').hexdigest()}  {archive.name}\n",
            "Verifier archive checksum mismatch",
        )
    previous = running_container()
    require(bool(previous), "Existing Google verifier is missing")
    previous_ref, previous_id = output(
        "docker",
        "inspect",
        "--format",
        "{{.Config.Image}} {{.Image}}",
        previous,
    ).split()
    old_sha = previous_ref.removeprefix(f"{PROJECT}:")
    verify_sha(old_sha)
    require(previous_ref == f"{PROJECT}:{old_sha}", "Unexpected running verifier image")
    require(healthy(previous, previous_id), "Existing Google verifier is unhealthy")
    require(
        output("docker", "image", "inspect", "--format", "{{.Id}}", previous_ref)
        == previous_id,
        "Previous Google verifier image is not available for rollback",
    )
    run("systemctl", "is-active", "--quiet", UNIT)
    require(
        output("systemctl", "show", "-p", "FragmentPath", "--value", UNIT)
        == str(UNIT_FILE)
        and not output("systemctl", "show", "-p", "DropInPaths", "--value", UNIT)
        and output("systemctl", "show", "-p", "NeedDaemonReload", "--value", UNIT)
        == "no",
        "Existing Google verifier unit differs from the managed layout",
    )
    if old_sha == sha:
        wait_healthy(previous_id)
        print("Google verifier is already running this release")
        return

    old_release = ROOT / "releases" / old_sha
    release = ROOT / "releases" / sha
    old_unit = UNIT_FILE.read_text()
    old_files = f"-f {old_release / COMPOSE} -f {old_release / TLS_OVERRIDE}"
    new_files = f"-f {release / COMPOSE} -f {release / TLS_OVERRIDE}"
    require(
        all(
            sum(
                line.startswith(prefix) and old_files in line
                for line in old_unit.splitlines()
            )
            == 1
            for prefix in ("ExecStart=", "ExecStop=")
        )
        and old_unit.count(str(old_release) + "/") == 4
        and old_unit.count("[Service]\n") == 1,
        "Existing verifier unit has unexpected Compose paths",
    )
    environment = f"Environment=GOOGLE_VERIFIER_IMAGE={PROJECT}:"
    require(
        all(
            line == environment + old_sha
            for line in old_unit.splitlines()
            if line.startswith(environment)
        ),
        "Existing verifier unit selects an unexpected image",
    )
    new_unit = old_unit.replace(old_files, new_files)
    if environment + old_sha in new_unit:
        new_unit = new_unit.replace(environment + old_sha, environment + sha)
    else:
        new_unit = new_unit.replace("[Service]\n", f"[Service]\n{environment}{sha}\n")

    image = f"{PROJECT}:{sha}"
    run("docker", "load", "-i", archive)
    image_id, revision, architecture = output(
        "docker",
        "image",
        "inspect",
        "--format",
        '{{.Id}} {{index .Config.Labels "org.opencontainers.image.revision"}} {{.Architecture}}',
        image,
    ).split()
    require(
        revision == sha and architecture == "amd64",
        "Verifier image identity differs from release",
    )
    previous_contract = output("docker", "exec", previous, "cat", CONTRACT)
    # Iran can still be on an earlier contract if a previous joint release stopped after Germany.
    contract_history = ROOT / ".wire-contracts"
    historical_contracts = {file.read_text() for file in contract_history.glob("*.py")}
    historical_contracts.add(previous_contract)
    compatible = subprocess.run(
        (
            "docker",
            "run",
            "--rm",
            "-i",
            "--network",
            "none",
            "--entrypoint",
            "python",
            image_id,
            "-c",
            COMPATIBILITY_PROBE,
        ),
        input=json.dumps(sorted(historical_contracts)),
        text=True,
        check=False,
    )
    require(
        compatible.returncode == 0,
        "Google verifier wire compatibility failed. Review a safe release order before replacing either service.",
    )
    contract_history.mkdir(mode=0o700, exist_ok=True)
    contract_digest = hashlib.sha256(previous_contract.encode()).hexdigest()
    (contract_history / f"{contract_digest}.py").write_text(previous_contract)
    release.mkdir(mode=0o700, exist_ok=True)
    for source in (directory / COMPOSE, old_release / TLS_OVERRIDE):
        target = release / source.name
        if target.exists():
            require(
                target.read_bytes() == source.read_bytes(),
                "Staged verifier Compose file differs",
            )
        else:
            shutil.copyfile(source, target)
    run(
        "docker",
        "compose",
        "-p",
        PROJECT,
        "--env-file",
        ROOT / ".env",
        "-f",
        release / COMPOSE,
        "-f",
        release / TLS_OVERRIDE,
        "config",
        "--quiet",
        env={**os.environ, "GOOGLE_VERIFIER_IMAGE": image},
    )
    backup = Path(tempfile.mkdtemp(prefix=f"rollback-{sha[:7]}.", dir=ROOT))
    (backup / UNIT).write_text(old_unit)
    try:
        run("systemctl", "stop", UNIT)
        replace_unit(new_unit)
        wait_healthy(image_id)
    except BaseException:
        print("Verifier activation failed. Restoring the previous release.", flush=True)
        run("systemctl", "stop", UNIT)
        replace_unit(old_unit)
        wait_healthy(previous_id)
        raise
    print(f"Google verifier release is healthy: {sha}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    select = commands.add_parser("changed")
    select.add_argument("base")
    select.add_argument("head")
    for command in ("build", "activate"):
        subcommand = commands.add_parser(command)
        subcommand.add_argument("sha")
        subcommand.add_argument("directory", type=Path)
    args = parser.parse_args()
    try:
        if args.command == "changed":
            print(str(changed(args.base, args.head)).lower())
        else:
            verify_sha(args.sha)
            if args.command == "build":
                build(args.sha, args.directory)
            else:

                def interrupted(_signal, _frame):
                    raise KeyboardInterrupt

                for event in (signal.SIGTERM, signal.SIGHUP):
                    signal.signal(event, interrupted)
                with (ROOT / ".verifier-deploy.lock").open("a") as lock:
                    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    activate(args.sha, args.directory)
    except subprocess.CalledProcessError as error:
        raise SystemExit(
            f"Verifier release command failed: {error.cmd[0]} (status {error.returncode})"
        ) from None
    except (OSError, ValueError) as error:
        raise SystemExit(str(error)) from None


if __name__ == "__main__":
    main()

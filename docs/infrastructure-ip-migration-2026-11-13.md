# Fitician Germany public-IP migration — 2026-11-13

Status: **Complete for the verified active infrastructure and deployment targets.**
Germany management traffic targets `141.11.175.231:9011`; Iran remains
`194.33.105.56:9011`. No active network destination using `141.11.175.252` was found
in the inspected operational surface. Historical evidence and existing SSH trust
identifiers were preserved. Audit exclusions are listed in section I.

## A. Files and configuration inspected

The supplied `~/pr/fitician` directory does not exist here. The repository is
`/home/mohammad/project/fitician`, with origin `mohammad4242/fitician`.
Branch: `feat/regional-cicd`. HEAD before and after:
`c7a406bf821c033a3dc454f92da7ba0a5df33f1c`.
Tracked files were initially clean; extensive pre-existing untracked work was
recorded and preserved. No branch switch, reset, clean, stash, merge, or rebase ran.

The current project audit read 623 infrastructure/documentation files, including:

- `.github/workflows/*.yml` (all 14 workflows); `.github/actions/` does not exist.
- `compose.prod.iran.yaml`, `compose.prod.germany.yaml`, other Compose contracts,
  environment examples/templates, Docker configuration, and monitoring configuration.
- `ops/deploy-regional.sh`, `ops/verify-regional.sh`, `ops/backup-production.sh`,
  `ops/diagnose-regional-ssh.sh`, reusable deployment helpers, and infrastructure tests.
- `Caddyfile`, `frontend/nginx.conf`, `docs/iran-germany-architecture.md`,
  `docs/agent-tailscale-operations.md`, and historical regional audit documents.
- `/home/mohammad/.ssh/config`, effective SSH configuration for both aliases,
  and public host-key entries in `/home/mohammad/.ssh/known_hosts`.
- Existing user shell startup files, custom shell configuration, `/etc/profile.d`,
  `/etc/hosts`, system SSH client configuration, and local command directories.
- Both VPS hosts: running-container target settings, Compose contract paths,
  mounted Caddy/configuration files, systemd/network/SSH/cron configuration,
  Tailscale peer/Serve state, WireGuard endpoints, and current firewall-rule
  occurrences. Remote files were inspected read-only; populated env files were excluded.
- GitHub repository secret/variable names and all four Environment scopes.

The deployment workflows at main SHA
`7c03e50d0355d3f28b87559af4c6f5d46d5ff7e2` were also inspected through local Git
objects. This is the SHA used by today's hosted SSH diagnostics. Regional and
legacy deployment workflows match this working tree; CI differs, and neither
CI version contains the old IP. The remote main SSH diagnostic script was read
through authenticated tooling and compared byte-for-byte with the reviewed local script
before dispatch.

Exact local inventory and line locations:
`.codex-tmp/ip-migration-20261113/project-audit-inventory.json`.
Exact remote file inventories are in `iran-remote-expanded.json` and
`alman-remote-expanded.json` in that same evidence directory.

## B. Files modified

1. `/home/mohammad/.ssh/config`: only `alman`'s `HostName` changed.
2. `/home/mohammad/.ssh/known_hosts`: appended the console-verified ED25519 pin
   for the new address; preserved all existing bytes and old entries.
3. `/home/mohammad/project/fitician/docs/iran-germany-architecture.md`:
   added a dated current management-endpoint table, separate from historical findings.
4. `/home/mohammad/project/fitician/docs/agent-tailscale-operations.md`:
   documented the public management endpoint and unchanged private Agent route.
5. `/home/mohammad/project/fitician/docs/infrastructure-ip-migration-2026-11-13.md`:
   this report.

New audit helpers, inventories, public key evidence, and check results are under
`/home/mohammad/project/fitician/.codex-tmp/ip-migration-20261113/`.
No application, Compose, deployment-script, workflow, credential, or remote
configuration edits were necessary.

## C. SSH changes and trust verification

Effective Germany SSH configuration:

```sshconfig
Host alman
    HostName 141.11.175.231
    User root
    Port 9011
    IdentityFile ~/.ssh/id_ed25519_alman
```

A fresh scan of the new endpoint matched the user-provided trusted VNC-console
ED25519 fingerprint exactly:

```text
SHA256:o8rs8SSJq5fqvr+IsL6/hzziwtRBU5ibXS0sk2aoU2M
```

Only that verified public ED25519 key was added to local trust. A subsequent
connection through `alman`, with `StrictHostKeyChecking=yes` and ED25519 explicitly
selected, succeeded and returned hostname `fastcreate-560543` and the same actual
host-key fingerprint. Existing SSH security settings remain unchanged. The configured
`StrictHostKeyChecking` remains `ask`; every migration connectivity test explicitly
required `yes`. No test disabled key checking or accepted an unverified key.

Before console confirmation, a read-only continuity test used the previously trusted
RSA pin, explicitly selecting RSA SHA-2. It succeeded against the new IP. That
continuity test did not establish a new trust entry or replace console verification.

Iran's SSH block hash and complete `ssh -G iran` output are unchanged. Its host,
user, port, and identity remain the original Iran values.

## D. GitHub Actions secrets and variables

Existing secret values were never retrieved. Secret and variable names were inventoried
separately at repository and Environment scopes. Variable values were filtered internally
for old-IP occurrences without printing arbitrary values. No variable contained the old IP.

Repository secrets: `DOCKERHUB_TOKEN`, `DOCKERHUB_USERNAME`, `EXPO_TOKEN`.
Repository variables: `REGIONAL_AUTO_CD_ENABLED`, `REGIONAL_CD_ENABLED`,
`VITE_GOOGLE_CLIENT_ID`, `VITE_MEDIA_PUBLIC_BASE_URL`.

The active regional workflow resolves its Environment from the region. Both
`production-germany` and `production-iran` use `VPS_HOST`, `VPS_KNOWN_HOSTS`,
`VPS_SSH_PRIVATE_KEY`, and operational variables `VPS_USER`, `VPS_APP_DIR`,
`COMPOSE_PROJECT_NAME`, `VPS_SSH_PORT`. CI image publication uses `production-iran`;
there is no hardcoded Germany public IP in CI or regional deployment scripts.
Legacy production deployment jobs have explicit false guards.

The Germany host/pin secrets had already been updated earlier on 2026-11-13,
before this task changed anything. They were preserved, then verified using the
existing read-only diagnostic workflow with expected hashes of both exact public IPs:

[Successful read-only verification run 43385546366](https://github.com/mohammad4242/fitician/actions/runs/43385546366).

Both region jobs succeeded. The reviewed script fails before SSH if the host does
not match its expected hash, requires the Environment's pinned known-host entry,
and uses strict host-key verification and public-key authentication. Thus its successful
execution verifies the Germany host-specific secret and pins without exposing their
contents, and independently verifies the unchanged Iran target.

**Updated in this task: none. Required manual secret updates: none.**
The existing private keys, authentication tokens, compound known-host secret,
Environment protections, and CD enablement flags were preserved. No deployment
workflow was dispatched.

Complete Environment name inventory:

### `Production`

- Secret names: `VPS_APP_DIR`, `VPS_HOST`, `VPS_KNOWN_HOSTS`, `VPS_SSH_PRIVATE_KEY`.
- Variable names: `VPS_USER`.

### `production-germany`

- Secret names: `SENTRY_API_TOKEN`, `SENTRY_AUTH_TOKEN`, `VPS_HOST`, `VPS_KNOWN_HOSTS`, `VPS_SSH_PRIVATE_KEY`.
- Variable names: `COMPOSE_PROJECT_NAME`, `SENTRY_API_REGION`, `SENTRY_DSN`, `SENTRY_ENVIRONMENT`, `SENTRY_ORG`, `SENTRY_PROJECT`, `VPS_APP_DIR`, `VPS_SSH_PORT`, `VPS_USER`.

### `production-iran`

- Secret names: `SENTRY_API_TOKEN`, `SENTRY_AUTH_TOKEN`, `VPS_HOST`, `VPS_KNOWN_HOSTS`, `VPS_SSH_PRIVATE_KEY`.
- Variable names: `COMPOSE_PROJECT_NAME`, `SENTRY_API_REGION`, `SENTRY_BUILD_ARTIFACTS`, `SENTRY_ORG`, `SENTRY_PROJECT`, `VITE_SENTRY_DSN`, `VITE_SENTRY_ENVIRONMENT`, `VPS_APP_DIR`, `VPS_SSH_PORT`, `VPS_USER`.

### `production-owner-approval`

- Secret names: none.
- Variable names: none.

## E. Iran VPS changes

**None.** Iran remains `194.33.105.56`. Runtime Agent consumers use verified HTTPS
at `https://fastcreate-560543.tail869ad5.ts.net`, mapped to `100.108.24.126`.
No Tailscale address was replaced with a public address. No database, Redis,
authentication, encryption, storage, or application credentials were changed.

Verified consumer results:

| Consumer | DNS | Verified HTTPS `/healthz` | Authenticated `/v1/capabilities` |
| --- | --- | --- | --- |
| Backend | `100.108.24.126` | 200 | 200 |
| Backend-2 | `100.108.24.126` | 200 | 200 |
| Food-photo worker | `100.108.24.126` | 200 | 200 |
| Body-analysis worker | `100.108.24.126` | 200 | 200 |
| Scheduler | `100.108.24.126` | 200 | 200 |

Only GET probes ran. No generation request, user-record operation, or application
migration was performed. Notification delivery does not consume Agent Service.

## F. Germany VPS changes

**None.** No confirmed active remote reference required editing. The Agent keeps
its existing private Tailscale identity `100.108.24.126`. Tailscale Serve remains
tailnet-only HTTPS forwarding to `http://127.0.0.1:9001`; Docker still publishes
Agent port 9001 only on loopback. Existing install-site containers were preserved.
Both peers report online. Neither host's inspected runtime firewall rules or
WireGuard endpoints contain the old public IP.

Final container identities, start times, and restart counts match the initial
snapshots: 10 containers on Iran and 2 on Germany. No restart, recreation, rollout,
firewall change, Compose up/down, schema migration, or production redeployment ran.

## G. Remaining old-IP references

### Historical documentation and audit evidence

- `docs/iran-germany-readiness-2026-10-12.md:19`: original audit SSH target.
- `docs/debug-agent-implementation.md:576`: explicitly identifies the old address
  as stale and records the earlier GitHub host/pin repair.
- This migration report and its generated baseline/search evidence.
- Copies of the original readiness report in archived build/source/worktree directories.
- `artifacts/regional-cutover/wireguard-evidence.json` and
  `artifacts/regional-cutover/wireguard-udp443-evidence.json`: historical probe evidence.

### Inactive address associations / retained trust identifiers

The eight pre-existing `.codex-tmp/sentry-setup/*.py` helpers listed below contain
only the literal `HostKeyAlias=[141.11.175.252]:9011` at their old-IP match locations.
AST inspection confirms these are host-key lookup names, not old network destinations.
They preserve the original RSA trust association for continuity. They were not rewritten
or executed. Old known-host entries were also retained intentionally.

- `.codex-tmp/sentry-setup/activate-existing-egress.py`
- `.codex-tmp/sentry-setup/check-debug-runtime-capacity.py`
- `.codex-tmp/sentry-setup/check-germany-after-reboot.py`
- `.codex-tmp/sentry-setup/configure-germany-secrets.py`
- `.codex-tmp/sentry-setup/finalize-sentry-egress.py`
- `.codex-tmp/sentry-setup/provision-sentry-egress.py`
- `.codex-tmp/sentry-setup/resume-sentry-egress.py`
- `.codex-tmp/sentry-setup/test-germany-sentry.py`

### Active references requiring attention

None found in the verified operational surface. No ambiguous address match remains
in that surface. The pre-report recursive scan found 29 matching files, all classified
above. The exact path list is `old-ip-files.txt` in the evidence directory; creating
this report adds one intentional historical/migration-reference file.

## H. Validation results

| Check | Result |
| --- | --- |
| Console fingerprint versus fresh ED25519 scan | Exact match |
| `ssh -G alman` | New IP, root, port 9011, original identity |
| Strict, ED25519-pinned SSH to new endpoint | Passed |
| Iran SSH block and effective config comparison | Byte-identical |
| Both live regional configuration audits | No old destination found |
| Five actual Iran Agent consumers | DNS, verified TLS, GET health/capability probes passed |
| GitHub exact-target, pinned SSH diagnostics | Both jobs passed in run 43385546366 |
| Workflow lint | Passed, actionlint 1.7.12; existing CI's `queue` compatibility ignore applied |
| YAML syntax | 29 YAML files passed; Compose custom tags accepted by syntax parser |
| Shell syntax | Four regional/backup/diagnostic scripts passed `bash -n` |
| Relevant infrastructure tests | 82 tests passed |
| Final live container snapshot | All 12 identities/start times/restart counts unchanged |
| Branch and HEAD | Unchanged |
| `git diff --check` | Passed |

Tests covered regional topology, deployment/verification contracts, regional workflows,
SSH diagnostic safety, production backup, CD safety, and split CI. Compose tests used
synthetic configuration and `config` rendering, never live production orchestration.
An initial generic YAML constructor rejected Compose's supported `!override` tag;
syntax validation was rerun successfully with the YAML node parser.

## I. Remaining blockers and coverage limits

No active-target migration blocker remains in the inspected operational surface.

- Populated env files, private keys, credentials, tokens, and log contents were excluded
  from IP searching as requested. Select runtime endpoint keys were inspected without
  disclosing credentials. Opaque Actions secrets were verified by existing workflow
  behavior, not retrieval.
- Broad historical-directory scanning encountered permission errors in 10 old pytest
  scratch directories, `artifacts/unified-diagnostics-20261017/image-tests/`, and
  `artifacts/android-release-20261014/device-private/ui.xml`. Permissions and user data
  were preserved. The current operational project inventory had no read errors;
  the 35 Iran and 19 Germany remote file inspections had no read errors.
- Additional GitHub raw-log download and latest-main content API/GraphQL fetches timed
  out. These do not invalidate the returned successful job statuses. Main deployment
  files were inspected at the actual successful diagnostic SHA using local Git objects;
  the diagnostic script itself was independently fetched from remote main before dispatch.
- This migration validates endpoint targeting, SSH trust, and private Agent connectivity.
  It does not certify a new application release, AI inference correctness, or load capacity.

## J. Completion and Git state

The Germany management target migration is complete for the verified active
infrastructure: local SSH and the existing Germany GitHub Environment resolve to the
new endpoint, pinned SSH succeeds from this machine and GitHub, and Iran's private
Agent route remains healthy and unchanged. Remaining old-IP matches are historical
evidence or retained key-lookup associations, subject to the exclusions above.

No commits, pushes, staging, branch changes, deployments, or production restarts
were performed. Existing regional CI/CD work was preserved. Documentation edits
and this report remain local for review.

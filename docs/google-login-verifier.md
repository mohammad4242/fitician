# Google login through Germany

The browser uses Google Identity Services and Android uses Credential Manager. Both submit a
Google ID token to the existing Fitician endpoint. The Iran API signs a request containing only
that token and sends it to the private Germany verifier. Germany fetches Google's JWKS and
returns the verified subject and email claims. Iran owns account creation, linking, and Fitician
sessions. The web endpoint still requires a trusted Origin and uses the existing host-only
session cookie. The mobile contract is unchanged.

The Iran and Germany host roles are independent of the member's location. Both Android and
web clients still need access to Google to obtain an ID token.

## Images and settings

Build and record the verifier image alongside the Iran backend release. Use the reviewed commit
and transfer the exact image to Germany through the approved artifact workflow. The verifier
uses the existing backend lockfile with only the verifier dependency group.

```bash
docker build -f backend/Dockerfile.google-verifier \
  --build-arg APP_BUILD_SHA="$release_sha" \
  -t "fitician-google-verifier:$release_sha" backend
```

| Region | Configuration |
|---|---|
| Germany | Copy `ops/env/google-verifier.env.example` to a separate protected env file. Set `GOOGLE_VERIFIER_IMAGE` to the approved image, `GOOGLE_VERIFIER_CLIENT_IDS` to the existing production audience and authorized presenter IDs, and `GOOGLE_VERIFIER_SIGNING_KEY` to a dedicated high-entropy secret of at least 32 bytes. |
| Iran | Set `GOOGLE_VERIFIER_API_ENV_FILE` in the Compose environment to a protected file following `ops/env/iran-google-verifier.env.example`. Set `GOOGLE_VERIFIER_BASE_URL` to the Germany Tailscale HTTPS origin on port 9445 and set the matching signing key. Compose passes this file only to `backend` and `backend-2`. |

Use the existing Germany tailnet hostname and its existing mapping in both Iran API containers.
The verifier should run with one worker per listener because its rate limiter and replay window
are in memory. Requests are HMAC-SHA256 signed over the fixed method, path, timestamp, correlation
ID, random request ID and hash of the body. An accepted request ID cannot be replayed in the signature
window. The service caps bodies at 8 KiB and defaults to 1200 authenticated requests per minute.
Retain TLS certificate and hostname verification. Use protected environment files or secret
management and keep the secret out of the shared Iran app env file, images and logs.
Use paired Iran and Germany images from the same reviewed revision for the signed protocol.

### Private listener on the Germany production host

The current deployment uses the verifier's TLS listener on the Germany Tailscale address.
The host firewall permits only the Iran Tailscale address to reach TCP 9445. Use this
configuration when the shared tailnet policy grants broad network access. The existing
Tailscale Serve route for Agent is separate.

- `fitician-google-verifier.service` starts the dedicated verifier Compose project. It
  applies the port-specific nftables rules before starting the listener.
- `fitician-google-verifier-tls-renew.timer` checks the Tailscale certificate daily. The
  renewal service validates the hostname and key before replacing the certificate and
  restarting the verifier when the material has changed.
- `/opt/fitician-google-verifier/runtime/` contains the host firewall and TLS helpers.
  The release directory holds the Compose contract and its TLS override. Keep the
  dedicated environment file and TLS key out of Git and release artifacts.
- Check the verifier container health and the two systemd units after every rollout.
  Use the structured request results and JWKS fetch events to check failures or latency.
  Keep the port firewall active during restart or rollback.

## CI/CD rollout

Full CI builds and checksums `fitician-google-verifier-<SHA>` when the verifier image
inputs, verifier dependency set, Compose file, or private wire contract change. Use that
exact CI run for a full Iran release in Deploy Regional. After `production-owner-approval`,
Germany checks that the current signed protocol still works with the candidate before
switching the existing systemd service. A failed Germany rollout restores its previous
unit and image and blocks Iran. The GitHub job uses the existing `production-germany`
SSH settings and the image is retained for 14 days.

The Iran regional workflow probes both APIs in remote mode. It requires the signed
invalid-credential response over private HTTPS and uses the existing rollback on failure.
If an earlier verifier change was skipped, rerun Full CI in `release` mode with
`google_verifier_base_sha` set to the running Iran API SHA. Release an incompatible
wire change only after reviewing a rollout order that keeps existing callers working.
Paired releases use the existing Iran deployment without a schema migration.

## Manual rollout

1. Keep the Iran application in its existing mode. In Germany start the standalone Compose
   project with the reviewed image. `docker compose config --quiet` validates the contract
   without dumping credentials.

   ```bash
   docker compose -p fitician-google-verifier --env-file "$verifier_env" \
     -f compose.google-verifier.yaml up -d --pull never --wait google-verifier
   ```

2. Verify port 9445 is available. Use the dedicated TLS listener and firewall above on the
   current production host. If provisioning a new host with a restrictive tailnet policy,
   restrict its Tailscale grant to the Iran API host identity
   and confirm other grants do not also allow that port. Add the separate private HTTPS listener
   on Germany with the approved Tailscale policy. Preserve the existing Agent listener and public
   web routes. Check that Serve reports the new port as tailnet-only.

   ```bash
   tailscale serve --bg --https=9445 http://127.0.0.1:9015
   tailscale serve status
   ```

3. Check Google JWKS over verified TLS from inside the verifier container and the new private
   route from both Iran API replicas. An unsigned request and a signed request with an invalid
   token must be rejected for distinct reasons. Avoid printing the request body or signing
   headers. Check that an unrelated tailnet peer and the public Internet cannot reach the
   listener.
4. On the approved test target set `GOOGLE_VERIFIER_MODE=remote`, start the reviewed Iran API,
   and perform the four real sign-ins from web and Android in Iran and Germany. Use an existing
   Google-linked account and a new account. Confirm that sessions survive reload, repeat sign-in
   reuses the same user, and email/password is available. Promote both production API replicas
   only after these checks pass. The existing regional release controls still apply.

`remote` mode always calls the private verifier. User credential errors return 401 and an
unavailable verifier or JWKS dependency returns a retryable 503. Fresh cached keys remain usable
through a Google outage. Cache expiry and unfamiliar key IDs require a new key set before
verification can succeed. The existing password account stays protected from linking by email
match alone. Already linked accounts keep their existing `google_sub`.

The current web and Android credential requests do not have a server-issued challenge. Android
SDK-generated nonce values have no server-side expected value. Binding a nonce to the login
attempt requires coordinated client and API changes, including a new build for the direct APK
with Expo Updates disabled. The verifier rollout itself needs neither a database migration nor
an APK or OAuth registration change. Confirm the production origins, Android package, signer,
server client ID and authorized presenter IDs against Google Cloud before the real sign-in gate.

## End-to-end acceptance

The direct APK currently uses `https://fitician.fit`. An isolated staging domain cannot
exercise that APK without an approved routing setup preserving its API hostname and valid TLS.
Use the approved canary serving the existing hostname for the unchanged APK.

| Client and network | Sign-in checklist | Session check |
|---|---|---|
| Android in Iran | Install or use the unchanged published APK. On an Iran network, open the account selector, choose the test Google account and reach the Fitician home screen. | Restart the app, verify the same account, then sign out and in again. |
| Web in Iran | Open the target with a registered Google origin on an Iran network. In a clean browser profile, use the GIS button and confirm the Fitician Google API returns 200. | Reload and confirm the session cookie keeps the account signed in. |
| Android in Germany | Repeat with the same APK on a Germany network, including account selection. | Restart the app and confirm the same account. |
| Web in Germany | Repeat in a clean browser profile on a Germany network. Check that the selected origin passes the Origin check and the browser receives HTTP 200. | Reload and confirm the same account. |

Use an existing, linked test account and a new test account across the matrix. Confirm repeat
sign-in returns the same Fitician user and creates only one account. Record only UTC time,
client version, region, HTTP result and server response `X-Correlation-ID`. In a browser read
the header in the Network panel. For the unchanged Android APK, obtain it from the
`/api/v1/auth/mobile/google` entry in Admin Diagnostics, using the test window and app version.

The Iran API generates a fresh correlation ID for either Google login endpoint and includes it
in the signed verifier request. Search the structured `request_id` field in Iran and Germany for
that value. A completed request should link the Iran verification log and the Germany verifier
outcome. On a cold or rotating cache, Germany also emits the Google JWKS fetch event with the
same ID. A warm cache normally has no JWKS fetch event. In an isolated test, block direct Google
key access from the API and verify that both endpoints still work through Germany. Disable the
test verifier and check that the API reports a retryable 503 with no session.

The service-to-service replay check rejects a repeated signed request or a stale timestamp.
The current client contract allows a still-valid Google ID token to be submitted again in a
fresh request and reuses the linked user. Preventing that credential replay requires a
server-issued, short-lived, single-use challenge supported by both clients. Never capture
payloads, cookies, signing headers or token values as acceptance evidence.

## Rollback

Retain the last healthy verifier image and its matching configuration. Roll the standalone
Germany verifier back to that image and verify private access from both API replicas. If Germany
has no healthy verifier, set `GOOGLE_VERIFIER_MODE=disabled` and recreate only the affected API
replicas through the approved release path. Existing sessions and other sign-in methods remain
available. `direct` is the explicit switch to the prior Google verifier for controlled rollback
or local development. In Iran it restores the known direct key-fetch dependency. Every mode
requires valid identity verification before issuing a new Google session.

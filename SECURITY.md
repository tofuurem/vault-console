# Security notes

## Runtime model

Vault Console is a browser-only Vite application served by a small Nginx
container. It uses React Router with `createBrowserRouter` and `RouterProvider` and sends
Vault API requests through the same-origin `/v1/*` reverse proxy. It does not
run React Server Components, React Router framework actions, server loaders, or
an application backend.

Credentials must never be committed, placed in environment variables, or
forwarded by the reverse proxy. Vault remains the source of authorization.
See [USAGE.md](USAGE.md) for the deployment and storage model.

The current token is retained in tab-scoped `sessionStorage`. Copy token calls
the sensitive-value reveal function only inside the clipboard action; the raw
token is not placed in React state, markup, toast text, diagnostics, or proxy
logs. Sign out only clears local session state. Revoke token calls Vault
`auth/token/revoke-self` and can also revoke child tokens, leases, and dynamic
secrets created by the calling token.

## Unseal key shares

Reviewed: 2026-10-25

The `/unseal` page talks to the unauthenticated `sys/seal-status` and
`sys/unseal` endpoints through the same-origin `/v1/*` proxy and never attaches
a Vault token. The key share input is uncontrolled and marked to be ignored by
password managers. Its value is read once on submit, wrapped in a memory-only
sensitive value for the single request, and cleared from the field before the
request completes. Shares are never placed in React state, browser storage,
URLs, history state, toasts, or diagnostics, and Vault error bodies are not
surfaced. A 400 response is classified by re-reading seal status rather than by
echoing Vault's message. Initialization is intentionally unsupported because it
returns a root token. Enter key shares only over HTTPS on a trusted device.

A structured `Vault is sealed` marker on any response is classified as a sealed
error so the authenticated workspace can direct operators to the unseal page.

## Response wrapping (Share once)

Reviewed: 2026-10-25

Share once reads the selected KV v2 version with `X-Vault-Wrap-TTL` and keeps
only `wrap_info`; the console never parses the secret data of that response.
The wrapping token is a memory-only sensitive value shown once in the dialog
and dropped when it closes. It is never placed in a URL, storage, history
state, or diagnostics. The public `/unwrap` page keeps the pasted token in a
ref, looks it up with `sys/wrapping/lookup` (token in the body, no session),
and unwraps only after an explicit second action. Unwrapped values stay masked
until revealed and are not persisted.

## Activity log reader

Reviewed 2026-12-26

The optional reader returns request metadata, including identity, paths,
request ID and a fixed outcome category. It excludes request and response
bodies and raw error messages. Treat metadata as sensitive. Every status
and events request requires a fresh Vault `sys/capabilities-self` check for
`read` and `sudo` on `sys/audit` or root. There is no positive decision cache.
Opening the view normally costs two checks. Each page adds one. An access
denial clears Activity results on the next request. Responses use `no-store`.

The Compose reader binds to loopback in the console network namespace.
Use a trusted active-node endpoint for Vault. Redirects fail closed, including
during failover. Mount the upstream CA read-only and set `VAULT_CACERT`.
A remote reader requires a TLS terminator and an HTTPS origin with a trusted
certificate. The binary itself serves HTTP. Two searches can run concurrently
per instance. Each scans at most 256 MiB by default with a 45-second deadline.
A busy instance returns 503 with Retry-After. Monitor memory and tune the
scan budget for unusually large records.

## Vault response and proxy metadata

Reviewed: 2026-07-27

Vault returns HTTP 403 for both policy denial and invalid, expired, or revoked
tokens. Vault Console treats a 403 as session expiry only when the structured
Vault `errors` array contains the exact `invalid token` marker. Arbitrary
upstream error text is not retained or exposed. A generic 403 remains an
authorization result so that valid no-default and least-privilege tokens can
continue to use their permitted paths.

Vault KV v2 reports check-and-set mismatches as HTTP 400. Vault Console only
reclassifies the exact structured `check-and-set parameter did not match the
current version` marker as a conflict and never retains the upstream error
body. Other HTTP 400 responses remain invalid requests.

Vault path segments are validated before URL construction. Dot segments,
controls, and ambiguous empty segments are rejected without echoing the path in
the error. Nginx omits access logs for Vault and Activity APIs. Other access logs
contain only status, byte count and duration. The server suppresses request
error logs because they can include URIs. Startup errors remain on stderr.
Monitor status codes and health separately. Check outer proxy logs, traces
and retained backups for sensitive paths and restrict access to old copies.

## Secrets engines

Reviewed 2026-12-26

Explicit generic API reads and writes and sensitive engine operations keep
results local to the requesting view. Clear, session changes and navigation
discard them and invalidate late responses. Each new generic response starts
masked. Dropping a response cannot undo a write already sent to Vault.

Before saving engine settings, the console compares path, kind, accessor and
the original description and lease limits with fresh data. Conflicts preserve
the draft. Reload discards it explicitly. The tune endpoint has no atomic CAS
guard, so coordinate concurrent changes even when these checks pass.

Reads in the generic engine browser are explicit actions because many engines
mint credentials on read. Private keys returned by PKI and imported into SSH
are wrapped so they print as `[REDACTED]`, revealed only on request, and
re-hidden after a short delay.

Engine adapters opt in to Vault's own error text (`includeReason`) because
their validation messages are the only useful explanation of a rejected
operation. The text is sanitized before it is attached to the error: anything
after a PEM header is dropped, URL credentials, password-like `key=value`
pairs, SQL password literals, and Vault tokens are replaced with `***`, and the
result is capped at 300 characters. It is shown to the operator and never
stored in diagnostics or logs. Permission denials keep the fixed message, and
all other console requests continue to discard upstream error text.

## Destructive and write-only KV operations

Reviewed: 2026-08-27

Soft-delete latest, explicit version delete, version destroy, and metadata
delete are separate operations with separate Vault endpoints and capabilities.
Deleting metadata permanently removes the key, all versions, custom metadata,
and history. Permanent single and bulk actions require typed confirmation;
bulk execution has an exact-path preflight and bounded concurrency.

Explorer checks the discovered KV mount accessor again before a write.
A replacement at the same path invalidates cached details when discovered.
This check and the Vault write are separate requests. For latest deletion,
Undo requires a verifiable change in the version history across the request.
Missing or ambiguous metadata leaves restoration to the operator.

The editor rejects duplicate JSON properties, unsafe integers and numbers
that change value on serialization. KV data responses undergo the same
check before the browser can use the document for an edit or restore.

Write-only editing never pretends to preserve unread fields. It sends a full
replacement document and defaults to create-only CAS 0 when metadata is not
readable. Unconditional replacement requires a separate strategy choice and a
second acknowledgement. When capability discovery itself is unavailable, the
UI may expose a guarded attempt but never treats it as permission; the direct
Vault response remains authoritative.

Metadata and mount-configuration editors normalize their initial snapshot and
read it again immediately before saving the complete supported settings. A
changed snapshot blocks the mutation, preserves the local draft, and requires
an explicit Load latest action. Vault exposes no CAS primitive for these
configuration endpoints, so the final read/update pair cannot be fully atomic.

## AppRole service accounts

The console checks the selected AppRole auth mount's type, path and accessor
before issuing or revoking a Secret ID, saving a role or deleting one. It
rereads editable role settings and checks the captured Role ID before saving
or deleting an existing role. Issuance verifies a previously obtained Role ID
and readable settings. Delegated operators without Role ID access cannot
distinguish a replacement with identical settings. These checks are separate
from the write. Avoid concurrent changes to the same role.

Role ID and wrapping tokens remain in the active credential panel. The
console masks revealed credentials and YAML again after eight seconds or
when the tab is hidden. Secret ID issuance uses response wrapping with a
five-minute TTL. The panel clears the wrapping token at the shorter of this
window and the requested Secret ID lifetime. A Secret ID has its own use limit. Revoking an issuance by accessor
blocks future logins with that Secret ID. Previously issued tokens follow their
own Vault lifetime and revocation rules. Recipient labels appear in Vault audit
metadata. Use labels such as instance names.

## KV mount removal

Manage storage checks deletion rights on the exact `sys/mounts/<path>` and
requires the full path as typed confirmation. Before the DELETE request the
console rereads the mount type and accessor. Vault identifies the target by
path, so the two API calls have a race window. If the result is uncertain,
refresh and verify the mount before resubmitting. ACL policies can still
refer to a removed mount and should be reviewed before reusing the path.

## Dependency audit policy

Reviewed 2026-12-26

The 0.11.2 lockfile includes parse5 8.1.1 and postcss-selector-parser 7.2.1.
CI checks Go dependencies with govulncheck and creates a runtime SPDX
inventory for amd64 and arm64. High and critical image findings block CI.
Base images are pinned by digest. Runtime Alpine package minimums allow
newer signed patches. Record the actual inventory and image digest at release.

Both the production and complete dependency trees are required to pass at the
moderate audit level. Run `npm run audit:production` and `npm run audit`; CI runs
the same commands from the committed lockfile.

The 0.8.1 dependency refresh resolves the previous React Router RSC advisory by
pinning `react-router-dom` and `react-router` to 7.18.2. It also resolves the
development-tree `brace-expansion`, `js-yaml`, `nanoid`, `postcss`, and `undici`
advisories with compatible patched versions. Vault Console 0.11.0 pins React Router DOM to 7.18.8 and updates the transitive dependencies in the lockfile. Both audits must pass for the release.

Do not suppress or force past a new advisory. If a future advisory cannot be
fixed immediately, document its identifier, dependency path, production
reachability, owner, and next review date here, then add a deterministic audit
policy that fails when the reviewed advisory set changes.

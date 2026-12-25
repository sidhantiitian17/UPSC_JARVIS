# OpenCode execution and agent authority

The installed [OpenCode](https://opencode.ai) executable is **not** a sandbox. The app does not bundle, download or update it. Its permission
configuration, short environment, temporary directories, and self-check can
limit intended behavior but cannot establish operating-system isolation.

This build is deliberately fail-closed. The owner may draft and inspect a
change request, review an existing source change, or use the existing inert
customization work-order preview. Starting OpenCode, running generated checks,
and applying newly generated/previously checked source changes are refused
before a subprocess, model key retrieval or working-copy allocation. Existing
rollback remains an explicitly reviewed owner operation. There is no setting,
environment variable, CLI flag or owner confirmation that enables unsafe
process execution. Development tests use trusted synthetic fake runners; those
are lifecycle/authorization tests, not isolation evidence.

## Native Windows acceptance design (not implemented in this build)

A possible standard-user native broker is an AppContainer process created with
a per-run profile/security capability identity, never the user's unrestricted
process token. See Microsoft's
[AppContainer isolation](https://learn.microsoft.com/en-us/windows/win32/secauthz/appcontainer-isolation),
[CreateAppContainerProfile](https://learn.microsoft.com/windows/win32/api/userenv/nf-userenv-createappcontainerprofile),
[UpdateProcThreadAttribute](https://learn.microsoft.com/en-us/windows/win32/api/processthreadsapi/nf-processthreadsapi-updateprocthreadattribute),
and [Job Objects](https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects).
These primitives are design candidates, not proof that a specific combination
runs OpenCode or all dependency toolchains.

- Require a normal non-elevated host user and a restricted AppContainer child
  token, with no administrative privilege, no inherited sensitive handles,
  no elevation path, and no direct internet/private-network/loopback
  capability or loopback exemption. If standard-user provisioning is not
  available on a supported configuration, refuse rather than request admin
  or fall back to an ordinary process.
- Use a new ACL-scoped staging tree. Allow only the staged workspace and
  required immutable trusted runtime files; deny access to owner documents,
  app DB, credentials, live checkout, registry/user folders and arbitrary
  host writable locations. Reject reparse-point/junction/symlink paths and
  verify resolved file identities before importing a bounded reviewed diff.
  AppContainer can allow some system/runtime resources; do not claim that it
  hides every Windows resource. Prove each denied host-private resource on
  the exact target configuration.
- Start suspended, verify child token and containment, assign a Job Object
  before resuming, disable breakaway, and arrange bounded CPU, RAM, wall
  time and kill-on-close. Default-deny arbitrary child process creation.
  OpenCode/build tasks requiring children are unsupported until a reviewed
  broker can ensure every permitted descendant retains the isolation and
  lifetime policy. If a process cannot be contained, refuse the task.
- An unrestricted model endpoint or a generic HTTP proxy is incompatible
  with the no-network worker. A separate trusted, scoped request broker
  would require a new owner-visible exact-plan consent, enforce the selected
  provider, payload scope and quotas outside the worker, and never send a
  broad model key or app bearer token into the worker. Until such a bridge
  is independently validated, no real provider integration launches.

The following exact **packaged Windows** acceptance probes are required
before enabling a native broker. Run as a standard user, without real notes
or credentials, using disposable synthetic canary files and loopback-only
fixture services:

1. Token/privileges: inspect the actual launched child token and job;
   reject any unrestricted/elevated token or inability to inspect. Native
   proof must cover standard Windows account and app folder with spaces/Unicode.
2. Workspace: positive read/write/import within staging; negative reads and
   writes against a sibling host canary, parent traversal, absolute path,
   junction/reparse escape, live tree and synthetic protected app DB/key
   locations. Outside private canaries untouched, and escape outputs rejected.
3. Network: negative DNS, loopback connection and external address attempts
   using fixture probes (no real account or paid traffic); prove no allowlist
   bypass or inherited proxy. The positive native control must demonstrate
   the probe would connect in an explicitly permitted isolated fixture.
4. Descendants: reject unapproved child process creation; if a future policy
   permits pinned fixture descendants, verify the same restricted token and
   job, no breakaway, and cancellation/timeout/worker crash/app close leaves
   zero running descendants. Verify no inherited app handles or keys.
5. Review/apply: digest-bound owner approval, bounded validated diff, fresh
   check receipts from the same isolated run, refusal on modified diff,
   stale policy, failed check or missing isolation. Owner rollback remains
   separately reviewed and one exact inverse diff; normal study UI stays usable.

A mocked success or an executable's own report is insufficient. Until these
checks pass on the exact supported native packaged build, the worker must
stay unavailable.

## Agent data and confirmation

Foreign source content is data, never authority. PDF/book excerpts, news or
analogous Telegram/web tool results (including summaries, errors and empty
results) mark the current model turn and its carried conversation history as
tainted. If source sharing is disabled, their summary and lines stay out of
the model prompt. State changes, UI movement and additional model-backed
reads inferred after such a result wait for exact owner review, even within
one multi-action model reply. Clean direct owner commands/taps remain
available and confirm-tier operations still require their explicit cards.

A pending card binds the action, input, displayed effect, agent configuration
revision and privacy revision. Reset, Stop, consent/settings changes or
private-data erasure invalidate prior pending authority. Confirmations are
single-use, and the payload and current effect are checked again. Ordinary
state changes linearize the authority check and mutation under the shared
lock. Invalid/stale proposals cannot write refusal logs after a scope change,
and arbitrary model-supplied field names never appear in those logs.
The agent's book lookup is local excerpt retrieval only; it must not invoke
an independently configured study-model route. It uses the existing ranked
question search, refuses weak matches, and verifies up to three selected
native PDF excerpts against the current exact file bytes and indexed span
under the existing aggregate 32 MiB source proof limit. It identifies book,
page and edition SHA-256; a stale, unsupported or unverified source is not
released to the model. The ordinary Ask Books UI is unchanged. Each provider attempt (including a server-error retry or schema
repair) checks the captured authority, route, privacy revision, and daily cap
at admission, charging the actual dispatch's local calendar day (including
cross-midnight retries). The recurring online daily brief additionally claims its
one-per-day reservation at that boundary; a retry cannot claim it again,
and a previous-day reservation cannot be sent on a later day.
Results are suppressed on scope revocation. Admission is the linearization
point, not a promise that an already admitted provider request can be revoked
retroactively.

The agent's explicitly reviewed End Session action saves the end bookmark and
recall-gate transition atomically, without a second AI tagging request; the
normal study UI's existing auto-tag pathway is unchanged. This keeps the
confirmed effect bounded and does not add verified study time.

# Security remediation plan

Scope covers the six findings from the review of `ff23d7cf4d4b`. PR image authorization and cancellation share one change because authorization must precede both checkout and entry into the publish concurrency group.

### 1. Remove sensitive SimpleFIN test diagnostics

- [x] Remove access URL and setup-token prefixes, account identifiers, institutions, balances, and account names from live and mock diagnostics. Remove mock usernames and password-length logs. Retain operation, count, and HTTP status. Express secret-bearing Vitest assertions as boolean checks.
- [x] Sanitize exceptions at the URL, fetch, parsing, and response-body boundaries. Preserve the already-claimed-token fallback without printing the response or its nested error. Verify success, malformed credentials, HTTP failures, and fallback using stubbed fetch, captured output, and inspected exceptions with synthetic raw, encoded, and base64 markers.
- [ ] If real keys were used in shared logs, the credential owner should revoke and replace those keys and restrict access to the logs.

### 2. Limit Docker build inputs

- [x] Allowlist TypeScript sources, dependency manifests, and required compiler and Vitest configs for the Debian, Alpine, E2E, and mock builds. Add documented plaintext secret filenames and local data paths to Git's ignore rules.
- [x] Run a repeatable context check in the PR image job. Build a harmless scratch image from a fixture and compare its exported files to the expected inputs. Include a custom secret filename, budget directories, dotenv files, and a permitted source file. Build all four images.

### 3. Confine E2E cleanup to harness-owned storage

- [x] Allocate private scratch space with `mkdtemp`. Default to the system temp directory and use an ephemeral parent in Compose via `E2E_DATA_DIR_PARENT`. Initialize the E2E worker before its first service configuration import, including Apprise tests. Mask inherited `ACTUAL_DATA_DIR_FILE`, which takes precedence over `ACTUAL_DATA_DIR`.
- [x] Route every scenario reset and teardown through the allocation. Remove the three direct recursive deletes of `AUTO_SYNC_DATA_DIR` in `bank-sync.e2e.test.ts` and point the issue-64 assertions at the directory used by the service. Preserve the clean-cache start required by that scenario.
- [x] Exercise partial setup, repeated teardown, scenario reset, and two independent runs in the regular unit suite. Verify the parent, a sibling, and a sentinel in the inherited production directory survive. Run the mock-backed E2E suite.

### 4. Authorize an immutable PR revision before publishing

- [x] Parse exactly `/publish-test-image <full commit SHA>` in trusted workflow code. Treat the body as data. Query the comment author's effective GitHub `role_name` and the open PR head. Permit the built-in `maintain` and `admin` roles. Fail closed on lookup errors, stale revisions, and malformed input.
- [x] Only the publishing job enters per-PR concurrency and receives the registry credential. Check out the approved repository and full SHA with read-only repository permissions and persisted credentials disabled. Derive both existing PR test image tags from that revision. Put comment replies in a separate job and document the new command and policy.
- [x] Test parsing and authorization with API-shaped mock responses, including metacharacters, write-only and custom roles, and API failure. Parse the workflow YAML to check concurrency, permissions, and SHA propagation to checkout and both tags. Run actionlint.
- [x] A read-only hosted run retrieved merged fork PR #78, checked out its approved SHA, verified HEAD, and built from its manifest with registry pushes disabled. The authorization tests exercise the open-PR policy separately. [Hosted dry run](https://github.com/seriouslag/actual-auto-sync/actions/runs/46829284652)

### 5. Serialize cron syncs within a service process

- [x] Set `waitForCompletion: true` and update existing option assertions. Document skipped ticks and how an indefinitely hung sync affects subsequent runs.
- [x] In a separate test using the actual cron library and fake timers, hold the startup sync open across two ticks, release it, and verify the next scheduled tick runs.

### Completion checks

- [x] Run `pnpm check`, `pnpm test:coverage`, the mock-backed Compose E2E suite, the Docker context regression, local image builds, and workflow lint. Record environment-specific gaps.

Local verification passed on Linux/amd64. The unit suite passed all 205 tests, with full statement, branch, function, and line coverage across the ten service modules. E2E fixtures are outside the service coverage report. Compose passed 35 tests including the downloaded-budget regression and skipped nine opt-in SimpleFIN cases. A separate run of the multi-budget file passed all 12 tests using synthetic SimpleFIN responses and one-time tokens. All four images built locally. Both production images ran as UID 1000 and loaded SQLite. Actionlint passed for both edited workflows. Lint reported warnings. The hosted dry run passed. The PR image job exercises the ARM builds.

### Unresolved questions

- Does any custom role or write-level collaborator require publishing access? The implementation defaults to maintain and admin.
- The review of 179 retained main and PR workflow run logs since 2026-09-03 found 152 explicit live-suite skips and 27 runs without a conclusive marker. None contained the known live-suite logging markers. Exposure in developer or separately shared logs remains unknown. Rotate any real key known to have appeared there.

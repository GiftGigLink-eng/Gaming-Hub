# Gaming Hub — Security Review Status

**Review date:** 2026-12-16  
**Repository:** `GiftGigLink-eng/Gaming-Hub`  
**Review branch:** `maintenance/docker-runtime-hardening`  
**Pull request:** [#1 — Harden Gaming Hub runtime and authentication security](https://github.com/GiftGigLink-eng/Gaming-Hub/pull/1)  
**Current PR head at review:** `376e1cd29284af2a1aaf3fc95e79627d9bfe81af`  
**Current PR base SHA:** `ddca4a0aab01b363004f815a5afbd71fd0a16145`  
**Status:** In progress; not certified production-ready.

## Executive summary

The maintenance branch contains meaningful runtime, authentication, CORS, proxy, error-handling, Docker, CI, and security-documentation hardening. The latest CI run (#52) passed the complete authentication/security test job but failed the dependency audit.

The audit reports **19 vulnerability findings: 12 moderate, 5 high, and 2 critical**. The detailed log traces the findings to eight package families: `@grpc/grpc-js`, `cross-spawn`, `fast-xml-parser`, `glob`, `minimatch`, `semver`, `websocket-driver`, and `ws`. The findings are not 19 independent direct dependencies; several are transitive and some package families have multiple advisories or multiple installed paths.

No dependency updates were applied. The production dependency paths are substantially shared with Firebase client/Admin, Firestore, Realtime Database, and authentication infrastructure. Changing those shared packages without a verified scope boundary could affect functionality deliberately excluded from this review. A narrow development-only `minimatch` copy and the `ws` path through `@google/genai` are possible candidates for further isolated validation, but neither has been changed or certified safe.

This review is not a full application security certification. Live deployment controls, branch protection, permitted Rules-test coverage, multi-instance rate limiting, and independent external review remain outstanding. Payment, wallet, paid-entry, match-opportunity, room, chat, invitation, and gameplay-access functionality remain outside this review.

## Verified completed controls

- Docker and CI use Node.js 24.12.0 and deterministic `npm ci` installs.
- The production container runs as a non-root user.
- Production authentication requires Firestore-backed persistence; production startup rejects the in-memory repository mode and fails closed if Firestore Admin initialization is unavailable.
- Reviewed production authentication repository operations use strict Firestore paths so persistence failures propagate.
- Authentication middleware distinguishes expected credential failures from unexpected persistence/service failures. Unexpected failures return a generic 503 response; internal verifier/SDK details are not serialized to clients.
- CORS uses an exact `CORS_ALLOWED_ORIGINS` allowlist; arbitrary origins are not reflected.
- Reverse-proxy trust is disabled by default. An explicit validated hop count is required before forwarded headers are trusted.
- Authentication rate limiting uses Express-resolved `req.ip`, not a raw client-supplied `X-Forwarded-For` value.
- Unhandled promise rejections and uncaught exceptions terminate the process so a configured process manager can restart it.
- Generic unexpected errors in reviewed, in-scope API handlers return safe client-facing responses.
- Regression tests cover production auth persistence, authentication failure handling, CORS/proxy settings, rate limiting, and internal error disclosure.
- The Docker build context excludes local dependencies, build output, environment files (except the example template), private-key files, credential files, and local test/cache material.

## Latest CI evidence

- **Run:** [#52](https://github.com/GiftGigLink-eng/Gaming-Hub/actions/runs/49863604132)
- **Commit:** `376e1cd29284af2a1aaf3fc95e79627d9bfe81af`
- **Overall result:** Failed because the dependency-audit job failed.
- **Auth Security & Firestore Emulator Tests:** Passed all 15 substantive steps, including dependency installation, authentication/migration suites, eight authentication/Firestore emulator integration scenarios, production auth persistence tests, CORS/proxy/rate-limit tests, TypeScript validation, frontend build, and production Docker build.
- **Dependency Vulnerability Audit:** Failed with 19 findings (12 moderate, 5 high, 2 critical).

The eight Firestore emulator scenarios are authentication integration tests; they are not a dedicated Firestore Security Rules authorization suite.

## Individual dependency triage

The following paths were confirmed from the current branch's `package-lock.json` and the run #52 audit log. The audit's package count is a finding count, not a count of distinct direct dependencies.

| Vulnerable package | Locked version(s) / path | Severity | Triage decision |
|---|---|---|---|
| `@grpc/grpc-js` | 1.9.16 via `firebase -> @firebase/firestore`; 1.14.6 via `firebase-admin -> @google-cloud/firestore -> google-gax` | High | **Do not update in this scope.** These are shared Firestore client/Admin dependency paths. |
| `cross-spawn` | 7.0.6 via `argon2 -> cross-env` and Firebase Admin's `rimraf -> glob -> foreground-child` path | Critical | **Do not update in this scope.** Advisories concern Windows process-spawning cases, but the package is present in shared production dependency paths. Linux deployment is a mitigating context, not a resolution of the audit finding. |
| `fast-xml-parser` | 5.11.2 via `firebase-admin -> @google-cloud/storage` (optional dependency) | Moderate | **Do not update in this scope.** It belongs to the shared Firebase Admin/Google Cloud dependency tree. |
| `glob` | 10.5.0 via `firebase-admin -> @google-cloud/firestore -> google-gax -> rimraf` (optional path) | Moderate | **Do not update in this scope.** It is part of a shared production dependency tree. |
| `minimatch` | 9.0.9 via the optional Firebase Admin `glob` path; 10.2.6 in the development ESLint/type-analysis tree | Moderate | The development-only copy is a **possible isolated candidate**, but updating it alone would not clear the production optional copy. No change made. |
| `semver` | 7.8.5 via `jsonwebtoken`, including Firebase Admin's nested JWT dependency | Moderate | **Do not update in this scope.** It is shared with authentication/JWT handling. |
| `websocket-driver` | 0.7.5 via `firebase -> @firebase/database -> faye-websocket`, also present through Firebase Admin's database compatibility path | Critical | **Do not update in this scope.** It is part of the shared Firebase Realtime Database dependency tree. |
| `ws` | 8.22.0 via `@google/genai` | High | **Possible isolated candidate only.** Repository code search on the default branch found the package manifest/lock entries but no source import. That is not enough evidence to remove or override it without confirming intended use and validating the branch's full test/build behavior. No change made. |

### Advisory identifiers shown in the audit log

- `@grpc/grpc-js`: GHSA-m9gg-hp2v-232j, GHSA-f596-whhp-79r4
- `cross-spawn`: GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f
- `fast-xml-parser`: GHSA-474x-hrwr-fgx4, GHSA-7cfw-w2rf-f3jc
- `glob`: GHSA-3g3m-2fjr-6pw4, GHSA-c6wh-w8c3-cv3g
- `minimatch`: GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4
- `semver`: GHSA-rfgr-cjwv-66j6
- `websocket-driver`: GHSA-c4gv-fww2-jp3r, GHSA-v36f-rjg3-3v46, GHSA-9g4r-f5gq-qjrr, GHSA-7487-9gcw-9w8w, GHSA-v674-7268-hvqh, GHSA-j7r2-xppq-m353, GHSA-mxfr-rg9v-vp3c, GHSA-pgmr-8h6h-x8vv
- `ws`: GHSA-37g9-w4hg-h9qr

**Dependency decision:** No package update is currently proven safe enough to apply without risking changes to shared production paths. Do not run blanket `npm audit fix`, forced updates, or broad Firebase/JWT/WebSocket dependency overrides. Revisit only with a narrowly scoped package plan and complete CI validation. The audit remains a release blocker.

## Deployment-readiness review

- **Dockerfile:** Multi-stage Node 24 build; production stage installs only production dependencies from the committed npm lockfile and runs as a non-root user. Docker build passed in CI run #52.
- **Docker build context:** `.dockerignore` excludes environment files, credentials, private-key files, local dependencies, test output, and local caches. The example environment file is not copied by the Dockerfile.
- **Lockfiles:** CI and Docker use `package-lock.json` with `npm ci`. A `bun.lock` also exists; it is not used by the current CI/Docker path and should be kept aligned if Bun is used elsewhere.
- **Container base image:** `node:24-bookworm-slim` is a moving tag rather than a digest-pinned image. Consider digest pinning as a separate supply-chain reproducibility improvement before a production release.
- **Secrets:** No production credentials should be committed or baked into the image. Inject real runtime secrets through the hosting provider's secret-management facility.
- **CORS/proxy:** The actual frontend origin and hosting proxy topology are unknown. Do not invent `CORS_ALLOWED_ORIGINS` or `TRUST_PROXY_HOPS`.
- **Authentication persistence:** Production Firestore credentials and permissions must be provisioned and verified by the deployment owner.
- **Process supervision:** The host must restart the Node process after fatal termination.
- **Scaling:** The current authentication rate limiter is process-local. Do not run multiple instances until a shared store or appropriate edge-level rate control is configured.
- **Live verification:** No production deployment, live endpoint test, or production secret verification has been performed.

## Outstanding security and launch work

1. **Dependency audit:** Run #52 still fails with 19 findings. No safe, scope-isolated production dependency remediation has been verified.
2. **Branch protection:** The connected GitHub integration cannot read the branch-protection endpoint (403). Current protection settings are **unverified**; do not claim that protection is enabled or disabled.
3. **Firestore Rules coverage:** No dedicated Rules Unit Testing suite is claimed. Any future permitted tests must stay outside payment, wallet, paid-entry, room, chat, invitation, and gameplay-access functionality.
4. **Multi-instance rate limiting:** A shared store or edge-level control is needed before multi-instance operation.
5. **Deployment configuration:** Confirm real frontend origins, proxy topology, Firestore credentials/permissions, and process-manager restart behavior.
6. **Live verification:** No live production security checks have been performed.
7. **Independent review:** Obtain an external security review before making a comprehensive security assurance claim.

## Deliberately excluded scope

This review does not implement, test, or improve payment, wallet, paid-entry, match-opportunity, room, chat, invitation, or gameplay-access functionality. Related routes and authorization controls remain outside the completed security scope. Raw exception-message responses in excluded handlers are not being modified.

## Repository integrity and release status

- Pull request #1 remains open, draft, and unmerged.
- Current PR base is `main` at `ddca4a0aab01b363004f815a5afbd71fd0a16145`; current maintenance head at this review is `376e1cd29284af2a1aaf3fc95e79627d9bfe81af`.
- No deployment, paid infrastructure, or Firebase data changes were performed.
- Do not describe Gaming Hub as fully secure or production-ready based solely on current CI results.

## Completion decision

**Security hardening is partially complete, not fully complete.** The in-scope code hardening and authentication/security CI job are passing. The dependency audit remains failing; branch protection, deployment-dependent controls, permitted Rules-test coverage, multi-instance rate limiting, live verification, and independent review remain outstanding. Restricted application functionality is explicitly excluded rather than represented as secured.

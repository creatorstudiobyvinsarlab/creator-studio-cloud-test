# Build with Codex — 1-Month Challenge evidence pack

**Project:** VinSar Lab Creator Studio  
**Audit date:** 2026-12-22  
**Status:** Working draft; publication checks below are still open.

## Evidence scope and provenance

The original local directory contained Creator Studio source, deployment probes and tests but no `.git` directory. `AGENTS.md` has since been created there. Local Git status and branch tracking cannot be verified from this folder; remote history is verified through GitHub.

The user confirmed `creatorstudiobyvinsarlab/creator-studio-cloud-test` as the existing synchronization target. Its `main` branch and 37 historical commits were inspected on 2026-12-22. The repository is private; public challenge eligibility remains open. The commit hashes below were verified in that repository. No private GitHub URLs are included.

**Reading key:** `Local:` means a file inspected in this directory. `Cloud-test:` means an exact commit verified in the related private repo. `[FILL IN]` means a fact requiring a session export, public repo, deployment record, or human confirmation. No assertion that Codex performed a particular historic action follows merely from the existence of a file.

| Stage | Inspectable evidence | Status / missing proof |
| --- | --- | --- |
| 1. Understand | Local: `package.json`, `studio/server.mjs`, `studio/project-store.mjs`, `studio/postgres-project-store.mjs`; cloud-test `0fb3c291905ab6769c24d0cf3c85a350e0030a00` | Architecture observable; original discovery chat `[FILL IN]` |
| 2. Plan | Local: `deployment/phase1-ffmpeg/`, `deployment/phase2-supabase/`, `deployment/phase3-gemini/`, `deployment/phase4-google/`, `deployment/phase5-app/`; cloud-test `f9c28b874e5d04b00f51e80c933a7f8c87f368b0` | Phase structure observable; plan approval/timing `[FILL IN]` |
| 3. Build | Local: `studio/server.mjs`, `studio/media.mjs`, `studio/media-limits.mjs`, `studio/voice.mjs`; cloud-test `22ed5dc99cdb5d2ca4f5d9182a196fe8c7cb995c`, `f50c4d3e7ea34ecc960510789de9be3f9701f33d` | Verify matching public changes |
| 4. Test | Local: `scripts/test-accounts.mjs`, `scripts/test-render-queue.mjs`, `scripts/test-cloud-project-store.mjs`; cloud-test `c6583d414b83d15908005c5dd71544989ca4f77e` | Local execution: 16/18 pass; two localhost `EACCES` failures |
| 5. Review | Local: `studio/public-error.mjs`, `studio/media-limits.mjs`, `scripts/test-gemini-production.mjs`; cloud-test `f50c4d3e7ea34ecc960510789de9be3f9701f33d` | Formal review/PR evidence `[FILL IN]` |
| 6. Document | Local: `AUTHENTICATION.md`, `package.json`, this file; cloud-test `22ed5dc99cdb5d2ca4f5d9182a196fe8c7cb995c` | `AGENTS.md` created; verify public documentation commit |
| 7. Ship | Local: `deployment/phase5-app/Dockerfile`, `Start-CreatorStudio.ps1`; cloud-test `22ed5dc99cdb5d2ca4f5d9182a196fe8c7cb995c` | Commit message describes deployment; live release proof `[FILL IN]` |
| 8. Automate | Local: `studio/project-store.mjs`, `studio/postgres-project-store.mjs`, `studio/server.mjs`; cloud-test `c6583d414b83d15908005c5dd71544989ca4f77e` | Application recovery exists; GitHub Actions workflow not found |

## Session-level evidence ledger

The source tree and commit history cannot supply a complete transcript, response timestamps, per-turn model/effort, token usage, or agent capability usage. Local Codex session logs exist outside this repository but are not a public, curated challenge artifact; a full cross-chat inventory, redaction, and reconciliation with GitHub are still required. Do not present estimates as exact usage.

| Session / chat | Date and time (include timezone) | Prompt and response excerpt | Model | Reasoning effort | Tokens / source | Resulting file or commit | Screenshot |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [FILL IN: session identifier] | [FILL IN] | [ADD SCREENSHOT OR EXCERPT] | [FILL IN] | [FILL IN: Low/Medium/High] | [FILL IN: input/output/cached tokens and source, if exposed] | [FILL IN] | [ADD SCREENSHOT OR EXCERPT] |

For each additional chat, add a row after obtaining the export. Record only displayed or exportable numbers; mark unavailable usage `[FILL IN: unavailable]`. Redact secrets, credentials, private customer data, local absolute paths, and private repository URLs before sharing transcripts. Distinguish conversation time from commit time and deployment time.

## 1. Understand

**Accomplished:** Inspected the Node 24 ES-module application and its local SQLite and cloud Postgres/storage paths. The server, project stores, media handling, account and Google authentication modules define the working architecture. `package.json` names `pg` and PGlite as dependencies; runtime also uses Node built-ins and FFmpeg.

**Evidence:** Local: `package.json`, `studio/server.mjs`, `studio/project-store.mjs`, `studio/postgres-project-store.mjs`, `studio/accounts.mjs`, `studio/google-auth.mjs`. Cloud-test `0fb3c291905ab6769c24d0cf3c85a350e0030a00` adds the Phase 2 cloud schema. No PR is established.

**Codex capabilities to evidence:** Repository inspection and terminal search were used for this pack. Earlier repo understanding by Codex: `[FILL IN: session or transcript]`.

| Model Used | Reasoning Effort (Low/Medium/High) | Why This Level Was Chosen |
| --- | --- | --- |
| [FILL IN] | [FILL IN] | [FILL IN] |

**Prompt/output highlight:** `[ADD SCREENSHOT OR EXCERPT: architecture exploration and resulting explanation]`.

## 2. Plan

**Accomplished:** The directory organizes synthetic FFmpeg benchmarking, Supabase connectivity, Gemini narration, Google sign-in, and full application deployment into five phases. This establishes an implementation sequence, but does not by itself prove a dated plan or approval.

**Evidence:** Local: `deployment/phase1-ffmpeg/` through `deployment/phase5-app/`. Cloud-test `f9c28b874e5d04b00f51e80c933a7f8c87f368b0` adds the standalone FFmpeg benchmark container; `090e3bf32bdfa24cddf1210aa8f66a9ba00e72c5` adds the cloud probe. Plan document/PR: `[FILL IN]`.

**Codex capabilities to evidence:** Multi-step planning, repo inspection and command execution; earlier session attribution `[FILL IN]`.

| Model Used | Reasoning Effort (Low/Medium/High) | Why This Level Was Chosen |
| --- | --- | --- |
| [FILL IN] | [FILL IN] | [FILL IN] |

**Prompt/output highlight:** `[ADD SCREENSHOT OR EXCERPT: original phased plan, constraints, and user feedback]`.

## 3. Build

**Accomplished:** Source implements project editing, media import/render, storage quotas, authentication, narration, UI, and cloud persistence. Code existence is verifiable; who wrote each change must be corroborated by session history.

**Evidence:** Local: `studio/server.mjs`, `studio/media.mjs`, `studio/media-limits.mjs`, `studio/voice.mjs`, `studio/postgres-project-store.mjs`, `studio/workspace-client.js`. Cloud-test `22ed5dc99cdb5d2ca4f5d9182a196fe8c7cb995c` adds the full cloud-test app; `f50c4d3e7ea34ecc960510789de9be3f9701f33d` changes cloud reliability and homepage; `534f8260280094f86edf2386e1791721b18053aa` changes trimming and encoding.

**Codex capabilities to evidence:** Repo-wide edits, terminal execution, dependency and integration work. Specific prompt-to-diff attribution: `[FILL IN]`.

| Model Used | Reasoning Effort (Low/Medium/High) | Why This Level Was Chosen |
| --- | --- | --- |
| [FILL IN] | [FILL IN] | [FILL IN] |

**Prompt/output highlight:** `[ADD SCREENSHOT OR EXCERPT: requested feature, Codex diff, and visible result]`.

## 4. Test

**Accomplished:** Node test files exercise account isolation, cloud project recovery, Google OAuth, Gemini error handling, Postgres transactions, queue limits, and scoped storage. On this audit, `node --test scripts/test-accounts.mjs scripts/test-cloud-project-store.mjs scripts/test-gemini-production.mjs scripts/test-postgres-connection.mjs scripts/test-production-google-auth.mjs scripts/test-render-queue.mjs scripts/test-supabase-storage.mjs` reported **18 tests: 16 passed, 2 failed**. The two failures were localhost `connect EACCES` in the account and render queue integration cases; this run does not establish that those tests pass in an unrestricted environment. Live cloud probes were not run.

**Evidence:** Local: the seven listed test scripts and `deployment/phase2-supabase/application-probe.mjs`; cloud-test `c6583d414b83d15908005c5dd71544989ca4f77e` adds an isolated application integration test. The local checkout lacks a CI run artifact.

**Codex capabilities used:** Terminal/test execution in this audit; earlier test-driven iterations `[FILL IN: session]`.

| Model Used | Reasoning Effort (Low/Medium/High) | Why This Level Was Chosen |
| --- | --- | --- |
| [FILL IN] | [FILL IN] | [FILL IN] |

**Prompt/output highlight:** `18 tests / 16 pass / 2 fail`; `[ADD SCREENSHOT OR EXCERPT: full sanitized terminal output and a passing unrestricted rerun, if obtained]`.

## 5. Review

**Accomplished:** Inspected error redaction, subprocess credential isolation, OAuth cookie behavior, quota limits, and related regression tests. This is an evidence review, not proof of a formal PR review or resolved review comments. A limited signature scan found one Postgres URL in `scripts/test-postgres-connection.mjs`; inspection showed it belongs to an injected fixture pool with conventional test credentials. A complete secret-history audit remains open.

**Evidence:** Local: `studio/public-error.mjs`, `studio/media-limits.mjs`, `scripts/test-accounts.mjs`, `scripts/test-gemini-production.mjs`, `scripts/test-postgres-connection.mjs`; cloud-test `f50c4d3e7ea34ecc960510789de9be3f9701f33d`. PR/review URL `[FILL IN: public PR only]`.

**Codex capabilities to evidence:** Code review and static inspection in this audit; historic formal review `[FILL IN]`.

| Model Used | Reasoning Effort (Low/Medium/High) | Why This Level Was Chosen |
| --- | --- | --- |
| [FILL IN] | [FILL IN] | [FILL IN] |

**Prompt/output highlight:** `[ADD SCREENSHOT OR EXCERPT: actionable review findings and their fixes]`.

## 6. Document

**Accomplished:** `AUTHENTICATION.md` documents local Google setup, production configuration, migration, render worker limits and verification commands. This evidence pack documents provenance and remaining gaps. The repository `AGENTS.md` has been created locally with architecture, setup, test and security guidance.

**Evidence:** Local: `AUTHENTICATION.md`, `EVIDENCE_PACK.md`, `.gitignore`. Cloud-test `22ed5dc99cdb5d2ca4f5d9182a196fe8c7cb995c` is a source/deployment commit, not proof that `AUTHENTICATION.md` was committed there. Public docs commit `[FILL IN]`.

**Codex capabilities used:** Documentation authoring and repo inspection for this pack. AGENTS.md-guided historical session evidence remains `[FILL IN]`.

| Model Used | Reasoning Effort (Low/Medium/High) | Why This Level Was Chosen |
| --- | --- | --- |
| [FILL IN] | [FILL IN] | [FILL IN] |

**Prompt/output highlight:** `[ADD SCREENSHOT OR EXCERPT: documentation request, AGENTS.md content and commit after created]`.

## 7. Ship

**Accomplished:** A Node 24 and FFmpeg Dockerfile prepares the cloud app; a PowerShell launcher handles local dependencies and environment variables. A related cloud-test commit is titled “Deploy the full Creator Studio application on the free cloud test service.” A commit title is not a deployment health check, production release, or public publication record.

**Evidence:** Local: `deployment/phase5-app/Dockerfile`, `Start-CreatorStudio.ps1`, `studio/server.mjs`. Cloud-test `22ed5dc99cdb5d2ca4f5d9182a196fe8c7cb995c`; deployment URL/status/release `[FILL IN: public evidence if appropriate]`.

**Codex capabilities to evidence:** Deployment preparation and terminal validation; historic deployment assistance `[FILL IN]`.

| Model Used | Reasoning Effort (Low/Medium/High) | Why This Level Was Chosen |
| --- | --- | --- |
| [FILL IN] | [FILL IN] | [FILL IN] |

**Prompt/output highlight:** `[ADD SCREENSHOT OR EXCERPT: deployment output, health result, and date]`.

## 8. Automate

**Accomplished:** The application stores queued export snapshots, caps pending work and FFmpeg concurrency, and attempts recovery after a restart. The source also includes opt-in cloud probes. No `.github/workflows` directory was found locally or at the private repo's default branch, so **GitHub Actions/CI automation is not evidenced**.

**Evidence:** Local: `studio/project-store.mjs`, `studio/postgres-project-store.mjs`, `studio/media-limits.mjs`, `studio/server.mjs`, `scripts/test-render-queue.mjs`, `deployment/phase2-supabase/application-probe.mjs`. Cloud-test `c6583d414b83d15908005c5dd71544989ca4f77e`; workflow/CI run `[FILL IN: add public workflow and run if created]`.

**Codex capabilities to evidence:** Workflow design and terminal regression execution; past automation authorship `[FILL IN]`.

| Model Used | Reasoning Effort (Low/Medium/High) | Why This Level Was Chosen |
| --- | --- | --- |
| [FILL IN] | [FILL IN] | [FILL IN] |

**Prompt/output highlight:** `[ADD SCREENSHOT OR EXCERPT: queue recovery run or CI run]`.

## Verification Checklist

- [ ] **`AGENTS.md` exists in the public repository root.** It exists locally; verify its contents in the public repository before submission.
- [ ] **No secrets/API keys are exposed in the public repo or its history.** `.gitignore` excludes `.env`, `.env.*`, `client_secret*.json`, `node_modules/`, and `.studio-data/`. A limited signature scan of 60 text files found only an injected Postgres test fixture URL. This does not certify binary files, untracked files, Git history, or the eventual public repository. Perform a full history and publication audit before checking this box.
- [ ] **Every external link in this pack points to a public file in this repository.** There are currently no external links; local paths and private commit hashes are plain text. After the actual public repository is known, add and verify public permalinks for each retained file/commit/PR. A private repo cannot satisfy this requirement.
- [ ] **Every cited commit belongs to the submission repo.** Current hashes are verified in the related private cloud-test repository only; reconcile or replace them against `git log` in the intended public checkout.
- [ ] **Test evidence is reproducible.** Rerun integration tests where loopback connections are permitted and save the sanitized result; document remaining failures rather than marking green.
- [ ] **CI and release evidence is linked.** No workflow directory or successful public CI run was verified.
- [ ] **Session inventory is complete.** Add chat-by-chat excerpts, timestamps with timezone, displayed model/effort, exact token counts only where available, and screenshots after redaction.

**Submission gate:** Do not mark the checklist complete or call this a public, fully verified submission until public repository visibility, secret-history check, session evidence, and any claimed CI/release links have been verified.

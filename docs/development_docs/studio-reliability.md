# Studio build reliability

## 2026-12-03 incident: playtest reported unavailable

Build `be7d0026-9c1b-4122-9a13-a15de05b4c3b` completed coding, a static repair, and browser smoke. The independent 45-second HTTP deadline then canceled the wait for playtest and mislabeled it as worker unavailability. A read-only replay of the saved repair candidate exceeded 120 seconds against the old worker. With downsampled 2D canvas sampling, the same draft passed all 20 taps in about 21 seconds on an isolated worker, without another model call. This is one artifact, not a latency estimate for all games.

The worker now bounds playtest separately (90 seconds), cancels browser work on disconnect, and reports capture/deadline failures separately from game defects. Studio allows 100 seconds for the worker response and prompts resume on timeout. WebGL and DOM-only games still use compositor capture. This fix does not change the model deadlines.

## 2026-12-03 incident: GRIDLOCK

Build `56b1f5c9-e13f-43fc-8238-25d7ee5435ce` saved its chat but not execution state. Its trace shows the plan at ~7 s and art direction at ~30 s; the coding model call reached its 170 s limit at ~200 s overall, before there was a completed draft for that attempt. The button submitted the same brief as a new attempt. A separate “continue” request included the earlier traffic brief, but called the planner again, which selected the `snake` template. The trace proves the template changed, not that a playable Snake game was published.

## Checkpoint recovery (requires migration `0005_studio_checkpoints`)

- **Resume build** uses the latest unfinished owner-scoped job, with its saved effective brief, model selection, source version, design, draft and completed checks where available. It starts a new attempt at the next unfinished unit of work. A saved patch awaiting tests resumes with that patch; a finished draft with metadata can retry delivery without a model call.
- In an unfinished chat, typed continuation is resolved by a short intent model. It can select the saved attempt but cannot supply a new brief to the builder. If it is unavailable or the message requests changes, Studio offers the explicit recovery action rather than guessing. Resume unchanged first or choose a new brief in a separate chat.
- **Rebuild from saved brief** is explicit and only offered when a compatible checkpoint was never saved. Old traces are diagnostic records, not execution snapshots. This change cannot retroactively resume the screenshot job. An interruption in a model call repeats that call, not completed stages. An interruption inside the mandatory check group can repeat that group.
- Checkpoints live in `generation_jobs.studio_checkpoint`; unpublished candidate source is not returned by the thread API. Transfers serialize with edits and delivery; superseded jobs cannot publish. Success clears the checkpoint and chat deletion scrubs it. A stale running job can be reclaimed after the request window; there is no live reattachment or durable queue.
- Automatic HTML and post-build Ludra repairs must return small, uniquely matched, non-overlapping replacements. Full documents/scenes, ambiguous edits and over-broad patches are rejected. A local repair does not guarantee gameplay fidelity; the gates must still be satisfied. Initial authoring and explicitly requested broader revisions are separate paths.

## Regressions covered

- Studio creates a private database thread before the first build, including when clarification asks questions or the build stops. Chat history reopens the conversation and its latest available version. A stream that closes without `complete` offers a saved-attempt status check instead of launching a duplicate build.
- Procedural-only plans skip catalogue retrieval and fail verification if their manifest declares catalogue dependencies. The validator names the exact invalid entry and accepts `.glb` alongside the other supported asset types.
- Every accepted revision passes the configured mandatory checks on its own bytes. A bad polish patch cannot replace a previously verified build. Critical brief mismatches require a successful re-review with no remaining critical finding; nonblocking feedback is not a veto.
- The 360-second pipeline limit excludes the clarification and delivery steps. A stage-level limit applies even while a provider sends tokens; the creator can abort separately. Short scoped builds can skip the design call. Review and polish work are gated on time remaining.

## History, deletion, and diagnostics

- Migration `0004_studio_threads` backfills legacy game chats and recoverable first-build jobs. It does not reconstruct old clarification turns that were never saved. Apply this migration before starting the web release.
- Delete chat removes the private conversation and clears request payloads on its database job records. It does not remove the published post. Delete game removes the public post and detaches its conversation, which can start a new build. Shared content-addressed artifacts and operational logs are not purged by these UI actions.
- An accepted generation has a durable job and a matching build reference in Studio. Trace files include phase transitions, model results and gateway-reported usage, gate results, repairs, and delivery or cancellation. Given the build reference, run `pnpm traces apps/web/.traces/<build-reference>.jsonl` from the root (or use `TRACES_DIR` if configured). File writes are best-effort; abrupt process exit may leave an incomplete trace. There is no centralized retention, alerting, or trace coverage for every web request.
- The game version, successful job outcome, and assistant reply commit together. Publish retry identifies the attempt as well as the artifact, so two chats with identical output cannot overwrite each other's retry record. Removed posts reject comments and score/leaderboard access. Starting a new brief opens a separate chat.
- This is a checkpointed server-side workflow. It does not restore an in-flight model call, and the browser agent package is not the Studio execution path.

## Verification

- Checkpoint revision: 508 tests passed; workspace typecheck and lint passed. API tests inject a coder timeout after the plan/design, assert resume uses the original archetype without replanning, and pause a stale worker while two recovery requests compete. Exactly one request wins; the old worker cannot write or publish. Pipeline tests also resume an untested patch without asking the model to recreate it. The migration test verifies that older messages and briefs survive the upgrade without fabricating checkpoints.
- An isolated production build served `scripts/verify-studio-checkpoints.mjs` at 1440×900 and 390×844. With fixture API responses, the browser verified typed continuation and the button reference the same saved job, EOF prompts a status check, legacy rebuild requires an explicit click, and the preview responds to input. This is not a paid-provider replay.
- Local rollout from `4d1b7ee`: the migration journal and new column were read back; all 29 games, 57 messages and 31 chats were preserved across migration. The live web listener serves build `-RjU3KmxkdSyH9p2c745N`, including the recovery controls. The feed returned 10 items, worker health returned 200, and signed-out Studio requests returned 401. The database and worker were not restarted. No signed-in paid generation was run as part of the rollout.

- History revision: `pnpm run test` passed 487 tests, including a database migration with legacy rows and a canceled first-build job matched to a flushed JSONL trace. Workspace typecheck and lint passed. Chromium replayed reopen, reload, saved-setting retry, and both deletion controls at desktop and phone sizes with fixture endpoints. The production build was deployed locally: the migration preserved 29 games and 37 existing game messages, and 30 Studio threads were available after backfill. Served Studio assets and the database-backed feed were verified after the web restart.
- Pre-push review revision: 496 tests passed, including attempt-isolated publish retry, atomic delivery, cancellation after chat deletion, and hard-gate regressions for bad reviews, stalled catalogue reads, missing score calls and invalid Ludra repairs. This revision did not restart the local server.
- Chromium, 1440×900 and 390×844: failure → `continue` with the prior brief → premature EOF → exact retry → clickable iframe preview. Studio endpoints used deterministic fixtures in this browser check.
- One fresh GLM 5.3 Flash / Medium generation probe, **Rainlight Junction**, using a representative procedural traffic-game brief (not a replay of the user’s exact brief). No app DB writes or publication. The plan selected micro and skipped separate art direction. The revised 19,437-byte artifact passed the browser smoke and gameplay gates. Chromium independently verified that touch starts the game and switches the signal through amber, Space switches it the other way, mute works, and touch restarts after a forced game-over state. No page errors or external requests were observed in that interaction check.

| Probe measurement | Observed time |
| --- | ---: |
| Pipeline wall time | 329.6 s |
| Initial code-model call | 157.8 s |
| Smoke + gameplay gates, across two candidates | 73.8 s |
| Source review and re-review | 60.9 s |
| Exact-source repair model call | 13.2 s |

The first candidate booted and responded to generic input but its green-light logic was incorrect. The source reviewer flagged the operator-precedence bug. One repair changed the traffic rules, then re-passed the browser gates and cleared the critical finding on re-review. The final review listed four minor items. This single successful sample is not a throughput estimate or a controlled speedup against the two earlier builds, whose detailed traces were unavailable.

Local evidence: `.artifacts/traffic-smoke-1796217376497/{game.html,played.png,summary.json,trace.jsonl}`. `node scripts/trace-report.mjs .artifacts/traffic-smoke-1796217376497/trace.jsonl` reads the trace. The JSONL contains prompts and generated source; keep it local.

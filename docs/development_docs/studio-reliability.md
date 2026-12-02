# Studio build reliability

## Regressions covered

- Studio creates a private database thread before the first build, including when clarification asks questions or the build stops. Chat history reopens the conversation and its latest available version. `continue` retains the prior brief, and retry can reuse the saved input and settings. A stream that closes without `complete` offers retry instead of disappearing.
- Procedural-only plans skip catalogue retrieval and fail verification if their manifest declares catalogue dependencies. The validator names the exact invalid entry and accepts `.glb` alongside the other supported asset types.
- Every accepted revision passes the configured mandatory checks on its own bytes. A bad polish patch cannot replace a previously verified build. Critical brief mismatches require a successful re-review with no remaining critical finding; nonblocking feedback is not a veto.
- The 360-second pipeline limit excludes the clarification and delivery steps. A stage-level limit applies even while a provider sends tokens; the creator can abort separately. Short scoped builds can skip the design call. Review and polish work are gated on time remaining.

## History, deletion, and diagnostics

- Migration `0004_studio_threads` backfills legacy game chats and recoverable first-build jobs. It does not reconstruct old clarification turns that were never saved. Apply this migration before starting the web release.
- Delete chat removes the private conversation and clears request payloads on its database job records. It does not remove the published post. Delete game removes the public post and detaches its conversation, which can start a new build. Shared content-addressed artifacts and operational logs are not purged by these UI actions.
- An accepted generation has a durable job and a matching build reference in Studio. Trace files include phase transitions, model results and gateway-reported usage, gate results, repairs, and delivery or cancellation. Given the build reference, run `pnpm traces apps/web/.traces/<build-reference>.jsonl` from the root (or use `TRACES_DIR` if configured). File writes are best-effort; abrupt process exit may leave an incomplete trace. There is no centralized retention, alerting, or trace coverage for every web request.
- The game version, successful job outcome, and assistant reply commit together. Publish retry identifies the attempt as well as the artifact, so two chats with identical output cannot overwrite each other's retry record. Removed posts reject comments and score/leaderboard access. Starting a new brief opens a separate chat.
- This is a staged server-side workflow with durable conversations and bounded repair feedback. It does not restore an in-flight model call, and the browser agent package is not the Studio execution path.

## Verification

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

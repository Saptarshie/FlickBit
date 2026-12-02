CREATE TABLE "studio_threads" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "game_id" uuid REFERENCES "games"("id") ON DELETE SET NULL,
  "title" text NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX "studio_thread_user_idx" ON "studio_threads" ("user_id", "updated_at", "id");
--> statement-breakpoint
CREATE UNIQUE INDEX "studio_thread_game_uq" ON "studio_threads" ("game_id");
--> statement-breakpoint
ALTER TABLE "chat_messages" ALTER COLUMN "game_id" DROP NOT NULL,
  ADD COLUMN "thread_id" uuid REFERENCES "studio_threads"("id") ON DELETE CASCADE,
  ADD COLUMN "details" jsonb;
--> statement-breakpoint
CREATE INDEX "chat_thread_idx" ON "chat_messages" ("thread_id", "created_at", "id");
--> statement-breakpoint
ALTER TABLE "generation_jobs" ADD COLUMN "thread_id" uuid REFERENCES "studio_threads"("id") ON DELETE SET NULL,
  ADD COLUMN "trace_id" text, ADD COLUMN "studio_request" jsonb;
--> statement-breakpoint
CREATE INDEX "gen_jobs_thread_idx" ON "generation_jobs" ("thread_id", "created_at");
--> statement-breakpoint
INSERT INTO "studio_threads" ("id", "user_id", "game_id", "title", "created_at", "updated_at")
SELECT g.id, g.creator_id, g.id, coalesce(nullif(g.title, ''), 'Untitled chat'), min(m.created_at), max(m.created_at)
FROM "games" g JOIN "chat_messages" m ON m.game_id = g.id GROUP BY g.id;
--> statement-breakpoint
UPDATE "chat_messages" m SET "thread_id" = t.id FROM "studio_threads" t WHERE t.game_id = m.game_id;
--> statement-breakpoint
UPDATE "generation_jobs" j SET "thread_id" = t.id FROM "studio_threads" t WHERE t.game_id = j.game_id AND t.user_id = j.user_id;
--> statement-breakpoint
UPDATE "generation_jobs" j SET "thread_id" = t.id
FROM "game_versions" v JOIN "studio_threads" t ON t.game_id = v.game_id
WHERE j.thread_id IS NULL AND j.result_version_id = v.id AND j.user_id = t.user_id;
--> statement-breakpoint
-- Earlier failed first builds had no game row, but their saved jobs still have the brief.
INSERT INTO "studio_threads" ("id", "user_id", "title", "created_at", "updated_at")
SELECT id, user_id, coalesce(nullif(left(trim(prompt), 80), ''), 'Untitled chat'), created_at, coalesce(finished_at, created_at)
FROM "generation_jobs"
WHERE thread_id IS NULL AND game_id IS NULL AND status IN ('failed', 'canceled', 'running') AND prompt <> '';
--> statement-breakpoint
INSERT INTO "chat_messages" ("thread_id", "user_id", "role", "content", "created_at")
SELECT t.id, j.user_id, 'user', j.prompt, j.created_at
FROM "generation_jobs" j JOIN "studio_threads" t ON t.id = j.id
WHERE j.thread_id IS NULL AND t.game_id IS NULL AND t.user_id = j.user_id;
--> statement-breakpoint
UPDATE "generation_jobs" j SET "thread_id" = t.id, "studio_request" = jsonb_build_object('prompt', j.prompt)
FROM "studio_threads" t WHERE j.thread_id IS NULL AND t.id = j.id AND t.game_id IS NULL AND t.user_id = j.user_id;

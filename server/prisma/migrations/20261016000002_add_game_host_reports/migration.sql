ALTER TABLE "games" ADD COLUMN "reported_times" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "game_host_reports" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "game_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "game_host_reports_game_id_fkey"
      FOREIGN KEY ("game_id") REFERENCES "games"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "game_host_reports_user_id_fkey"
      FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "game_host_reports_game_id_user_id_key"
  ON "game_host_reports"("game_id", "user_id");
CREATE INDEX "game_host_reports_user_id_idx"
  ON "game_host_reports"("user_id");

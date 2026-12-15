ALTER TABLE "games" ADD COLUMN "game_ver" TEXT;
CREATE INDEX "games_game_ver_status_idx" ON "games"("game_ver", "status");

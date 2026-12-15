CREATE TABLE "game_denied_players" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "game_id" TEXT NOT NULL,
    "player_id" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "game_denied_players_game_id_fkey"
      FOREIGN KEY ("game_id") REFERENCES "games"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "game_denied_players_game_id_player_id_key"
  ON "game_denied_players"("game_id", "player_id");
CREATE INDEX "game_denied_players_player_id_idx"
  ON "game_denied_players"("player_id");

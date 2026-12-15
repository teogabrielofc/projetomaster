CREATE SEQUENCE "games_legacy_game_id_seq"
  AS INTEGER
  START WITH 1000000000
  INCREMENT BY 1
  MINVALUE 1000000000
  MAXVALUE 2147483647
  NO CYCLE;

ALTER TABLE "games"
  ADD COLUMN "legacy_game_id" INTEGER;

ALTER TABLE "games"
  ALTER COLUMN "legacy_game_id"
  SET DEFAULT nextval('"games_legacy_game_id_seq"'::regclass);

ALTER SEQUENCE "games_legacy_game_id_seq"
  OWNED BY "games"."legacy_game_id";

CREATE UNIQUE INDEX "games_legacy_game_id_key"
  ON "games"("legacy_game_id");

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');

test('concurrent room inserts receive unique persistent APK IDs that resolve to their rooms', async () => {
  const prisma = new PrismaClient();
  const suffix = randomUUID();
  let creator;

  try {
    creator = await prisma.user.create({
      data: { uid: `room-id-reservation-${suffix}`, nickname: 'Room ID fixture' }
    });

    const games = await Promise.all(Array.from({ length: 64 }, (_, index) =>
      prisma.game.create({
        data: {
          game_id: `ROOM-${suffix}-${index}`,
          name: `Room ID reservation ${suffix} ${index}`,
          creator_id: creator.id
        }
      })
    ));
    const publicIds = games.map(game => game.legacy_game_id);

    assert.equal(new Set(publicIds).size, games.length, 'simultaneous rooms must get distinct APK gameIds');
    assert.ok(publicIds.every(id => Number.isSafeInteger(id) && id >= 1_000_000_000 && id <= 2_147_483_647));

    for (let index = 0; index < games.length; index += 1) {
      const resolved = await prisma.game.findUnique({ where: { legacy_game_id: publicIds[index] } });
      assert.equal(resolved?.id, games[index].id, `APK gameId ${publicIds[index]} must resolve to its own room`);
    }
  } finally {
    if (creator) {
      await prisma.game.deleteMany({ where: { creator_id: creator.id } });
      await prisma.user.deleteMany({ where: { id: creator.id } });
    }
    await prisma.$disconnect();
  }
});

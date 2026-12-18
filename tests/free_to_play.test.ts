import assert from 'node:assert/strict';
import { gamesCatalogService } from '../src/server/gamesCatalog.js';

async function main() {
  const games = gamesCatalogService.getAllGames();
  assert.ok(games.length > 0, 'The public game catalog should contain supported games.');

  const game = games[0];
  const result = await gamesCatalogService.authorizeGameLaunch('free_play_test_user', game.id);

  assert.equal(result.authorized, true, 'A catalog game should be launch-authorized without a paid pass.');
  assert.equal(result.gameId, game.id);
  assert.equal(result.gameName, game.name);
  assert.equal(result.opportunityId, undefined, 'Free play must not create or require an opportunity record.');

  const unknown = await gamesCatalogService.authorizeGameLaunch('free_play_test_user', 'not-a-real-game');
  assert.equal(unknown.authorized, false, 'Unknown games must still be rejected.');
  assert.match(unknown.error || '', /not found/i);

  const ownerId = `custom_game_owner_${Date.now()}`;
  const otherUserId = `custom_game_other_${Date.now()}`;
  const customGame = gamesCatalogService.addCustomGame(ownerId, {
    name: 'Owner Private Test Game',
    packageId: 'com.example.ownerprivatetest',
    category: 'Custom',
  });

  const ownerCatalog = gamesCatalogService.getAllGames(ownerId);
  const otherCatalog = gamesCatalogService.getAllGames(otherUserId);
  assert.ok(ownerCatalog.some((item) => item.id === customGame.id), 'The owner should see their custom game.');
  assert.ok(!otherCatalog.some((item) => item.id === customGame.id), 'Other accounts must not see owner-private custom games.');

  const ownerLaunch = await gamesCatalogService.authorizeGameLaunch(ownerId, customGame.id);
  assert.equal(ownerLaunch.authorized, true, 'The owner should be able to launch their custom game.');
  const otherLaunch = await gamesCatalogService.authorizeGameLaunch(otherUserId, customGame.id);
  assert.equal(otherLaunch.authorized, false, 'Another account must not launch a private custom game.');

  assert.throws(
    () => gamesCatalogService.addCustomGame(ownerId, {
      name: 'Invalid URL Test',
      packageId: 'com.example.invalidurl',
      iconUrl: 'javascript:alert(1)',
    }),
    /HTTPS URL/i,
    'Custom game image URLs must use HTTPS.'
  );

  console.log('Free-to-play authorization and custom-game ownership tests passed.');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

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

  console.log('Free-to-play authorization tests passed.');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

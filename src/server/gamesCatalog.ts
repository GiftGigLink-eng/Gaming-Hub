import { GameCategory, SupportedGame, LaunchAuthorizationResponse } from '../types.js';

export const INITIAL_GAMES_CATALOG: SupportedGame[] = [
  {
    id: 'game_free_fire',
    name: 'Free Fire',
    packageId: 'com.dts.freefireth',
    category: 'Battle Royale',
    iconUrl: '/images/freefire.jpg',
    bannerUrl: '/images/freefire.jpg',
    description: 'Fast-paced 50-player battle royale with 10-minute survivability matches.',
    launchMethod: 'android_intent',
    intentUri: 'intent://#Intent;package=com.dts.freefireth;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;end',
    playStoreUrl: 'https://play.google.com/store/apps/details?id=com.dts.freefireth',
    installationStatus: 'unknown',
    verifiedLaunch: true,
  },
  {
    id: 'game_codm',
    name: 'Call of Duty: Mobile',
    packageId: 'com.activision.callofduty.shooter',
    category: 'Shooter',
    iconUrl: '/images/codm.jpg',
    bannerUrl: '/images/codm.jpg',
    description: 'Iconic multiplayer combat, maps, and high-intensity battle royale gameplay.',
    launchMethod: 'android_intent',
    intentUri: 'intent://#Intent;package=com.activision.callofduty.shooter;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;end',
    playStoreUrl: 'https://play.google.com/store/apps/details?id=com.activision.callofduty.shooter',
    installationStatus: 'unknown',
    verifiedLaunch: true,
  },
  {
    id: 'game_pubg_mobile',
    name: 'PUBG MOBILE',
    packageId: 'com.tencent.ig',
    category: 'Battle Royale',
    iconUrl: '/images/pubg.jpg',
    bannerUrl: '/images/pubg.jpg',
    description: 'Original battle royale mobile game with dynamic weather, 8x8 km maps, and tactical vehicles.',
    launchMethod: 'android_intent',
    intentUri: 'intent://#Intent;package=com.tencent.ig;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;end',
    playStoreUrl: 'https://play.google.com/store/apps/details?id=com.tencent.ig',
    installationStatus: 'unknown',
    verifiedLaunch: true,
  },
  {
    id: 'game_mobile_legends',
    name: 'Mobile Legends: Bang Bang',
    packageId: 'com.mobile.legends',
    category: 'MOBA',
    iconUrl: '/images/mobile_legends.jpg',
    bannerUrl: '/images/mobile_legends.jpg',
    description: 'Classic 5v5 MOBA showdowns with 10-second matchmaking and 10-minute battles.',
    launchMethod: 'android_intent',
    intentUri: 'intent://#Intent;package=com.mobile.legends;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;end',
    playStoreUrl: 'https://play.google.com/store/apps/details?id=com.mobile.legends',
    installationStatus: 'unknown',
    verifiedLaunch: true,
  },
  {
    id: 'game_fifa_mobile',
    name: 'EA SPORTS FC Mobile',
    packageId: 'com.ea.gp.fifamobile',
    category: 'Sports & Racing',
    iconUrl: '/images/fifa.jpg',
    bannerUrl: '/images/fifa.jpg',
    description: 'Compete in head-to-head football with authentic licenses, teams, and tournament modes.',
    launchMethod: 'android_intent',
    intentUri: 'intent://#Intent;package=com.ea.gp.fifamobile;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;end',
    playStoreUrl: 'https://play.google.com/store/apps/details?id=com.ea.gp.fifamobile',
    installationStatus: 'unknown',
    verifiedLaunch: true,
  },
  {
    id: 'game_asphalt_9',
    name: 'Asphalt 9: Legends',
    packageId: 'com.gameloft.android.ANMP.GloftA9HM',
    category: 'Sports & Racing',
    iconUrl: '/images/asphalt9.jpg',
    bannerUrl: '/images/asphalt9.jpg',
    description: 'Tear up the asphalt in hyper-cars through hyper-realistic international locations.',
    launchMethod: 'android_intent',
    intentUri: 'intent://#Intent;package=com.gameloft.android.ANMP.GloftA9HM;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;end',
    playStoreUrl: 'https://play.google.com/store/apps/details?id=com.gameloft.android.ANMP.GloftA9HM',
    installationStatus: 'unknown',
    verifiedLaunch: true,
  },
  {
    id: 'game_brawl_stars',
    name: 'Brawl Stars',
    packageId: 'com.supercell.brawlstars',
    category: 'Shooter',
    iconUrl: '/images/brawl_stars.jpg',
    bannerUrl: '/images/brawl_stars.jpg',
    description: 'Fast 3v3 multiplayer and battle royale combat with unique character special abilities.',
    launchMethod: 'android_intent',
    intentUri: 'intent://#Intent;package=com.supercell.brawlstars;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;end',
    playStoreUrl: 'https://play.google.com/store/apps/details?id=com.supercell.brawlstars',
    installationStatus: 'unknown',
    verifiedLaunch: true,
  },
  {
    id: 'game_genshin_impact',
    name: 'Genshin Impact',
    packageId: 'com.miHoYo.GenshinImpact',
    category: 'Action & RPG',
    iconUrl: '/images/genshin.jpg',
    bannerUrl: '/images/genshin.jpg',
    description: 'Vast open-world action RPG featuring elemental combat reactions and cooperative multiplayer.',
    launchMethod: 'android_intent',
    intentUri: 'intent://#Intent;package=com.miHoYo.GenshinImpact;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;end',
    playStoreUrl: 'https://play.google.com/store/apps/details?id=com.miHoYo.GenshinImpact',
    installationStatus: 'unknown',
    verifiedLaunch: true,
  },
  {
    id: 'game_shadow_fight_4',
    name: 'Shadow Fight 4: Arena',
    packageId: 'com.nekki.shadowfightarena',
    category: 'Action & RPG',
    iconUrl: '/images/shadow_fight.jpg',
    bannerUrl: '/images/shadow_fight.jpg',
    description: 'Real-time 3D PvP fighting arena with legendary heroes, abilities, and combos.',
    launchMethod: 'android_intent',
    intentUri: 'intent://#Intent;package=com.nekki.shadowfightarena;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;end',
    playStoreUrl: 'https://play.google.com/store/apps/details?id=com.nekki.shadowfightarena',
    installationStatus: 'unknown',
    verifiedLaunch: true,
  },
  {
    id: 'game_efootball',
    name: 'eFootball 2026',
    packageId: 'jp.konami.pesam',
    category: 'Sports & Racing',
    iconUrl: '/images/efootball.jpg',
    bannerUrl: '/images/efootball.jpg',
    description: 'Experience revolutionary football simulation with realistic ball physics and tactics.',
    launchMethod: 'android_intent',
    intentUri: 'intent://#Intent;package=jp.konami.pesam;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;end',
    playStoreUrl: 'https://play.google.com/store/apps/details?id=jp.konami.pesam',
    installationStatus: 'unknown',
    verifiedLaunch: true,
  }
];

class GamesCatalogService {
  private games: Map<string, SupportedGame> = new Map();
  private userCustomGames: Map<string, SupportedGame[]> = new Map();
  private recentlyPlayed: Map<string, string[]> = new Map(); // userId -> gameIds[]

  constructor() {
    INITIAL_GAMES_CATALOG.forEach((g) => this.games.set(g.id, { ...g }));
  }

  // Get all games with optional search filter and category
  public getAllGames(userId?: string, query?: string, category?: string): SupportedGame[] {
    const list: SupportedGame[] = INITIAL_GAMES_CATALOG.map((game) => ({ ...game }));

    // Merge in user custom games
    if (userId && this.userCustomGames.has(userId)) {
      const customs = this.userCustomGames.get(userId) || [];
      customs.forEach((cg) => {
        if (!list.some((existing) => existing.id === cg.id)) {
          list.push(cg);
        }
      });
    }

    return list.filter((game) => {
      // Category filter
      if (category && category !== 'All') {
        if (category === 'Custom' && !game.isCustom) return false;
        if (category !== 'Custom' && game.category !== category) return false;
      }

      // Query filter
      if (query && query.trim().length > 0) {
        const q = query.toLowerCase().trim();
        const matchesName = game.name.toLowerCase().includes(q);
        const matchesPkg = game.packageId.toLowerCase().includes(q);
        const matchesDesc = game.description.toLowerCase().includes(q);
        const matchesCat = game.category.toLowerCase().includes(q);
        return matchesName || matchesPkg || matchesDesc || matchesCat;
      }

      return true;
    });
  }

  public getGameById(id: string): SupportedGame | null {
    return this.games.get(id) || null;
  }

  // Hydrate owner-scoped custom games loaded from persistent storage.
  public hydrateCustomGames(userId: string, customGames: SupportedGame[]): void {
    if (!userId) return;
    const ownedGames = customGames.filter((game) =>
      game.isCustom === true && game.addedBy === userId && game.id.startsWith('custom_')
    );
    this.userCustomGames.set(userId, ownedGames);
    ownedGames.forEach((game) => this.games.set(game.id, game));
  }

  public removeCustomGame(userId: string, gameId: string): void {
    const ownedGames = this.userCustomGames.get(userId) || [];
    this.userCustomGames.set(userId, ownedGames.filter((game) => game.id !== gameId));
    const game = this.games.get(gameId);
    if (game?.isCustom && game.addedBy === userId) this.games.delete(gameId);
  }

  // Add custom game entry
  public addCustomGame(userId: string, input: Partial<SupportedGame>): SupportedGame {
    if (typeof input.name !== 'string' || input.name.trim().length < 2 || input.name.trim().length > 60) {
      throw new Error('Game name must be between 2 and 60 characters.');
    }

    const allowedCategories: GameCategory[] = [
      'Battle Royale',
      'Shooter',
      'MOBA',
      'Sports & Racing',
      'Action & RPG',
      'Custom',
    ];
    if (input.category && !allowedCategories.includes(input.category)) {
      throw new Error('Unsupported game category.');
    }

    if (input.description !== undefined && typeof input.description !== 'string') {
      throw new Error('Game description must be text.');
    }\n    const description = (input.description || 'User-added custom mobile game entry.').trim();
    if (description.length > 300) {
      throw new Error('Game description cannot exceed 300 characters.');
    }

    const validateOptionalHttpsUrl = (value: unknown, fieldName: string): string => {
      if (value === undefined || value === null || value === '') return '';
      if (typeof value !== 'string') {
        throw new Error(`Game ${fieldName} URL must be text.`);
      }
      const candidate = value.trim();
      if (!candidate) return '';
      let parsed: URL;
      try {
        parsed = new URL(candidate);
      } catch {
        throw new Error(`Game ${fieldName} URL must be a valid HTTPS URL.`);
      }
      if (parsed.protocol !== 'https:') {
        throw new Error(`Game ${fieldName} URL must be a valid HTTPS URL.`);
      }
      return candidate;
    };
    const iconUrl = validateOptionalHttpsUrl(input.iconUrl, 'icon');
    const bannerUrl = validateOptionalHttpsUrl(input.bannerUrl, 'banner');

    const packageId = (typeof input.packageId === 'string' ? input.packageId : '').trim();
    if (!packageId || !/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/.test(packageId)) {
      throw new Error('Valid Android package name is required (e.g. com.developer.gamename)');
    }

    const customId = `custom_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const newGame: SupportedGame = {
      id: customId,
      name: input.name.trim(),
      packageId,
      category: input.category || 'Custom',
      iconUrl: iconUrl || 'https://images.unsplash.com/photo-1550745165-9bc0b252726f?w=150&auto=format&fit=crop&q=80',
      bannerUrl: bannerUrl || 'https://images.unsplash.com/photo-1550745165-9bc0b252726f?w=800&auto=format&fit=crop&q=80',
      description,
      launchMethod: 'android_intent',
      intentUri: `intent://#Intent;package=${packageId};action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;end`,
      playStoreUrl: `https://play.google.com/store/apps/details?id=${packageId}`,
      installationStatus: 'unknown',
      isCustom: true,
      addedBy: userId,
      verifiedLaunch: false,
    };

    this.games.set(newGame.id, newGame);

    const userList = this.userCustomGames.get(userId) || [];
    userList.push(newGame);
    this.userCustomGames.set(userId, userList);

    return newGame;
  }

  // Free-to-play authorization: signed-in players may launch catalog games.
  // No wallet, payment, match pass, or opportunity record is required.
  public async authorizeGameLaunch(
    userId: string,
    gameId: string
  ): Promise<LaunchAuthorizationResponse> {
    const game = this.getGameById(gameId);
    if (!game) return { authorized: false, error: `Game ID '${gameId}' was not found in the universal library.` };
    if (game.isCustom && game.addedBy !== userId) {
      return { authorized: false, error: 'This custom game is not available to this account.' };
    }
    this.recordRecentlyPlayed(userId, game.id);
    return {
      authorized: true,
      gameId: game.id,
      gameName: game.name,
      launchMethod: game.launchMethod,
      launchUri: game.intentUri,
      fallbackUrl: game.playStoreUrl,
      message: `Free play authorized for ${game.name}.`,
    };
  }

  // Record recently played
  public recordRecentlyPlayed(userId: string, gameId: string) {
    const list = this.recentlyPlayed.get(userId) || [];
    const filtered = list.filter((id) => id !== gameId);
    filtered.unshift(gameId);
    this.recentlyPlayed.set(userId, filtered.slice(0, 5)); // Keep top 5
  }

  // Get recently played games for user
  public getRecentlyPlayed(userId: string): SupportedGame[] {
    const ids = this.recentlyPlayed.get(userId) || [];
    const games: SupportedGame[] = [];
    ids.forEach((id) => {
      const g = this.getGameById(id);
      if (g) games.push(g);
    });
    return games;
  }
}

export const gamesCatalogService = new GamesCatalogService();

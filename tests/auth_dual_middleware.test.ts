import assert from 'node:assert';
import crypto from 'node:crypto';
import http from 'node:http';
import jwt from 'jsonwebtoken';
import { authRepo, AuthSession } from '../src/server/auth/authRepository.js';
import {
  generateAccessToken,
  generateSessionId,
  generateFamilyId,
  hashRefreshToken,
  getJwtSecret,
} from '../src/server/auth/tokenService.js';
import {
  authenticateDualAuth,
  authenticateDualAuthStrict,
  verifyDualToken,
} from '../src/server/auth/authMiddleware.js';
import {
  setCustomTokenVerifier,
  AuthenticatedRequest,
} from '../src/server/firebaseAdmin.js';
import { app } from '../server.js';
import { firestoreRepo } from '../src/server/firestoreRepository.js';

// Test runner helper
async function runTest(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    console.log(`  ✅ [PASS] ${name}`);
  } catch (err: any) {
    console.error(`  ❌ [FAIL] ${name}:`, err.message || err);
    throw err;
  }
}

// Helper to create mock Express req & res objects
function createMockReqRes(
  body: any = {},
  headers: Record<string, string> = {},
  query: any = {},
  params: any = {}
) {
  const req: any = {
    body,
    headers: { ...headers },
    query,
    params,
    ip: '127.0.0.1',
    socket: { remoteAddress: '127.0.0.1' },
  };

  const resData: {
    statusCode: number;
    jsonData: any;
  } = {
    statusCode: 200,
    jsonData: null,
  };

  const res: any = {
    status(code: number) {
      resData.statusCode = code;
      return res;
    },
    json(payload: any) {
      resData.jsonData = payload;
      return res;
    },
  };

  return { req, res, resData };
}

async function runAllDualAuthTests() {
  console.log('🛡️ Starting Gaming Hub Stage 3.1 Dual-Auth Backend Middleware Test Suite...\n');

  // Enforce test environment and detach repository from Firestore
  process.env.NODE_ENV = 'test';
  process.env.GAMING_HUB_JWT_SECRET = crypto.randomBytes(32).toString('hex');
  authRepo.setTestFirestoreInstance(null);
  authRepo.resetInMemory();

  const testSecret = getJwtSecret();

  // Test session helper
  async function createTestSession(
    userId: string,
    options: { revoked?: boolean; expired?: boolean } = {}
  ): Promise<{ sessionId: string; token: string }> {
    const sessionId = generateSessionId();
    const familyId = generateFamilyId();
    const rawRefresh = crypto.randomBytes(32).toString('hex');
    const refreshHash = hashRefreshToken(rawRefresh);

    const now = Date.now();
    const session: AuthSession = {
      sessionId,
      userId,
      familyId,
      refreshTokenHash: refreshHash,
      isRevoked: options.revoked ?? false,
      revokedReason: options.revoked ? 'logout' : null,
      expiresAt: options.expired ? now - 1000 : now + 7 * 24 * 60 * 60 * 1000,
      createdAt: new Date().toISOString(),
      lastRotatedAt: new Date().toISOString(),
    };

    await authRepo.seedLegacyCredentialForTest({
      userId,
      email: `${userId}@gaminghub.ng`,
      passwordHash: 'test-only-unused-hash',
      failedLoginAttempts: 0,
      lockUntil: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      emailVerified: true,
    });
    await authRepo.createSession(session);

    const token = generateAccessToken({
      sub: userId,
      uid: userId,
      email: `${userId}@gaminghub.ng`,
      sessionId,
      role: 'user',
    });

    return { sessionId, token };
  }

  // -------------------------------------------------------------
  // Test 1: Valid Firebase token accepted
  // -------------------------------------------------------------
  await runTest('1. Valid Firebase Token: Accepted and populates req.user correctly', async () => {
    const fbUid = 'fb_user_alice_101';
    const fbEmail = 'alice@example.com';

    setCustomTokenVerifier(async (token: string) => {
      if (token === 'valid_firebase_rs256_mock') {
        return {
          uid: fbUid,
          email: fbEmail,
          emailVerified: true,
          phoneNumber: '+2348011111111',
          role: 'user',
        };
      }
      throw new Error('Invalid Firebase token');
    });

    try {
      const { req, res, resData } = createMockReqRes(
        {},
        { authorization: 'Bearer valid_firebase_rs256_mock' }
      );

      let nextCalled = false;
      await authenticateDualAuth(req, res, () => {
        nextCalled = true;
      });

      assert.strictEqual(nextCalled, true, 'Middleware must call next() for valid Firebase token');
      assert.strictEqual(req.user?.uid, fbUid);
      assert.strictEqual(req.user?.email, fbEmail);
      assert.strictEqual(req.user?.authProvider, 'firebase');
      assert.strictEqual(resData.jsonData, null);
    } finally {
      setCustomTokenVerifier(null);
    }
  });

  // -------------------------------------------------------------
  // Test 2: Valid Gaming Hub token accepted
  // -------------------------------------------------------------
  await runTest('2. Valid Gaming Hub Token: Accepted, checks session, and populates req.user', async () => {
    const ghUid = 'gh_user_bob_202';
    const { sessionId, token } = await createTestSession(ghUid);

    const { req, res, resData } = createMockReqRes(
      {},
      { authorization: `Bearer ${token}` }
    );

    let nextCalled = false;
    await authenticateDualAuth(req, res, () => {
      nextCalled = true;
    });

    assert.strictEqual(nextCalled, true, 'Middleware must call next() for valid Gaming Hub token');
    assert.strictEqual(req.user?.uid, ghUid);
    assert.strictEqual(req.user?.authProvider, 'gaminghub');
    assert.strictEqual(req.user?.sessionId, sessionId);
    assert.strictEqual(req.user?.emailVerified, true);
    assert.strictEqual(resData.jsonData, null);
  });

  // -------------------------------------------------------------
  // Test 3: Invalid Gaming Hub signature rejected (401)
  // -------------------------------------------------------------
  await runTest('3. Invalid Signature: Gaming Hub token with wrong signature rejected (HTTP 401)', async () => {
    const wrongSecret = crypto.randomBytes(32).toString('hex');
    const forgedToken = jwt.sign(
      {
        sub: 'gh_attacker_303',
        uid: 'gh_attacker_303',
        email: 'attacker@example.com',
        sessionId: 'sess_fake',
        role: 'user',
        type: 'access',
      },
      wrongSecret,
      { algorithm: 'HS256', expiresIn: 900 }
    );

    const { req, res, resData } = createMockReqRes(
      {},
      { authorization: `Bearer ${forgedToken}` }
    );

    let nextCalled = false;
    await authenticateDualAuth(req, res, () => {
      nextCalled = true;
    });

    assert.strictEqual(nextCalled, false);
    assert.strictEqual(resData.statusCode, 401);
    assert.strictEqual(resData.jsonData.code, 'AUTH_TOKEN_INVALID');
  });

  // -------------------------------------------------------------
  // Test 4: Expired Gaming Hub token rejected (401)
  // -------------------------------------------------------------
  await runTest('4. Expired Token: Expired Gaming Hub access token rejected with AUTH_TOKEN_EXPIRED', async () => {
    const { sessionId } = await createTestSession('gh_expired_user');
    const expiredToken = jwt.sign(
      {
        sub: 'gh_expired_user',
        uid: 'gh_expired_user',
        email: 'expired@gaminghub.ng',
        sessionId,
        role: 'user',
        type: 'access',
      },
      testSecret,
      { algorithm: 'HS256', expiresIn: -10 } // Already expired
    );

    const { req, res, resData } = createMockReqRes(
      {},
      { authorization: `Bearer ${expiredToken}` }
    );

    let nextCalled = false;
    await authenticateDualAuth(req, res, () => {
      nextCalled = true;
    });

    assert.strictEqual(nextCalled, false);
    assert.strictEqual(resData.statusCode, 401);
    assert.strictEqual(resData.jsonData.code, 'AUTH_TOKEN_EXPIRED');
  });

  // -------------------------------------------------------------
  // Test 5: Revoked Gaming Hub session rejected (401)
  // -------------------------------------------------------------
  await runTest('5. Revoked Session: Token with revoked session rejected with SESSION_REVOKED', async () => {
    const { token } = await createTestSession('gh_revoked_user', { revoked: true });

    const { req, res, resData } = createMockReqRes(
      {},
      { authorization: `Bearer ${token}` }
    );

    let nextCalled = false;
    await authenticateDualAuth(req, res, () => {
      nextCalled = true;
    });

    assert.strictEqual(nextCalled, false);
    assert.strictEqual(resData.statusCode, 401);
    assert.strictEqual(resData.jsonData.code, 'SESSION_REVOKED');
  });

  // -------------------------------------------------------------
  // Test 6: Missing session in database rejected (401)
  // -------------------------------------------------------------
  await runTest('6. Missing Session: Valid token with non-existent session rejected with SESSION_NOT_FOUND', async () => {
    const nonExistentSessionId = 'sess_ghost_' + crypto.randomUUID();
    const token = generateAccessToken({
      sub: 'gh_ghost_user',
      uid: 'gh_ghost_user',
      email: 'ghost@gaminghub.ng',
      sessionId: nonExistentSessionId,
      role: 'user',
    });

    const { req, res, resData } = createMockReqRes(
      {},
      { authorization: `Bearer ${token}` }
    );

    let nextCalled = false;
    await authenticateDualAuth(req, res, () => {
      nextCalled = true;
    });

    assert.strictEqual(nextCalled, false);
    assert.strictEqual(resData.statusCode, 401);
    assert.strictEqual(resData.jsonData.code, 'SESSION_NOT_FOUND');
  });

  // -------------------------------------------------------------
  // Test 7: Session-store outage fails closed as 503 without leaking details
  // -------------------------------------------------------------
  await runTest('7. Session Store Outage: Returns generic 503 and does not expose Firestore details', async () => {
    const { token } = await createTestSession('gh_store_outage_user');
    const originalGetSessionById = authRepo.getSessionById.bind(authRepo);
    authRepo.getSessionById = async () => {
      throw new Error('private Firestore endpoint and credential diagnostic');
    };

    try {
      const { req, res, resData } = createMockReqRes(
        {},
        { authorization: `Bearer ${token}` }
      );
      let nextCalled = false;
      await authenticateDualAuth(req, res, () => {
        nextCalled = true;
      });

      assert.strictEqual(nextCalled, false);
      assert.strictEqual(resData.statusCode, 503);
      assert.strictEqual(resData.jsonData.code, 'AUTH_SERVICE_UNAVAILABLE');
      assert.strictEqual(
        resData.jsonData.error,
        'Authentication service temporarily unavailable. Please try again.'
      );
      assert.strictEqual(JSON.stringify(resData.jsonData).includes('private Firestore'), false);
      assert.strictEqual('details' in resData.jsonData, false);
    } finally {
      authRepo.getSessionById = originalGetSessionById;
    }
  });

  // -------------------------------------------------------------
  // Test 8: Forged UID in token rejected
  // -------------------------------------------------------------
  await runTest('7. Tampered Payload (UID): Tampering with UID without re-signing fails signature check', async () => {
    const { token } = await createTestSession('gh_legit_user');
    const parts = token.split('.');
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    payload.uid = 'gh_tampered_admin';
    const tamperedPayloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const tamperedToken = `${parts[0]}.${tamperedPayloadB64}.${parts[2]}`;

    const { req, res, resData } = createMockReqRes(
      {},
      { authorization: `Bearer ${tamperedToken}` }
    );

    let nextCalled = false;
    await authenticateDualAuth(req, res, () => {
      nextCalled = true;
    });

    assert.strictEqual(nextCalled, false);
    assert.strictEqual(resData.statusCode, 401);
    assert.strictEqual(resData.jsonData.code, 'AUTH_TOKEN_INVALID');
  });

  // -------------------------------------------------------------
  // Test 8: Forged role in token rejected
  // -------------------------------------------------------------
  await runTest('8. Tampered Payload (Role): Tampering with role without re-signing fails signature check', async () => {
    const { token } = await createTestSession('gh_standard_user');
    const parts = token.split('.');
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    payload.role = 'admin';
    const tamperedPayloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const tamperedToken = `${parts[0]}.${tamperedPayloadB64}.${parts[2]}`;

    const { req, res, resData } = createMockReqRes(
      {},
      { authorization: `Bearer ${tamperedToken}` }
    );

    let nextCalled = false;
    await authenticateDualAuth(req, res, () => {
      nextCalled = true;
    });

    assert.strictEqual(nextCalled, false);
    assert.strictEqual(resData.statusCode, 401);
    assert.strictEqual(resData.jsonData.code, 'AUTH_TOKEN_INVALID');
  });

  // -------------------------------------------------------------
  // Test 9: Malformed token rejected
  // -------------------------------------------------------------
  await runTest('9. Malformed Token: Non-JWT strings rejected with HTTP 401 AUTH_TOKEN_MALFORMED', async () => {
    const { req, res, resData } = createMockReqRes(
      {},
      { authorization: 'Bearer completely_garbage_token_value_not_jwt' }
    );

    let nextCalled = false;
    await authenticateDualAuth(req, res, () => {
      nextCalled = true;
    });

    assert.strictEqual(nextCalled, false);
    assert.strictEqual(resData.statusCode, 401);
    assert.strictEqual(resData.jsonData.code, 'AUTH_TOKEN_MALFORMED');
  });

  // -------------------------------------------------------------
  // Test 10: Existing Firebase authorization behavior preserved
  // -------------------------------------------------------------
  await runTest('10. Backward Compatibility: Firebase token verification works seamlessly', async () => {
    const fbUid = 'firebase_user_legacy_99';
    setCustomTokenVerifier(async (token: string) => {
      if (token === 'legacy_firebase_token') {
        return {
          uid: fbUid,
          email: 'legacy@example.com',
          emailVerified: true,
          phoneNumber: '+2348099999999',
        };
      }
      throw new Error('Invalid token');
    });

    try {
      const { req, res, resData } = createMockReqRes(
        {},
        { authorization: 'Bearer legacy_firebase_token' }
      );

      let nextCalled = false;
      await authenticateDualAuth(req, res, () => {
        nextCalled = true;
      });

      assert.strictEqual(nextCalled, true);
      assert.strictEqual(req.user?.uid, fbUid);
      assert.strictEqual(req.user?.phoneNumber, '+2348099999999');
      assert.strictEqual(req.user?.authProvider, 'firebase');
      assert.strictEqual(resData.jsonData, null);
    } finally {
      setCustomTokenVerifier(null);
    }
  });

  // -------------------------------------------------------------
  // Test 11: Cross-user wallet and resource access protected (403)
  // -------------------------------------------------------------
  await runTest('11. Anti-Impersonation: Mismatched userId in query or body blocked with HTTP 403', async () => {
    const { token } = await createTestSession('gh_user_alice');

    // 1. Mismatched userId in query parameter
    const { req: qReq, res: qRes, resData: qResData } = createMockReqRes(
      {},
      { authorization: `Bearer ${token}` },
      { userId: 'gh_victim_bob' }
    );

    let qNextCalled = false;
    await authenticateDualAuth(qReq, qRes, () => {
      qNextCalled = true;
    });

    assert.strictEqual(qNextCalled, false);
    assert.strictEqual(qResData.statusCode, 403);
    assert.strictEqual(qResData.jsonData.code, 'FORBIDDEN_USER_MISMATCH');

    // 2. Mismatched userId in request body
    const { req: bReq, res: bRes, resData: bResData } = createMockReqRes(
      { userId: 'gh_victim_bob' },
      { authorization: `Bearer ${token}` }
    );

    let bNextCalled = false;
    await authenticateDualAuth(bReq, bRes, () => {
      bNextCalled = true;
    });

    assert.strictEqual(bNextCalled, false);
    assert.strictEqual(bResData.statusCode, 403);
    assert.strictEqual(bResData.jsonData.code, 'FORBIDDEN_USER_MISMATCH');
  });

  // -------------------------------------------------------------
  // Test 12: Isolation & Fallback Prevention
  // -------------------------------------------------------------
  await runTest('12. Isolation Guarantees: Authentication failures NEVER fall back to another verifier', async () => {
    let firebaseVerifierInvoked = false;
    setCustomTokenVerifier(async () => {
      firebaseVerifierInvoked = true;
      return { uid: 'should_never_reach_here' };
    });

    try {
      // 1. An invalid HS256 token must NOT call the Firebase verifier
      const invalidHs256Token = jwt.sign(
        { uid: 'attacker', sessionId: 'fake_sess', type: 'access' },
        'wrong_secret_12345678901234567890123456789012',
        { algorithm: 'HS256' }
      );

      const { req: hsReq, res: hsRes, resData: hsResData } = createMockReqRes(
        {},
        { authorization: `Bearer ${invalidHs256Token}` }
      );

      await authenticateDualAuth(hsReq, hsRes, () => {});
      assert.strictEqual(hsResData.statusCode, 401);
      assert.strictEqual(
        firebaseVerifierInvoked,
        false,
        'Firebase verifier must NEVER be invoked when verifying an HS256 token'
      );

      // 2. Unsupported algorithms (e.g., none, HS384) are rejected immediately
      const unsignedNoneToken = jwt.sign(
        { uid: 'attacker', role: 'admin' },
        '',
        { algorithm: 'none' as any }
      );

      const { req: noneReq, res: noneRes, resData: noneResData } = createMockReqRes(
        {},
        { authorization: `Bearer ${unsignedNoneToken}` }
      );

      await authenticateDualAuth(noneReq, noneRes, () => {});
      assert.strictEqual(noneResData.statusCode, 401);
      assert.strictEqual(noneResData.jsonData.code, 'AUTH_TOKEN_ALGORITHM_UNSUPPORTED');
    } finally {
      setCustomTokenVerifier(null);
    }
  });

  // -------------------------------------------------------------
  // Test 13: Free-to-play HTTP routes
  // -------------------------------------------------------------
  await runTest('13. HTTP Route Verification: free-to-play launch works without a wallet or pass', async () => {
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const port = (server.address() as any).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const ghUser = 'gh_free_play_user';
      const { token: ghToken } = await createTestSession(ghUser);
      await firestoreRepo.upsertUser({
        id: ghUser,
        displayName: 'FreePlayer',
        phoneNumber: '+2348011223344',
        role: 'user',
        createdAt: new Date().toISOString(),
      });

      const fbUser = 'firebase_free_play_user';
      await firestoreRepo.upsertUser({
        id: fbUser,
        displayName: 'FirebaseFreePlayer',
        phoneNumber: '+2348055667788',
        role: 'user',
        createdAt: new Date().toISOString(),
      });
      setCustomTokenVerifier(async (token: string) => {
        if (token === 'fb_valid_test_token') {
          return { uid: fbUser, email: 'fbplayer@gaminghub.ng', emailVerified: true, phoneNumber: '+2348055667788', role: 'user' };
        }
        throw new Error('Invalid Firebase token');
      });

      const ghProfile = await fetch(`${baseUrl}/api/auth/user`, { headers: { Authorization: `Bearer ${ghToken}` } });
      assert.equal(ghProfile.status, 200);
      const ghProfileData = await ghProfile.json();
      assert.equal(ghProfileData.user.id, ghUser);
      assert.equal(ghProfileData.monetization, 'free-to-play');
      assert.equal(ghProfileData.wallet, undefined);

      const fbProfile = await fetch(`${baseUrl}/api/auth/user`, { headers: { Authorization: 'Bearer fb_valid_test_token' } });
      assert.equal(fbProfile.status, 200);
      const fbProfileData = await fbProfile.json();
      assert.equal(fbProfileData.user.id, fbUser);
      assert.equal(fbProfileData.monetization, 'free-to-play');
      assert.equal(fbProfileData.wallet, undefined);

      const launch = await fetch(`${baseUrl}/api/games/launch`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${ghToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ gameId: 'game_free_fire' }),
      });
      assert.equal(launch.status, 200, 'An authenticated player can launch a supported game without a paid pass.');
      const launchData = await launch.json();
      assert.equal(launchData.authorized, true);
      assert.equal(launchData.opportunityId, undefined);

      for (const path of ['/api/wallet', '/api/transactions', '/api/opportunities', '/api/paystack/config']) {
        const retired = await fetch(`${baseUrl}${path}`);
        assert.equal(retired.status, 410, path + ' must be disabled in V1');
      }

      const unauthenticatedLaunch = await fetch(`${baseUrl}/api/games/launch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gameId: 'game_free_fire' }),
      });
      assert.equal(unauthenticatedLaunch.status, 401, 'Game launch still requires an authenticated player.');
    } finally {
      setCustomTokenVerifier(null);
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  // -------------------------------------------------------------
  // Test 14:  // -------------------------------------------------------------
  // Test 14: Unknown games remain blocked without a paid-opportunity check
  // -------------------------------------------------------------
  await runTest('14. Free-to-play authorization rejects unknown catalog games', async () => {
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const port = (server.address() as any).port;
    const baseUrl = `http://127.0.0.1:${port}`;
    const { token } = await createTestSession('gh_unknown_game_user');

    try {
      const response = await fetch(`${baseUrl}/api/games/launch`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ gameId: 'not-a-supported-game' }),
      });
      assert.equal(response.status, 403);
      const data = await response.json();
      assert.equal(data.authorized, false);
      assert.match(data.error || '', /not found/i);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  // -------------------------------------------------------------
  // Test 15:  // -------------------------------------------------------------
  // Test 15: Unauthorized Room Administration by Non-Host
  // -------------------------------------------------------------
  await runTest('15. Unauthorized Room Admin: Non-host cannot reset PIN, close, status, or invite', async () => {
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const port = (server.address() as any).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // 1. Host creates a room
      const hostUid = 'gh_room_host_charlie';
      await firestoreRepo.upsertUser({
        id: hostUid,
        displayName: 'HostCharlie',
        phoneNumber: '+2348055556666',
        role: 'user',
        createdAt: new Date().toISOString(),
      });
      const room = await firestoreRepo.createRoom(
        hostUid,
        'HostCharlie',
        'game_codm',
        'CODM',
        'Charlie Tournament',
        'private',
        '1234'
      );

      // 2. Non-host player authenticates
      const intruderUid = 'gh_intruder_dave';
      const { token: intruderToken } = await createTestSession(intruderUid);
      await firestoreRepo.upsertUser({
        id: intruderUid,
        displayName: 'IntruderDave',
        phoneNumber: '+2348077778888',
        role: 'user',
        createdAt: new Date().toISOString(),
      });

      // A. Intruder tries to reset room PIN
      const pinRes = await fetch(`${baseUrl}/api/rooms/${room.id}/pin/reset`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${intruderToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ pin: '9999' }),
      });
      assert.strictEqual(pinRes.status, 403);
      const pinData = await pinRes.json();
      assert.strictEqual(pinData.code, 'FORBIDDEN_NOT_HOST');

      // B. Intruder tries to close host's room
      const closeRes = await fetch(`${baseUrl}/api/rooms/${room.id}/close`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${intruderToken}` },
      });
      assert.strictEqual(closeRes.status, 403);
      const closeData = await closeRes.json();
      assert.strictEqual(closeData.code, 'FORBIDDEN_NOT_HOST');

      // C. Intruder tries to create room invitation
      const inviteRes = await fetch(`${baseUrl}/api/rooms/${room.id}/invitations`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${intruderToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ label: 'Hacked VIP' }),
      });
      assert.strictEqual(inviteRes.status, 403);
      const inviteData = await inviteRes.json();
      assert.strictEqual(inviteData.code, 'FORBIDDEN_NOT_HOST');

      // D. Intruder tries to change room broadcast status
      const bcastRes = await fetch(`${baseUrl}/api/rooms/${room.id}/broadcast`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${intruderToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ isLive: true, streamUrl: 'https://stream.gaminghub.ng/live/test' }),
      });
      assert.strictEqual(bcastRes.status, 403);
      const bcastData = await bcastRes.json();
      assert.strictEqual(bcastData.code, 'FORBIDDEN_NOT_HOST');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  // -------------------------------------------------------------
  // Test 16: Forged or Stale Admin Role Claims Cannot Bypass Host Checks
  // -------------------------------------------------------------
  await runTest('16. Role Permissions: Token role admin claim cannot bypass room host ownership', async () => {
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const port = (server.address() as any).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // 1. Create a legitimate room with Host Eve
      const hostEveUid = 'gh_host_eve_999';
      await firestoreRepo.upsertUser({
        id: hostEveUid,
        displayName: 'HostEve',
        phoneNumber: '+2348099990000',
        role: 'user',
        createdAt: new Date().toISOString(),
      });
      const room = await firestoreRepo.createRoom(
        hostEveUid,
        'HostEve',
        'game_free_fire',
        'Free Fire',
        'Eve Championship',
        'public'
      );

      // 2. User with role: 'admin' in token, but NOT the host of Eve's room
      const adminClaimUid = 'gh_user_with_admin_role_claim';
      const sessionId = generateSessionId();
      const rawRefresh = crypto.randomBytes(32).toString('hex');
      await authRepo.seedLegacyCredentialForTest({
        userId: adminClaimUid,
        email: 'admin_claim@gaminghub.ng',
        passwordHash: 'test-only-unused-hash',
        failedLoginAttempts: 0,
        lockUntil: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        emailVerified: true,
      });
      await authRepo.createSession({
        sessionId,
        userId: adminClaimUid,
        familyId: generateFamilyId(),
        refreshTokenHash: hashRefreshToken(rawRefresh),
        isRevoked: false,
        expiresAt: Date.now() + 3600000,
        createdAt: new Date().toISOString(),
        lastRotatedAt: new Date().toISOString(),
      });
      const adminRoleToken = generateAccessToken({
        sub: adminClaimUid,
        uid: adminClaimUid,
        email: 'admin_claim@gaminghub.ng',
        sessionId,
        role: 'admin', // Token explicitly claims 'admin' role
      });

      // 3. Attempt to close Eve's room using the admin-role token
      const closeRes = await fetch(`${baseUrl}/api/rooms/${room.id}/close`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminRoleToken}` },
      });
      assert.strictEqual(closeRes.status, 403, 'Admin role token must NOT bypass room host ownership check');
      const closeData = await closeRes.json();
      assert.strictEqual(closeData.code, 'FORBIDDEN_NOT_HOST');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  // -------------------------------------------------------------
  // Test 17: Production Safety Guard on Test-Only Verifier
  // -------------------------------------------------------------
  await runTest('17. Production Safety: setCustomTokenVerifier strictly prohibited when NODE_ENV=production', async () => {
    const originalEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      assert.throws(() => {
        setCustomTokenVerifier(async () => ({ uid: 'fake_prod_uid' }));
      }, /strictly forbidden in production/i);
    } finally {
      process.env.NODE_ENV = originalEnv;
    }
  });

  // -------------------------------------------------------------
  // Test 18: Firebase Token Revocation Check Support
  // -------------------------------------------------------------
  await runTest('18. Firebase Revocation Checking: verifyDualToken with checkRevocation rejects revoked tokens', async () => {
    setCustomTokenVerifier(async (token: string, checkRevocation = false) => {
      if (token === 'firebase_revoked_token' && checkRevocation) {
        const err: any = new Error('Firebase ID token has been revoked');
        err.code = 'auth/id-token-revoked';
        throw err;
      }
      return { uid: 'fb_active_user' };
    });

    try {
      // With checkRevocation=true, revoked token throws AUTH_TOKEN_REVOKED or AUTH_TOKEN_VERIFICATION_FAILED
      await assert.rejects(
        async () => {
          await verifyDualToken('firebase_revoked_token', true);
        },
        (err: any) => {
          assert.ok(err.code === 'AUTH_TOKEN_REVOKED' || err.code === 'AUTH_TOKEN_VERIFICATION_FAILED');
          assert.match(err.details || err.message, /revoked/i);
          return true;
        }
      );

      // Active unrevoked token passes
      const user = await verifyDualToken('firebase_active_token', true);
      assert.strictEqual(user.uid, 'fb_active_user');
      assert.strictEqual(user.authProvider, 'firebase');
    } finally {
      setCustomTokenVerifier(null);
    }
  });

  // Payment-only route authentication tests were replaced by free-to-play route tests above.

  // -------------------------------------------------------------
  // Test 24: Documented Lower-Risk Read Policy Verified
  // -------------------------------------------------------------
  await runTest('24. Documented Policy: lower-risk read route allows valid signature while strict game-launch route rejects revoked tokens', async () => {
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const port = (server.address() as any).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    const testUid = `fb_test_policy_${crypto.randomUUID().slice(0, 8)}`;

    // Set mock verifier that succeeds if checkRevocation is false, but fails if checkRevocation is true
    setCustomTokenVerifier(async (token: string, checkRevocation = false) => {
      if (token === 'policy_token_partially_revoked') {
        if (checkRevocation) {
          const err: any = new Error('Firebase ID token has been revoked');
          err.code = 'auth/id-token-revoked';
          throw err;
        }
        return { uid: testUid, email: 'policy@example.com', emailVerified: true };
      }
      throw new Error('Unknown token');
    });

    try {
      // 1. Lower-risk read route: GET /api/games/recent uses authenticateDualAuth (checkRevocation: false)
      const recentRes = await fetch(`${baseUrl}/api/games/recent`, {
        headers: {
          Authorization: 'Bearer policy_token_partially_revoked',
        },
      });
      assert.strictEqual(recentRes.status, 200, 'Documented lower-risk read route MUST succeed with checkRevocation: false');
      const recentData = await recentRes.json();
      assert.strictEqual(recentData.success, true);
      assert.ok(Array.isArray(recentData.games));

      // 2. Sensitive game-launch route: strict authentication must still reject revoked tokens.
      const launchRes = await fetch(`${baseUrl}/api/games/launch`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer policy_token_partially_revoked',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ gameId: 'game_free_fire' }),
      });
      assert.strictEqual(launchRes.status, 401, 'Sensitive game launch MUST reject the same revoked token with HTTP 401');
      const launchData = await launchRes.json();
      assert.strictEqual(launchData.success, false);
      assert.ok(launchData.code === 'AUTH_TOKEN_REVOKED' || launchData.code === 'AUTH_TOKEN_VERIFICATION_FAILED');
    } finally {
      setCustomTokenVerifier(null);
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  // -------------------------------------------------------------
  // Test 25: Viewer Presence Heartbeat Revocation & State Invariant
  // -------------------------------------------------------------
  await runTest('25. Viewer Heartbeat: Revoked Firebase/GamingHub tokens rejected (401) with zero Firestore state changes; valid tokens succeed', async () => {
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const port = (server.address() as any).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    // 1. Create a public room
    const hostUid = `host_hb_${crypto.randomUUID().slice(0, 8)}`;
    await firestoreRepo.upsertUser({
      id: hostUid,
      displayName: 'HostHb',
      phoneNumber: '+2348011229988',
      role: 'user',
      createdAt: new Date().toISOString(),
    });
    const room = await firestoreRepo.createRoom(
      hostUid,
      'HostHb',
      'game_free_fire',
      'Free Fire',
      'Viewer Heartbeat Test',
      'public'
    );

    const initialRoom = await firestoreRepo.getRoom(room.id);
    const initialViewerCount = initialRoom!.viewerCount;
    const initialActiveViewersJson = JSON.stringify(initialRoom!.activeViewers);
    const initialUpdatedAt = initialRoom!.updatedAt;

    setCustomTokenVerifier(async (token: string, checkRevocation = false) => {
      if (token === 'fb_revoked_heartbeat_token' && checkRevocation) {
        const err: any = new Error('Firebase ID token has been revoked');
        err.code = 'auth/id-token-revoked';
        throw err;
      }
      if (token === 'fb_valid_heartbeat_token') {
        return { uid: 'fb_valid_viewer_1', email: 'viewer1@example.com', emailVerified: true };
      }
      throw new Error('Unknown token');
    });

    try {
      // Step A: Revoked Firebase token cannot send a heartbeat (HTTP 401)
      const rejectedFbRes = await fetch(`${baseUrl}/api/rooms/${room.id}/viewers/heartbeat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer fb_revoked_heartbeat_token',
        },
        body: JSON.stringify({ displayName: 'Attacker' }),
      });
      assert.strictEqual(rejectedFbRes.status, 401, 'Revoked Firebase token MUST receive HTTP 401 on heartbeat');
      const rejectedFbData = await rejectedFbRes.json();
      assert.strictEqual(rejectedFbData.success, false);
      assert.ok(rejectedFbData.code === 'AUTH_TOKEN_REVOKED' || rejectedFbData.code === 'AUTH_TOKEN_VERIFICATION_FAILED');

      // Verify room state, activeViewers, viewerCount, and updatedAt remain UNCHANGED
      const roomAfterRejectedFb = await firestoreRepo.getRoom(room.id);
      assert.strictEqual(roomAfterRejectedFb!.viewerCount, initialViewerCount, 'viewerCount must remain unchanged');
      assert.strictEqual(JSON.stringify(roomAfterRejectedFb!.activeViewers), initialActiveViewersJson, 'activeViewers must remain unchanged');
      assert.strictEqual(roomAfterRejectedFb!.updatedAt, initialUpdatedAt, 'updatedAt must remain unchanged');

      // Step B: Revoked Gaming Hub session token cannot send a heartbeat (HTTP 401 SESSION_REVOKED)
      const ghRevokedUid = `gh_rev_${crypto.randomUUID().slice(0, 8)}`;
      const { token: ghRevokedToken } = await createTestSession(ghRevokedUid, { revoked: true });
      const rejectedGhRes = await fetch(`${baseUrl}/api/rooms/${room.id}/viewers/heartbeat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ghRevokedToken}`,
        },
        body: JSON.stringify({ displayName: 'RevokedGH' }),
      });
      assert.strictEqual(rejectedGhRes.status, 401, 'Revoked Gaming Hub session MUST receive HTTP 401');
      const rejectedGhData = await rejectedGhRes.json();
      assert.strictEqual(rejectedGhData.code, 'SESSION_REVOKED');

      // Verify room state remains UNCHANGED
      const roomAfterRejectedGh = await firestoreRepo.getRoom(room.id);
      assert.strictEqual(roomAfterRejectedGh!.viewerCount, initialViewerCount, 'viewerCount must remain unchanged');
      assert.strictEqual(JSON.stringify(roomAfterRejectedGh!.activeViewers), initialActiveViewersJson, 'activeViewers must remain unchanged');
      assert.strictEqual(roomAfterRejectedGh!.updatedAt, initialUpdatedAt, 'updatedAt must remain unchanged');

      // Step C: Valid Firebase token CAN send a heartbeat (HTTP 200)
      const validFbRes = await fetch(`${baseUrl}/api/rooms/${room.id}/viewers/heartbeat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer fb_valid_heartbeat_token',
        },
        body: JSON.stringify({ displayName: 'ValidViewer1' }),
      });
      assert.strictEqual(validFbRes.status, 200, 'Valid Firebase token MUST receive HTTP 200 on heartbeat');
      const validFbData = await validFbRes.json();
      assert.strictEqual(validFbData.success, true);
      assert.strictEqual(validFbData.viewerCount, 1);
      assert.ok(validFbData.activeViewers['fb_valid_viewer_1']);

      // Step D: Valid Gaming Hub token CAN send a heartbeat (HTTP 200)
      const ghValidUid = `gh_vld_${crypto.randomUUID().slice(0, 8)}`;
      const { token: ghValidToken } = await createTestSession(ghValidUid);
      const validGhRes = await fetch(`${baseUrl}/api/rooms/${room.id}/viewers/heartbeat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ghValidToken}`,
        },
        body: JSON.stringify({ displayName: 'ValidViewer2' }),
      });
      assert.strictEqual(validGhRes.status, 200, 'Valid Gaming Hub token MUST receive HTTP 200 on heartbeat');
      const validGhData = await validGhRes.json();
      assert.strictEqual(validGhData.success, true);
      assert.strictEqual(validGhData.viewerCount, 2);
      assert.ok(validGhData.activeViewers[ghValidUid]);
    } finally {
      setCustomTokenVerifier(null);
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  // -------------------------------------------------------------
  // Test 26: Viewer Departure Revocation & State Invariant
  // -------------------------------------------------------------
  await runTest('26. Viewer Departure: Revoked Firebase token cannot invoke departure; valid tokens leave cleanly', async () => {
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const port = (server.address() as any).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    // 1. Create a public room
    const hostUid = `host_lv_${crypto.randomUUID().slice(0, 8)}`;
    await firestoreRepo.upsertUser({
      id: hostUid,
      displayName: 'HostLeave',
      phoneNumber: '+2348011229977',
      role: 'user',
      createdAt: new Date().toISOString(),
    });
    const room = await firestoreRepo.createRoom(
      hostUid,
      'HostLeave',
      'game_free_fire',
      'Free Fire',
      'Viewer Departure Test',
      'public'
    );

    // Seed room with an active viewer
    await firestoreRepo.heartbeatViewer(room.id, 'viewer_existing', 'ExistingViewer');
    const roomWithViewer = await firestoreRepo.getRoom(room.id);
    const initialViewerCount = roomWithViewer!.viewerCount;
    const initialActiveViewersJson = JSON.stringify(roomWithViewer!.activeViewers);
    const initialUpdatedAt = roomWithViewer!.updatedAt;

    setCustomTokenVerifier(async (token: string, checkRevocation = false) => {
      if (token === 'fb_revoked_leave_token' && checkRevocation) {
        const err: any = new Error('Firebase ID token has been revoked');
        err.code = 'auth/id-token-revoked';
        throw err;
      }
      if (token === 'fb_valid_leave_token') {
        return { uid: 'viewer_existing', email: 'existing@example.com', emailVerified: true };
      }
      throw new Error('Unknown token');
    });

    try {
      // Step A: Revoked Firebase token cannot invoke viewer departure (HTTP 401)
      const rejectedFbRes = await fetch(`${baseUrl}/api/rooms/${room.id}/viewers/leave`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer fb_revoked_leave_token',
        },
      });
      assert.strictEqual(rejectedFbRes.status, 401, 'Revoked Firebase token MUST receive HTTP 401 on leave');
      const rejectedFbData = await rejectedFbRes.json();
      assert.strictEqual(rejectedFbData.success, false);
      assert.ok(rejectedFbData.code === 'AUTH_TOKEN_REVOKED' || rejectedFbData.code === 'AUTH_TOKEN_VERIFICATION_FAILED');

      // Verify room state remains UNCHANGED
      const roomAfterRejectedFb = await firestoreRepo.getRoom(room.id);
      assert.strictEqual(roomAfterRejectedFb!.viewerCount, initialViewerCount, 'viewerCount must remain unchanged');
      assert.strictEqual(JSON.stringify(roomAfterRejectedFb!.activeViewers), initialActiveViewersJson, 'activeViewers must remain unchanged');
      assert.strictEqual(roomAfterRejectedFb!.updatedAt, initialUpdatedAt, 'updatedAt must remain unchanged');

      // Step B: Valid Firebase token CAN invoke viewer departure (HTTP 200)
      const validFbRes = await fetch(`${baseUrl}/api/rooms/${room.id}/viewers/leave`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer fb_valid_leave_token',
        },
      });
      assert.strictEqual(validFbRes.status, 200, 'Valid Firebase token MUST receive HTTP 200 on leave');
      const validFbData = await validFbRes.json();
      assert.strictEqual(validFbData.success, true);
      assert.strictEqual(validFbData.viewerCount, 0);
      assert.strictEqual(validFbData.activeViewers['viewer_existing'], undefined);

      // Verify room in Firestore reflects the departure
      const roomAfterLeave = await firestoreRepo.getRoom(room.id);
      assert.strictEqual(roomAfterLeave!.viewerCount, 0);
      assert.strictEqual(roomAfterLeave!.activeViewers['viewer_existing'], undefined);
    } finally {
      setCustomTokenVerifier(null);
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  console.log('\n🎉 All Stage 3.1 Dual-Auth Backend Middleware tests PASSED successfully!\n');
}

runAllDualAuthTests().catch((err) => {
  console.error('\n💥 Test run failed with error:', err);
  process.exit(1);
});

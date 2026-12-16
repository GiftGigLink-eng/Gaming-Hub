import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
const { AuthRepository } = await import('../src/server/auth/authRepository.js');

process.env.NODE_ENV = 'production';

assert.throws(
  () => new AuthRepository(null),
  /In-memory AuthRepository mode is forbidden in production/,
  'production must reject explicit memory-only auth storage'
);

const failingFirestore = {
  collection: () => ({
    doc: () => ({
      set: async () => { throw new Error('simulated Firestore write outage'); },
      get: async () => { throw new Error('simulated Firestore read outage'); },
    }),
  }),
} as any;

const repository = new AuthRepository(failingFirestore);
const session = {
  sessionId: 'security-test-session',
  userId: 'security-test-user',
  familyId: 'security-test-family',
  refreshTokenHash: 'hash',
  isRevoked: false,
  expiresAt: Date.now() + 60_000,
  createdAt: new Date().toISOString(),
  lastRotatedAt: new Date().toISOString(),
};

await assert.rejects(
  repository.createSession(session),
  /simulated Firestore write outage/,
  'production session writes must reject when durable Firestore writes fail'
);

await assert.rejects(
  repository.getSessionById(session.sessionId),
  /simulated Firestore read outage/,
  'production session reads must reject when Firestore is unavailable'
);

process.stdout.write('Production auth persistence fail-closed tests passed.\\n');

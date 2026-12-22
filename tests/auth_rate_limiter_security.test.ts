import assert from 'node:assert/strict';
import type { Request } from 'express';
import { AuthRateLimiter } from '../src/server/auth/authRateLimiter.js';

const limiter = new AuthRateLimiter();

const forwardedHeaderRequest = {
  ip: '203.0.113.9',
  headers: { 'x-forwarded-for': '198.51.100.77, 10.0.0.4' },
  socket: { remoteAddress: '10.0.0.2' },
} as unknown as Request;

assert.equal(
  limiter.getClientIp(forwardedHeaderRequest),
  '203.0.113.9',
  'rate limiting must use Express-resolved req.ip, not a client-supplied X-Forwarded-For value'
);

const socketFallbackRequest = {
  ip: '',
  headers: { 'x-forwarded-for': '198.51.100.77' },
  socket: { remoteAddress: '192.0.2.10' },
} as unknown as Request;

assert.equal(
  limiter.getClientIp(socketFallbackRequest),
  '192.0.2.10',
  'when Express has no resolved IP, use the direct socket peer'
);

// Failed private-room PIN attempts are limited per room, authenticated user, and IP.
limiter.resetAll();
const pinRoom = 'room_security_test';
const pinUser = 'user_security_test';
const pinIp = '203.0.113.25';
assert.equal(limiter.checkRoomPinAllowed(pinRoom, pinUser, pinIp).allowed, true);
for (let attempt = 1; attempt <= 4; attempt++) {
  const failure = limiter.recordFailedRoomPin(pinRoom, pinUser, pinIp);
  assert.equal(failure.allowed, true, `attempt ${attempt} should remain below the limit`);
}
const fifthFailure = limiter.recordFailedRoomPin(pinRoom, pinUser, pinIp);
assert.equal(fifthFailure.allowed, false, 'fifth failed PIN attempt should activate the limit');
assert.ok(fifthFailure.retryAfterSeconds > 0, 'blocked attempt must return a positive retry delay');
assert.equal(limiter.checkRoomPinAllowed(pinRoom, pinUser, pinIp).allowed, false);
assert.equal(limiter.checkRoomPinAllowed(pinRoom, 'different-user', pinIp).allowed, true, 'limits must not lock out other users');
assert.equal(limiter.checkRoomPinAllowed('different-room', pinUser, pinIp).allowed, true, 'limits must be scoped to the room');
limiter.resetRoomPinFailures(pinRoom, pinUser, pinIp);
assert.equal(limiter.checkRoomPinAllowed(pinRoom, pinUser, pinIp).allowed, true, 'successful PIN verification should clear that key');

limiter.resetAll();
process.stdout.write('Auth and room PIN rate limiter security tests passed.\\n');

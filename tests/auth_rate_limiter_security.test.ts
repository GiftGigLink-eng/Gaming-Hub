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

limiter.resetAll();
process.stdout.write('Auth rate limiter proxy trust tests passed.\\n');

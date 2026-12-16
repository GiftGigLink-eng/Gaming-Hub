import assert from 'node:assert/strict';
import { createServer } from 'node:http';

process.env.NODE_ENV = 'test';
process.env.CORS_ALLOWED_ORIGINS = 'https://allowed.example';
process.env.TRUST_PROXY_HOPS = '1';

const { app } = await import('../server.js');
const server = createServer(app);

await new Promise<void>((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', resolve);
});

try {
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const allowed = await fetch(`${baseUrl}/api/health`, {
    headers: { Origin: 'https://allowed.example' },
  });
  assert.equal(allowed.status, 200);
  assert.equal(allowed.headers.get('access-control-allow-origin'), 'https://allowed.example');
  assert.equal(allowed.headers.get('access-control-allow-credentials'), 'true');

  const deniedPreflight = await fetch(`${baseUrl}/api/health`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://attacker.example',
      'Access-Control-Request-Method': 'POST',
    },
  });
  assert.equal(deniedPreflight.status, 403);
  assert.equal(deniedPreflight.headers.get('access-control-allow-origin'), null);

  const opaqueOrigin = await fetch(`${baseUrl}/api/health`, {
    method: 'OPTIONS',
    headers: { Origin: 'null', 'Access-Control-Request-Method': 'POST' },
  });
  assert.equal(opaqueOrigin.status, 403);
  assert.equal(opaqueOrigin.headers.get('access-control-allow-origin'), null);

  const sameOriginStyle = await fetch(`${baseUrl}/api/health`);
  assert.equal(sameOriginStyle.status, 200);
  assert.equal(sameOriginStyle.headers.get('access-control-allow-origin'), null);

  assert.equal(app.get('trust proxy'), 1, 'proxy trust must use the explicitly configured hop count');
  process.stdout.write('CORS allowlist and proxy configuration tests passed.\\n');
} finally {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}

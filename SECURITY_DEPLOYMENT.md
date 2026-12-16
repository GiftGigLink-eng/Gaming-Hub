# Gaming Hub security deployment settings

This document records deployment-dependent settings for the backend security controls.

## CORS

Set `CORS_ALLOWED_ORIGINS` to a comma-separated list of exact browser origins, including scheme and optional port, with no paths or trailing slash.

Example (replace these placeholders with the real frontend origin):

```env
CORS_ALLOWED_ORIGINS=https://your-real-frontend.example
```

- Production has no permissive default. An unset or empty value denies cross-origin browser access.
- Same-origin requests do not need CORS permission.
- Origins are matched exactly; wildcard origins and reflected arbitrary origins are not supported with credentials.
- Add preview/staging origins only when they are controlled and required.

## Reverse proxy and client IP

The backend does not trust forwarded headers by default. Leave `TRUST_PROXY_HOPS` unset until the hosting provider's proxy topology is confirmed.

Only then set it to the exact number of trusted proxy hops (an integer from 1 to 5), for example:

```env
TRUST_PROXY_HOPS=1
```

Do not set this based on guesswork. An incorrect hop count can cause Express to resolve a spoofable client IP or the proxy IP instead of the real client. The rate limiter uses Express `req.ip`, never the raw `X-Forwarded-For` header.

## Operational notes

- Fatal unhandled promise rejections and uncaught exceptions terminate the Node process. The hosting process manager must restart failed processes.
- Authentication persistence requires Firestore in production. The in-memory repository mode is reserved for tests and non-production development; production startup fails if Firestore Admin initialization is unavailable.
- The current authentication rate limiter is process-local. It is suitable only as a per-instance first layer; multi-instance production deployments need a shared rate-limit store or edge-level controls.
- These settings do not verify a live deployment. Confirm the actual frontend origin, proxy chain, process restart policy, and Firestore credentials before production launch.

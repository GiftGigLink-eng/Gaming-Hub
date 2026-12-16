# Gaming Hub security deployment settings

This document records deployment-dependent settings for the backend security controls. It is a configuration checklist, not evidence that a production environment has been deployed or verified.

## Secrets and environment configuration

- Supply real runtime secrets through the hosting provider's secret-management facility.
- Do not commit production credentials, place secrets in Docker build arguments, or bake them into image layers.
- The repository's `.env.example` is a template containing placeholders and development examples, not a production configuration.
- The Dockerfile does not copy `.env.example` into the runtime image. Keep actual `.env*` files, credentials, and private-key files out of the Docker build context.
- Confirm required production secrets and service credentials are provisioned before enabling the corresponding application features. Never paste secret values into CI logs or issue comments.

## CORS

Set `CORS_ALLOWED_ORIGINS` to a comma-separated list of exact browser origins, including scheme and optional port, with no paths or trailing slash.

Example (replace this placeholder with the real frontend origin):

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

## Operational requirements

- Fatal unhandled promise rejections and uncaught exceptions terminate the Node process. The hosting process manager must restart failed processes.
- Authentication persistence requires Firestore in production. The in-memory repository mode is reserved for tests and non-production development; production startup fails if Firestore Admin initialization is unavailable.
- The production authentication secret must be provisioned according to the validation requirements documented in `.env.example`; missing configuration leaves independent authentication endpoints fail-closed.
- The current authentication rate limiter is process-local. It is suitable only as a per-instance first layer; multi-instance production deployments need a shared rate-limit store or edge-level controls.
- The Docker image is built from the committed npm lockfile. CI currently uses `npm ci`; keep `bun.lock` aligned if Bun is used by any separate developer workflow.

## Pre-deployment verification checklist

Before any production release, the deployment owner must verify all of the following:

1. The exact production frontend origin is configured in `CORS_ALLOWED_ORIGINS`.
2. `TRUST_PROXY_HOPS` remains unset unless the actual proxy chain and hop count have been confirmed.
3. Production Firestore credentials and least-privilege permissions are configured without committing credentials.
4. Required runtime secrets are present in the hosting provider's secret store and are not present in the built image.
5. The process manager restarts the Node process after fatal termination.
6. The deployment is single-instance unless shared/edge rate limiting has been configured and verified.
7. The dependency audit and all required CI checks pass, or any remaining findings have been explicitly assessed and accepted by the responsible owner.
8. Live health, authentication, CORS, proxy, and persistence checks are completed in the actual deployment environment.

These checks have not all been completed. The current CI Docker build is a build-time validation only; it does not verify a live deployment or certify production security.

# Multi-stage production Dockerfile for Gaming Hub (React/Vite SPA + Node.js Express Backend)
# Keep the container runtime aligned with the project's Node 24.12 requirement.
# Targeted for container platforms that provide PORT (default 8080).

# ----------------------------------------------------
# Stage 1: Build Frontend Assets
# ----------------------------------------------------
FROM node:24-bookworm-slim AS builder

WORKDIR /app

# Install the exact dependency graph recorded in package-lock.json.
COPY package.json package-lock.json ./
RUN npm ci

# Copy source code and configuration required for the Vite build.
COPY tsconfig.json vite.config.ts index.html firebase-applet-config.json ./
COPY public ./public
COPY src ./src

# Build the client SPA into /app/dist.
RUN npm run build

# ----------------------------------------------------
# Stage 2: Production Runtime
# ----------------------------------------------------
FROM node:24-bookworm-slim AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=8080

# Install only production dependencies from the same committed lockfile.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# Copy server entrypoint and runtime source files.
COPY server.ts tsconfig.json firebase-applet-config.json firebase-blueprint.json firestore.rules ./
COPY src/server ./src/server
COPY src/types.ts ./src/types.ts
COPY src/lib/nativeBroadcaster.ts ./src/lib/nativeBroadcaster.ts

# Copy built frontend assets from builder stage into /app/dist.
COPY --from=builder /app/dist ./dist

# Run as a non-root user.
RUN groupadd --system appgroup && useradd --system --gid appgroup appuser && chown -R appuser:appgroup /app
USER appuser

EXPOSE 8080

CMD ["npm", "start"]

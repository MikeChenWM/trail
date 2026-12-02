# Trail, self-hosted: one container with the server, the web app and the CLI it hands out.
# Data lives in /data (a SQLite file); mount a volume there.
#   docker build -t trail .
#   docker run -d -p 8787:8787 -v trail-data:/data -e TRAIL_PUBLIC_URL=https://trail.example.com trail
FROM node:24-slim AS build
WORKDIR /src
RUN corepack enable
COPY . .
# Only what the server, web app and CLI need (not the desktop app's Electron).
RUN pnpm install --frozen-lockfile --filter "@trail/server..." --filter "@trail/web..." --filter "@trail/cli..." \
 && pnpm --filter @trail/web build \
 && pnpm --filter @trail/server build

FROM node:24-alpine
WORKDIR /app
COPY --from=build /src/apps/server/dist ./
RUN mkdir /data && chown node:node /data \
 && printf '#!/bin/sh\nexec node --disable-warning=ExperimentalWarning /app/server.mjs "$@"\n' > /usr/local/bin/trail-server \
 && chmod +x /usr/local/bin/trail-server
USER node
ENV NODE_ENV=production TRAIL_DB=/data/trail.db PORT=8787
VOLUME /data
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=3s CMD node -e "fetch('http://localhost:8787/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["trail-server"]

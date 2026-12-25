# Always-on analysis engine + API. Build from the repository root.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace @spike/server --workspace @spike/core --include-workspace-root=false --no-audit --no-fund
COPY tsconfig.base.json ./
COPY packages/core packages/core
COPY apps/server apps/server
RUN npm run build -w @spike/server && npm prune --omit=dev --workspace @spike/server --workspace @spike/core --include-workspace-root=false --no-audit --no-fund \
  && rm -rf apps/server/src apps/server/test

FROM node:22-alpine
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4000
WORKDIR /app
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/apps/server apps/server
USER node
WORKDIR /app/apps/server
EXPOSE 4000
HEALTHCHECK --interval=20s --timeout=5s --start-period=60s --retries=5 CMD wget -qO- http://127.0.0.1:4000/api/health >/dev/null || exit 1
CMD ["node", "--enable-source-maps", "dist/index.js"]

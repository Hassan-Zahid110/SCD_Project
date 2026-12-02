# Multi-stage, non-root production Dockerfile for Idea Generator with Go / No-Go
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci; else npm install --legacy-peer-deps; fi
COPY . .
RUN npm run build

FROM node:22-slim AS runtime
RUN useradd -m -u 10001 appuser
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/server.ts ./server.ts
COPY --from=build /app/server ./server
COPY --from=build /app/rubrics ./rubrics
COPY --from=build /app/config ./config
COPY --from=build /app/src/types ./src/types
RUN mkdir -p /app/data/traces && chown -R appuser:appuser /app/data
USER appuser
ENV NODE_ENV=production
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["npx", "tsx", "server.ts"]

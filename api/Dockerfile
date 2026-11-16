# Build context is the repo root (see docker-compose.yml) so the workspace packages are available.
FROM node:20-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY api/package.json api/
COPY packages/db/package.json packages/db/
COPY packages/open-meteo/package.json packages/open-meteo/
COPY packages/openapi/package.json packages/openapi/
RUN npm ci --workspace api --workspace packages/db --workspace packages/open-meteo --workspace packages/openapi
COPY api/tsconfig.json api/
COPY api/src api/src
COPY packages packages
RUN npm run build

FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
COPY api/package.json api/
COPY packages/db/package.json packages/db/
COPY packages/open-meteo/package.json packages/open-meteo/
COPY packages/openapi/package.json packages/openapi/
RUN npm ci --omit=dev --workspace api --workspace packages/db --workspace packages/open-meteo --workspace packages/openapi
COPY --from=build /app/packages/db/dist packages/db/dist
COPY packages/db/drizzle packages/db/drizzle
COPY --from=build /app/packages/open-meteo/dist packages/open-meteo/dist
COPY --from=build /app/packages/openapi/dist/openapi.yaml packages/openapi/dist/openapi.yaml
COPY --from=build /app/api/dist api/dist
EXPOSE 3500
CMD ["node", "api/dist/index.js"]

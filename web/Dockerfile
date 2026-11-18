# Build context is the repo root (see docker-compose.yml): the web app imports the API's
# generated types from packages/openapi, which are built first.
FROM node:20-alpine AS api-types
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/openapi/package.json packages/openapi/
RUN npm ci --workspace packages/openapi
COPY packages/openapi packages/openapi
RUN npm run build -w packages/openapi

FROM node:20-alpine AS build
WORKDIR /app/web
COPY web/package*.json ./
RUN npm ci
COPY web ./
COPY --from=api-types /app/packages/openapi/dist ../packages/openapi/dist
# Baked into the static export (next.config.mjs also tries to read the root .env, which isn't here).
ARG NEXT_PUBLIC_API_URL
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
RUN npm run build

FROM nginx:alpine
COPY --from=build /app/web/out /usr/share/nginx/html
COPY web/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
